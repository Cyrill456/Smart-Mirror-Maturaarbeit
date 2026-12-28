// Sicherstellen, dass die globale Module-Brücke vor der Haupt-Startlogik initialisiert ist.
import "./module.js";
// Sicherstellen, dass formatTime als globale Brücke verfügbar ist, bevor Standardmodule (z. B. clock, weather) geladen werden.
import "../defaultmodules/utils.js";
// positions.js wird beim Serverstart erzeugt und stellt globalThis.modulePositions bereit.
import "./positions.js";
import { AnimateCSSIn, AnimateCSSOut, addAnimateCSS, removeAnimateCSS } from "./animateCSS.js";
import { loadModules } from "./loader.js";
import { io } from "./socketclient.js";
import { Translator } from "./translator.js";

let modules = [];

/**
 * DOM-Objekte für alle Module erzeugen, die für eine bestimmte Position konfiguriert sind.
 */
const createDomObjects = async () => {
	const domCreationPromises = [];

	modules.forEach((module) => {
		if (typeof module.data.position !== "string") {
			return;
		}

		let haveAnimateIn = null;
		// prüfen, ob in der Moduldefinition ein gültiges animateIn vorhanden ist (module.data.animateIn)
		if (module.data.animateIn && AnimateCSSIn.indexOf(module.data.animateIn) !== -1) haveAnimateIn = module.data.animateIn;

		const wrapper = selectWrapper(module.data.position);

		const dom = document.createElement("div");
		dom.id = module.identifier;
		dom.className = module.name;

		if (typeof module.data.classes === "string") {
			dom.className = `module ${dom.className} ${module.data.classes}`;
		}

		dom.style.order = (typeof module.data.order === "number" && Number.isInteger(module.data.order)) ? module.data.order : 0;

		dom.opacity = 0;
		wrapper.appendChild(dom);

		const moduleHeader = document.createElement("header");
		moduleHeader.innerHTML = module.getHeader();
		moduleHeader.className = "module-header";
		dom.appendChild(moduleHeader);

		if (typeof module.getHeader() === "undefined" || module.getHeader() !== "") {
			moduleHeader.style.display = "none;";
		} else {
			moduleHeader.style.display = "block;";
		}

		const moduleContent = document.createElement("div");
		moduleContent.className = "module-content";
		dom.appendChild(moduleContent);

		domCreationPromises.push(createModuleDom(module, haveAnimateIn));
	});

	updateWrapperStates();

	try {
		await Promise.all(domCreationPromises);
		_sendNotification("DOM_OBJECTS_CREATED");
	} catch (error) {
		Log.error(error);
	}
};

/**
 * Ein Modul-DOM erzeugen und darstellen, danach das Modul benachrichtigen.
 * @param {Module} module Das darzustellende Modul.
 * @param {string|null} haveAnimateIn Optionaler Name der animateIn-Animation.
 * @returns {Promise<void>} Aufgelöst, wenn das Modul-DOM erzeugt ist.
 */
const createModuleDom = async (module, haveAnimateIn) => {
	if (haveAnimateIn) {
		await _updateDom(module, { options: { speed: 1000, animate: { in: haveAnimateIn } } }, true);
	} else {
		await _updateDom(module, 0);
	}

	_sendNotification("MODULE_DOM_CREATED", null, null, module);
};

/**
 * Das Wrapper-DOM-Objekt für eine bestimmte Position auswählen.
 * @param {string} position Der Name der Position.
 * @returns {HTMLElement | void} das Wrapper-Element
 */
const selectWrapper = (position) => {
	const classes = position.replace("_", " ");
	const parentWrapper = document.getElementsByClassName(classes);
	if (parentWrapper.length > 0) {
		const wrapper = parentWrapper[0].getElementsByClassName("container");
		if (wrapper.length > 0) {
			return wrapper[0];
		}
	}
};

/**
 * Eine Benachrichtigung an alle Module senden.
 * @param {string} notification Die Kennung der Benachrichtigung.
 * @param {object} payload Die Nutzdaten der Benachrichtigung.
 * @param {Module} sender Das Modul, das die Benachrichtigung gesendet hat.
 * @param {Module} [sendTo] Das (optionale) Modul, an das die Benachrichtigung gesendet wird.
 */
const _sendNotification = (notification, payload, sender, sendTo) => {
	for (const m in modules) {
		const module = modules[m];
		if (module !== sender && (!sendTo || module === sendTo)) {
			module.notificationReceived(notification, payload, sender);
		}
	}
};

/**
 * Das DOM für ein bestimmtes Modul aktualisieren.
 * @param {Module} module Das Modul, das eine Aktualisierung braucht.
 * @param {object|number} [updateOptions] Die (optionale) Anzahl Mikrosekunden für die Animation oder ein Objekt mit updateOptions (speed/animates)
 * @param {boolean} [createAnimatedDom] nur animateIn anzeigen (beim ersten Start von MagicMirror)
 * @returns {Promise<void>} Aufgelöst, wenn das DOM vollständig aktualisiert ist.
 */
const _updateDom = async (module, updateOptions, createAnimatedDom = false) => {
	let speed = updateOptions;
	let animateOut = null;
	let animateIn = null;
	if (typeof updateOptions === "object") {
		if (typeof updateOptions.options === "object" && updateOptions.options.speed !== undefined) {
			speed = updateOptions.options.speed;
			Log.debug(`updateDom: ${module.identifier} Has speed in object: ${speed}`);
			if (typeof updateOptions.options.animate === "object") {
				animateOut = updateOptions.options.animate.out;
				animateIn = updateOptions.options.animate.in;
				Log.debug(`updateDom: ${module.identifier} Has animate in object: out->${animateOut}, in->${animateIn}`);
			}
		} else {
			Log.debug(`updateDom: ${module.identifier} Has no speed in object`);
			speed = 0;
		}
	}

	const newHeader = module.getHeader();
	const newContent = await module.getDom();
	await updateDomWithContent(module, speed, newHeader, newContent, animateOut, animateIn, createAnimatedDom);
};

/**
 * Das DOM mit dem angegebenen Inhalt aktualisieren
 * @param {Module} module Das Modul, das eine Aktualisierung braucht.
 * @param {number} [speed] Die (optionale) Anzahl Millisekunden für die Animation.
 * @param {string} newHeader Die neu erzeugte Kopfzeile.
 * @param {HTMLElement} newContent Der neu erzeugte Inhalt.
 * @param {string} [animateOut] AnimateCss-Animationsname vor dem Ausblenden
 * @param {string} [animateIn] AnimateCss-Animationsname beim Einblenden
 * @param {boolean} [createAnimatedDom] Wenn true, Inhalt setzen und nur animateIn auslösen (beim ersten Start).
 * @returns {Promise<void>} Aufgelöst, nachdem die Modul-DOM-Aktualisierung angewendet oder der Aus-/Einblendübergang geplant ist.
 */
const updateDomWithContent = async (module, speed, newHeader, newContent, animateOut, animateIn, createAnimatedDom = false) => {
	if (module.hidden || !speed) {
		updateModuleContent(module, newHeader, newContent);
		return;
	}

	if (!moduleNeedsUpdate(module, newHeader, newContent)) {
		return;
	}

	if (createAnimatedDom && animateIn !== null) {
		Log.debug(`${module.identifier} createAnimatedDom (${animateIn})`);
		updateModuleContent(module, newHeader, newContent);
		if (!module.hidden) {
			_showModule(module, speed, null, { animate: animateIn });
		}
		return;
	}

	await new Promise((resolve) => _hideModule(module, speed / 2, resolve, { animate: animateOut }));
	updateModuleContent(module, newHeader, newContent);
	if (!module.hidden) {
		await new Promise((resolve) => _showModule(module, speed / 2, resolve, { animate: animateIn }));
	}
};

/**
 * Prüfen, ob sich der Inhalt geändert hat.
 * @param {Module} module Das zu prüfende Modul.
 * @param {string} newHeader Die neu erzeugte Kopfzeile.
 * @param {HTMLElement} newContent Der neu erzeugte Inhalt.
 * @returns {boolean} True, wenn das Modul eine Aktualisierung braucht, sonst false
 */
const moduleNeedsUpdate = (module, newHeader, newContent) => {
	const moduleWrapper = document.getElementById(module.identifier);
	if (moduleWrapper === null) {
		return false;
	}

	const contentWrapper = moduleWrapper.getElementsByClassName("module-content");
	const headerWrapper = moduleWrapper.getElementsByClassName("module-header");

	let headerNeedsUpdate = false;

	if (headerWrapper.length > 0) {
		headerNeedsUpdate = newHeader !== headerWrapper[0].innerHTML;
	}

	const tempContentWrapper = document.createElement("div");
	tempContentWrapper.appendChild(newContent);
	const contentNeedsUpdate = tempContentWrapper.innerHTML !== contentWrapper[0].innerHTML;

	return headerNeedsUpdate || contentNeedsUpdate;
};

/**
 * Den Inhalt eines Moduls auf dem Bildschirm aktualisieren.
 * @param {Module} module Das zu prüfende Modul.
 * @param {string} newHeader Die neu erzeugte Kopfzeile.
 * @param {HTMLElement} newContent Der neu erzeugte Inhalt.
 */
const updateModuleContent = (module, newHeader, newContent) => {
	const moduleWrapper = document.getElementById(module.identifier);
	if (moduleWrapper === null) {
		return;
	}
	const headerWrapper = moduleWrapper.getElementsByClassName("module-header");
	const contentWrapper = moduleWrapper.getElementsByClassName("module-content");

	contentWrapper[0].innerHTML = "";
	contentWrapper[0].appendChild(newContent);

	headerWrapper[0].innerHTML = newHeader;
	if (headerWrapper.length > 0 && newHeader) {
		headerWrapper[0].style.display = "block";
	} else {
		headerWrapper[0].style.display = "none";
	}
};

/**
 * Das Modul ausblenden.
 * @param {Module} module Das auszublendende Modul.
 * @param {number} speed Die Geschwindigkeit der Ausblendanimation.
 * @param {() => void} callback Wird aufgerufen, wenn die Animation fertig ist.
 * @param {object} [options] Optionale Einstellungen für die Ausblendmethode.
 */
const _hideModule = (module, speed, callback, options = {}) => {
	// lockString setzen, falls in den Optionen angegeben.
	if (options.lockString) {
		if (module.lockStrings.indexOf(options.lockString) === -1) {
			module.lockStrings.push(options.lockString);
		}
	}

	const moduleWrapper = document.getElementById(module.identifier);
	if (moduleWrapper !== null) {
		clearTimeout(module.showHideTimer);
		// alle Animationen bei Bedarf zurücksetzen
		if (module.hasAnimateOut) {
			removeAnimateCSS(module.identifier, module.hasAnimateOut);
			Log.debug(`${module.identifier} Force remove animateOut (in hide): ${module.hasAnimateOut}`);
			module.hasAnimateOut = false;
		}
		if (module.hasAnimateIn) {
			removeAnimateCSS(module.identifier, module.hasAnimateIn);
			Log.debug(`${module.identifier} Force remove animateIn (in hide): ${module.hasAnimateIn}`);
			module.hasAnimateIn = false;
		}
		// haveAnimateName prüft, ob die AnimateCSS-Bibliothek verwendet wird
		// dazu wird das Array AnimateCSSOut zur Prüfung verwendet
		// und schliesslich der Animationsname oder `null` zurückgegeben (für die Standard-MM²-Animation)
		let haveAnimateName = null;
		// prüfen, ob in der Moduldefinition ein gültiges animateOut vorhanden ist (module.data.animateOut)
		if (module.data.animateOut && AnimateCSSOut.indexOf(module.data.animateOut) !== -1) haveAnimateName = module.data.animateOut;
		// kann nicht mit options.animate überschrieben werden
		else if (options.animate && AnimateCSSOut.indexOf(options.animate) !== -1) haveAnimateName = options.animate;

		if (haveAnimateName) {
			// mit AnimateCSS
			Log.debug(`${module.identifier} Has animateOut: ${haveAnimateName}`);
			module.hasAnimateOut = haveAnimateName;
			addAnimateCSS(module.identifier, haveAnimateName, speed / 1000);
			module.showHideTimer = setTimeout(() => {
				removeAnimateCSS(module.identifier, haveAnimateName);
				Log.debug(`${module.identifier} Remove animateOut: ${module.hasAnimateOut}`);
				// AnimateCSS ist jetzt fertig
				moduleWrapper.style.opacity = 0;
				moduleWrapper.classList.add("hidden");
				moduleWrapper.style.position = "fixed";
				module.hasAnimateOut = false;

				updateWrapperStates();
				if (typeof callback === "function") {
					callback();
				}
			}, speed);
		} else {
			// Standard-MM²-Animation
			moduleWrapper.style.transition = `opacity ${speed / 1000}s`;
			moduleWrapper.style.opacity = 0;
			moduleWrapper.classList.add("hidden");
			module.showHideTimer = setTimeout(() => {
				// Damit kein Platz belegt wird, wird die Position einfach absolut gesetzt.
				// Da ohnehin ausgeblendet wird, kann es über oder
				// unter anderen Modulen liegen. Das funktioniert deutlich besser als das Anpassen
				// der Eigenschaft .display.
				moduleWrapper.style.position = "fixed";

				updateWrapperStates();

				if (typeof callback === "function") {
					callback();
				}
			}, speed);
		}
	} else {
		// Callback auch ohne Inhalt aufrufen, Issue 1308
		if (typeof callback === "function") {
			callback();
		}
	}
};

/**
 * Das Modul einblenden.
 * @param {Module} module Das einzublendende Modul.
 * @param {number} speed Die Geschwindigkeit der Einblendanimation.
 * @param {() => void} callback Wird aufgerufen, wenn die Animation fertig ist.
 * @param {object} [options] Optionale Einstellungen für die Einblendmethode.
 */
const _showModule = (module, speed, callback, options = {}) => {
	// lockString entfernen, falls in den Optionen angegeben.
	if (options.lockString) {
		const index = module.lockStrings.indexOf(options.lockString);
		if (index !== -1) {
			module.lockStrings.splice(index, 1);
		}
	}

	// Prüfen, ob keine lockStrings mehr gesetzt sind oder die force-Option gesetzt ist.
	// Andernfalls die Einblendaktion abbrechen.
	if (module.lockStrings.length !== 0 && options.force !== true) {
		Log.log(`Will not show ${module.name}. LockStrings active: ${module.lockStrings.join(",")}`);
		if (typeof options.onError === "function") {
			options.onError(new Error("LOCK_STRING_ACTIVE"));
		}
		return;
	}
	// alle Animationen bei Bedarf zurücksetzen
	if (module.hasAnimateOut) {
		removeAnimateCSS(module.identifier, module.hasAnimateOut);
		Log.debug(`${module.identifier} Force remove animateOut (in show): ${module.hasAnimateOut}`);
		module.hasAnimateOut = false;
	}
	if (module.hasAnimateIn) {
		removeAnimateCSS(module.identifier, module.hasAnimateIn);
		Log.debug(`${module.identifier} Force remove animateIn (in show): ${module.hasAnimateIn}`);
		module.hasAnimateIn = false;
	}

	module.hidden = false;

	// Bei erzwungenem Einblenden die aktuellen lockStrings löschen.
	if (module.lockStrings.length !== 0 && options.force === true) {
		Log.log(`Force show of module: ${module.name}`);
		module.lockStrings = [];
	}

	const moduleWrapper = document.getElementById(module.identifier);
	if (moduleWrapper !== null) {
		clearTimeout(module.showHideTimer);

		// haveAnimateName prüft, ob die AnimateCSS-Bibliothek verwendet wird
		// dazu wird das Array AnimateCSSIn zur Prüfung verwendet
		// und schliesslich der Animationsname oder `null` zurückgegeben (für die Standard-MM²-Animation)
		let haveAnimateName = null;
		// prüfen, ob in der Moduldefinition ein gültiges animateIn vorhanden ist (module.data.animateIn)
		if (module.data.animateIn && AnimateCSSIn.indexOf(module.data.animateIn) !== -1) haveAnimateName = module.data.animateIn;
		// kann nicht mit options.animate überschrieben werden
		else if (options.animate && AnimateCSSIn.indexOf(options.animate) !== -1) haveAnimateName = options.animate;

		if (!haveAnimateName) moduleWrapper.style.transition = `opacity ${speed / 1000}s`;
		// Die Position wiederherstellen. Siehe _hideModule() für weitere Infos.
		moduleWrapper.style.position = "static";
		moduleWrapper.classList.remove("hidden");

		updateWrapperStates();

		// Auf die DOM-Änderungen in updateWrapperStates warten, bevor die Animation starten kann.
		void moduleWrapper.parentElement.parentElement.offsetHeight;
		moduleWrapper.style.opacity = 1;

		if (haveAnimateName) {
			// mit AnimateCSS
			Log.debug(`${module.identifier} Has animateIn: ${haveAnimateName}`);
			module.hasAnimateIn = haveAnimateName;
			addAnimateCSS(module.identifier, haveAnimateName, speed / 1000);
			module.showHideTimer = setTimeout(() => {
				removeAnimateCSS(module.identifier, haveAnimateName);
				Log.debug(`${module.identifier} Remove animateIn: ${haveAnimateName}`);
				module.hasAnimateIn = false;
				if (typeof callback === "function") {
					callback();
				}
			}, speed);
		} else {
			// Standard-MM²-Animation
			module.showHideTimer = setTimeout(() => {
				if (typeof callback === "function") {
					callback();
				}
			}, speed);
		}
	} else {
		// Callback aufrufen
		if (typeof callback === "function") {
			callback();
		}
	}
};

/**
 * Prüft für alle Positionen, ob sichtbarer Inhalt vorhanden ist.
 * Wenn nicht, wird die Position ausgeblendet, um unerwünschte Abstände zu vermeiden.
 * Diese Methode sollte von den Ein- und Ausblendmethoden aufgerufen werden.
 *
 * Beispiel:
 * Wenn die top_bar nur die Update-Benachrichtigung enthält und kein Update verfügbar ist,
 * ist die Update-Benachrichtigung ausgeblendet. Die obere Leiste belegt trotzdem Platz und erzeugt
 * einen unschönen oberen Abstand. Mit dieser Funktion wird die obere Leiste ausgeblendet, wenn die
 * Update-Benachrichtigung nicht sichtbar ist.
 */
const updateWrapperStates = () => {
	globalThis.modulePositions.forEach((position) => {
		const wrapper = selectWrapper(position);
		const moduleWrappers = wrapper.getElementsByClassName("module");

		let showWrapper = false;
		Array.prototype.forEach.call(moduleWrappers, (moduleWrapper) => {
			if (moduleWrapper.style.position === "" || moduleWrapper.style.position === "static") {
				showWrapper = true;
			}
		});

		// Containerdefinitionen in die Haupt-CSS verschieben
		wrapper.className = showWrapper ? "container" : "container hidden";
	});
};

/**
 * Lädt die Kernkonfiguration vom Server (bereits mit den Systemstandards zusammengeführt).
 * @returns {Promise<object>} Die geladene Konfiguration.
 */
const loadConfig = async () => {
	const basePath = globalThis.config?.basePath ?? "/";
	const res = await fetch(new URL("config/", `${location.origin}${basePath}`));
	if (!res.ok) {
		throw new Error(`Unable to retrieve config: server responded with HTTP ${res.status} ${res.statusText}.`);
	}

	// Der Server kennzeichnet Funktionen als { __mmFunction: "<source>" }, weil
	// JSON.stringify lebende Funktionen nicht serialisieren kann. Dieser Reviver wandelt
	// diese gekennzeichneten Objekte wieder in aufrufbare Funktionen um.
	const config = JSON.parse(await res.text(), (key, value) => {
		if (value && typeof value === "object" && typeof value.__mmFunction === "string") {
			try {
				return new Function(`return (${value.__mmFunction})`)();
			} catch {
				Log.warn(`Failed to revive function for config key "${key}".`);
			}
		}
		return value;
	});
	globalThis.config = config;
	return config;
};

/**
 * Fügt einer Modulmenge spezielle Selektoren hinzu.
 * @param {Module[]} modules Array von Modulen.
 */
const setSelectionMethodsForModules = (modules) => {

	/**
	 * Module mit den angegebenen Klassen filtern.
	 * @param {string|string[]} className ein oder mehrere Klassennamen (Array oder durch Leerzeichen getrennt).
	 * @returns {Module[]} Gefilterte Modulmenge.
	 */
	const withClass = (className) => {
		return modulesByClass(className, true);
	};

	/**
	 * Module ohne die angegebenen Klassen filtern.
	 * @param {string|string[]} className ein oder mehrere Klassennamen (Array oder durch Leerzeichen getrennt).
	 * @returns {Module[]} Gefilterte Modulmenge.
	 */
	const exceptWithClass = (className) => {
		return modulesByClass(className, false);
	};

	/**
	 * Filtert eine Modulmenge anhand von Klassennamen.
	 * @param {string|string[]} className ein oder mehrere Klassennamen (Array oder durch Leerzeichen getrennt).
	 * @param {boolean} include ob der Filter Module mit den angegebenen Klassen einschliessen oder ausschliessen soll.
	 * @returns {Module[]} Gefilterte Modulmenge.
	 */
	const modulesByClass = (className, include) => {
		let searchClasses = className;
		if (typeof className === "string") {
			searchClasses = className.split(" ");
		}

		const newModules = modules.filter((module) => {
			const classes = module.data.classes.toLowerCase().split(" ");

			for (const searchClass of searchClasses) {
				if (classes.indexOf(searchClass.toLowerCase()) !== -1) {
					return include;
				}
			}

			return !include;
		});

		setSelectionMethodsForModules(newModules);
		return newModules;
	};

	/**
	 * Entfernt eine Modulinstanz aus der Menge.
	 * @param {object} module Die aus der Menge zu entfernende Modulinstanz.
	 * @returns {Module[]} Gefilterte Modulmenge.
	 */
	const exceptModule = (module) => {
		const newModules = modules.filter((mod) => {
			return mod.identifier !== module.identifier;
		});

		setSelectionMethodsForModules(newModules);
		return newModules;
	};

	/**
	 * Geht eine Modulmenge durch und führt den Callback mit dem Modul als Argument aus.
	 * @param {module} callback Die Funktion, die mit dem Modul als Argument ausgeführt wird.
	 */
	const enumerate = (callback) => {
		modules.map((module) => {
			callback(module);
		});
	};

	if (typeof modules.withClass === "undefined") {
		Object.defineProperty(modules, "withClass", { value: withClass, enumerable: false });
	}
	if (typeof modules.exceptWithClass === "undefined") {
		Object.defineProperty(modules, "exceptWithClass", { value: exceptWithClass, enumerable: false });
	}
	if (typeof modules.exceptModule === "undefined") {
		Object.defineProperty(modules, "exceptModule", { value: exceptModule, enumerable: false });
	}
	if (typeof modules.enumerate === "undefined") {
		Object.defineProperty(modules, "enumerate", { value: enumerate, enumerable: false });
	}
};

export const MM = {

	/* Öffentliche Methoden */

	/**
	 * Haupt-Initialisierungsmethode.
	 */
	async init () {
		Log.info("Initializing MagicMirror².");
		const config = await loadConfig();
		Log.setLogLevel(config.logLevel);
		await Translator.loadCoreTranslations(config.language);
		await loadModules();
	},

	/**
	 * Wird aufgerufen, wenn alle Module gestartet sind.
	 * @param {Module[]} moduleObjects Alle Modulinstanzen.
	 */
	modulesStarted (moduleObjects) {
		modules = [];
		let startUp = "";

		moduleObjects.forEach((module) => modules.push(module));

		Log.info("All modules started!");
		_sendNotification("ALL_MODULES_STARTED");

		createDomObjects();

		// Globalen Socket-Listener für das RELOAD-Ereignis einrichten (Watch-Modus)
		const socket = io("/", {
			path: `${globalThis.config.basePath || "/"}socket.io`
		});

		socket.on("RELOAD", () => {
			Log.warn("Reload notification received from server");
			window.location.reload(true);
		});

		if (globalThis.config.reloadAfterServerRestart) {
			setInterval(async () => {
				// wenn sich die Serverstartzeit geändert hat (der Server wurde neu gestartet)
				// lädt der Client die MM-Seite neu
				try {
					const res = await fetch(`${location.protocol}//${location.host}${globalThis.config.basePath}startup`);
					const curr = await res.text();
					if (startUp === "") startUp = curr;
					if (startUp !== curr) {
						startUp = "";
						window.location.reload(true);
						Log.warn("Refreshing Website because server was restarted");
					}
				} catch (err) {
					Log.error(`MagicMirror not reachable: ${err}`);
				}
			}, globalThis.config.checkServerInterval);
		}
	},

	/**
	 * Eine Benachrichtigung an alle Module senden.
	 * @param {string} notification Die Kennung der Benachrichtigung.
	 * @param {object} payload Die Nutzdaten der Benachrichtigung.
	 * @param {Module} sender Das Modul, das die Benachrichtigung gesendet hat.
	 */
	sendNotification (notification, payload, sender) {
		if (arguments.length < 3) {
			Log.error("sendNotification: Missing arguments.");
			return;
		}

		if (typeof notification !== "string") {
			Log.error("sendNotification: Notification should be a string.");
			return;
		}

		if (!(sender instanceof Module)) {
			Log.error("sendNotification: Sender should be a module.");
			return;
		}

		// Die weitere Umsetzung erfolgt in der privaten Methode.
		_sendNotification(notification, payload, sender);
	},

	/**
	 * Das DOM für ein bestimmtes Modul aktualisieren.
	 * @param {Module} module Das Modul, das eine Aktualisierung braucht.
	 * @param {object|number} [updateOptions] Die (optionale) Anzahl Mikrosekunden für die Animation oder ein Objekt mit updateOptions (speed/animates)
	 */
	async updateDom (module, updateOptions) {
		if (!(module instanceof Module)) {
			Log.error("updateDom: Sender should be a module.");
			return;
		}

		if (!module.data.position) {
			Log.warn("module tries to update the DOM without being displayed.");
			return;
		}

		// Die weitere Umsetzung erfolgt in der privaten Methode.
		await _updateDom(module, updateOptions);
		// Sobald die Aktualisierung abgeschlossen und dargestellt ist, das Modul benachrichtigen, dass das DOM aktualisiert wurde
		_sendNotification("MODULE_DOM_UPDATED", null, null, module);
	},

	/**
	 * Gibt eine Menge aller derzeit aktiven Module zurück.
	 * @returns {Module[]} Eine Menge aller derzeit aktiven Module.
	 */
	getModules () {
		setSelectionMethodsForModules(modules);
		return modules;
	},

	/**
	 * Das Modul ausblenden.
	 * @param {Module} module Das auszublendende Modul.
	 * @param {number} speed Die Geschwindigkeit der Ausblendanimation.
	 * @param {() => void} callback Wird aufgerufen, wenn die Animation fertig ist.
	 * @param {object} [options] Optionale Einstellungen für die Ausblendmethode.
	 */
	hideModule (module, speed, callback, options) {
		module.hidden = true;
		_hideModule(module, speed, callback, options);
	},

	/**
	 * Das Modul einblenden.
	 * @param {Module} module Das einzublendende Modul.
	 * @param {number} speed Die Geschwindigkeit der Einblendanimation.
	 * @param {() => void} callback Wird aufgerufen, wenn die Animation fertig ist.
	 * @param {object} [options] Optionale Einstellungen für die Einblendmethode.
	 */
	showModule (module, speed, callback, options) {
		// module.hidden noch nicht ändern, erst wenn es wirklich später eingeblendet wird
		_showModule(module, speed, callback, options);
	},

	// Alle verfügbaren Modulpositionen zurückgeben.
	getAvailableModulePositions: globalThis.modulePositions
};

// Veraltete globale Brücke für Drittanbieter-Module, die window.MM direkt verwenden.
if (!globalThis.MM) globalThis.MM = MM;

try {
	await MM.init();
} catch (error) {
	Log.error(error);
}
