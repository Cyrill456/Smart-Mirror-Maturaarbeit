const { EventEmitter } = require("node:events");
const { fetch: undiciFetch, Agent } = require("undici");
const Log = require("logger");
const { getUserAgent } = require("#server_functions");

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const THIRTY_MINUTES = 30 * 60 * 1000;
const MAX_SERVER_BACKOFF = 3;
const DEFAULT_TIMEOUT = 30000; // 30 Sekunden

/**
 * Ordnet errorType den MagicMirror-Übersetzungsschlüsseln zu.
 * So kann HTTPFetcher fertige Übersetzungsschlüssel liefern,
 * ohne dass NodeHelper.checkFetchError() aufgerufen werden muss.
 */
const ERROR_TYPE_TO_TRANSLATION = {
	AUTH_FAILURE: "MODULE_ERROR_UNAUTHORIZED",
	ACCESS_DENIED: "MODULE_ERROR_UNAUTHORIZED",
	RATE_LIMITED: "MODULE_ERROR_RATE_LIMITED",
	SERVER_ERROR: "MODULE_ERROR_SERVER_ERROR",
	CLIENT_ERROR: "MODULE_ERROR_CLIENT_ERROR",
	NETWORK_ERROR: "MODULE_ERROR_NO_CONNECTION",
	UNKNOWN_ERROR: "MODULE_ERROR_UNSPECIFIED"
};

/**
 * HTTPFetcher - Zentrales HTTP-Abrufen mit intelligenter Fehlerbehandlung
 *
 * Funktionen:
 * - Automatische Wiederholungsstrategien anhand von HTTP-Statuscodes
 * - Exponentielles Backoff bei Serverfehlern
 * - Auswertung des Retry-After-Headers bei Ratenbegrenzung
 * - Authentifizierungsunterstützung (Basic, Bearer)
 * - Unterstützung selbstsignierter Zertifikate
 * @augments EventEmitter
 * @fires HTTPFetcher#response - Wenn der Abruf erfolgreich ist (einschliesslich 304 Not Modified)
 * @fires HTTPFetcher#error - Wenn der Abruf fehlschlägt oder eine nicht erfolgreiche Antwort liefert
 * @example
 * const fetcher = new HTTPFetcher({ url, reloadInterval: 60000 });
 * fetcher.on('response', (response) => { ... });
 * fetcher.on('error', (errorInfo) => { ... });
 * fetcher.startPeriodicFetch();
 */
class HTTPFetcher extends EventEmitter {

	/**
	 * Berechnet die exponentielle Backoff-Verzögerung für Wiederholungen
	 * @param {number} attempt - Versuchsnummer (beginnend bei 1)
	 * @param {object} options - Konfigurationsoptionen
	 * @param {number} [options.baseDelay] - Anfangsverzögerung in ms (Standard: 15s)
	 * @param {number} [options.maxDelay] - Maximale Verzögerung in ms (Standard: 5min)
	 * @returns {number} Verzögerung in Millisekunden
	 * @example
	 * HTTPFetcher.calculateBackoffDelay(1) // 15000 (15s)
	 * HTTPFetcher.calculateBackoffDelay(2) // 30000 (30s)
	 * HTTPFetcher.calculateBackoffDelay(3) // 60000 (60s)
	 * HTTPFetcher.calculateBackoffDelay(6) // 300000 (5min, begrenzt)
	 */
	static calculateBackoffDelay (attempt, { baseDelay = 15000, maxDelay = 300000 } = {}) {
		return Math.min(baseDelay * Math.pow(2, attempt - 1), maxDelay);
	}

	/**
	 * Erzeugt eine neue HTTPFetcher-Instanz
	 * @param {object} options - Konfigurationsoptionen
	 * @param {string} [options.url] - Die statische URL zum Abrufen
	 * @param {() => string} [options.urlFactory] - Funktion, die die URL für jede Anfrage liefert
	 * @param {number} [options.reloadInterval] - Zeit in ms zwischen Abrufen (Standard: 5 min)
	 * @param {object} [options.auth] - Authentifizierungsoptionen
	 * @param {string} [options.auth.method] - 'basic' oder 'bearer'
	 * @param {string} [options.auth.user] - Benutzername für Basic-Auth
	 * @param {string} [options.auth.pass] - Passwort oder Token
	 * @param {boolean} [options.selfSignedCert] - Selbstsignierte Zertifikate akzeptieren
	 * @param {object} [options.headers] - Zusätzliche zu sendende Header
	 * @param {number} [options.maxRetries] - Maximale Wiederholungen bei 5xx-Fehlern (Standard: 3)
	 * @param {number} [options.timeout] - Anfrage-Timeout in ms (Standard: 30000)
	 * @param {string} [options.logContext] - Optionaler Kontext für Logmeldungen (z. B. Anbietername)
	 */
	constructor (options = {}) {
		super();

		this.url = options.url || null;
		this.urlFactory = options.urlFactory || null;
		if (!this.url && !this.urlFactory) {
			throw new Error("Either url or urlFactory must be provided");
		}
		this.reloadInterval = options.reloadInterval || 5 * 60 * 1000;
		this.auth = options.auth || null;
		this.selfSignedCert = options.selfSignedCert || false;
		this.customHeaders = options.headers || {};
		this.maxRetries = options.maxRetries || MAX_SERVER_BACKOFF;
		this.timeout = options.timeout || DEFAULT_TIMEOUT;
		this.logContext = options.logContext ? `[${options.logContext}] ` : "";

		this.reloadTimer = null;
		this.serverErrorCount = 0;
		this.networkErrorCount = 0;
	}

	/**
	 * Löscht einen ausstehenden Reload-Timer
	 */
	clearTimer () {
		if (this.reloadTimer) {
			clearTimeout(this.reloadTimer);
			this.reloadTimer = null;
		}
	}

	/**
	 * Plant den nächsten Abruf.
	 * Wenn keine Verzögerung angegeben ist, wird reloadInterval verwendet.
	 * Wenn die Verzögerung sehr kurz ist (< 1 Sekunde), wird sie auf reloadInterval begrenzt,
	 * damit Server nicht überlastet werden.
	 * @param {number} [delay] - Verzögerung in Millisekunden
	 */
	scheduleNextFetch (delay) {
		let nextDelay = delay ?? this.reloadInterval;

		// Nur begrenzen, wenn die Verzögerung unvernünftig kurz ist (< 1 Sekunde)
		// So können Retry-After-Header beachtet und Missbrauch verhindert werden
		if (nextDelay < 1000) {
			nextDelay = this.reloadInterval;
		}

		// Im Testmodus nicht planen
		if (process.env.mmTestMode === "true") {
			return;
		}

		this.reloadTimer = setTimeout(() => this.fetch(), nextDelay);
	}

	/**
	 * Startet periodisches Abrufen
	 * @param {number} [initialDelay] - Verzögerung vor dem ersten Abruf in ms
	 */
	startPeriodicFetch (initialDelay = 0) {
		this.clearTimer();

		if (initialDelay > 0) {
			this.reloadTimer = setTimeout(() => this.fetch(), initialDelay);
		} else {
			this.fetch();
		}
	}

	/**
	 * Erstellt das Optionsobjekt für fetch
	 * @returns {object} Optionsobjekt mit Headern (und Dispatcher falls nötig)
	 */
	getRequestOptions () {
		const headers = {
			"User-Agent": getUserAgent(),
			...this.customHeaders
		};
		const options = { headers };

		if (this.selfSignedCert) {
			options.dispatcher = new Agent({
				connect: {
					rejectUnauthorized: false
				}
			});
		}

		if (this.auth) {
			if (this.auth.method === "bearer") {
				headers.Authorization = `Bearer ${this.auth.pass}`;
			} else {
				headers.Authorization = `Basic ${Buffer.from(`${this.auth.user}:${this.auth.pass}`).toString("base64")}`;
			}
		}

		return options;
	}

	/**
	 * Wertet den Retry-After-Header aus
	 * @param {string} retryAfter - Der Wert des Retry-After-Headers
	 * @returns {number|null} Zu wartende Millisekunden oder null, wenn die Auswertung fehlschlug
	 */
	#parseRetryAfter (retryAfter) {
		// Als Sekunden auswerten versuchen
		const seconds = Number(retryAfter);
		if (!Number.isNaN(seconds) && seconds >= 0) {
			return seconds * 1000;
		}

		// Als HTTP-Datum auswerten versuchen
		const retryDate = Date.parse(retryAfter);
		if (!Number.isNaN(retryDate)) {
			return Math.max(0, retryDate - Date.now());
		}

		return null;
	}

	/**
	 * Ermittelt die URL für die aktuelle Anfrage.
	 * Verwendet urlFactory, wenn konfiguriert, sonst die statische URL.
	 * @returns {string} Für die Anfrage zu verwendende URL.
	 */
	#resolveUrl () {
		return this.urlFactory ? this.urlFactory() : this.url;
	}

	/**
	 * Gibt eine gekürzte Version der URL für Logmeldungen zurück.
	 * @param {string} url - Ermittelte URL der Anfrage
	 * @returns {string} Gekürzte URL
	 */
	#shortenUrl (url) {
		if (!url) return "(unknown URL)";

		try {
			const urlObj = new URL(url);
			return `${urlObj.origin}${urlObj.pathname}${urlObj.search.length > 50 ? "?..." : urlObj.search}`;
		} catch {
			return url;
		}
	}

	/**
	 * Ermittelt die Wiederholungsverzögerung für eine nicht erfolgreiche Antwort
	 * @param {Response} response - Das fetch-Response-Objekt
	 * @param {string} url - Ermittelte URL der Anfrage
	 * @returns {{delay: number, errorInfo: object}} Berechnete Wiederholungsverzögerung und Fehlerinformationen
	 */
	#getDelayForResponse (response, url) {
		const { status } = response;
		let delay = this.reloadInterval;
		let message;
		let errorType = "UNKNOWN_ERROR";

		if (status === 401 || status === 403) {
			delay = Math.max(this.reloadInterval * 5, THIRTY_MINUTES);

			if (status === 401) {
				errorType = "AUTH_FAILURE";
				message = "Authentication failed (401). Check the resource's authentication requirements.";
			} else {
				errorType = "ACCESS_DENIED";
				const isBrowserChallenge = response.headers.get("cf-mitigated") === "challenge";
				message = isBrowserChallenge
					? "Access denied (403). The server requires browser verification that cannot be completed by a server-side request."
					: "Access denied (403). The server may require authentication or block automated requests.";
			}

			message += ` Waiting ${Math.round(delay / 60000)} minutes before retry.`;
			Log.error(`${this.logContext}${this.#shortenUrl(url)} - ${message}`);
		} else if (status === 429) {
			errorType = "RATE_LIMITED";
			const retryAfter = response.headers.get("retry-after");
			const parsed = retryAfter ? this.#parseRetryAfter(retryAfter) : null;
			delay = parsed !== null ? Math.max(parsed, this.reloadInterval) : Math.max(this.reloadInterval * 2, FIFTEEN_MINUTES);
			message = `Rate limited (429). Retrying in ${Math.round(delay / 60000)} minutes.`;
			Log.warn(`${this.logContext}${this.#shortenUrl(url)} - ${message}`);
		} else if (status >= 500) {
			errorType = "SERVER_ERROR";
			this.serverErrorCount = Math.min(this.serverErrorCount + 1, this.maxRetries);
			if (this.serverErrorCount >= this.maxRetries) {
				delay = this.reloadInterval;
				message = `Server error (${status}). Max retries reached, retrying at configured interval (${Math.round(delay / 1000)}s).`;
			} else {
				delay = HTTPFetcher.calculateBackoffDelay(this.serverErrorCount, {
					maxDelay: this.reloadInterval
				});
				message = `Server error (${status}). Retry #${this.serverErrorCount} in ${Math.round(delay / 1000)}s.`;
			}
			Log.error(`${this.logContext}${this.#shortenUrl(url)} - ${message}`);
		} else if (status >= 400) {
			errorType = "CLIENT_ERROR";
			delay = Math.max(this.reloadInterval * 2, FIFTEEN_MINUTES);
			message = `Client error (${status}). Retrying in ${Math.round(delay / 60000)} minutes.`;
			Log.error(`${this.logContext}${this.#shortenUrl(url)} - ${message}`);
		} else {
			message = `Unexpected HTTP status ${status}.`;
			Log.error(`${this.logContext}${this.#shortenUrl(url)} - ${message}`);
		}

		return {
			delay,
			errorInfo: this.#createErrorInfo(message, status, errorType, delay, null, url)
		};
	}

	/**
	 * Erzeugt ein standardisiertes Fehlerinfo-Objekt
	 * @param {string} message - Fehlermeldung
	 * @param {number|null} status - HTTP-Statuscode oder null bei Netzwerkfehlern
	 * @param {string} errorType - Fehlertyp: AUTH_FAILURE, ACCESS_DENIED, RATE_LIMITED, SERVER_ERROR, CLIENT_ERROR, NETWORK_ERROR
	 * @param {number} retryAfter - Verzögerung bis zur nächsten Wiederholung in ms
	 * @param {Error} [originalError] - Der ursprüngliche Fehler, falls vorhanden
	 * @param {string} [url] - Ermittelte URL der Anfrage
	 * @returns {object} Fehlerinfo-Objekt mit translationKey zur direkten Verwendung
	 */
	#createErrorInfo (message, status, errorType, retryAfter, originalError = null, url = this.url) {
		return {
			message,
			status,
			errorType,
			translationKey: ERROR_TYPE_TO_TRANSLATION[errorType] || "MODULE_ERROR_UNSPECIFIED",
			retryAfter,
			retryCount: errorType === "NETWORK_ERROR" ? this.networkErrorCount : this.serverErrorCount,
			url,
			originalError
		};
	}

	/**
	 * Führt den HTTP-Abruf aus und löst passende Ereignisse aus
	 * @fires HTTPFetcher#response
	 * @fires HTTPFetcher#error
	 */
	async fetch () {
		this.clearTimer();

		let nextDelay = this.reloadInterval;
		let requestUrl = null;
		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), this.timeout);

		try {
			const requestOptions = this.getRequestOptions();
			// undici.fetch verwenden, wenn ein eigener Dispatcher vorhanden ist (z. B. selfSignedCert),
			// weil Nodes globales fetch und npm-undici@8-Agents inkompatibel sind.
			// Für normale Anfragen globalThis.fetch verwenden, damit MSW und andere Interceptoren funktionieren.
			const fetchFn = requestOptions.dispatcher ? undiciFetch : globalThis.fetch;
			requestUrl = this.#resolveUrl();

			const response = await fetchFn(requestUrl, {
				...requestOptions,
				signal: controller.signal
			});

			const isSuccessfulResponse = response.ok || response.status === 304;

			if (isSuccessfulResponse) {
				// Fehlerzähler bei Erfolg zurücksetzen
				this.serverErrorCount = 0;
				this.networkErrorCount = 0;

				/**
				 * Antwort-Ereignis - wird ausgelöst, wenn der Abruf erfolgreich ist (einschliesslich 304)
				 * @event HTTPFetcher#response
				 * @type {Response}
				 * @param {string} requestUrl - Die tatsächlich angefragte URL (ermittelt aus urlFactory/url)
				 */
				this.emit("response", response, requestUrl);
			} else {
				const { delay, errorInfo } = this.#getDelayForResponse(response, requestUrl);
				nextDelay = delay;
				this.emit("error", errorInfo);
			}
		} catch (error) {
			const isTimeout = error.name === "AbortError";
			const message = isTimeout ? `Request timeout after ${this.timeout}ms` : `Network error: ${error.message}`;

			this.networkErrorCount = Math.min(this.networkErrorCount + 1, this.maxRetries);
			const exhausted = this.networkErrorCount >= this.maxRetries;

			if (exhausted) {
				nextDelay = this.reloadInterval;
				Log.error(`${this.logContext}${this.#shortenUrl(requestUrl)} - ${message} Max retries reached, retrying at configured interval (${Math.round(nextDelay / 1000)}s).`);
			} else {
				nextDelay = HTTPFetcher.calculateBackoffDelay(this.networkErrorCount, {
					maxDelay: this.reloadInterval
				});
				const retryMsg = `${this.logContext}${this.#shortenUrl(requestUrl)} - ${message} Retry #${this.networkErrorCount} in ${Math.round(nextDelay / 1000)}s.`;
				if (this.networkErrorCount <= 2) {
					Log.warn(retryMsg);
				} else {
					Log.error(retryMsg);
				}
			}

			const errorInfo = this.#createErrorInfo(
				message,
				null,
				"NETWORK_ERROR",
				nextDelay,
				error,
				requestUrl
			);
			this.emit("error", errorInfo);
		} finally {
			clearTimeout(timeoutId);
		}

		this.scheduleNextFetch(nextDelay);
	}
}

module.exports = HTTPFetcher;
