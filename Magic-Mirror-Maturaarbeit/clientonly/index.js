"use strict";

const http = require("node:http");
const https = require("node:https");

/**
 * Kommandozeilenparameter holen
 * Geht davon aus, dass ein Kommandozeilenparameter mit `--key [value]` definiert ist
 *
 * Beispiel: `node clientonly --address localhost --port 8080 --use-tls`
 * @param {string} key auf der Kommandozeile zu suchender Schlüssel
 * @param {string} defaultValue Wert, wenn kein Schlüssel auf der Kommandozeile angegeben ist
 * @returns {string} der Wert des Parameters
 */
const getCommandLineParameter = (key, defaultValue = undefined) => {
	const index = process.argv.indexOf(`--${key}`);
	const value = index > -1 ? process.argv[index + 1] : undefined;
	return value !== undefined ? String(value) : defaultValue;
};

/**
 * Hilfsfunktion zum Holen von Serveradresse/Hostname von der Kommandozeile oder aus der Umgebung
 * @returns {object} Konfigurationsobjekt mit den Eigenschaften address, port und tls
 */
const getServerParameters = () => {
	const config = {};

	// Kommandozeilenargumente gegenüber Umgebungsvariablen bevorzugen
	config.address = getCommandLineParameter("address", process.env.ADDRESS);
	const portValue = getCommandLineParameter("port", process.env.PORT);
	config.port = portValue ? parseInt(portValue, 10) : undefined;

	// prüfen, ob das Flag "--use-tls" angegeben wurde
	config.tls = process.argv.includes("--use-tls");

	return config;
};

/**
 * Holt die Konfiguration von der angegebenen Server-URL
 * @param {string} url Ort, an dem der Server läuft.
 * @returns {Promise} die Konfiguration
 */
const getServerConfig = (url) => {
	// Neues ausstehendes Promise zurückgeben
	return new Promise((resolve, reject) => {
		// http- oder https-Modul wählen, je nach angeforderter URL
		const lib = url.startsWith("https") ? https : http;
		const request = lib.get(url, (response) => {
			let configData = "";

			// Eingehende Daten sammeln
			response.on("data", (chunk) => {
				configData += chunk;
			});
			// Promise am Ende des HTTP/HTTPS-Streams auflösen
			response.on("end", () => {
				try {
					resolve(JSON.parse(configData));
				} catch (parseError) {
					reject(new Error(`Failed to parse server response as JSON: ${parseError.message}`));
				}
			});
		});

		request.on("error", (error) => {
			reject(new Error(`Unable to read config from server (${url}) (${error.message})`));
		});
	});
};

/**
 * Bei Fehlern eine Meldung auf der Konsole ausgeben
 * @param {string} message auszugebende Fehlermeldung
 * @param {number} code Fehlercode für den Exit-Aufruf
 */
const fail = (message, code = 1) => {
	if (message !== undefined && typeof message === "string") {
		console.error(message);
	} else {
		console.error("Usage: 'node clientonly --address 192.168.1.10 --port 8080 [--use-tls]'");
	}
	process.exit(code);
};

/**
 * Startet den Client, indem er sich mit dem Server verbindet und die Electron-Anwendung startet
 * @param {object} config Serverkonfiguration
 * @param {string} prefix http- oder https-Präfix
 * @async
 */
const startClient = async (config, prefix) => {
	try {
		const serverUrl = `${prefix}${config.address}:${config.port}/config/`;
		console.log(`Client: Connecting to server at ${serverUrl}`);
		const configReturn = await getServerConfig(serverUrl);
		console.log("Client: Successfully retrieved config from server");

		// Umgebung auf DISPLAY oder WAYLAND_DISPLAY prüfen
		const elecParams = ["js/electron.js"];
		if (process.env.WAYLAND_DISPLAY) {
			console.log(`Client: Using WAYLAND_DISPLAY=${process.env.WAYLAND_DISPLAY}`);
			elecParams.push("--enable-features=UseOzonePlatform");
			elecParams.push("--ozone-platform=wayland");
		} else if (process.env.DISPLAY) {
			console.log(`Client: Using DISPLAY=${process.env.DISPLAY}`);
		} else {
			fail("Error: Requires environment variable WAYLAND_DISPLAY or DISPLAY, none is provided.");
		}

		// Die Serverkonfiguration über eine Umgebungsvariable weitergeben
		const env = { ...process.env };
		env.clientonly = true;
		const options = { env: env };
		configReturn.address = config.address;
		configReturn.port = config.port;
		configReturn.tls = config.tls;
		env.config = JSON.stringify(configReturn);

		// Electron-Anwendung starten
		const electron = require("electron");
		const child = require("node:child_process").spawn(electron, elecParams, options);

		// Alle Ausgaben des Kindprozesses an die aktuelle stdout weiterleiten
		child.stdout.on("data", (buf) => {
			process.stdout.write(`Client: ${buf}`);
		});

		// Alle Fehler des Kindprozesses an die aktuelle stderr weiterleiten
		child.stderr.on("data", (buf) => {
			process.stderr.write(`Client: ${buf}`);
		});

		child.on("error", (err) => {
			process.stderr.write(`Client: ${err}`);
		});

		child.on("close", (code) => {
			if (code !== 0) {
				fail(`There is something wrong. The clientonly process exited with code ${code}.`);
			}
		});
	} catch (reason) {
		fail(`Unable to connect to server: (${reason})`);
	}
};

// Hauptausführung
const config = getServerParameters();
const prefix = config.tls ? "https://" : "http://";

// Port prüfen
if (config.port !== undefined && (isNaN(config.port) || config.port < 1 || config.port > 65535)) {
	fail(`Invalid port number: ${config.port}. Port must be between 1 and 65535.`);
}

// Den Client nur starten, wenn ein nicht-lokaler Server angegeben wurde und Adresse/Port gesetzt sind
const LOCAL_ADDRESSES = ["localhost", "127.0.0.1", "::1", "::ffff:127.0.0.1"];
if (
	config.address
	&& config.port
	&& !LOCAL_ADDRESSES.includes(config.address)
) {
	startClient(config, prefix);
} else {
	fail();
}
