const Log = require("logger");
const HTTPFetcher = require("#http_fetcher");

/**
 * Basisklasse für serverseitige Wetter-Provider.
 *
 * Bündelt den Lebenszyklus von HTTPFetcher (Start, Stopp, Callbacks) und die übliche
 * JSON-über-HTTP-Behandlung: 304 Not Modified, JSON-Parse-Fehler, HTTP-Fehler.
 * Provider erweitern diese Klasse und rufen _createJSONFetcher() in ihrem initialize() auf.
 */
class WeatherProvider {

	constructor () {
		this.fetcher = null;
		this.onDataCallback = null;
		this.onErrorCallback = null;
		this.locationName = null;
	}

	/**
	 * Setzt die Callbacks zum Liefern von Daten und Melden von Fehlern.
	 * Muss vor initialize() aufgerufen werden.
	 * @param {(data: object) => void} onData - Wird mit dem geparsten Wetterdatenobjekt aufgerufen
	 * @param {(error: object) => void} onError - Wird mit einem Fehlerinfo-Objekt aufgerufen
	 */
	setCallbacks (onData, onError) {
		this.onDataCallback = onData;
		this.onErrorCallback = onError;
	}

	/**
	 * Periodisches Abrufen starten.
	 * @param {number} [initialDelay] - Verzögerung vor dem ersten Abruf in ms
	 */
	start (initialDelay = 0) {
		this.fetcher?.startPeriodicFetch(initialDelay);
	}

	/** Periodisches Abrufen stoppen. */
	stop () {
		this.fetcher?.clearTimer();
	}

	/**
	 * Erzeugt einen HTTPFetcher für eine JSON-API, speichert ihn als this.fetcher und richtet
	 * die Antwort-/Fehlerbehandlung zentral ein:
	 * - HTTP 304 Not Modified: Parsing überspringen, vorhandene Daten auf dem Bildschirm behalten
	 * - JSON-Parse-Fehler: onError aufrufen, ohne vorhandene Daten zu löschen
	 * - HTTP-Fehler: direkt an onError weitergeben
	 * @param {object} options - Optionen, die an HTTPFetcher weitergegeben werden
	 * @param {string} [options.url] - Die statische URL zum Abrufen
	 * @param {() => string} [options.urlFactory] - Funktion, die die URL für jede Anfrage zurückgibt
	 * @param {(data: object) => void} onData - Wird bei Erfolg mit dem geparsten JSON-Objekt aufgerufen
	 */
	_createJSONFetcher (options, onData) {
		this.fetcher = new HTTPFetcher(options);

		this.fetcher.on("response", async (response) => {
			// 304 hat keinen Inhalt — Parsing überspringen, vorhandene Daten behalten
			if (response.status === 304) return;

			let data;
			try {
				data = await response.json();
			} catch (error) {
				Log.error(`[${this.constructor.name}] Failed to parse JSON:`, error);
				this.onErrorCallback?.({
					message: "Failed to parse API response",
					translationKey: "MODULE_ERROR_UNSPECIFIED"
				});
				return;
			}

			try {
				onData(data);
			} catch (error) {
				Log.error(`[${this.constructor.name}] Failed to process weather data:`, error);
				this.onErrorCallback?.({
					message: "Failed to process weather data",
					translationKey: "MODULE_ERROR_UNSPECIFIED"
				});
			}
		});

		this.fetcher.on("error", (errorInfo) => {
			this.onErrorCallback?.(errorInfo);
		});
	}
}

module.exports = WeatherProvider;
