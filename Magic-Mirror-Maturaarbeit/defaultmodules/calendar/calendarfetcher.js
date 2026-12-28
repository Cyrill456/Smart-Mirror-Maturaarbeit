const ical = require("node-ical");
const Log = require("logger");
const CalendarFetcherUtils = require("./calendarfetcherutils");
const HTTPFetcher = require("#http_fetcher");

/**
 * CalendarFetcher - Holt und wertet iCal-Kalenderdaten aus
 * Verwendet HTTPFetcher für die HTTP-Behandlung mit intelligenter Fehlerbehandlung
 * @class
 */
class CalendarFetcher {

	/**
	 * Erzeugt eine neue CalendarFetcher-Instanz
	 * @param {string} url - Die URL des abzurufenden Kalenders
	 * @param {number} reloadInterval - Zeit in ms zwischen Abrufen
	 * @param {string[]} excludedEvents - Auszuschliessende Ereignistitel
	 * @param {number} maximumEntries - Maximale Anzahl zurückzugebender Ereignisse
	 * @param {number} maximumNumberOfDays - Maximale Tage in der Zukunft zum Abrufen
	 * @param {object} auth - Authentifizierungsoptionen {method: 'basic'|'bearer', user, pass}
	 * @param {boolean} includePastEvents - Ob vergangene Ereignisse einbezogen werden
	 * @param {boolean} selfSignedCert - Ob selbstsignierte Zertifikate akzeptiert werden
	 */
	constructor (url, reloadInterval, excludedEvents, maximumEntries, maximumNumberOfDays, auth, includePastEvents, selfSignedCert) {
		this.url = url;
		this.excludedEvents = excludedEvents;
		this.maximumEntries = maximumEntries;
		this.maximumNumberOfDays = maximumNumberOfDays;
		this.includePastEvents = includePastEvents;

		this.events = [];
		this.lastFetch = null;
		this.fetchFailedCallback = () => {};
		this.eventsReceivedCallback = () => {};

		// HTTPFetcher für die HTTP-Behandlung verwenden (Komposition)
		this.httpFetcher = new HTTPFetcher({
			url,
			reloadInterval,
			auth,
			selfSignedCert
		});

		// HTTPFetcher-Ereignisse verdrahten
		this.httpFetcher.on("response", (response) => this.#handleResponse(response));
		this.httpFetcher.on("error", (errorInfo) => this.fetchFailedCallback(this, errorInfo));
	}

	/**
	 * Behandelt eine erfolgreiche HTTP-Antwort
	 * @param {Response} response - Das fetch-Response-Objekt
	 */
	async #handleResponse (response) {
		try {
			// 304 Not Modified hat keinen Inhalt: zuvor geholte Ereignisse behalten und nur erneut senden.
			if (response.status === 304) {
				this.lastFetch = Date.now();
				this.broadcastEvents();
				return;
			}

			const responseData = await response.text();

			const filteredData = await CalendarFetcherUtils.preFilterICS(responseData, {
				includePastEvents: this.includePastEvents,
				maximumNumberOfDays: this.maximumNumberOfDays
			});

			const parsed = await ical.async.parseICS(filteredData);

			Log.debug(`Parsed iCal data from ${this.url} with ${Object.keys(parsed).length} entries.`);

			this.events = CalendarFetcherUtils.filterEvents(parsed, {
				excludedEvents: this.excludedEvents,
				includePastEvents: this.includePastEvents,
				maximumEntries: this.maximumEntries,
				maximumNumberOfDays: this.maximumNumberOfDays
			});

			this.lastFetch = Date.now();
			this.broadcastEvents();
		} catch (error) {
			Log.error(`${this.url} - iCal parsing failed: ${error.message}`);
			this.fetchFailedCallback(this, {
				message: `iCal parsing failed: ${error.message}`,
				status: null,
				errorType: "PARSE_ERROR",
				translationKey: "MODULE_ERROR_UNSPECIFIED",
				retryAfter: this.httpFetcher.reloadInterval,
				retryCount: 0,
				url: this.url,
				originalError: error
			});
		}
	}

	/**
	 * Startet das Abrufen der Kalenderdaten
	 */
	fetchCalendar () {
		this.httpFetcher.startPeriodicFetch();
	}

	/**
	 * Prüft, ob seit dem letzten Abruf genug Zeit vergangen ist, um einen neuen zu rechtfertigen.
	 * Verwendet reloadInterval als Schwelle, um das konfigurierte fetchInterval des Benutzers zu beachten.
	 * @returns {boolean} True, wenn ein neuer Abruf ausgeführt werden soll
	 */
	shouldRefetch () {
		if (!this.lastFetch) {
			return true;
		}
		const timeSinceLastFetch = Date.now() - this.lastFetch;
		return timeSinceLastFetch >= this.httpFetcher.reloadInterval;
	}

	/**
	 * Sendet die aktuellen Ereignisse an Listener
	 */
	broadcastEvents () {
		Log.info(`Broadcasting ${this.events.length} events from ${this.url}.`);
		this.eventsReceivedCallback(this);
	}

	/**
	 * Setzt den Callback für erfolgreiche Ereignisabrufe
	 * @param {(fetcher: CalendarFetcher) => void} callback - Wird aufgerufen, wenn Ereignisse empfangen werden
	 */
	onReceive (callback) {
		this.eventsReceivedCallback = callback;
	}

	/**
	 * Setzt den Callback für fehlgeschlagene Abrufe
	 * @param {(fetcher: CalendarFetcher, error: Error) => void} callback - Wird aufgerufen, wenn ein Abruf fehlschlägt
	 */
	onError (callback) {
		this.fetchFailedCallback = callback;
	}
}

module.exports = CalendarFetcher;
