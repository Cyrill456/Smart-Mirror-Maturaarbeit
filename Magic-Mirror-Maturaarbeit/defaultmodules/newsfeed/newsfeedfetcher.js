const stream = require("node:stream");
const FeedParser = require("feedparser");
const iconv = require("iconv-lite");
const Log = require("logger");
const { normalizeFeedItem } = require("./feeditem");
const HTTPFetcher = require("#http_fetcher");

// DEUTSCH-KOMMENTARE
// Holt und parst RSS- und Atom-Feeds für das News-Modul.

// Die vollständige Menge einfacher Formatierungs-Tags, die Nutzer über die
// Einstellungsoption `allowedBasicHtmlTags` einschalten dürfen. Das sind Inline-Hervorhebungs- und Zeilenumbruch-Tags, die
// nach der Bereinigung nie Attribute tragen und deshalb nicht zum Einschleusen genutzt werden können. Alles,
// was ausserhalb dieser Liste angefordert wird, wird ignoriert (siehe den Konstruktor unten).
const SAFE_HTML_TAGS = ["b", "strong", "i", "em", "u", "br", "code", "s", "sub", "sup"];

/**
 * NewsfeedFetcher - Holt und parst RSS/Atom-Feeddaten
 * Nutzt HTTPFetcher für die HTTP-Behandlung mit intelligenter Fehlerbehandlung
 * @class
 */
class NewsfeedFetcher {

	/**
	 * Erzeugt eine neue NewsfeedFetcher-Instanz
	 * @param {string} url - Die URL des News-Feeds, der geholt werden soll
	 * @param {number} reloadInterval - Zeit in ms zwischen den Abrufen
	 * @param {string} encoding - Kodierung des Feeds (z. B. 'UTF-8')
	 * @param {boolean} logFeedWarnings - Wenn true, Warnungen protokollieren, wenn ein News-Artikel nicht geparst werden kann
	 * @param {boolean} useCorsProxy - Wenn true, wird der CORS-Proxy für Artikel-URLs verwendet
	 * @param {string[]} allowedBasicHtmlTags - Einfache Formatierungs-Tags, die in Titel und Beschreibung bleiben. Nur Tags aus der sicheren Liste werden beachtet; alles andere wird ignoriert.
	 */
	constructor (url, reloadInterval, encoding, logFeedWarnings, useCorsProxy, allowedBasicHtmlTags = []) {
		this.url = url;
		this.encoding = encoding;
		this.logFeedWarnings = logFeedWarnings;
		this.useCorsProxy = useCorsProxy;

		// Nur Tags aus der fest eingebauten sicheren Liste behalten; vor allem anderen warnen (und es ignorieren).
		const requestedTags = (Array.isArray(allowedBasicHtmlTags) ? allowedBasicHtmlTags : []).map((tag) => String(tag).trim().toLowerCase());
		this.allowedBasicHtmlTags = requestedTags.filter((tag) => SAFE_HTML_TAGS.includes(tag));
		const ignoredTags = requestedTags.filter((tag) => !SAFE_HTML_TAGS.includes(tag));
		if (ignoredTags.length > 0) {
			Log.warn(`Ignoring unsupported allowedBasicHtmlTags [${ignoredTags.join(", ")}] for url ${url}. Allowed tags are: ${SAFE_HTML_TAGS.join(", ")}`);
		}

		this.items = [];
		this.fetchFailedCallback = () => {};
		this.itemsReceivedCallback = () => {};

		// HTTPFetcher für die HTTP-Behandlung verwenden (Komposition)
		this.httpFetcher = new HTTPFetcher({
			url,
			reloadInterval: Math.max(reloadInterval, 1000),
			headers: {
				"Cache-Control": "max-age=0, no-cache, no-store, must-revalidate",
				Pragma: "no-cache"
			}
		});

		// HTTPFetcher-Ereignisse verdrahten
		this.httpFetcher.on("response", (response) => void this.#handleResponse(response));
		this.httpFetcher.on("error", (errorInfo) => this.fetchFailedCallback(this, errorInfo));
	}

	/**
	 * Erzeugt ein Objekt mit Infos zu einem Parse-Fehler
	 * @param {string} message - Fehlermeldung
	 * @param {Error} error - Ursprünglicher Fehler
	 * @returns {object} Objekt mit Fehlerinformationen
	 */
	#createParseError (message, error) {
		return {
			message,
			status: null,
			errorType: "PARSE_ERROR",
			translationKey: "MODULE_ERROR_UNSPECIFIED",
			retryAfter: this.httpFetcher.reloadInterval,
			retryCount: 0,
			url: this.url,
			originalError: error
		};
	}

	/**
	 * Behandelt eine erfolgreiche HTTP-Antwort
	 * @param {Response} response - Das fetch-Response-Objekt
	 */
	async #handleResponse (response) {
		// 304 Not Modified hat keinen Inhalt: zuvor geholte Einträge behalten und erneut senden.
		if (response.status === 304) {
			this.broadcastItems();
			return;
		}

		this.items = [];
		const parser = new FeedParser();

		parser.on("data", (item) => {
			const normalizedItem = normalizeFeedItem(item, {
				allowedBasicHtmlTags: this.allowedBasicHtmlTags,
				useCorsProxy: this.useCorsProxy,
				logFeedWarnings: this.logFeedWarnings
			});
			if (normalizedItem) {
				this.items.push(normalizedItem);
			}
		});

		parser.on("meta", () => {
			const ttlNode = parser.meta["rss:ttl"];
			const minutes = ttlNode && parseInt(ttlNode["#"], 10);
			if (minutes) {
				const ttlms = Math.min(minutes * 60 * 1000, 86400000);
				if (ttlms > this.httpFetcher.reloadInterval) {
					this.httpFetcher.reloadInterval = ttlms;
					Log.info(`reloadInterval set to ttl=${ttlms} for url ${this.url}`);
				}
			}
		});

		try {
			const nodeStream = response.body instanceof stream.Readable
				? response.body
				: stream.Readable.fromWeb(response.body);
			await stream.promises.pipeline(nodeStream, iconv.decodeStream(this.encoding), parser);
			this.broadcastItems();
		} catch (error) {
			Log.error(`${this.url} - Stream processing failed: ${error.message}`);
			this.fetchFailedCallback(this, this.#createParseError(`Stream processing failed: ${error.message}`, error));
		}
	}

	/**
	 * Das Nachlade-Intervall aktualisieren, aber nur wenn die Geschwindigkeit erhöht werden muss.
	 * @param {number} interval - Intervall für die Aktualisierung in Millisekunden.
	 */
	setReloadInterval (interval) {
		if (interval > 1000 && interval < this.httpFetcher.reloadInterval) {
			this.httpFetcher.reloadInterval = interval;
		}
	}

	startFetch () {
		this.httpFetcher.startPeriodicFetch();
	}

	broadcastItems () {
		if (this.items.length <= 0) {
			Log.info("No items to broadcast yet.");
			return;
		}
		Log.info(`Broadcasting ${this.items.length} items.`);
		this.itemsReceivedCallback(this);
	}

	/** @param {function(NewsfeedFetcher): void} callback - Wird aufgerufen, wenn Einträge empfangen werden */
	onReceive (callback) {
		this.itemsReceivedCallback = callback;
	}

	/** @param {function(NewsfeedFetcher, object): void} callback - Wird bei einem Abruffehler aufgerufen */
	onError (callback) {
		this.fetchFailedCallback = callback;
	}
}

module.exports = NewsfeedFetcher;
