const dns = require("node:dns");
const ipaddr = require("ipaddr.js");
const undici = require("undici");
const NodeHelper = require("node_helper");
const Log = require("logger");
const NewsfeedFetcher = require("./newsfeedfetcher");

// DEUTSCH-KOMMENTARE
// Hintergrund-Teil des News-Moduls. Er läuft auf dem Computer, nicht im Bild.
// Er holt die Feeds und prüft, ob ein Artikel in einem iframe angezeigt werden darf.

module.exports = NodeHelper.create({
	// Startmethode überschreiben.
	start () {
		Log.log(`Starting node helper for: ${this.name}`);
		this.fetchers = [];
	},

	// Socket-Benachrichtigungen überschreiben.
	socketNotificationReceived (notification, payload) {
		if (notification === "ADD_FEED") {
			this.createFetcher(payload.feed, payload.config);
		} else if (notification === "CHECK_ARTICLE_URL") {
			this.checkArticleUrl(payload.url);
		}
	},

	/**
	 * Prüft, ob eine URL in einem iframe angezeigt werden kann, indem
	 * die Header X-Frame-Options und Content-Security-Policy serverseitig gelesen werden.
	 * @param {string} url Die zu prüfende Artikel-URL.
	 * @returns {null} sendSocketNotification
	 */
	async checkArticleUrl (url) {
		try {
			// 1. URL parsen
			let parsed;
			try {
				parsed = new URL(url);
			} catch {
				return this.sendSocketNotification("ARTICLE_URL_STATUS", { url, canFrame: false });
			}

			// 2. Protokoll prüfen
			if (!["http:", "https:"].includes(parsed.protocol)) {
				return this.sendSocketNotification("ARTICLE_URL_STATUS", { url, canFrame: false });
			}

			// 3. Hostname localhost blockieren
			if (parsed.hostname.toLowerCase() === "localhost") {
				return this.sendSocketNotification("ARTICLE_URL_STATUS", { url, canFrame: false });
			}

			// 4. DNS-Abfrage und Prüfung des IP-Bereichs
			const { address, family } = await dns.promises.lookup(parsed.hostname);
			if (ipaddr.process(address).range() !== "unicast") {
				Log.warn(`SSRF blocked in checkArticleUrl: ${url}`);
				return this.sendSocketNotification("ARTICLE_URL_STATUS", { url, canFrame: false });
			}

			// 5. IP festnageln, um DNS-Rebinding zu verhindern
			const dispatcher = new undici.Agent({
				connect: {
					lookup: (_h, _o, cb) => {
						process.nextTick(() => cb(null, [{ address, family }]));
					}
				}
			});

			// 6. Anfrage mit festgenagelter IP stellen
			const response = await undici.fetch(url, { dispatcher, method: "HEAD" });
			const xfo = response.headers.get("x-frame-options");
			const csp = response.headers.get("content-security-policy");
			const blockedByXFO = xfo && ["deny", "sameorigin"].includes(xfo.toLowerCase().trim());
			const blockedByCSP = csp && (/frame-ancestors\s+['"]?none['"]?/).test(csp);

			this.sendSocketNotification("ARTICLE_URL_STATUS", { url, canFrame: !blockedByXFO && !blockedByCSP });
		} catch {
			this.sendSocketNotification("ARTICLE_URL_STATUS", { url, canFrame: true });
		}
	},

	/**
	 * Erzeugt einen Fetcher für einen neuen Feed, falls er noch nicht existiert.
	 * Sonst wird der vorhandene wiederverwendet.
	 * @param {object} feed Das Feed-Objekt
	 * @param {object} config Das Konfigurationsobjekt
	 */
	createFetcher (feed, config) {
		const url = feed.url || "";
		const encoding = feed.encoding || "UTF-8";
		const reloadInterval = feed.reloadInterval || config.reloadInterval || 5 * 60 * 1000;
		const useCorsProxy = feed.useCorsProxy ?? true;

		try {
			new URL(url);
		} catch (error) {
			Log.error("Error: Malformed newsfeed url: ", url, error);
			this.sendSocketNotification("NEWSFEED_ERROR", { error_type: "MODULE_ERROR_MALFORMED_URL" });
			return;
		}

		let fetcher;
		if (typeof this.fetchers[url] === "undefined") {
			Log.log(`Create new newsfetcher for url: ${url} - Interval: ${reloadInterval}`);
			fetcher = new NewsfeedFetcher(url, reloadInterval, encoding, config.logFeedWarnings, useCorsProxy, config.allowedBasicHtmlTags);

			fetcher.onReceive(() => {
				this.broadcastFeeds();
			});

			fetcher.onError((fetcher, errorInfo) => {
				Log.error("Error: Could not fetch newsfeed: ", fetcher.url, errorInfo.message || errorInfo);
				this.sendSocketNotification("NEWSFEED_ERROR", {
					error_type: errorInfo.translationKey
				});
			});

			this.fetchers[url] = fetcher;
		} else {
			Log.log(`Use existing newsfetcher for url: ${url}`);
			fetcher = this.fetchers[url];
			fetcher.setReloadInterval(reloadInterval);
			fetcher.broadcastItems();
		}

		fetcher.startFetch();
	},

	/**
	 * Erzeugt ein Objekt mit allen Feed-Einträgen der verschiedenen registrierten Feeds
	 * und sendet diese mit sendSocketNotification.
	 */
	broadcastFeeds () {
		const feeds = {};
		for (const url in this.fetchers) {
			feeds[url] = this.fetchers[url].items;
		}
		this.sendSocketNotification("NEWS_ITEMS", feeds);
	}
});
