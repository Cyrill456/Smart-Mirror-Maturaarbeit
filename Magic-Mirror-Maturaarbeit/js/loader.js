import "../defaultmodules/defaultmodules.js";
import "./vendor.js";

/* Modulzustand */

const loadedModuleFiles = [];
const loadedFiles = [];
const moduleObjects = [];

/**
 * Umgebungsvariablen aus der Konfiguration holen.
 * @returns {object} Umgebungsvariablen mit modulesDir- und customCss-Pfaden aus der Konfiguration.
 */
const getEnvVarsFromConfig = () => {
	return {
		modulesDir: globalThis.config.foreignModulesDir || "modules",
		defaultModulesDir: globalThis.config.defaultModulesDir || "defaultmodules",
		customCss: globalThis.config.customCss || "config/custom.css"
	};
};

/**
 * Objekt der Umgebungsvariablen holen.
 * @returns {object} mit Schlüssel: Werten, wie in js/server_functions.js zusammengestellt
 */
const getEnvVars = async () => {
	// Im Testmodus den Serverabruf überspringen und Konfigurationswerte direkt verwenden
	if (typeof process !== "undefined" && process.env && process.env.mmTestMode === "true") {
		return getEnvVarsFromConfig();
	}

	// Im Produktivbetrieb Umgebungsvariablen vom Server holen
	try {
		const res = await fetch(new URL("env", `${location.origin}${globalThis.config.basePath}`));
		return JSON.parse(await res.text());
	} catch (error) {
		// Auf Konfigurationswerte zurückfallen, wenn der Serverabruf fehlschlägt
		Log.error("Unable to retrieve env configuration", error);
		return getEnvVarsFromConfig();
	}
};

/**
 * Geht alle Module durch und fordert den Start jedes Moduls an.
 */
const startModules = async () => {
	const modulePromises = [];
	for (const module of moduleObjects) {
		try {
			modulePromises.push(module.start());
		} catch (error) {
			Log.error(`Error when starting node_helper for module ${module.name}:`);
			Log.error(error);
		}
	}

	const results = await Promise.allSettled(modulePromises);

	// Fehler protokollieren, die beim asynchronen Start der node_helper aufgetreten sind
	results.forEach((result) => {
		if (result.status === "rejected") {
			Log.error(result.reason);
		}
	});

	// Den Kern über geladene Module benachrichtigen.
	MM.modulesStarted(moduleObjects);

	// Beim Starten der Module werden auch Module ausgeblendet, die anfangs versteckt sein sollen
	for (const thisModule of moduleObjects) {
		if (thisModule.data.hiddenOnStartup) {
			Log.info(`Initially hiding ${thisModule.name}`);
			thisModule.hide();
		}
	}
};

/**
 * Liste aller Module holen.
 * @returns {object[]} Moduldaten wie in der Konfiguration festgelegt
 */
const getAllModules = () => {
	const AllModules = globalThis.config.modules.filter((module) => (module.module !== undefined) && (MM.getAvailableModulePositions.indexOf(module.position) > -1 || typeof (module.position) === "undefined"));
	return AllModules;
};

/**
 * Array mit Modulinformationen einschliesslich Modulpfaden erzeugen.
 * @returns {object[]} Modulinformationen.
 */
const getModuleData = async () => {
	const modules = getAllModules();
	const moduleFiles = [];
	const envVars = await getEnvVars();

	modules.forEach((moduleData, index) => {
		const module = moduleData.module;

		const elements = module.split("/");
		const moduleName = elements[elements.length - 1];
		let moduleFolder = `${envVars.modulesDir}/${module}`;

		if (globalThis.defaultModules.indexOf(moduleName) !== -1) {
			const defaultModuleFolder = `${envVars.defaultModulesDir}/${module}`;
			if (window.name !== "jsdom") {
				moduleFolder = defaultModuleFolder;
			} else {
				// im Testmodus: defaultModules unter moduleDir zum Testen erlauben
				if (envVars.modulesDir === "modules") {
					moduleFolder = defaultModuleFolder;
				}
			}
		}

		if (moduleData.disabled === true) {
			return;
		}

		moduleFiles.push({
			index: index,
			identifier: `module_${index}_${module}`,
			name: moduleName,
			path: `${moduleFolder}/`,
			file: `${moduleName}.js`,
			position: moduleData.position,
			animateIn: moduleData.animateIn,
			animateOut: moduleData.animateOut,
			hiddenOnStartup: moduleData.hiddenOnStartup,
			header: moduleData.header,
			configDeepMerge: typeof moduleData.configDeepMerge === "boolean" ? moduleData.configDeepMerge : false,
			config: moduleData.config,
			classes: typeof moduleData.classes !== "undefined" ? `${moduleData.classes} ${module}` : module,
			order: (typeof moduleData.order === "number" && Number.isInteger(moduleData.order)) ? moduleData.order : 0
		});
	});

	return moduleFiles;
};

/**
 * Module per Ajax-Anfrage laden und Modulobjekte erzeugen.
 * @param {object} module Informationen über das zu ladende Modul.
 * @returns {Promise<void>} aufgelöst, wenn das Modul geladen ist
 */
const loadModule = async (module) => {
	const url = module.path + module.file;

	/**
	 * @returns {Promise<void>}
	 */
	const afterLoad = async () => {
		const moduleObject = Module.create(module.name);
		if (moduleObject) {
			await bootstrapModule(module, moduleObject);
		}
	};

	if (loadedModuleFiles.indexOf(url) !== -1) {
		await afterLoad();
	} else {
		await loadFile(url);
		loadedModuleFiles.push(url);
		await afterLoad();
	}
};

/**
 * Module initialisieren, indem die Moduldaten gesetzt und Skripte sowie Stile geladen werden.
 * @param {object} module Informationen über das zu ladende Modul.
 * @param {Module} mObj Modulinstanz.
 */
const bootstrapModule = async (module, mObj) => {
	Log.info(`Bootstrapping module: ${module.name}`);
	mObj.setData(module);

	await mObj.loadScripts();
	Log.log(`Scripts loaded for: ${module.name}`);

	await mObj.loadStyles();
	Log.log(`Styles loaded for: ${module.name}`);

	await mObj.loadTranslations();
	Log.log(`Translations loaded for: ${module.name}`);

	moduleObjects.push(mObj);
};

/**
 * Ein Skript oder Stylesheet laden, indem es dem DOM hinzugefügt wird.
 * @param {string} fileName Pfad der zu ladenden Datei.
 * @returns {Promise} aufgelöst, wenn die Datei geladen ist
 */
const loadFile = (fileName) => {
	const extension = fileName.slice((Math.max(0, fileName.lastIndexOf(".")) || Infinity) + 1);
	let script, stylesheet;

	switch (extension.toLowerCase()) {
		case "js":
			return new Promise((resolve) => {
				Log.log(`Load script: ${fileName}`);
				script = document.createElement("script");
				script.type = "text/javascript";
				script.src = fileName;
				script.onload = () => {
					resolve();
				};
				script.onerror = () => {
					Log.error("Error on loading script:", fileName);
					script.remove();
					resolve();
				};
				document.getElementsByTagName("body")[0].appendChild(script);
			});
		case "mjs":
			return new Promise((resolve) => {
				Log.log(`Load module script: ${fileName}`);
				script = document.createElement("script");
				script.type = "module";
				script.src = fileName;
				script.onload = () => {
					resolve();
				};
				script.onerror = () => {
					Log.error("Error on loading module script:", fileName);
					script.remove();
					resolve();
				};
				document.getElementsByTagName("body")[0].appendChild(script);
			});
		case "css":
			return new Promise((resolve) => {
				Log.log(`Load stylesheet: ${fileName}`);

				stylesheet = document.createElement("link");
				stylesheet.rel = "stylesheet";
				stylesheet.type = "text/css";
				stylesheet.href = fileName;
				stylesheet.onload = () => {
					resolve();
				};
				stylesheet.onerror = () => {
					Log.error("Error on loading stylesheet:", fileName);
					stylesheet.remove();
					resolve();
				};
				document.getElementsByTagName("head")[0].appendChild(stylesheet);
			});
	}
};

/* Öffentliche Methoden */

/**
 * Alle in der Konfiguration definierten Module laden.
 */
export const loadModules = async () => {
	const moduleData = await getModuleData();
	const envVars = await getEnvVars();
	const customCss = envVars.customCss;

	// Alle Module laden
	for (const module of moduleData) {
		await loadModule(module);
	}

	// custom.css laden
	// Da dies nach dem Laden der Module geschieht,
	// überschreibt sie die Standardstile.
	await loadFile(customCss);

	// Alle Module starten.
	await startModules();
};

/**
 * Eine Datei (Skript oder Stylesheet) laden.
 * Doppeltes Laden verhindern und nach Dateien suchen, die in js/vendor.js definiert sind.
 * @param {string} fileName Pfad der zu ladenden Datei.
 * @param {Module} module Das Modul, das die Funktion loadFile aufruft.
 * @returns {Promise} aufgelöst, wenn die Datei geladen ist
 */
export const loadFileForModule = (fileName, module) => {
	if (loadedFiles.indexOf(fileName.toLowerCase()) !== -1) {
		Log.log(`File already loaded: ${fileName}`);
		return Promise.resolve();
	}

	if (fileName.indexOf("http://") === 0 || fileName.indexOf("https://") === 0 || fileName.indexOf("/") !== -1) {
		// Dies ist ein absoluter oder relativer Pfad.
		// Laden und danach zurückkehren.
		loadedFiles.push(fileName.toLowerCase());
		return loadFile(fileName);
	}

	if (globalThis.vendor[fileName] !== undefined) {
		// Diese Datei ist in js/vendor.js definiert.
		// Vom angegebenen Ort laden.
		loadedFiles.push(fileName.toLowerCase());
		return loadFile(`${globalThis.vendor[fileName]}`);
	}

	// Datei noch nicht geladen.
	// Anhand des Modulpfads laden.
	loadedFiles.push(fileName.toLowerCase());
	return loadFile(module.file(fileName));
};
