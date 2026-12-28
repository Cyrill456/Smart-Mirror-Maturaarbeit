"use strict";

const electron = require("electron");
const core = require("./app");
const Log = require("./logger");
const { applyElectronSwitches } = require("./electron_helper");
const { getServerPort } = require("#server_functions");

// Konfiguration
let config = process.env.config ? JSON.parse(process.env.config) : {};
// Modul zur Steuerung des Anwendungslebenszyklus.
const app = electron.app;

/*
 * Standardmässig wird Electron mit dem Flag --disable-gpu gestartet. Wenn die GPU aktiv sein soll,
 * muss beim Start die Umgebungsvariable ELECTRON_ENABLE_GPU=1 gesetzt werden.
 * Weitere Infos: https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering
 */
if (process.env.ELECTRON_ENABLE_GPU !== "1") {
	app.disableHardwareAcceleration();
}

// Modul zum Erzeugen des nativen Browserfensters.
const BrowserWindow = electron.BrowserWindow;

/*
 * Eine globale Referenz auf das Fensterobjekt behalten; sonst wird das Fenster
 * automatisch geschlossen, wenn das JavaScript-Objekt vom Garbage Collector entfernt wird.
 */
let mainWindow;

/**
 * Das Hauptbrowserfenster erzeugen und anzeigen.
 */
const createWindow = () => {

	/*
	 * siehe https://www.electronjs.org/docs/latest/api/screen
	 * Ein Fenster erzeugen, das den verfügbaren Arbeitsbereich des Bildschirms füllt.
	 */
	let electronSize = { width: 800, height: 600 };
	try {
		electronSize = electron.screen.getPrimaryDisplay().workAreaSize;
	} catch {
		Log.warn("Could not get display size, using defaults ...");
	}

	applyElectronSwitches(app.commandLine, config.electronSwitches);
	const electronOptionsDefaults = {
		width: electronSize.width,
		height: electronSize.height,
		icon: "favicon.svg",
		x: 0,
		y: 0,
		darkTheme: true,
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			zoomFactor: config.zoom
		},
		backgroundColor: "#000000",
		show: false,
		frame: false,
		transparent: true,
		hasShadow: false,
		fullscreen: true
	};

	const electronOptions = Object.assign({}, electronOptionsDefaults, config.electronOptions);

	if (process.env.MOCK_DATE !== undefined) {
		// wenn Tests laufen und das aktuelle Datum simuliert werden soll
		const fakeNow = new Date(process.env.MOCK_DATE).valueOf();
		Date = class extends Date {
			constructor (...args) {
				if (args.length === 0) {
					super(fakeNow);
				} else {
					super(...args);
				}
			}
		};
		const __DateNowOffset = fakeNow - Date.now();
		const __DateNow = Date.now;
		Date.now = () => __DateNow() + __DateNowOffset;
	}

	// Das Browserfenster erzeugen.
	mainWindow = new BrowserWindow(electronOptions);

	/*
	 * und die index.html der App laden.
	 * Wenn config.address nicht definiert oder eine leere Zeichenkette ist (Lauschen auf allen Schnittstellen), mit localhost verbinden
	 */

	let prefix;
	if (config.tls || config.useHttps) {
		prefix = "https://";
	} else {
		prefix = "http://";
	}

	if (config.address === undefined || config.address === "" || config.address === "0.0.0.0" || config.address === "::") {
		config.address = "localhost";
	}
	const port = getServerPort(config);
	mainWindow.loadURL(`${prefix}${config.address}:${port}`);

	// DevTools öffnen, wenn mit "node --run start:dev" gestartet
	if (process.argv.includes("dev")) {
		if (process.env.mmTestMode) {
			// wenn Tests laufen
			const devtools = new BrowserWindow(electronOptions);
			mainWindow.webContents.setDevToolsWebContents(devtools.webContents);
		}
		mainWindow.webContents.openDevTools();
	}

	// Mausbewegung simulieren, um den schwarzen Cursor beim Start auszublenden
	mainWindow.webContents.on("dom-ready", () => {
		mainWindow.webContents.sendInputEvent({ type: "mouseMove", x: 0, y: 0 });
	});

	// Handler für Fensterereignisse setzen.
	mainWindow.on("closed", () => {
		mainWindow = null;
	});

	// Antwort-Header entfernen, die das Einbetten von Seiten in iframes verhindern, falls konfiguriert
	mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
		let curHeaders = details.responseHeaders;
		if (config.ignoreXOriginHeader) {
			curHeaders = Object.fromEntries(Object.entries(curHeaders).filter((header) => !(/x-frame-options/i).test(header[0])));
		}

		if (config.ignoreContentSecurityPolicy) {
			curHeaders = Object.fromEntries(Object.entries(curHeaders).filter((header) => !(/content-security-policy/i).test(header[0])));
		}

		callback({ responseHeaders: curHeaders });
	});

	mainWindow.once("ready-to-show", () => {
		mainWindow.show();
	});
};

// Beenden, wenn alle Fenster geschlossen sind.
app.on("window-all-closed", () => {
	if (process.env.mmTestMode) {
		// wenn Tests laufen
		app.quit();
	} else {
		createWindow();
	}
});

app.on("activate", () => {

	/*
	 * Unter OS X ist es üblich, ein Fenster in der App neu zu erzeugen, wenn das
	 * Dock-Symbol angeklickt wird und keine anderen Fenster offen sind.
	 */
	if (mainWindow === null) {
		createWindow();
	}
});

/*
 * Electron leitet SIGINT (und andere Beendigungssignale) an die Beendigungssequenz der App weiter,
 * wodurch dieses "before-quit"-Ereignis ausgelöst wird. Dieser Handler ruft die
 * stop-Funktion jedes node_helper auf, falls sie existiert.
 * Hinzugefügt zur Behebung von #1056 (keine Methode zum geordneten Herunterfahren der Module beim Beenden).
 *
 * Hinweis: Dies wird nur bei Electron verwendet. Andernfalls
 * wird core.stop() von process.on("SIGINT"... in `app.js` aufgerufen
 */
app.on("before-quit", async (event) => {
	Log.log("Shutting down server...");
	event.preventDefault();
	setTimeout(() => {
		process.exit(0);
	}, 3000); // Nach 3 Sekunden zwangsweise beenden.
	await core.stop();
	process.exit(0);
});

/**
 * Fehler bei selbstsignierten Zertifikaten behandeln
 */
app.on("certificate-error", (event, webContents, url, error, certificate, callback) => {
	event.preventDefault();
	callback(true);
});

/**
 * Electron starten: den reinen Client-Viewer und/oder die vollständige Kernanwendung starten.
 */
const bootstrapElectron = async () => {
	if (process.env.clientonly) {
		await app.whenReady();
		Log.log("Launching client viewer application.");
		createWindow();
	}

	/*
	 * Die Kernanwendung starten, wenn der Server auf localhost läuft.
	 * Dies startet alle Node-Helper und den Webserver.
	 */
	if (["localhost", "127.0.0.1", "::1", "::ffff:127.0.0.1", undefined].includes(config.address)) {
		config = await core.start();
		await app.whenReady();
		Log.log("Launching application.");
		createWindow();
	}
};

bootstrapElectron();
