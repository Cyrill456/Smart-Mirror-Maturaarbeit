/* global SunCalc, formatTime */

// DEUTSCH-KOMMENTARE
// Uhr-Modul von MagicMirror.
// Zeigt Uhrzeit und Datum, digital oder analog, und optional Sonnen- und Mondzeiten.

Module.register("clock", {
	// Standardwerte der Modul-Einstellungen.
	defaults: {
		displayType: "digital", // Optionen: digital, analog, both

		timeFormat: globalThis.config.timeFormat,
		timezone: null,

		displaySeconds: true,
		showPeriod: true,
		showPeriodUpper: false,
		clockBold: false,
		showDate: true,
		showTime: true,
		showWeek: false, // Optionen: true, false, 'short'
		dateFormat: "dddd, LL",
		sendNotifications: false,

		/* nur für die analoge Uhr */
		analogSize: "200px",
		analogFace: "simple", // Optionen: 'none', 'simple', 'face-###' (wobei ### von 001 bis 012 geht, beide Grenzen eingeschlossen)
		analogPlacement: "bottom", // Optionen: 'top', 'bottom', 'left', 'right'
		analogShowDate: "top", // VERALTET, kann durch analogPlacement und showTime ersetzt werden, Optionen: false, 'top' oder 'bottom'
		secondsColor: "#888888", // VERALTET, stattdessen CSS verwenden. Klasse "clock-second-digital" für die digitale Uhr, "clock-second" für die analoge Uhr.

		showSunTimes: false, // Optionen: true, false, 'disableNextEvent'
		showMoonTimes: false, // Optionen: false, 'times' (Aufgang/Untergang), 'percent' (beleuchteter Anteil), 'phase' (aktuelle Phase) oder 'both' (Anteil und Phase)
		lat: 47.630539,
		lon: -122.344147
	},
	// Benötigte Skripte festlegen.
	getScripts () {
		return ["moment.js", "moment-timezone.js", "suncalc.js"];
	},
	// Stile festlegen.
	getStyles () {
		return ["clock_styles.css", "font-awesome.css"];
	},
	// Startablauf festlegen.
	start () {
		Log.info(`Starting module: ${this.name}`);

		// Aktualisierungsintervall planen.
		this.second = moment().second();
		this.minute = moment().minute();

		// Berechnen, wie viele Millisekunden bis zur nächsten Aktualisierung vergehen sollen, je nachdem ob Sekunden angezeigt werden
		const delayCalculator = (reducedSeconds) => {
			const EXTRA_DELAY = 50; // Absichtliche, kaum merkbare Verzögerung, damit die Uhr nicht um eine Einheit danebenliegt

			if (this.config.displaySeconds) {
				return 1000 - moment().milliseconds() + EXTRA_DELAY;
			} else {
				return (60 - reducedSeconds) * 1000 - moment().milliseconds() + EXTRA_DELAY;
			}
		};

		// Eine rekursive Timeout-Funktion statt eines Intervalls, damit die Uhr nicht wegdriftet
		const notificationTimer = () => {
			this.updateDom();

			if (this.config.sendNotifications) {
				// Wenn Sekunden angezeigt werden, soll die CLOCK_SECOND-Benachrichtigung gesendet werden (aber nicht, wenn die CLOCK_MINUTE-Benachrichtigung gesendet wird)
				if (this.config.displaySeconds) {
					this.second = moment().second();
					if (this.second !== 0) {
						this.sendNotification("CLOCK_SECOND", this.second);
						setTimeout(notificationTimer, delayCalculator(0));
						return;
					}
				}

				// Wenn sich die Minute geändert hat oder keine Sekunden angezeigt werden, CLOCK_MINUTE-Benachrichtigung senden
				this.minute = moment().minute();
				this.sendNotification("CLOCK_MINUTE", this.minute);
			}

			setTimeout(notificationTimer, delayCalculator(0));
		};

		// Den ersten Timeout mit der Anzahl bereits vergangener Sekunden als
		// reducedSeconds setzen, damit er auslöst, wenn die Minute wechselt
		setTimeout(notificationTimer, delayCalculator(this.second));

		// Sprache setzen.
		moment.locale(globalThis.config.language);
	},
	// DOM-Erzeugung überschreiben.
	getDom () {
		const wrapper = document.createElement("div");
		wrapper.classList.add("clock-grid");

		/************************************
		 * Hüllen für analoge und digitale Uhr erzeugen
		 */
		const analogWrapper = document.createElement("div");
		analogWrapper.className = "clock-circle";
		const digitalWrapper = document.createElement("div");
		digitalWrapper.className = "digital";

		/************************************
		 * Hüllen für die DIGITALE Uhr erzeugen
		 */
		const dateWrapper = document.createElement("div");
		const timeWrapper = document.createElement("div");
		const hoursWrapper = document.createElement("span");
		const minutesWrapper = document.createElement("span");
		const secondsWrapper = document.createElement("sup");
		const periodWrapper = document.createElement("span");
		const sunWrapper = document.createElement("div");
		const moonWrapper = document.createElement("div");
		const weekWrapper = document.createElement("div");

		// Hüllen gestalten
		dateWrapper.className = "date normal medium";
		timeWrapper.className = "time bright large light";
		hoursWrapper.className = "clock-hour-digital";
		minutesWrapper.className = "clock-minute-digital";
		secondsWrapper.className = "clock-second-digital dimmed";
		sunWrapper.className = "sun dimmed small";
		moonWrapper.className = "moon dimmed small";
		weekWrapper.className = "week dimmed medium";

		// Inhalt der Hüllen setzen.
		const now = moment();
		if (this.config.timezone) {
			now.tz(this.config.timezone);
		}

		if (this.config.showDate) {
			dateWrapper.innerHTML = now.format(this.config.dateFormat);
			digitalWrapper.appendChild(dateWrapper);
		}

		if (this.config.displayType !== "analog" && this.config.showTime) {
			let hourSymbol = "HH";
			if (this.config.timeFormat !== 24) {
				hourSymbol = "h";
			}

			hoursWrapper.innerHTML = now.format(hourSymbol);
			minutesWrapper.innerHTML = now.format("mm");

			timeWrapper.appendChild(hoursWrapper);
			if (this.config.clockBold) {
				minutesWrapper.classList.add("bold");
			} else {
				timeWrapper.innerHTML += ":";
			}
			timeWrapper.appendChild(minutesWrapper);
			secondsWrapper.innerHTML = now.format("ss");
			if (this.config.showPeriodUpper) {
				periodWrapper.innerHTML = now.format("A");
			} else {
				periodWrapper.innerHTML = now.format("a");
			}
			if (this.config.displaySeconds) {
				timeWrapper.appendChild(secondsWrapper);
			}
			if (this.config.showPeriod && this.config.timeFormat !== 24) {
				timeWrapper.appendChild(periodWrapper);
			}
			digitalWrapper.appendChild(timeWrapper);
		}

		/****************************************************************
		 * Hüllen für Sonnenzeiten erzeugen, nur wenn in der Konfiguration angegeben
		 */
		if (this.config.showSunTimes) {
			const sunTimes = SunCalc.getTimes(now, this.config.lat, this.config.lon);
			const isVisible = now.isBetween(sunTimes.sunrise, sunTimes.sunset);
			let sunWrapperInnerHTML = "";

			if (this.config.showSunTimes !== "disableNextEvent") {
				let nextEvent;
				if (now.isBefore(sunTimes.sunrise)) {
					nextEvent = sunTimes.sunrise;
				} else if (now.isBefore(sunTimes.sunset)) {
					nextEvent = sunTimes.sunset;
				} else {
					const tomorrowSunTimes = SunCalc.getTimes(now.clone().add(1, "day"), this.config.lat, this.config.lon);
					nextEvent = tomorrowSunTimes.sunrise;
				}
				const untilNextEvent = moment.duration(moment(nextEvent).diff(now));
				const untilNextEventString = `${untilNextEvent.hours()}h ${untilNextEvent.minutes()}m`;

				sunWrapperInnerHTML = `<span class="${isVisible ? "bright" : ""}"><i class="fas fa-sun" aria-hidden="true"></i> ${untilNextEventString}</span>`;
			}

			sunWrapperInnerHTML += `<span><i class="fas fa-arrow-up" aria-hidden="true"></i> ${formatTime(this.config, sunTimes.sunrise)}</span>`
			  + `<span><i class="fas fa-arrow-down" aria-hidden="true"></i> ${formatTime(this.config, sunTimes.sunset)}</span>`;

			sunWrapper.innerHTML = sunWrapperInnerHTML;
			digitalWrapper.appendChild(sunWrapper);
		}

		/****************************************************************
		 * Hüllen für Mondzeiten erzeugen, nur wenn in der Konfiguration angegeben
		 */
		if (this.config.showMoonTimes) {
			const moonIllumination = SunCalc.getMoonIllumination(now.toDate());
			const moonTimes = SunCalc.getMoonTimes(now, this.config.lat, this.config.lon);
			const moonRise = moonTimes.rise;
			let moonSet;
			if (moment(moonTimes.set).isAfter(moonTimes.rise)) {
				moonSet = moonTimes.set;
			} else {
				const nextMoonTimes = SunCalc.getMoonTimes(now.clone().add(1, "day"), this.config.lat, this.config.lon);
				moonSet = nextMoonTimes.set;
			}
			const isVisible = now.isBetween(moonRise, moonSet) || moonTimes.alwaysUp === true;
			const showFraction = ["both", "percent"].includes(this.config.showMoonTimes);
			const showUnicode = ["both", "phase"].includes(this.config.showMoonTimes);
			const illuminatedFractionString = `${Math.round(moonIllumination.fraction * 100)}%`;
			const image = showUnicode ? [..."🌑🌒🌓🌔🌕🌖🌗🌘"][Math.floor(moonIllumination.phase * 8)] : "<i class=\"fas fa-moon\" aria-hidden=\"true\"></i>";

			moonWrapper.innerHTML
				= `<span class="${isVisible ? "bright" : ""}">${image} ${showFraction ? illuminatedFractionString : ""}</span>`
				  + `<span><i class="fas fa-arrow-up" aria-hidden="true"></i> ${moonRise ? formatTime(this.config, moonRise) : "..."}</span>`
				  + `<span><i class="fas fa-arrow-down" aria-hidden="true"></i> ${moonSet ? formatTime(this.config, moonSet) : "..."}</span>`;
			digitalWrapper.appendChild(moonWrapper);
		}

		if (this.config.showWeek) {
			if (this.config.showWeek === "short") {
				weekWrapper.innerHTML = this.translate("WEEK_SHORT", { weekNumber: now.week() });
			} else {
				weekWrapper.innerHTML = this.translate("WEEK", { weekNumber: now.week() });
			}

			digitalWrapper.appendChild(weekWrapper);
		}

		/****************************************************************
		 * Hüllen für die ANALOGE Uhr erzeugen, nur wenn in der Konfiguration angegeben
		 */
		if (this.config.displayType !== "digital") {
			// Wenn es nicht 'digital' ist, wurde auch eine analoge Uhr angefordert

			// Den Grad-Versatz für jeden Zeiger der Uhr berechnen
			if (this.config.timezone) {
				now.tz(this.config.timezone);
			}
			const second = now.seconds() * 6,
				minute = now.minute() * 6 + second / 60,
				hour = ((now.hours() % 12) / 12) * 360 + 90 + minute / 12;

			// Hüllen erzeugen
			analogWrapper.style.width = this.config.analogSize;
			analogWrapper.style.height = this.config.analogSize;

			if (this.config.analogFace !== "" && this.config.analogFace !== "simple" && this.config.analogFace !== "none") {
				analogWrapper.style.background = `url(${this.data.path}faces/${this.config.analogFace}.svg)`;
				analogWrapper.style.backgroundSize = "100%";

				// Die folgende Zeile löst das Problem: https://github.com/MagicMirrorOrg/MagicMirror/issues/611
				// analogWrapper.style.border = "1px solid black";
				analogWrapper.style.border = "rgba(0, 0, 0, 0.1)"; //Aktualisierte Korrektur für Issue 611, wenn nicht-schwarze Hintergründe verwendet werden
			} else if (this.config.analogFace !== "none") {
				analogWrapper.style.border = "2px solid white";
			}
			const clockFace = document.createElement("div");
			clockFace.className = "clock-face";

			const clockHour = document.createElement("div");
			clockHour.id = "clock-hour";
			clockHour.style.transform = `rotate(${hour}deg)`;
			clockHour.className = "clock-hour";
			const clockMinute = document.createElement("div");
			clockMinute.id = "clock-minute";
			clockMinute.style.transform = `rotate(${minute}deg)`;
			clockMinute.className = "clock-minute";

			// Analoge Hüllen zusammenfügen
			clockFace.appendChild(clockHour);
			clockFace.appendChild(clockMinute);

			if (this.config.displaySeconds) {
				const clockSecond = document.createElement("div");
				clockSecond.id = "clock-second";
				clockSecond.style.transform = `rotate(${second}deg)`;
				clockSecond.className = "clock-second";
				clockSecond.style.backgroundColor = this.config.secondsColor; /* VERALTET, wird in einer späteren Version entfernt, stattdessen CSS verwenden */
				clockFace.appendChild(clockSecond);
			}
			analogWrapper.appendChild(clockFace);
		}

		/*******************************************
		 * Platzierung aktualisieren, altes analogShowDate beachten, auch wenn es nicht mehr nötig ist
		 */
		if (this.config.displayType === "analog") {
			// Nur eine analoge Uhr anzeigen
			if (this.config.showDate) {
				// Datum zur analogen Uhr hinzufügen
				dateWrapper.innerHTML = now.format(this.config.dateFormat);
				wrapper.appendChild(dateWrapper);
			}
			if (this.config.analogShowDate === "bottom") {
				wrapper.classList.add("clock-grid-bottom");
			} else if (this.config.analogShowDate === "top") {
				wrapper.classList.add("clock-grid-top");
			}
			wrapper.appendChild(analogWrapper);
		} else if (this.config.displayType === "digital") {
			wrapper.appendChild(digitalWrapper);
		} else if (this.config.displayType === "both") {
			wrapper.classList.add(`clock-grid-${this.config.analogPlacement}`);
			wrapper.appendChild(analogWrapper);
			wrapper.appendChild(digitalWrapper);
		}

		// Die Hülle an das DOM zurückgeben.
		return wrapper;
	}
});
