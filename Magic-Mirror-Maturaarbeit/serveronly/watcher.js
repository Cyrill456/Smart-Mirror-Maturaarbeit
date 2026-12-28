// Leichten internen Alias-Resolver laden, damit require("logger") funktioniert
require("../js/alias-resolver");

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const Log = require("logger");
const { getConfigFilePath, getServerPort } = require("#server_functions");

const RESTART_DELAY_MS = 500;
const PORT_CHECK_MAX_ATTEMPTS = 20;
const PORT_CHECK_INTERVAL_MS = 500;

let child = null;
let restartTimer = null;
let isShuttingDown = false;
let isRestarting = false;
let serverConfig = null;
const rootDir = path.join(__dirname, "..");

/**
 * Die Serverkonfiguration holen (Port und Adresse)
 * @returns {{port: number, address: string}} Die Serverkonfiguration
 */
const getServerConfig = () => {
	if (serverConfig) return serverConfig;

	try {
		const configPath = getConfigFilePath();
		delete require.cache[require.resolve(configPath)];
		const config = require(configPath);
		serverConfig = {
			port: getServerPort(config),
			address: config.address || "localhost"
		};
	} catch {
		serverConfig = { port: 8080, address: "localhost" };
	}

	return serverConfig;
};

/**
 * Prüfen, ob ein Port an der konfigurierten Adresse verfügbar ist
 * @param {number} port Der zu prüfende Port
 * @returns {Promise<boolean>} True, wenn der Port verfügbar ist
 */
const isPortAvailable = (port) => {
	return new Promise((resolve) => {
		const server = net.createServer();

		server.once("error", () => {
			resolve(false);
		});

		server.once("listening", () => {
			server.close();
			resolve(true);
		});

		// Dieselbe Adresse verwenden, an die der eigentliche Server bindet
		const { address } = getServerConfig();
		server.listen(port, address);
	});
};

/**
 * Warten, bis der Port verfügbar ist
 * @param {number} port Der Port, auf den gewartet wird
 * @param {number} maxAttempts Maximale Anzahl Versuche
 * @returns {Promise<void>}
 */
const waitForPort = async (port, maxAttempts = PORT_CHECK_MAX_ATTEMPTS) => {
	for (let i = 0; i < maxAttempts; i++) {
		if (await isPortAvailable(port)) {
			Log.info(`Port ${port} is now available`);
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, PORT_CHECK_INTERVAL_MS));
	}
	Log.warn(`Port ${port} still not available after ${maxAttempts} attempts`);
};

/**
 * Den Serverprozess starten
 */
const startServer = () => {
	// Node direkt statt über npm starten, um Probleme im Prozessbaum zu vermeiden
	child = spawn("node", ["./serveronly"], {
		stdio: "inherit",
		cwd: path.join(__dirname, "..")
	});

	child.on("error", (error) => {
		Log.error("Failed to start server process:", error.message);
		child = null;
	});

	child.on("exit", (code, signal) => {
		child = null;

		if (isShuttingDown) {
			return;
		}

		if (isRestarting) {
			// Erwarteter Neustart - nicht als Fehler protokollieren
			isRestarting = false;
		} else {
			// Unerwartetes Beenden
			Log.error(`Server exited unexpectedly with code ${code} and signal ${signal}`);
		}
	});
};

/**
 * Reload-Benachrichtigung an alle verbundenen Clients senden
 */
const notifyClientsToReload = () => {
	const { port, address } = getServerConfig();
	const options = {
		hostname: address,
		port: port,
		path: "/reload",
		method: "GET"
	};

	const req = http.request(options, (res) => {
		if (res.statusCode === 200) {
			Log.info("Reload notification sent to clients");
		}
	});

	req.on("error", (err) => {
		// Server läuft möglicherweise noch nicht, ignorieren
		Log.debug(`Could not send reload notification: ${err.message}`);
	});

	req.end();
};

/**
 * Den Serverprozess neu starten
 * @param {string} reason Der Grund für den Neustart
 */
const restartServer = (reason) => {
	if (restartTimer) clearTimeout(restartTimer);

	restartTimer = setTimeout(() => {
		Log.info(reason);

		if (child) {
			isRestarting = true;

			// Den tatsächlich verwendeten Port holen
			const { port } = getServerConfig();

			// Clients vor dem Neustart zum Neuladen auffordern
			notifyClientsToReload();

			// Einmaligen Listener für das Exit-Ereignis einrichten
			child.once("exit", async () => {
				// Warten, bis der Port tatsächlich verfügbar ist
				await waitForPort(port);
				// Konfigurationscache zurücksetzen, falls sie sich geändert hat
				serverConfig = null;
				startServer();
			});

			child.kill("SIGTERM");
		} else {
			startServer();
		}
	}, RESTART_DELAY_MS);
};

/**
 * Eine bestimmte Datei auf Änderungen überwachen und den Server bei Änderung neu starten
 * Überwacht das übergeordnete Verzeichnis, um Editoren mit atomaren Schreibvorgängen zu behandeln
 * @param {string} file Der zu überwachende Dateipfad
 */
const watchFile = (file) => {
	try {
		const fileName = path.basename(file);
		const dirName = path.dirname(file);

		const watcher = fs.watch(dirName, (_eventType, changedFile) => {
			// Nur für die konkrete Datei auslösen, die uns interessiert
			if (changedFile !== fileName) return;

			Log.info(`[watchFile] Change detected in: ${file}`);
			if (restartTimer) clearTimeout(restartTimer);

			restartTimer = setTimeout(() => {
				Log.info(`[watchFile] Triggering restart due to change in: ${file}`);
				restartServer(`File changed: ${path.basename(file)} — restarting...`);
			}, RESTART_DELAY_MS);
		});

		watcher.on("error", (error) => {
			Log.error(`Watcher error for ${file}:`, error.message);
		});

		Log.log(`Watching file: ${file}`);
	} catch (error) {
		Log.error(`Failed to watch file ${file}:`, error.message);
	}
};

startServer();

// Dateiüberwachung anhand der Konfiguration einrichten
try {
	const configPath = getConfigFilePath();
	delete require.cache[require.resolve(configPath)];
	const config = require(configPath);

	let watchTargets = [];
	if (Array.isArray(config.watchTargets) && config.watchTargets.length > 0) {
		watchTargets = config.watchTargets.filter((target) => typeof target === "string" && target.trim() !== "");
	}

	if (watchTargets.length === 0) {
		Log.warn("Watch mode is enabled but no watchTargets are configured. No files will be monitored. Set the watchTargets array in your config.js to enable file watching.");
	}

	Log.log(`Watch mode enabled. Watching ${watchTargets.length} file(s)`);

	// Jede Zieldatei überwachen
	for (const target of watchTargets) {
		const targetPath = path.isAbsolute(target)
			? target
			: path.join(rootDir, target);

		// Prüfen, ob die Datei existiert
		if (!fs.existsSync(targetPath)) {
			Log.warn(`Watch target does not exist: ${targetPath}`);
			continue;
		}

		// Prüfen, ob es eine Datei ist (Verzeichnisse werden nicht unterstützt)
		const stats = fs.statSync(targetPath);
		if (stats.isFile()) {
			watchFile(targetPath);
		} else {
			Log.warn(`Watch target is not a file (directories not supported): ${targetPath}`);
		}
	}
} catch {
	// Konfigurationsdatei fehlt oder ist ungültig, Fallback-Ziele verwenden
	Log.warn("Could not load watchTargets from config.");
}

process.on("SIGINT", () => {
	isShuttingDown = true;
	if (restartTimer) clearTimeout(restartTimer);
	if (child) child.kill("SIGTERM");
	process.exit(0);
});
