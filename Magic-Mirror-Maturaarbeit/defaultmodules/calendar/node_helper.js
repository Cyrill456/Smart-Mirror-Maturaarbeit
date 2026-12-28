const zlib = require("node:zlib");
const NodeHelper = require("node_helper");
const Log = require("logger");
const CalendarFetcher = require("./calendarfetcher");

module.exports = NodeHelper.create({
	// Startmethode überschreiben.
	start () {
		Log.log(`Starting node helper for: ${this.name}`);
		this.fetchers = [];
	},

	// Methode socketNotificationReceived überschreiben.
	socketNotificationReceived (notification, payload) {
		if (notification === "ADD_CALENDAR") {
			this.createFetcher(payload.url, payload.fetchInterval, payload.excludedEvents, payload.maximumEntries, payload.maximumNumberOfDays, payload.auth, payload.broadcastPastEvents, payload.selfSignedCert, payload.id);
		} else if (notification === "FETCH_CALENDAR") {
			const key = payload.id + payload.url;
			if (typeof this.fetchers[key] === "undefined") {
				Log.error("No fetcher exists with key: ", key);
				this.sendSocketNotification("CALENDAR_ERROR", { error_type: "MODULE_ERROR_UNSPECIFIED" });
				return;
			}
			this.fetchers[key].fetchCalendar();
		}
	},

	/**
	 * Erzeugt einen Fetcher für eine neue URL, falls er noch nicht existiert.
	 * Andernfalls wird der vorhandene wiederverwendet.
	 * @param {string} url Die URL des Kalenders
	 * @param {number} fetchInterval Wie oft der Kalender in ms abgerufen werden muss
	 * @param {string[]} excludedEvents Ein Array von Wörtern / Phrasen aus Ereignistiteln, die nicht angezeigt werden.
	 * @param {number} maximumEntries Die maximale Anzahl abgerufener Ereignisse.
	 * @param {number} maximumNumberOfDays Die maximale Anzahl Tage, die ein Ereignis in der Zukunft liegen darf.
	 * @param {object} auth Das Objekt mit Optionen zur Authentifizierung gegenüber dem Kalender.
	 * @param {boolean} broadcastPastEvents Wenn true, werden Ereignisse der vergangenen maximumNumberOfDays in Ereignis-Broadcasts einbezogen
	 * @param {boolean} selfSignedCert Wenn true, wird das Serverzertifikat nicht gegen die Liste der angegebenen CAs geprüft.
	 * @param {string} identifier ID des Moduls
	 */
	createFetcher (url, fetchInterval, excludedEvents, maximumEntries, maximumNumberOfDays, auth, broadcastPastEvents, selfSignedCert, identifier) {
		try {
			new URL(url);
		} catch (error) {
			Log.error("Malformed calendar url: ", url, error);
			this.sendSocketNotification("CALENDAR_ERROR", { error_type: "MODULE_ERROR_MALFORMED_URL" });
			return;
		}

		let fetcher;
		let fetchIntervalCorrected;
		if (typeof this.fetchers[identifier + url] === "undefined") {
			if (fetchInterval < 60000) {
				Log.warn(`fetchInterval for url ${url} must be >= 60000`);
				fetchIntervalCorrected = 60000;
			}
			Log.log(`Create new calendarfetcher for url: ${url} - Interval: ${fetchIntervalCorrected || fetchInterval}`);
			fetcher = new CalendarFetcher(url, fetchIntervalCorrected || fetchInterval, excludedEvents, maximumEntries, maximumNumberOfDays, auth, broadcastPastEvents, selfSignedCert);

			fetcher.onReceive((fetcher) => {
				this.broadcastEvents(fetcher, identifier);
			});

			fetcher.onError((fetcher, errorInfo) => {
				Log.error("Calendar Error. Could not fetch calendar: ", fetcher.url, errorInfo.message || errorInfo);
				this.sendSocketNotification("CALENDAR_ERROR", {
					id: identifier,
					error_type: errorInfo.translationKey
				});
			});

			this.fetchers[identifier + url] = fetcher;
			fetcher.fetchCalendar();
		} else {
			Log.log(`Use existing calendarfetcher for url: ${url}`);
			fetcher = this.fetchers[identifier + url];
			// Prüfen, ob Kalenderdaten veraltet sind und aktualisiert werden müssen
			if (fetcher.shouldRefetch()) {
				Log.log(`Calendar data is stale, fetching fresh data for url: ${url}`);
				fetcher.fetchCalendar();
			} else {
				fetcher.broadcastEvents();
			}
		}
	},

	/**
	 *
	 * @param {object} fetcher der zum Kalender gehörende Fetcher
	 * @param {string} identifier die Kennung des Kalenders
	 */
	broadcastEvents (fetcher, identifier) {
		const checksum = zlib.crc32(Buffer.from(JSON.stringify(fetcher.events), "utf8"));
		this.sendSocketNotification("CALENDAR_EVENTS", {
			id: identifier,
			url: fetcher.url,
			events: fetcher.events,
			checksum: checksum
		});
	}
});
