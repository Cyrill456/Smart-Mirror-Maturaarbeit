// Leichten internen Alias-Resolver laden
require("./alias-resolver");

const fs = require("node:fs");
const path = require("node:path");
const Spawn = require("node:child_process").spawn;
const Log = require("logger");

// globaler absoluter Wurzelpfad
global.root_path = path.resolve(`${__dirname}/../`);

// dient zur Steuerung des Fetch-Timeouts für node_helpers
const { setGlobalDispatcher, Agent } = require("undici");

const Server = require("./server");
const Utils = require("./utils");
const { ConfigError } = require("./utils");

const { getEnvVarsAsObj } = require("#server_functions");
// gemeinsamer Timeout-Wert; bei Bedarf über die Umgebung überschreibbar
const fetch_timeout = process.env.mmFetchTimeout !== undefined ? process.env.mmFetchTimeout : 30000;

// Versionsnummer holen.
global.version = require(`${global.root_path}/package.json`).version;
global.mmTestMode = process.env.mmTestMode === "true";
Log.log(`Starting MagicMirror: v${global.version}`);

// Systeminformationen in einem Unterprozess protokollieren, damit sie auch bei frühen Startfehlern sichtbar sind.
Spawn("node ./js/systeminformation.js", {
	env: {
		...process.env,
		ELECTRON_VERSION: `${process.versions.electron}`,
		USED_NODE_VERSION: `${process.versions.node}`
	},
	cwd: this.root_path,
	shell: true,
	detached: true,
	stdio: "inherit"
});

if (process.env.MM_CONFIG_FILE) {
	global.configuration_file = process.env.MM_CONFIG_FILE.replace(`${global.root_path}/`, "");
}

// Der nächste Teil verhindert eine schwere Ausnahme, wenn keine
// Internetverbindung besteht. Das liesse sich vermutlich besser lösen.
process.on("uncaughtException", (err) => {
	// seltsame Ausnahmen unter aarch64 von systeminformation ignorieren:
	if (!err.stack.includes("node_modules/systeminformation")) {
		Log.error("Whoops! There was an uncaught exception...");
		Log.error(err);
		Log.error("MagicMirror² will not quit, but it might be a good idea to check why this happened. Maybe no internet connection?");
		Log.error("If you think this really is an issue, please open an issue on GitHub: https://github.com/MagicMirrorOrg/MagicMirror/issues");
	}
});

/**
 * Die Kernanwendung.
 */
class App {
	#nodeHelpers = [];

	#httpServer;

	#defaultModules;

	#env;

	constructor () {

		/*
		 * Auf das SIGINT-Signal hören und die Funktion stop() aufrufen.
		 *
		 * Hinzugefügt zur Behebung von #1056
		 * Hinweis: Dies wird nur bei `server-only` verwendet. Andernfalls
		 * wird this.stop() von app.on("before-quit"... in `electron.js` aufgerufen
		 */
		process.on("SIGINT", async () => {
			Log.log("[SIGINT] Received. Shutting down server...");
			setTimeout(() => {
				process.exit(0);
			}, 3000); // Nach 3 Sekunden zwangsweise beenden
			await this.stop();
			process.exit(0);
		});

		/*
		 * Auf SIGTERM-Signale hören, damit alles gestoppt werden kann, wenn
		 * das Betriebssystem zum Beenden auffordert.
		 */
		process.on("SIGTERM", async () => {
			Log.log("[SIGTERM] Received. Shutting down server...");
			setTimeout(() => {
				process.exit(0);
			}, 3000); // Nach 3 Sekunden zwangsweise beenden
			await this.stop();
			process.exit(0);
		});
	}

	/**
	 * Lädt ein bestimmtes Modul.
	 * @param {string} module Der Name des Moduls (einschliesslich Unterpfad).
	 */
	#loadModule (module) {
		const elements = module.split("/");
		const moduleName = elements[elements.length - 1];
		let moduleFolder = path.resolve(`${global.root_path}/${this.#env.modulesDir}`, module);

		if (this.#defaultModules.includes(moduleName)) {
			const defaultModuleFolder = path.resolve(`${global.root_path}/${global.defaultModulesDir}/`, module);
			if (!global.mmTestMode) {
				moduleFolder = defaultModuleFolder;
			} else {
				// im Testmodus: defaultModules unter moduleDir zum Testen erlauben
				if (this.#env.modulesDir === "modules" || this.#env.modulesDir === "tests/mocks") {
					moduleFolder = defaultModuleFolder;
				}
			}
		}

		const moduleFile = `${moduleFolder}/${moduleName}.js`;

		try {
			fs.accessSync(moduleFile, fs.constants.R_OK);
		} catch {
			Log.warn(`No ${moduleFile} found for module: ${moduleName}.`);
		}

		const helperPath = `${moduleFolder}/node_helper.js`;

		let loadHelper = true;
		try {
			fs.accessSync(helperPath, fs.constants.R_OK);
		} catch {
			loadHelper = false;
			Log.log(`No helper found for module: ${moduleName}.`);
		}

		// wenn der Helper gefunden wurde
		if (loadHelper) {
			let Module;
			try {
				Module = require(helperPath);
			} catch (e) {
				Log.error(`Error when loading ${moduleName}:`, e.message);
				return;
			}
			const m = new Module();

			if (m.requiresVersion) {
				Log.log(`Check MagicMirror² version for node helper '${moduleName}' - Minimum version: ${m.requiresVersion} - Current version: ${global.version}`);
				if (this.#cmpVersions(global.version, m.requiresVersion) >= 0) {
					Log.log("Version is ok!");
				} else {
					Log.warn(`Version is incorrect. Skip module: '${moduleName}'`);
					return;
				}
			}

			m.setName(moduleName);
			m.setPath(path.resolve(moduleFolder));
			this.#nodeHelpers.push(m);

			m.loaded();
		}
	}

	/**
	 * Lädt alle Module.
	 * @param {Module[]} modules Alle zu ladenden Module
	 * @returns {Promise} Ein Promise, das aufgelöst wird, wenn alle Module geladen wurden
	 */
	async #loadModules (modules) {
		Log.log("Loading module helpers ...");

		for (const module of modules) {
			await this.#loadModule(module);
		}

		Log.log("All module helpers loaded.");
	}

	/**
	 * Vergleicht zwei semantische Versionsnummern und gibt die Differenz zurück.
	 * @param {string} a Versionsnummer a.
	 * @param {string} b Versionsnummer b.
	 * @returns {number} Eine positive Zahl, wenn a grösser als b ist, eine negative
	 * Zahl, wenn a kleiner ist, und 0, wenn sie gleich sind
	 */
	#cmpVersions (a, b) {
		let i, diff;
		const regExStrip0 = /(\.0+)+$/;
		const segmentsA = a.replace(regExStrip0, "").split(".");
		const segmentsB = b.replace(regExStrip0, "").split(".");
		const l = Math.min(segmentsA.length, segmentsB.length);

		for (i = 0; i < l; i++) {
			diff = parseInt(segmentsA[i], 10) - parseInt(segmentsB[i], 10);
			if (diff) {
				return diff;
			}
		}
		return segmentsA.length - segmentsB.length;
	}

	/**
	 * Startet die Kernanwendung.
	 *
	 * Lädt die Konfiguration und danach alle Module.
	 * @async
	 * @returns {Promise<object>} die verwendete Konfiguration
	 */
	async start () {
		try {
			const configObj = Utils.loadConfig();
			global.config = configObj.fullConf;
			// Eine Kopie der geschwärzten Konfiguration behalten, um später die Geheimnis-Berechtigungen der Module zu prüfen
			global.configRedacted = configObj.redactedConf;
			const config = global.config;
			Utils.checkConfigFile(configObj);

			global.defaultModulesDir = config.defaultModulesDir;
			this.#defaultModules = require(`${global.root_path}/${global.defaultModulesDir}/defaultmodules`);

			Log.setLogLevel(config.logLevel);

			this.#env = getEnvVarsAsObj();
			// auf veraltetes css/custom.css prüfen und an den neuen Ort verschieben
			if ((!fs.existsSync(`${global.root_path}/${this.#env.customCss}`)) && (fs.existsSync(`${global.root_path}/css/custom.css`))) {
				try {
					fs.renameSync(`${global.root_path}/css/custom.css`, `${global.root_path}/${this.#env.customCss}`);
					Log.warn(`WARNING! Your custom css file was moved from ${global.root_path}/css/custom.css to ${global.root_path}/${this.#env.customCss}`);
				} catch {
					Log.warn("WARNING! Your custom css file is currently located in the css folder. Please move it to the config folder!");
				}
			}

			// die verwendeten Modulpositionen holen
			Utils.getModulePositions();

			const modules = [];
			for (const module of config.modules) {
				if (module.disabled) continue;
				if (module.module) {
					if (Utils.moduleHasValidPosition(module.position) || typeof (module.position) === "undefined") {
						// Dieses Modul nur zum Laden hinzufügen, wenn es kein Duplikat ist (wiederholte Instanz desselben Moduls)
						if (!modules.includes(module.module)) {
							modules.push(module.module);
						}
					} else {
						Log.warn("Invalid module position found for this configuration:" + `\n${JSON.stringify(module, null, 2)}`);
					}
				} else {
					Log.warn("No module name found for this configuration:" + `\n${JSON.stringify(module, null, 2)}`);
				}
			}

			setGlobalDispatcher(new Agent({ connect: { timeout: fetch_timeout } }));

			await this.#loadModules(modules);

			this.#httpServer = new Server(configObj);
			const { app, io } = await this.#httpServer.open();
			Log.log("Server started ...");

			const nodePromises = [];
			for (const nodeHelper of this.#nodeHelpers) {
				nodeHelper.setExpressApp(app);
				nodeHelper.setSocketIO(io);

				try {
					nodePromises.push(nodeHelper.start());
				} catch (error) {
					Log.error(`Error when starting node_helper for module ${nodeHelper.name}:`);
					Log.error(error);
				}
			}

			const results = await Promise.allSettled(nodePromises);

			// Fehler protokollieren, die beim asynchronen Start der node_helper aufgetreten sind
			results.forEach((result) => {
				if (result.status === "rejected") {
					Log.error(result.reason);
				}
			});

			Log.log("Sockets connected & modules started ...");

			return global.config;
		} catch (error) {
			if (error instanceof ConfigError) {
				Log.error(error.message);
			} else {
				Log.error("Unexpected error during startup:", error);
			}

			const int32 = new Int32Array(new SharedArrayBuffer(4));
			// 1000 ms vor dem Beenden warten, damit Kindprozesse (z. B. systeminformation) etwas zusätzliche Zeit haben
			Atomics.wait(int32, 0, 0, 1000);
			process.exit(1);
		}
	}

	/**
	 * Stoppt die Kernanwendung. Ruft die STOP()-Funktion jedes node_helper auf, falls sie
	 * existiert.
	 *
	 * Hinzugefügt zur Behebung von #1056
	 * @returns {Promise} Ein Promise, das aufgelöst wird, wenn alle node_helpers und
	 * der HTTP-Server geschlossen wurden
	 */
	async stop () {
		const nodePromises = [];
		for (const nodeHelper of this.#nodeHelpers) {
			try {
				if (typeof nodeHelper.stop === "function") {
					nodePromises.push(nodeHelper.stop());
				}
			} catch (error) {
				Log.error(`Error when stopping node_helper for module ${nodeHelper.name}:`);
				Log.error(error);
			}
		}

		const results = await Promise.allSettled(nodePromises);

		// Fehler protokollieren, die beim asynchronen Stoppen der node_helper aufgetreten sind
		results.forEach((result) => {
			if (result.status === "rejected") {
				Log.error(result.reason);
			}
		});

		Log.log("Node_helpers stopped ...");

		// Damit die App auch gestoppt werden kann, wenn sie nicht gestartet wurde (bei
		// Ausführung mit Electron gegen einen anderen Server)
		if (!this.#httpServer) {
			return Promise.resolve();
		}

		return this.#httpServer.close();
	}
}

module.exports = new App();
