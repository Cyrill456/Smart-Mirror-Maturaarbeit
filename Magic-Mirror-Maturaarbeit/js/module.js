import "../node_modules/nunjucks/browser/nunjucks.min.js";
import { loadFileForModule } from "./loader.js";
import { MMSocket } from "./socketclient.js";
import { Translator } from "./translator.js";

/*
 * Modul-Vorlage.
 * @typedef {Object} Module
 */
export class Module {

	/**
	 * Initialisiert den veränderlichen Zustand pro Instanz.
	 */
	constructor () {
		// Timer-Referenz für Callbacks der Ein-/Ausblendanimation.
		this.showHideTimer = null;

		/*
		 * Array zum Speichern von lockStrings. Diese Zeichenketten sperren
		 * die Sichtbarkeit beim Aus- und Einblenden des Moduls.
		 */
		this.lockStrings = [];

		/*
		 * Speicher der nunjucks-Umgebung.
		 * Darauf sollte nicht direkt zugegriffen werden.
		 * Zum Holen die Methode nunjucksEnvironment() verwenden.
		 */
		this._nunjucksEnvironment = null;
	}

	/**
	 *********************************************************
	 * Alle Methoden (und Eigenschaften) darunter können überschrieben werden. *
	 *********************************************************
	 */

	/**
	 * Wird aufgerufen, wenn das Modul instanziiert wird.
	 */
	init () {
	}

	/**
	 * Wird aufgerufen, wenn das Modul gestartet wird.
	 */
	start () {
		Log.info(`Starting module: ${this.name}`);
	}

	/**
	 * Gibt eine Liste der Skripte zurück, die das Modul laden muss.
	 * @returns {string[]} Ein Array mit Dateinamen.
	 */
	getScripts () {
		return [];
	}

	/**
	 * Gibt eine Liste der Stylesheets zurück, die das Modul laden muss.
	 * @returns {string[]} Ein Array mit Dateinamen.
	 */
	getStyles () {
		return [];
	}

	/**
	 * Gibt eine Map der Übersetzungsdateien zurück, die das Modul laden muss.
	 *
	 * return Map<String, String> -
	 * @returns {Map} Eine Map mit Sprachschlüsseln und Dateinamen.
	 */
	getTranslations () {
		return false;
	}

	/**
	 * Erzeugt das anzuzeigende DOM. Diese Methode wird vom MagicMirror²-Kern aufgerufen.
	 * Diese Methode kann überschrieben werden, wenn das Modul Informationen auf dem Spiegel anzeigen will.
	 * Alternativ kann die Methode getTemplate überschrieben werden.
	 * @returns {HTMLElement|Promise} Das DOM oder ein Promise mit dem anzuzeigenden DOM.
	 */
	getDom () {
		return new Promise((resolve) => {
			const div = document.createElement("div");
			const template = this.getTemplate();
			const templateData = this.getTemplateData();

			// Prüfen, ob eine Vorlagenzeichenkette oder eine Datei gerendert werden muss.
			if ((/^.*((\.html)|(\.njk))$/).test(template)) {
				// die Vorlage ist ein Dateiname
				this.nunjucksEnvironment().render(template, templateData, (err, res) => {
					if (err) {
						Log.error(err);
					}

					div.innerHTML = res;

					resolve(div);
				});
			} else {
				// die Vorlage ist eine Vorlagenzeichenkette.
				div.innerHTML = this.nunjucksEnvironment().renderString(template, templateData);

				resolve(div);
			}
		});
	}

	/**
	 * Erzeugt die anzuzeigende Kopfzeile, wenn der Benutzer eine Kopfzeile für dieses Modul konfiguriert hat.
	 * Diese Methode wird vom MagicMirror²-Kern aufgerufen, aber nur wenn der Benutzer eine Standard-Kopfzeile für das Modul konfiguriert hat.
	 * Diese Methode muss überschrieben werden, wenn das Modul geänderte Kopfzeilen auf dem Spiegel anzeigen will.
	 * @returns {string} Die über dem Inhalt anzuzeigende Kopfzeile.
	 */
	getHeader () {
		return this.data.header;
	}

	/**
	 * Gibt die Vorlage des Moduls zurück, die von der Standardimplementierung von getDom verwendet wird.
	 * Diese Methode muss überschrieben werden, wenn das Modul eine Vorlage verwenden will.
	 * Sie kann entweder eine Vorlagenzeichenkette oder einen Vorlagendateinamen zurückgeben.
	 * Wenn die Zeichenkette mit '.html' endet, gilt sie als Datei im Modulordner.
	 * @returns {string} Die Vorlagenzeichenkette oder der Dateiname.
	 */
	getTemplate () {
		return `<div class="normal">${this.name}</div><div class="small dimmed">${this.identifier}</div>`;
	}

	/**
	 * Gibt die in der Vorlage zu verwendenden Daten zurück.
	 * Diese Methode muss überschrieben werden, wenn das Modul eigene Daten verwenden will.
	 * @returns {object} Die Daten für die Vorlage
	 */
	getTemplateData () {
		return {};
	}

	/**
	 * Wird vom MagicMirror²-Kern aufgerufen, wenn eine Benachrichtigung eintrifft.
	 * @param {string} notification Die Kennung der Benachrichtigung.
	 * @param {object} payload Die Nutzdaten der Benachrichtigung.
	 * @param {Module} sender Das Modul, das die Benachrichtigung gesendet hat.
	 */
	notificationReceived (notification, payload, sender) {
		if (sender) {
			Log.debug(`${this.name} received a module notification: ${notification} from sender: ${sender.name}`);
		} else {
			Log.debug(`${this.name} received a system notification: ${notification}`);
		}
	}

	/**
	 * Gibt die nunjucks-Umgebung für das aktuelle Modul zurück.
	 * Die Umgebung wird in der Instanzvariable _nunjucksEnvironment geprüft.
	 * @returns {object} Die Nunjucks-Umgebung
	 */
	nunjucksEnvironment () {
		if (this._nunjucksEnvironment !== null) {
			return this._nunjucksEnvironment;
		}

		const nunjucksEngine = globalThis.nunjucks;

		this._nunjucksEnvironment = new nunjucksEngine.Environment(new nunjucksEngine.WebLoader(this.file(""), { async: true }), {
			trimBlocks: true,
			lstripBlocks: true
		});

		this._nunjucksEnvironment.addFilter("translate", (str, variables) => {
			return nunjucksEngine.runtime.markSafe(this.translate(str, variables));
		});

		return this._nunjucksEnvironment;
	}

	/**
	 * Wird aufgerufen, wenn eine Socket-Benachrichtigung eintrifft.
	 * @param {string} notification Die Kennung der Benachrichtigung.
	 * @param {object} payload Die Nutzdaten der Benachrichtigung.
	 */
	socketNotificationReceived (notification, payload) {
		Log.log(`${this.name} received a socket notification: ${notification} - Payload: ${payload}`);
	}

	/**
	 * Wird aufgerufen, wenn das Modul ausgeblendet wird.
	 */
	suspend () {
		Log.log(`${this.name} is suspended.`);
	}

	/**
	 * Wird aufgerufen, wenn das Modul eingeblendet wird.
	 */
	resume () {
		Log.log(`${this.name} is resumed.`);
	}

	/**
	 ***********************************************
	 * Die Methoden darunter sollten nicht überschrieben werden. *
	 ***********************************************
	 */

	/**
	 * Die Moduldaten setzen.
	 * @param {object} data Die Moduldaten
	 */
	setData (data) {
		this.data = data;
		this.name = data.name;
		this.identifier = data.identifier;
		this.hidden = false;
		this.hasAnimateIn = false;
		this.hasAnimateOut = false;

		this.setConfig(data.config, data.configDeepMerge);
	}

	/**
	 * Die Modulkonfiguration setzen und mit den Modulstandards zusammenführen.
	 * @param {object} config Die zusammengeführte Modulkonfiguration.
	 * @param {boolean} deep Modulkonfiguration tief zusammenführen.
	 */
	setConfig (config, deep) {
		this.config = deep ? configMerge({}, this.defaults, config) : Object.assign({}, this.defaults, config);
	}

	/**
	 * Gibt ein Socket-Objekt zurück. Falls es nicht existiert, wird es erzeugt.
	 * Registriert ausserdem den Benachrichtigungs-Callback.
	 * @returns {MMSocket} ein Socket-Objekt
	 */
	socket () {
		if (typeof this._socket === "undefined") {
			this._socket = new MMSocket(this.name);
		}

		this._socket.setNotificationCallback((notification, payload) => {
			this.socketNotificationReceived(notification, payload);
		});

		return this._socket;
	}

	/**
	 * Den Pfad zu einer Moduldatei holen.
	 * @param {string} file Dateiname
	 * @returns {string} der Dateipfad
	 */
	file (file) {
		return `${this.data.path}/${file}`.replace("//", "/");
	}

	/**
	 * Alle benötigten Stylesheets laden, indem das MM-Objekt die Dateien lädt.
	 * @returns {Promise<void>}
	 */
	loadStyles () {
		return this.loadDependencies("getStyles");
	}

	/**
	 * Alle benötigten Skripte laden, indem das MM-Objekt die Dateien lädt.
	 * @returns {Promise<void>}
	 */
	loadScripts () {
		return this.loadDependencies("getScripts");
	}

	/**
	 * Hilfsmethode zum Laden aller Abhängigkeiten.
	 * @param {string} funcName Funktionsname, der zum Holen von Skripten oder Stilen aufgerufen wird.
	 * @returns {Promise<void>}
	 */
	async loadDependencies (funcName) {
		let dependencies = this[funcName]();

		const loadNextDependency = async () => {
			if (dependencies.length > 0) {
				const nextDependency = dependencies[0];
				await loadFileForModule(nextDependency, this);
				dependencies = dependencies.slice(1);
				await loadNextDependency();
			} else {
				return Promise.resolve();
			}
		};

		await loadNextDependency();
	}

	/**
	 * Alle Übersetzungen laden.
	 * @returns {Promise<void>}
	 */
	async loadTranslations () {
		const translations = this.getTranslations() || {};
		const language = globalThis.config.language.toLowerCase();

		const languages = Object.keys(translations);
		const fallbackLanguage = languages[0];

		if (languages.length === 0) {
			return;
		}

		const translationFile = translations[language];
		const translationsFallbackFile = translations[fallbackLanguage];

		if (!translationFile) {
			return Translator.load(this, translationsFallbackFile, true);
		}

		await Translator.load(this, translationFile, false);

		if (translationFile !== translationsFallbackFile) {
			return Translator.load(this, translationsFallbackFile, true);
		}
	}

	/**
	 * Die Übersetzung für einen Schlüssel mit optionalen Variablen und Standardwert anfordern.
	 * @param {string} key Der Schlüssel der zu übersetzenden Zeichenkette
	 * @param {string|object} [defaultValueOrVariables] Der Standardwert oder Variablen für die Übersetzung.
	 * @param {string} [defaultValue] Der Standardwert mit Variablen.
	 * @returns {string} der übersetzte Schlüssel
	 */
	translate (key, defaultValueOrVariables, defaultValue) {
		if (typeof defaultValueOrVariables === "object") {
			return Translator.translate(this, key, defaultValueOrVariables) || defaultValue || "";
		}
		return Translator.translate(this, key) || defaultValueOrVariables || "";
	}

	/**
	 * Eine (animierte) Aktualisierung des Moduls anfordern.
	 * @param {number|object} [updateOptions] Die Geschwindigkeit der Animation oder ein Objekt mit updateOptions (speed/animates)
	 */
	updateDom (updateOptions) {
		MM.updateDom(this, updateOptions);
	}

	/**
	 * Eine Benachrichtigung an alle Module senden.
	 * @param {string} notification Die Kennung der Benachrichtigung.
	 * @param {object} payload Die Nutzdaten der Benachrichtigung.
	 */
	sendNotification (notification, payload) {
		MM.sendNotification(notification, payload, this);
	}

	/**
	 * Eine Socket-Benachrichtigung an den Node-Helper senden.
	 * @param {string} notification Die Kennung der Benachrichtigung.
	 * @param {object} payload Die Nutzdaten der Benachrichtigung.
	 */
	sendSocketNotification (notification, payload) {
		this.socket().sendNotification(notification, payload);
	}

	/**
	 * Dieses Modul ausblenden.
	 * @param {number} speed Die Geschwindigkeit der Ausblendanimation.
	 * @param {() => void} callback Wird aufgerufen, wenn die Animation fertig ist.
	 * @param {object} [options] Optionale Einstellungen für die Ausblendmethode.
	 */
	hide (speed, callback, options = {}) {
		let usedCallback = callback || (() => {});
		let usedOptions = options;

		if (typeof callback === "object") {
			Log.error("Parameter mismatch in module.hide: callback is not an optional parameter!");
			usedOptions = callback;
			usedCallback = () => {};
		}

		MM.hideModule(
			this,
			speed,
			() => {
				this.suspend();
				usedCallback();
			},
			usedOptions
		);
	}

	/**
	 * Dieses Modul einblenden.
	 * @param {number} speed Die Geschwindigkeit der Einblendanimation.
	 * @param {() => void} callback Wird aufgerufen, wenn die Animation fertig ist.
	 * @param {object} [options] Optionale Einstellungen für die Einblendmethode.
	 */
	show (speed, callback, options) {
		let usedCallback = callback || (() => {});
		let usedOptions = options;

		if (typeof callback === "object") {
			Log.error("Parameter mismatch in module.show: callback is not an optional parameter!");
			usedOptions = callback;
			usedCallback = () => {};
		}

		MM.showModule(
			this,
			speed,
			() => {
				this.resume();
				usedCallback();
			},
			usedOptions
		);
	}
}

globalThis.Module = Module;

/**
 * Modulstandards tief mit der Benutzerkonfiguration zusammenführen.
 * Wird von Module.setConfig verwendet, wenn configDeepMerge aktiv ist.
 * Verschachtelte einfache Objekte werden rekursiv zusammengeführt.
 * Alle anderen Werte (Zeichenketten, Zahlen, Arrays, …) werden überschrieben.
 * Quellen werden von links nach rechts angewendet; spätere Werte gewinnen.
 * @param {object} target Das Objekt, in das zusammengeführt wird (verändert und zurückgegeben).
 * @param {...object} sources Objekte, deren Eigenschaften in target zusammengeführt werden.
 * @returns {object} Das zusammengeführte Zielobjekt.
 */
const configMerge = (target, ...sources) => {
	const isPlainObject = (value) => value?.constructor === Object;

	for (const source of sources) {
		for (const [key, sourceValue] of Object.entries(source ?? {})) {
			const targetValue = target[key];
			const canDeepMerge = isPlainObject(targetValue) && isPlainObject(sourceValue);

			// In ein neues Objekt rekursiv gehen, damit die gemeinsamen Standards unberührt bleiben; sonst überschreiben.
			target[key] = canDeepMerge
				? configMerge({}, targetValue, sourceValue)
				: sourceValue;
		}
	}

	return target;
};

Module.definitions = {};

Module.create = function (name) {
	// Sicherstellen, dass die Moduldefinition verfügbar ist.
	if (!Module.definitions[name]) {
		return;
	}

	const moduleDefinition = Module.definitions[name];
	const clonedDefinition = cloneObject(moduleDefinition);
	const className = typeof name === "string" && name.trim() ? name : "AnonymousModule";

	// Hinweis: Die Definition wird geklont. Sonst werden die Objekte geteilt, was Probleme verursacht.
	const SubClass = {
		[className]: class extends Module {
			constructor () {
				super();
				Object.assign(this, clonedDefinition);
				if (typeof this.init === "function") {
					this.init();
				}
			}
		}
	}[className];

	return new SubClass();
};

Module.register = function (name, moduleDefinition) {
	if (moduleDefinition.requiresVersion) {
		Log.log(`Check MagicMirror² version for module '${name}' - Minimum version:  ${moduleDefinition.requiresVersion} - Current version: ${window.mmVersion}`);
		if (cmpVersions(window.mmVersion, moduleDefinition.requiresVersion) >= 0) {
			Log.log("Version is ok!");
		} else {
			Log.warn(`Version is incorrect. Skip module: '${name}'`);
			return;
		}
	}
	Log.log(`Module registered: ${name}`);
	Module.definitions[name] = moduleDefinition;
};

/**
 * Vergleicht zwei semantische Versionsnummern und gibt die Differenz zurück.
 * @param {string} a Versionsnummer a.
 * @param {string} b Versionsnummer b.
 * @returns {number} Eine positive Zahl, wenn a grösser als b ist, eine negative
 * Zahl, wenn a kleiner ist, und 0, wenn sie gleich sind
 */
export const cmpVersions = (a, b) => {
	const regExStrip0 = /(\.0+)+$/;
	const segmentsA = a.replace(regExStrip0, "").split(".");
	const segmentsB = b.replace(regExStrip0, "").split(".");
	const l = Math.min(segmentsA.length, segmentsB.length);

	for (let i = 0; i < l; i++) {
		const diff = parseInt(segmentsA[i], 10) - parseInt(segmentsB[i], 10);
		if (diff) {
			return diff;
		}
	}
	return segmentsA.length - segmentsB.length;
};

/**
 * Die Klonmethode für die spätere Verwendung definieren. Hilfsmethode.
 * @param {object} obj Zu klonendes Objekt
 * @returns {object} das geklonte Objekt
 */
export const cloneObject = (obj) => {
	if (obj === null || typeof obj !== "object") {
		return obj;
	}

	if (Array.isArray(obj)) {
		return obj.map((item) => cloneObject(item));
	}

	const tag = Object.prototype.toString.call(obj);

	if (tag === "[object RegExp]") {
		return new RegExp(obj);
	}

	if (tag === "[object Date]") {
		return new Date(obj.getTime());
	}

	const proto = Object.getPrototypeOf(obj);
	const isPlainObject = proto === null || Object.getPrototypeOf(proto) === null;

	// Klassenkonstruktoren nicht ohne "new" aufrufen. Unbekannte Objekte per Referenz behalten.
	if (!isPlainObject) {
		return obj;
	}

	const temp = {};
	for (const key of Object.keys(obj)) {
		temp[key] = cloneObject(obj[key]);
	}

	return temp;
};
