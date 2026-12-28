const fs = require("node:fs");
const { loadEnvFile } = require("node:process");

const modulePositions = []; // Liste kommt aus index.html
const regionRegEx = /"region ([^"]*)/i;
const indexFileName = "index.html";
const discoveredPositionsJSFilename = "js/positions.js";

const { styleText } = require("node:util");
const Log = require("logger");
const globals = require("globals");
const { Linter } = require("eslint");
const { getConfigFilePath } = require("#server_functions");

const linter = new Linter({ configType: "flat" });

class ConfigError extends Error {
	constructor (message) {
		super(message);
		this.name = "ConfigError";
	}
}

/**
 * Führt CommonJS-Quellcode aus einer Zeichenkette aus und gibt dessen Exporte zurück.
 * @param {string} src - JavaScript-Quellcode.
 * @returns {object} Der exportierte Modulwert.
 */
const requireFromString = (src) => {
	const m = new module.constructor();
	m._compile(src, "");
	return m.exports;
};

/**
 * Prüft, ob die angegebene Modulposition existiert.
 * @param {string} position - Zu prüfende Modulposition.
 * @returns {boolean} True, wenn die Position bekannt ist.
 */
const moduleHasValidPosition = (position) => {
	return getModulePositions().includes(position);
};

/**
 * Ermittelt Modulpositionen aus index.html und speichert sie zwischen.
 * @returns {Array<string>} Ermittelte Modulpositionen.
 */
const getModulePositions = () => {
	// wenn noch nicht ermittelt
	if (modulePositions.length === 0) {
		// die Zeilen von index.html holen
		const lines = fs.readFileSync(indexFileName).toString().split("\n");
		// die Zeilen durchgehen
		lines.forEach((line) => {
			// den regulären Ausdruck auf jede Zeile anwenden
			const results = regionRegEx.exec(line);
			// wenn der reguläre Ausdruck etwas zurückgegeben hat
			if (results && results.length > 0) {
				// die Positionsteile holen und Leerzeichen durch Unterstrich ersetzen
				const positionName = results[1].replace(" ", "_");
				// nur zur Liste hinzufügen, wenn noch nicht vorhanden (Duplikate vermeiden)
				if (!modulePositions.includes(positionName)) {
					modulePositions.push(positionName);
				}
			}
		});
		try {
			fs.writeFileSync(discoveredPositionsJSFilename, `const modulePositions=${JSON.stringify(modulePositions)};\nglobalThis.modulePositions = modulePositions;`);
		}
		catch {
			Log.error("unable to write js/positions.js with the discovered module positions\nmake the MagicMirror/js folder writeable by the user starting MagicMirror");
		}
	}
	// die Liste an den Aufrufer zurückgeben
	return modulePositions;
};

/**
 * Prüft die Konfiguration auf veraltete Optionen und gibt eine Warnung in den Logs aus,
 * wenn eine Option aus der Liste in deprecated.js gefunden wird
 * @param {object} userConfig Die Benutzerkonfiguration
 */
const checkDeprecatedOptions = (userConfig) => {
	const deprecated = require(`${global.root_path}/js/deprecated`);

	// auf veraltete Kernoptionen prüfen
	const deprecatedOptions = deprecated.configs;
	const usedDeprecated = deprecatedOptions.filter((option) => userConfig.hasOwnProperty(option));
	if (usedDeprecated.length > 0) {
		Log.warn(`WARNING! Your config is using deprecated option(s): ${usedDeprecated.join(", ")}. Check README and Documentation for more up-to-date ways of getting the same functionality.`);
	}

	// auf veraltete Moduloptionen prüfen
	for (const element of userConfig.modules) {
		if (deprecated[element.module] !== undefined && element.config !== undefined) {
			const deprecatedModuleOptions = deprecated[element.module];
			const usedDeprecatedModuleOptions = deprecatedModuleOptions.filter((option) => element.config.hasOwnProperty(option));
			if (usedDeprecatedModuleOptions.length > 0) {
				Log.warn(`WARNING! Your config for module ${element.module} is using deprecated option(s): ${usedDeprecatedModuleOptions.join(", ")}. Check README and Documentation for more up-to-date ways of getting the same functionality.`);
			}
		}
	}
};

/**
 * Lädt die Konfigurationsdatei. Führt sie mit den Standards zusammen und gibt die Konfiguration zurück
 * @returns {object} ein Objekt mit vollständiger und geschwärzter Konfiguration
 */
const loadConfig = () => {
	Log.log("Loading config ...");
	const defaults = require("./defaults");
	if (global.mmTestMode) {
		// wenn im Testmodus ausgeführt
		defaults.address = "0.0.0.0";
	}

	// Für diese Prüfung, vorgeschlagen für die TestSuite
	// https://forum.magicmirror.builders/topic/1456/test-suite-for-magicmirror/8
	const configFilename = getConfigFilePath();
	const templateFile = `${configFilename}.template`;

	// prüfen, ob templateFile existiert
	try {
		fs.accessSync(templateFile, fs.constants.F_OK);
		Log.warn("config.js.template files are deprecated and not used anymore. You can use variables inside config.js so copy the template file content into config.js if needed.");
	} catch {
		// keine Aktion
	}

	// prüfen, ob config.env existiert
	const configEnvFile = `${configFilename.substr(0, configFilename.lastIndexOf("."))}.env`;
	try {
		if (fs.existsSync(configEnvFile)) {
			// Inhalt in process.env laden
			loadEnvFile(configEnvFile);
		}
	} catch (error) {
		Log.log(`${configEnvFile} does not exist. ${error.message}`);
	}

	// config.js laden und Fehler abfangen, falls nicht zugänglich
	try {
		const configContent = fs.readFileSync(configFilename, "utf-8");
		let configContentFull = configContent;
		let configContentRedacted = configContent;
		Object.keys(process.env).forEach((env) => {
			configContentFull = configContentFull.replaceAll(`\${${env}}`, process.env[env]);
			if (env.startsWith("SECRET_")) {
				configContentRedacted = configContentRedacted.replaceAll(`"\${${env}}"`, `"**${env}**"`);
				configContentRedacted = configContentRedacted.replaceAll(`\${${env}}`, `**${env}**`);
			} else {
				configContentRedacted = configContentRedacted.replaceAll(`\${${env}}`, process.env[env]);
			}
		});
		const configObj = {
			configFilename: configFilename,
			configContentFull: configContentFull,
			configContentRedacted: configContentRedacted,
			redactedConf: Object.assign({}, defaults, requireFromString(configContentRedacted)),
			fullConf: Object.assign({}, defaults, requireFromString(configContentFull))
		};

		if (Object.keys(configObj.fullConf).length === 0) {
			Log.error("WARNING! Config file appears empty, maybe missing module.exports last line?");
		}
		checkDeprecatedOptions(configObj.fullConf);

		try {
			const cfg = `globalThis.config = { basePath: "${configObj.fullConf.basePath}"};`;
			fs.writeFileSync(`${global.root_path}/config/basepath.js`, cfg, "utf-8");
		} catch (error) {
			Log.error(`Could not write config/basepath.js file: ${error.message}`);
		}

		return configObj;

	} catch (error) {
		let errorMessage = `Cannot access config file: ${configFilename}\n${error.message}`;
		if (error.code === "ENOENT") {
			errorMessage = `Could not find config file: ${configFilename}`;
		} else if (error.code === "EACCES") {
			errorMessage = `No permission to read config file: ${configFilename}`;
		}
		throw new ConfigError(errorMessage);
	}
};

/**
 * Führt die für die Konfigurationsdatei eingerichteten ESLint-Prüfungen aus.
 * @param {string} configFileName - Der in Lint-Meldungen angezeigte Dateiname.
 * @param {string} configFileContent - Der zu prüfende Inhalt der Konfigurationsdatei.
 * @returns {Array<object>} ESLint-Meldungen zu Lint-Problemen.
 */
const lintConfigFile = (configFileName, configFileContent) => {
	return linter.verify(
		configFileContent,
		{
			languageOptions: {
				ecmaVersion: "latest",
				globals: {
					...globals.browser,
					...globals.node
				}
			},
			rules: {
				"no-sparse-arrays": "error",
				"no-undef": "error"
			}
		},
		configFileName
	);
};

/**
 * Formatiert ESLint-Meldungen für die Ausgabe von Syntaxfehlern der Konfiguration.
 * @param {Array<object>} errors - Von `linter.verify` zurückgegebene ESLint-Meldungen.
 * @returns {string} Eine für Benutzer sichtbare Fehlermeldung.
 */
const formatConfigSyntaxErrors = (errors) => {
	let errorMessage = "Your configuration file contains syntax errors :(";

	for (const error of errors) {
		errorMessage += `\nLine ${error.line} column ${error.column}: ${error.message}`;
	}

	return errorMessage;
};

/**
 * Prüft das modules-Array im Konfigurationsobjekt.
 * Prüft, dass:
 *  - `modules` ein Array ist
 *  - jeder Eintrag eine `module`-Eigenschaft vom Typ string hat
 *  - die `position` jedes Eintrags (falls gesetzt) eine bekannte Region aus index.html ist
 *
 * Unbekannte Positionen erzeugen eine Warnung; Strukturfehler werfen einen Fehler, damit der
 * äussere Prüfablauf entscheiden kann, wie gemeldet und beendet wird.
 * @param {object} data - Das vollständige zu prüfende Konfigurationsobjekt.
 * @throws {ConfigError} Wenn die Modulstruktur ungültig ist.
 */
const validateModulePositions = (data) => {
	Log.info("Checking modules structure configuration ...");

	const positionList = getModulePositions();

	// `modules` existiert immer (defaults.js liefert ein Standard-Array), aber gegen Überschreiben mit einem Nicht-Array absichern
	if (data.modules !== undefined && !Array.isArray(data.modules)) {
		throw new ConfigError("This module configuration contains errors:\nmodules must be an array");
	}

	// Jeden Moduleintrag prüfen
	for (const [index, mod] of (data.modules ?? []).entries()) {
		// Jeder Moduleintrag muss ein Objekt sein, damit seine Felder sicher geprüft werden können
		if (mod === null || typeof mod !== "object" || Array.isArray(mod)) {
			throw new ConfigError(`This module configuration contains errors:\n${JSON.stringify(mod, null, 2)}\nmodule entry must be an object`);
		}

		// `module` (der Modulname) ist erforderlich und muss eine Zeichenkette sein
		if (typeof mod.module !== "string") {
			throw new ConfigError(`This module configuration contains errors:\n${JSON.stringify(mod, null, 2)}\nmodule: must be a string`);
		}

		// `position` ist optional, muss aber eine Zeichenkette sein, wenn angegeben
		if (mod.position !== undefined && typeof mod.position !== "string") {
			throw new ConfigError(`This module configuration contains errors:\n${JSON.stringify(mod, null, 2)}\nposition: must be a string`);
		}

		// `position` ist optional, muss aber bei Angabe einer bekannten Region entsprechen
		if (mod.position && !positionList.includes(mod.position)) {
			Log.warn(`Module ${index} ("${mod.module}") uses unknown position: "${mod.position}"`);
			Log.warn(`Known positions are: ${positionList.join(", ")}`);
		}
	}

	Log.info(styleText("green", "Your modules structure configuration doesn't contain errors :)"));
};

/**
 * Prüft die Konfigurationsdatei durch Syntax- und Strukturprüfung.
 *
 * Syntaxfehler und ungültige Modulstrukturen sind fatal. Unbekannte Modul-
 * positionen bleiben nur Warnungen.
 * @param {object} [configObject] - Das geladene Konfigurationsobjekt. Wenn weggelassen, wird die Konfiguration zuerst geladen.
 * @throws {ConfigError} Wenn die Konfiguration fatale Fehler enthält.
 */
const checkConfigFile = (configObject) => {
	let configObj = configObject;
	if (!configObj) configObj = loadConfig();
	const configFileName = configObj.configFilename;

	// Zuerst die Syntax der Konfigurationsdatei prüfen.
	Log.info(`Checking config file ${configFileName} ...`);

	const errors = lintConfigFile(configFileName, configObj.configContentFull);

	if (errors.length === 0) {
		Log.info(styleText("green", "Your configuration file doesn't contain syntax errors :)"));
		validateModulePositions(configObj.fullConf);
	} else {
		throw new ConfigError(formatConfigSyntaxErrors(errors));
	}
};

module.exports = { loadConfig, getModulePositions, moduleHasValidPosition, checkConfigFile, ConfigError };
