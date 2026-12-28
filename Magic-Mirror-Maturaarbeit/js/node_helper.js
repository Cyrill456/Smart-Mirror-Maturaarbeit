const express = require("express");
const Log = require("logger");
const { replaceSecretPlaceholder } = require("#server_functions");

/**
 * Ermittelt, welche Geheimnisse ein Modul wiederherstellen darf. Ein Modul darf nur
 * die `**SECRET_***`-Platzhalter wiederherstellen, die in seiner eigenen Konfiguration vorkommen — das
 * genaue Gegenstück dazu, wie die Konfiguration geschwärzt wird, bevor sie an den Browser gesendet wird.
 * @param {string} moduleName - Name des Moduls.
 * @returns {Set<string>} Die Geheimnisnamen, die das Modul wiederherstellen darf.
 */
const getAllowedSecrets = (moduleName) => {
	const modules = global.configRedacted?.modules || [];
	const moduleConfigs = modules.filter((m) => m.module === moduleName);
	const allowed = new Set();
	// Die Konfiguration als Zeichenkette darstellen, um alle erwarteten **SECRET_***-Platzhalter leicht zu finden
	for (const [, secretName] of JSON.stringify(moduleConfigs).matchAll(/\*\*(SECRET_[^*]+)\*\*/g)) {
		allowed.add(secretName);
	}
	return allowed;
};

class NodeHelper {
	init () {
		Log.log("Initializing new module helper ...");
	}

	loaded () {
		Log.log(`Module helper loaded: ${this.name}`);
	}

	start () {
		Log.log(`Starting module helper: ${this.name}`);
	}

	/**
	 * Wird aufgerufen, wenn der MagicMirror²-Server ein `SIGINT` empfängt.
	 * Offene Verbindungen schliessen, Unterprozesse stoppen und
	 * das Modul geordnet beenden.
	 */
	stop () {
		Log.log(`Stopping module helper: ${this.name}`);
	}

	/**
	 * Diese Methode wird aufgerufen, wenn eine Socket-Benachrichtigung eintrifft.
	 * @param {string} notification Die Kennung der Benachrichtigung.
	 * @param {object} payload Die Nutzdaten der Benachrichtigung.
	 */
	socketNotificationReceived (notification, payload) {
		Log.log(`${this.name} received a socket notification: ${notification} - Payload: ${payload}`);
	}

	/**
	 * Den Modulnamen setzen.
	 * @param {string} name Modulname.
	 */
	setName (name) {
		this.name = name;
	}

	/**
	 * Den Modulpfad setzen.
	 * @param {string} path Modulpfad.
	 */
	setPath (path) {
		this.path = path;
	}

	/**
	 * Die Konfiguration dieses Moduls aus der serverseitigen Konfiguration zurückgeben.
	 * @returns {object} Die Server-Modulkonfiguration oder ein leeres Objekt.
	 */
	getServerModuleConfig () {
		const configuredModules = global.config?.modules ?? [];
		const currentModule = configuredModules.find((configuredModule) => configuredModule.module === this.name);
		const serverModuleConfig = currentModule?.config ?? {};

		return serverModuleConfig;
	}

	/*
	 * sendSocketNotification(notification, payload)
	 * Eine Socket-Benachrichtigung an den Node-Helper senden.
	 *
	 * Argument notification string - Die Kennung der Benachrichtigung.
	 * Argument payload mixed - Die Nutzdaten der Benachrichtigung.
	 */
	sendSocketNotification (notification, payload) {
		this.io.of(this.name).emit(notification, payload);
	}

	/*
	 * setExpressApp(app)
	 * Setzt das Express-App-Objekt für dieses Modul.
	 * Damit können Dateien vom erzeugten Webserver bereitgestellt werden.
	 *
	 * Argument app Express app - Das Express-App-Objekt.
	 */
	setExpressApp (app) {
		this.expressApp = app;

		app.use(`/${this.name}`, express.static(`${this.path}/public`));
	}

	/*
	 * setSocketIO(io)
	 * Setzt das Socket.IO-Objekt für dieses Modul.
	 * Bindet den Nachrichtenempfänger.
	 *
	 * Argument io Socket.io - Das Socket.IO-Objekt.
	 */
	setSocketIO (io) {
		this.io = io;

		Log.log(`Connecting socket for: ${this.name}`);

		io.of(this.name).on("connection", (socket) => {
			// Sammel-Handler registrieren.
			socket.onAny((notification, payload) => {
				if (payload && typeof payload === "object") {
					try {
						// Genau berechnen, welche Geheimnisse dieses Modul empfangen darf
						const allowedSecrets = getAllowedSecrets(this.name);
						// Nur diese sicheren, modulspezifischen Geheimnisse in den Nutzdaten ersetzen
						const payloadStr = replaceSecretPlaceholder(JSON.stringify(payload), allowedSecrets);
						this.socketNotificationReceived(notification, JSON.parse(payloadStr));
					} catch (e) {
						Log.error("Error substituting variables in payload: ", e);
						this.socketNotificationReceived(notification, payload);
					}
				} else {
					this.socketNotificationReceived(notification, payload);
				}
			});
		});
	}

	/**
	 * Den Status einer Fetch-Antwort prüfen.
	 * @param {Response} response Die Fetch-Antwort.
	 * @returns {Response} Die Fetch-Antwort, wenn sie in Ordnung ist.
	 */
	static checkFetchStatus (response) {
		// response.status >= 200 && response.status < 300
		if (response.ok) {
			return response;
		} else {
			throw Error(response.statusText);
		}
	}

	/**
	 * Den angegebenen Fehler betrachten und einen passenden Fehlertyp zurückgeben, der
	 * in eine ausführliche Fehlermeldung übersetzt werden kann
	 * @param {Error} error der Fehler beim Abrufen von etwas
	 * @returns {string} die Zeichenkette der ausführlichen Fehlermeldung in den Übersetzungen
	 */
	static checkFetchError (error) {
		let error_type = "MODULE_ERROR_UNSPECIFIED";
		if (error.code === "EAI_AGAIN") {
			error_type = "MODULE_ERROR_NO_CONNECTION";
		} else {
			const message = typeof error.message === "string" ? error.message.toLowerCase() : "";
			if (message.includes("unauthorized") || message.includes("http 401") || message.includes("http 403")) {
				error_type = "MODULE_ERROR_UNAUTHORIZED";
			}
		}
		return error_type;
	}

	/**
	 * Eine neue NodeHelper-Unterklasse mit der angegebenen Moduldefinition erzeugen.
	 * @param {object} moduleDefinition Methoden und Eigenschaften für den Helper.
	 * @returns {typeof NodeHelper} Eine neue Unterklasse von NodeHelper.
	 */
	static create (moduleDefinition) {
		return class extends NodeHelper {
			constructor () {
				super();
				Object.assign(this, moduleDefinition);
				this.init();
			}
		};
	}
}

module.exports = NodeHelper;
