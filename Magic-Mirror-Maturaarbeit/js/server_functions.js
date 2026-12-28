const dns = require("node:dns");
const fs = require("node:fs");
const path = require("node:path");
const ipaddr = require("ipaddr.js");
const undici = require("undici");
const Log = require("logger");

const startUp = new Date();

/**
 * Holt die Startzeit.
 * @param {Request} req - die Anfrage
 * @param {Response} res - das Ergebnis
 */
const getStartup = (req, res) => {
	res.send(startUp);
};

/**
 * Ersetzt `**SECRET_ABC**`-Platzhalter durch den Wert von `process.env.SECRET_ABC`.
 *
 * Wenn `allowedSecrets` angegeben ist, werden nur diese Geheimnisnamen wiederhergestellt und jeder
 * andere Platzhalter bleibt unverändert. Ohne Angabe werden alle Geheimnisse wiederhergestellt
 * (verwendet vom CORS-Proxy, der nur auf der vertrauenswürdigen Serverseite läuft).
 * @param {string} input - Zeichenkette, die `**SECRET_***`-Platzhalter enthalten kann.
 * @param {Set<string>} [allowedSecrets] - Geheimnisnamen, die wiederhergestellt werden dürfen.
 * @returns {string} Die Eingabe mit ersetzten erlaubten Platzhaltern.
 */
const replaceSecretPlaceholder = (input, allowedSecrets) => {
	if (global.config.cors === "allowAll") {
		if (input.includes("**SECRET_")) {
			Log.error("Replacing secrets doesn't work with CORS `allowAll`, you need to set `cors` to `disabled` or `allowWhitelist` in `config.js`");
		}
		return input;
	}
	return input.replaceAll(/\*\*(SECRET_[^*]+)\*\*/g, (placeholder, secretName) => {
		// Das Ersetzen von Geheimnissen blockieren, die nicht ausdrücklich erlaubt sind.
		if (allowedSecrets && !allowedSecrets.has(secretName)) {
			return placeholder;
		}

		// Den echten Wert aus der Umgebung laden. Bei Fehlen auf den Platzhalter zurückfallen.
		return process.env[secretName] || placeholder;
	});
};

/**
 * Eine Methode, die HTTP-GET-Methoden ins Internet weiterleitet, um CORS-Fehler zu vermeiden.
 *
 * Beispiel-Eingabe-URL: /cors?sendheaders=header1:value1,header2:value2&expectedheaders=header1,header2&url=http://www.test.com/path?param1=value1
 *
 * Nur der url-Parameter der Eingabe-URL ist erforderlich. Er muss der letzte Parameter sein.
 * @param {Request} req - die Anfrage
 * @param {Response} res - das Ergebnis
 * @returns {Promise<void>} Ein Promise, das aufgelöst wird, wenn die Antwort gesendet wurde
 */
const cors = async (req, res) => {
	if (global.config.cors === "disabled") {
		Log.error("CORS is disabled, you need to enable it in `config.js` by setting `cors` to `allowAll` or `allowWhitelist`");
		return res.status(403).json({ error: "CORS proxy is disabled" });
	}
	let url;
	try {
		const urlRegEx = "url=(.+?)$";

		const match = new RegExp(urlRegEx, "g").exec(req.url);
		if (!match) {
			url = `invalid url: ${req.url}`;
			Log.error(url);
			return res.status(400).send(url);
		} else {
			url = match[1];
			if (typeof global.config !== "undefined") url = replaceSecretPlaceholder(url);

			// Protokoll vor dem Verbindungsversuch prüfen (andere als http/https sind nie erlaubt)
			let parsed;
			try {
				parsed = new URL(url);
			} catch {
				Log.warn(`SSRF blocked (invalid URL): ${url}`);
				return res.status(403).json({ error: "Forbidden: private or reserved addresses are not allowed" });
			}
			if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
				Log.warn(`SSRF blocked (protocol): ${url}`);
				return res.status(403).json({ error: "Forbidden: private or reserved addresses are not allowed" });
			}

			// localhost anhand des Hostnamens blockieren, noch bevor der Dispatcher erzeugt wird (kein DNS nötig).
			if (parsed.hostname.toLowerCase() === "localhost") {
				Log.warn(`SSRF blocked (localhost): ${url}`);
				return res.status(403).json({ error: "Forbidden: private or reserved addresses are not allowed" });
			}

			// Whitelist-Prüfung: wenn aktiv, nur ausdrücklich aufgeführte Domains erlauben
			if (global.config.cors === "allowWhitelist" && !global.config.corsDomainWhitelist.includes(parsed.hostname.toLowerCase())) {
				Log.warn(`CORS blocked (not in whitelist): ${url}`);
				return res.status(403).json({ error: "Forbidden: domain not in corsDomainWhitelist" });
			}

			const headersToSend = getHeadersToSend(req.url);
			const expectedReceivedHeaders = geExpectedReceivedHeaders(req.url);
			Log.log(`cors url: ${url}`);

			// DNS einmal auflösen und die IP prüfen. Die geprüfte IP wird danach
			// für die eigentliche Verbindung festgehalten, damit fetch() nicht erneut zu einer anderen
			// Adresse auflösen kann. Das verhindert DNS-Rebinding- / TOCTOU-Angriffe (GHSA-xhvw-r95j-xm4v).
			const { address, family } = await dns.promises.lookup(parsed.hostname);
			if (ipaddr.process(address).range() !== "unicast") {
				Log.warn(`SSRF blocked: ${url}`);
				return res.status(403).json({ error: "Forbidden: private or reserved addresses are not allowed" });
			}

			// Die geprüfte IP festhalten — fetch() verwendet sie erneut statt einer eigenen DNS-Abfrage
			const dispatcher = new undici.Agent({
				connect: {
					lookup: (_h, _o, cb) => {
						const addresses = [{ address: address, family: family }];
						process.nextTick(() => cb(null, addresses));
					}
				}
			});

			const response = await undici.fetch(url, { dispatcher, headers: headersToSend });
			if (response.ok) {
				for (const header of expectedReceivedHeaders) {
					const headerValue = response.headers.get(header);
					if (header) res.set(header, headerValue);
				}
				const arrayBuffer = await response.arrayBuffer();
				res.send(Buffer.from(arrayBuffer));
			} else {
				throw new Error(`Response status: ${response.status}`);
			}
		}
	} catch (error) {
		if (process.env.mmTestMode !== "true") {
			Log.error(`Error in CORS request: ${error}`);
		}
		res.status(500).json({ error: error.message });
	}
};

/**
 * Holt Header und Werte, die an die Webanfrage angehängt werden.
 * @param {string} url - Die URL mit den zu sendenden Headern und Werten.
 * @returns {object} Ein Objekt mit Name und Wert der Header.
 */
const getHeadersToSend = (url) => {
	const headersToSend = { "User-Agent": getUserAgent() };
	const headersToSendMatch = new RegExp("sendheaders=(.+?)(&|$)", "g").exec(url);
	if (headersToSendMatch) {
		const headers = headersToSendMatch[1].split(",");
		for (const header of headers) {
			const keyValue = header.split(":");
			if (keyValue.length !== 2) {
				throw new Error(`Invalid format for header ${header}`);
			}
			headersToSend[keyValue[0]] = decodeURIComponent(keyValue[1]);
		}
	}
	return headersToSend;
};

/**
 * Holt die von der Antwort erwarteten Header.
 * @param {string} url - Die URL mit den von der Antwort erwarteten Headern.
 * @returns {string[]} headers - Die Namen der erwarteten Header.
 */
const geExpectedReceivedHeaders = (url) => {
	const expectedReceivedHeaders = ["Content-Type"];
	const expectedReceivedHeadersMatch = new RegExp("expectedheaders=(.+?)(&|$)", "g").exec(url);
	if (expectedReceivedHeadersMatch) {
		const headers = expectedReceivedHeadersMatch[1].split(",");
		for (const header of headers) {
			expectedReceivedHeaders.push(header);
		}
	}
	return expectedReceivedHeaders;
};

/**
 * Holt das HTML zur Anzeige des Magic Mirror.
 * @param {Request} req - die Anfrage
 * @param {Response} res - das Ergebnis
 */
const getHtml = (req, res) => {
	let html = fs.readFileSync(path.resolve(`${global.root_path}/index.html`), { encoding: "utf8" });
	html = html.replace("#VERSION#", global.version);
	html = html.replace("#TESTMODE#", global.mmTestMode);

	res.send(html);
};

/**
 * Holt die MagicMirror-Version.
 * @param {Request} req - die Anfrage
 * @param {Response} res - das Ergebnis
 */
const getVersion = (req, res) => {
	res.send(global.version);
};

/**
 * Holt den bevorzugten `User-Agent`
 * @returns {string} zu verwendender `User-Agent`
 */
const getUserAgent = () => {
	const defaultUserAgent = `Mozilla/5.0 (Node.js ${Number(process.version.match(/^v(\d+\.\d+)/)[1])}) MagicMirror/${global.version}`;

	if (typeof global.config === "undefined") {
		return defaultUserAgent;
	}

	switch (typeof global.config.userAgent) {
		case "function":
			return global.config.userAgent();
		case "string":
			return global.config.userAgent;
		default:
			return defaultUserAgent;
	}
};

/**
 * Holt Umgebungsvariablen, die im Browser benötigt werden.
 * @returns {object} Umgebungsvariablen Schlüssel: Werte
 */
const getEnvVarsAsObj = () => {
	const obj = { modulesDir: `${global.config.foreignModulesDir}`, defaultModulesDir: `${global.config.defaultModulesDir}`, customCss: `${global.config.customCss}` };
	if (process.env.MM_MODULES_DIR) {
		obj.modulesDir = process.env.MM_MODULES_DIR.replace(`${global.root_path}/`, "");
	}
	if (process.env.MM_CUSTOMCSS_FILE) {
		obj.customCss = process.env.MM_CUSTOMCSS_FILE.replace(`${global.root_path}/`, "");
	}

	return obj;
};

/**
 * Holt Umgebungsvariablen, die im Browser benötigt werden.
 * @param {Request} req - die Anfrage
 * @param {Response} res - das Ergebnis
 */
const getEnvVars = (req, res) => {
	const obj = getEnvVarsAsObj();
	res.send(obj);
};

/**
 * Ermittelt den HTTP-Serverport. Die Umgebungsvariable `MM_PORT` hat
 * Vorrang vor dem konfigurierten Port; Fallback ist 8080.
 * @param {object} [config] die Konfiguration, aus der der Port gelesen wird (Standard: global.config)
 * @returns {number} der Port, auf dem der Server lauschen soll
 */
const getServerPort = (config = global.config) => {
	return Number(process.env.MM_PORT || config?.port || 8080);
};

/**
 * Den Konfigurationsdateipfad aus der Umgebung oder dem Standardort holen
 * @returns {string} Der absolute Konfigurationsdateipfad
 */
const getConfigFilePath = () => {
	// Sicherstellen, dass root_path gesetzt ist (für eigenständige Kontexte wie den Watcher)
	if (!global.root_path) {
		global.root_path = path.resolve(`${__dirname}/../`);
	}

	// Umgebungsvariable prüfen, wenn die Globale nicht gesetzt ist
	if (!global.configuration_file && process.env.MM_CONFIG_FILE) {
		global.configuration_file = process.env.MM_CONFIG_FILE;
	}

	return path.resolve(global.configuration_file || `${global.root_path}/config/config.js`);
};

module.exports = { cors, getHtml, getVersion, getStartup, getEnvVars, getEnvVarsAsObj, getUserAgent, getServerPort, getConfigFilePath, replaceSecretPlaceholder };
