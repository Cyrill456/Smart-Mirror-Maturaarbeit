/* global Cron */

// DEUTSCH-KOMMENTARE
// Kompliment-Modul von MagicMirror.
// Zeigt kurze Sprüche, die zur Tageszeit, zum Wetter oder zu besonderen Tagen passen.

Module.register("compliments", {
	// Standardwerte der Modul-Einstellungen.
	defaults: {
		compliments: {
			anytime: ["Hey there!", "Looking good!"],
			morning: ["Good morning!", "Enjoy your day!", "How was your sleep?"],
			afternoon: ["Hello!", "Looking good!", "Looking good today!"],
			evening: ["Good evening!", "You look nice!", "Looking good!"],
			"....-01-01": ["Happy new year!"]
		},
		updateInterval: 30000,
		remoteFile: null,
		remoteFileRefreshInterval: 0,
		fadeSpeed: 4000,
		morningStartTime: 3,
		morningEndTime: 12,
		afternoonStartTime: 12,
		afternoonEndTime: 17,
		random: true,
		specialDayUnique: false
	},
	compliments_new: null,
	refreshMinimumDelay: 15 * 60 * 1000, // 15 Minuten
	lastIndexUsed: -1,
	// Aktuelles Wetter vom Modul setzen
	currentWeatherType: "",
	cron_regex: /^(((\d+,)+\d+|((\d+|[*])[/]\d+|((JAN|FEB|APR|MA[RY]|JU[LN]|AUG|SEP|OCT|NOV|DEC)(-(JAN|FEB|APR|MA[RY]|JU[LN]|AUG|SEP|OCT|NOV|DEC))?))|(\d+-\d+)|\d+(-\d+)?[/]\d+(-\d+)?|\d+|[*]|(MON|TUE|WED|THU|FRI|SAT|SUN)(-(MON|TUE|WED|THU|FRI|SAT|SUN))?) ?){5}$/i,
	date_regex: "[1-9.][0-9.][0-9.]{2}-([0][1-9]|[1][0-2])-([1-2][0-9]|[0][1-9]|[3][0-1])",
	pre_defined_types: ["anytime", "morning", "afternoon", "evening"],
	// Benötigte Skripte festlegen.
	getScripts () {
		return ["croner.js", "moment.js"];
	},

	// Startablauf festlegen.
	async start () {
		Log.info(`Starting module: ${this.name}`);

		this.lastComplimentIndex = -1;

		if (this.config.remoteFile !== null) {
			const response = await this.loadComplimentFile();
			this.config.compliments = JSON.parse(response);
			this.updateDom();
			if (this.config.remoteFileRefreshInterval !== 0) {
				if ((this.config.remoteFileRefreshInterval >= this.refreshMinimumDelay) || window.mmTestMode === "true") {
					setInterval(async () => {
						const response = await this.loadComplimentFile();
						if (response) {
							this.compliments_new = JSON.parse(response);
						}
						else {
							Log.error(`[compliments] ${this.name} remoteFile refresh failed`);
						}
					},
					this.config.remoteFileRefreshInterval);
				} else {
					Log.error(`[compliments] ${this.name} remoteFileRefreshInterval less than minimum`);
				}
			}
		}
		let minute_sync_delay = 1;
		// alle eingerichteten Zeit-Einträge durchgehen
		for (const m of Object.keys(this.config.compliments)) {
			// wenn es ein Cron-Eintrag ist
			if (this.isCronEntry(m)) {
				// den Intervallzyklus an die Minute anpassen
				minute_sync_delay = (60 - (moment().second())) * 1000;
				break;
			}
		}
		// Aktualisierungs-Timer planen. Bei Bedarf an den Minutenbeginn anpassen, damit minutenbasierte Ereignisse zum Minutenbeginn passieren
		setTimeout(() => {
			setInterval(() => {
				this.updateDom(this.config.fadeSpeed);
			}, this.config.updateInterval);
		},
		minute_sync_delay);
	},

	// prüfen, ob dieser Eintrag ein Cron-Eintrag mit Leerzeichen sein könnte
	isCronEntry (entry) {
		return entry.includes(" ");
	},

	/**
	 * @param {string} cronExpression Der Cron-Ausdruck. Siehe https://croner.56k.guru/usage/pattern/
	 * @param {Date} [timestamp] Der zu prüfende Zeitpunkt. Standard ist die aktuelle Zeit.
	 * @returns {number} Die Anzahl Sekunden bis zum nächsten Cron-Lauf.
	 */
	getSecondsUntilNextCronRun (cronExpression, timestamp = new Date()) {
		// Nötig für Genauigkeit auf die Sekunde
		const adjustedTimestamp = new Date(timestamp.getTime() - 1000);

		// https://www.npmjs.com/package/croner
		const cronJob = new Cron(cronExpression);
		const nextRunTime = cronJob.nextRun(adjustedTimestamp);

		const secondsDelta = (nextRunTime - adjustedTimestamp) / 1000;
		return secondsDelta;
	},

	/**
	 * Erzeugt einen zufälligen Index für eine Liste von Komplimenten.
	 * @param {string[]} compliments Array mit Komplimenten.
	 * @returns {number} ein zufälliger Index des gegebenen Arrays
	 */
	randomIndex (compliments) {
		if (compliments.length <= 1) {
			return 0;
		}

		const generate = () => {
			return Math.floor(Math.random() * compliments.length);
		};

		let complimentIndex = generate();

		while (complimentIndex === this.lastComplimentIndex) {
			complimentIndex = generate();
		}

		this.lastComplimentIndex = complimentIndex;

		return complimentIndex;
	},

	/**
	 * Holt ein Array mit Komplimenten für die Tageszeit.
	 * @returns {string[]} Array mit Komplimenten für die Tageszeit.
	 */
	complimentArray () {
		const now = moment();
		const hour = now.hour();
		const date = now.format("YYYY-MM-DD");
		let compliments = [];

		// Komplimente zur Tageszeit hinzufügen
		let timeOfDay;
		if (hour >= this.config.morningStartTime && hour < this.config.morningEndTime) {
			timeOfDay = "morning";
		} else if (hour >= this.config.afternoonStartTime && hour < this.config.afternoonEndTime) {
			timeOfDay = "afternoon";
		} else {
			timeOfDay = "evening";
		}

		if (this.config.compliments.hasOwnProperty(timeOfDay)) {
			compliments = [...this.config.compliments[timeOfDay]];
		}

		// Komplimente anhand des Wetters hinzufügen
		if (this.currentWeatherType in this.config.compliments) {
			Array.prototype.push.apply(compliments, this.config.compliments[this.currentWeatherType]);
			// wenn die vordefinierte Liste ihn (noch) nicht enthält
			if (!this.pre_defined_types.includes(this.currentWeatherType)) {
				// ihn hinzufügen
				this.pre_defined_types.push(this.currentWeatherType);
			}
		}

		// Komplimente für jederzeit hinzufügen
		Array.prototype.push.apply(compliments, this.config.compliments.anytime);

		// die Liste nur der Datums-Schlüssel holen
		const temp_list = Object.keys(this.config.compliments).filter((k) => {
			if (this.pre_defined_types.includes(k)) return false;
			else return true;
		});

		const date_compliments = [];
		// Komplimente für besondere Tage/Zeiten hinzufügen
		for (const entry of temp_list) {
			// prüfen, ob das ein Cron-Eintrag sein könnte
			if (this.isCronEntry(entry)) {
				// sicherstellen, dass der reguläre Ausdruck gültig ist
				if (new RegExp(this.cron_regex).test(entry)) {
					// prüfen, ob wir im Zeitbereich des Cron-Eintrags sind
					if (this.getSecondsUntilNextCronRun(entry, now.set("seconds", 0).toDate()) <= 1) {
						// wenn ja, dessen Hinweis-Einträge verwenden
						Array.prototype.push.apply(date_compliments, this.config.compliments[entry]);
					}
				} else Log.error(`[compliments] cron syntax invalid=${JSON.stringify(entry)}`);
			} else if (new RegExp(entry).test(date)) {
				Array.prototype.push.apply(date_compliments, this.config.compliments[entry]);
			}
		}

		// wenn Datums-Komplimente gefunden wurden
		if (date_compliments.length) {
			// und das Sonder-Flag wahr ist
			if (this.config.specialDayUnique) {
				// die Nicht-Datums-Komplimente löschen, falls vorhanden
				compliments.length = 0;
			}
			// die datumsbasierten Komplimente auf die Liste setzen
			Array.prototype.push.apply(compliments, date_compliments);
		}

		return compliments;
	},

	/**
	 * Holt eine Datei aus dem lokalen Dateisystem
	 * @returns {Promise<string|null>} Aufgelöst mit dem Dateiinhalt oder null bei einem Fehler
	 */
	async loadComplimentFile () {
		const { remoteFile, remoteFileRefreshInterval } = this.config;
		const isRemote = remoteFile.startsWith("http://") || remoteFile.startsWith("https://");
		let url = isRemote ? remoteFile : this.file(remoteFile);

		try {
			// URL prüfen
			const urlObj = new URL(url);
			// Cache-Umgehungsparameter an entfernte URLs anhängen, damit keine zwischengespeicherten Antworten kommen
			if (isRemote && remoteFileRefreshInterval !== 0) {
				urlObj.searchParams.set("dummy", Date.now());
			}
			url = urlObj.toString();
		} catch {
			Log.warn(`[compliments] Invalid URL: ${url}`);
		}

		try {
			const response = await fetch(url);
			if (!response.ok) {
				Log.error(`[compliments] HTTP error: ${response.status} ${response.statusText}`);
				return null;
			}
			return await response.text();
		} catch (error) {
			Log.info("[compliments] fetch failed:", error.message);
			return null;
		}
	},

	/**
	 * Holt ein zufälliges Kompliment.
	 * @returns {string} ein Kompliment
	 */
	getRandomCompliment () {
		// die aktuelle Liste der Tageszeit-Komplimente holen
		const compliments = this.complimentArray();
		// Variable für den Index der nächsten anzuzeigenden Nachricht
		let index;
		// wird zufällig gewählt
		if (this.config.random) {
			// ja
			index = this.randomIndex(compliments);
		} else {
			// nein, der Reihe nach
			// bei der Reihenfolge nicht über das Ende hinausgehen
			index = this.lastIndexUsed >= compliments.length - 1 ? 0 : ++this.lastIndexUsed;
		}

		return compliments[index] || "";
	},

	// DOM-Erzeugung überschreiben.
	getDom () {
		const wrapper = document.createElement("div");
		wrapper.className = this.config.classes ? this.config.classes : "thin xlarge bright pre-line";
		// den Kompliment-Text holen
		const complimentText = this.getRandomCompliment();
		// ihn an Zeilenumbrüchen in Teile zerlegen
		const parts = complimentText.split("\n");
		// ein Span erzeugen, das das Kompliment hält
		const compliment = document.createElement("span");
		// alle Teile des Kompliment-Texts verarbeiten
		for (const part of parts) {
			if (part !== "") {
				// für jeden Teil ein Textelement erzeugen
				compliment.appendChild(document.createTextNode(part));
				// einen Umbruch hinzufügen
				compliment.appendChild(document.createElement("BR"));
			}
		}
		// das Kompliment nur dann zur Hülle hinzufügen, wenn wirklich Text darin steht
		if (compliment.children.length > 0) {
			// den letzten Umbruch entfernen
			compliment.lastElementChild.remove();
			wrapper.appendChild(compliment);
		}
		// wenn eine neue Kompliment-Liste vom Aktualisierungsvorgang geladen wurde
		// das hier tun, damit keine andere Funktion die Kompliment-Liste gerade verwendet
		if (this.compliments_new) {
			// sie verwenden
			if (JSON.stringify(this.config.compliments) !== JSON.stringify(this.compliments_new)) {
				// nur zurücksetzen, wenn sich der Inhalt geändert hat
				this.config.compliments = this.compliments_new;
				// den Index zurücksetzen
				this.lastIndexUsed = -1;
			}
			// die neue Dateiliste leeren, damit zwischen Aktualisierungen nicht unnötig verglichen wird
			this.compliments_new = null;
		}
		// nur im Testmodus
		if (window.mmTestMode === "true") {
			// nach (undokumentiertem) remoteFile2 suchen, um das Laden einer neuen Datei zu testen
			if (this.config.remoteFile2 !== null && this.config.remoteFileRefreshInterval !== 0) {
				// die Datei wechseln, damit sie beim nächsten Mal aus einer geänderten Datei geladen wird
				this.config.remoteFile = this.config.remoteFile2;
			}
		}
		return wrapper;
	},

	// Benachrichtigungs-Handler überschreiben.
	notificationReceived (notification, payload) {
		if (notification === "CURRENTWEATHER_TYPE") {
			this.currentWeatherType = payload.type;
		}
	}
});
