const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");

const providersDir = path.join(__dirname, "providers");

module.exports = NodeHelper.create({
	providers: {},
	lastData: {},

	start () {
		Log.log(`Starting node helper for: ${this.name}`);
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "INIT_WEATHER") {
			Log.log(`Received INIT_WEATHER for instance ${payload.instanceId}`);
			this.initWeatherProvider(payload);
		} else if (notification === "STOP_WEATHER") {
			Log.log(`Received STOP_WEATHER for instance ${payload.instanceId}`);
			this.stopWeatherProvider(payload.instanceId);
		}
		// FETCH_WEATHER wird nicht mehr benötigt - HTTPFetcher übernimmt das periodische Abrufen
	},

	/**
	 * Einen Wetter-Provider initialisieren
	 * @param {object} config Das Konfigurationsobjekt
	 */
	async initWeatherProvider (config) {
		const identifier = typeof config.weatherProvider === "string" ? config.weatherProvider.toLowerCase() : "";
		const instanceId = config.instanceId;

		Log.log(`Attempting to initialize provider ${identifier} for instance ${instanceId}`);

		if (this.providers[instanceId]) {
			Log.log(`Weather provider ${identifier} already initialized for instance ${instanceId}, re-sending WEATHER_INITIALIZED`);
			// Der Client kann neu gestartet sein (z. B. Seite neu geladen) - erneut senden, damit der Ortsname wiederhergestellt wird
			this.sendSocketNotification("WEATHER_INITIALIZED", {
				instanceId,
				locationName: this.providers[instanceId].locationName
			});
			// Zwischengespeicherte Daten sofort senden, damit Clients bei erneuter Verbindung nicht auf den nächsten geplanten Abruf warten
			if (this.lastData[instanceId]) {
				this.sendSocketNotification("WEATHER_DATA", this.lastData[instanceId]);
			}
			return;
		}

		try {
			// Alles ablehnen, was ausserhalb von providersDir aufgelöst würde (Pfad-Traversal)
			const providerPath = path.join(providersDir, `${identifier}.js`);
			if (path.dirname(providerPath) !== providersDir) {
				throw new Error(`Unsupported weather provider: ${config.weatherProvider}`);
			}

			// Das Provider-Modul dynamisch laden
			Log.log(`Loading provider from: ${providerPath}`);
			const ProviderClass = require(providerPath);

			// Provider-Instanz erzeugen
			const provider = new ProviderClass(config);

			// Callbacks vor der Initialisierung einrichten
			provider.setCallbacks(
				(data) => {
					// Bei empfangenen Daten
					const payload = { instanceId, type: config.type, data };
					this.lastData[instanceId] = payload;
					this.sendSocketNotification("WEATHER_DATA", payload);
				},
				(errorInfo) => {
					// Bei Fehler
					this.sendSocketNotification("WEATHER_ERROR", {
						instanceId,
						error: errorInfo.message || "Unknown error",
						translationKey: errorInfo.translationKey
					});
				}
			);

			await provider.initialize();
			this.providers[instanceId] = provider;

			this.sendSocketNotification("WEATHER_INITIALIZED", {
				instanceId,
				locationName: provider.locationName
			});

			// Periodisches Abrufen starten
			provider.start(config.initialLoadDelay);

			Log.log(`Weather provider ${identifier} initialized for instance ${instanceId}`);
		} catch (error) {
			Log.error(`Failed to initialize weather provider ${identifier}:`, error);
			this.sendSocketNotification("WEATHER_ERROR", {
				instanceId,
				error: error.message
			});
		}
	},

	/**
	 * Einen Wetter-Provider stoppen und aufräumen
	 * @param {string} instanceId Die Instanzkennung
	 */
	stopWeatherProvider (instanceId) {
		const provider = this.providers[instanceId];

		if (provider) {
			Log.log(`Stopping weather provider for instance ${instanceId}`);
			provider.stop();
			delete this.providers[instanceId];
			delete this.lastData[instanceId];
		} else {
			Log.warn(`No provider found for instance ${instanceId}`);
		}
	}
});
