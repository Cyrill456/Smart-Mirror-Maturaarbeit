/* global WeatherUtils, WeatherObject, formatTime */

Module.register("weather", {
	// Standard-Modulkonfiguration.
	defaults: {
		weatherProvider: "openweathermap",
		roundTemp: false,
		type: "current", // current, forecast, daily (entspricht forecast), hourly
		lang: globalThis.config.language,
		units: globalThis.config.units,
		tempUnits: globalThis.config.units,
		windUnits: globalThis.config.units,
		timeFormat: globalThis.config.timeFormat,
		updateInterval: 10 * 60 * 1000, // alle 10 Minuten
		animationSpeed: 1000,
		showFeelsLike: true,
		showHumidity: "none", // mögliche Optionen für "current"-Wetter sind "none", "wind", "temp", "feelslike" oder "below", für "hourly"-Wetter "none" oder "true"
		hideZeroes: false, // Nullen (und leere Spalten) bei hourly ausblenden, derzeit nur für Niederschlag
		showIndoorHumidity: false,
		showIndoorTemperature: false,
		allowOverrideNotification: false,
		showPeriod: true,
		showPeriodUpper: false,
		showPrecipitationAmount: false,
		showPrecipitationProbability: false,
		showUVIndex: false,
		showSun: true,
		showWindDirection: true,
		showWindDirectionAsArrow: false,
		degreeLabel: false,
		decimalSymbol: ".",
		maxNumberOfDays: 5,
		maxEntries: 5,
		ignoreToday: false,
		fade: true,
		fadePoint: 0.25, // Beginnt bei 1/4 der Liste.
		initialLoadDelay: 0, // 0 Sekunden Verzögerung
		appendLocationNameToHeader: true,
		calendarClass: "calendar",
		tableClass: "small",
		onlyTemp: false,
		colored: false,
		absoluteDates: false,
		forecastDateFormat: "ddd", // Format für die Anzeige des Vorhersagedatums, z. B. "ddd" = Mon, "dddd" = Monday, "D MMM" = 18 Oct
		hourlyForecastIncrements: 1,
		themeDir: "",
		themeCustomScripts: []
	},

	// Moduleigenschaften (alle Provider laufen serverseitig)
	instanceId: null,
	fetchedLocationName: null,
	currentWeatherObject: null,
	weatherForecastArray: null,
	weatherHourlyArray: null,

	// Kann vom Provider genutzt werden, um den Ort eines Ereignisses anzuzeigen, wenn nichts anderes angegeben ist
	firstEvent: null,

	getThemeDir () {
		const td = this.config.themeDir.replace(/\/+$/, "");
		if (td.length > 0) {
			return `${td}/`;
		} else {
			return "";
		}
	},

	// Erforderliche Skripte festlegen.
	getStyles () {
		return ["font-awesome.css", "weather-icons.css", `${this.getThemeDir()}weather.css`];
	},

	// Die Skripte zurückgeben, die das Wettermodul benötigt.
	getScripts () {
		// Nur clientseitige Abhängigkeiten für die Darstellung laden
		// Alle Provider laufen serverseitig über node_helper
		const resArr = ["moment.js", "weatherutils.js", "weatherobject.js", "suncalc.js"];
		this.config.themeCustomScripts.forEach((element) => {
			resArr.push(`${this.getThemeDir()}${element}`);
		});
		return resArr;
	},

	// Methode getHeader überschreiben.
	getHeader () {
		if (this.config.appendLocationNameToHeader) {
			const locationName = this.fetchedLocationName || "";

			if (this.data.header && locationName) return `${this.data.header} ${locationName}`;
			else if (locationName) return locationName;
		}

		return this.data.header ? this.data.header : "";
	},

	// Das Wettermodul starten.
	start () {
		moment.locale(this.config.lang);

		if (this.config.useKmh) {
			Log.warn("[weather] Deprecation warning: Your are using the deprecated config values 'useKmh'. Please switch to windUnits!");
			this.windUnits = "kmh";
		} else if (this.config.useBeaufort) {
			Log.warn("[weather] Deprecation warning: Your are using the deprecated config values 'useBeaufort'. Please switch to windUnits!");
			this.windUnits = "beaufort";
		}
		if (typeof this.config.showHumidity === "boolean") {
			Log.warn("[weather] Deprecation warning: Please consider updating showHumidity to the new style (config string).");
			this.config.showHumidity = this.config.showHumidity ? "wind" : "none";
		}

		// Alle Provider laufen serverseitig: stabile Kennung verwenden, damit erneute Verbindungen keine doppelten HTTPFetcher erzeugen
		this.instanceId = this.identifier;

		if (window.initWeatherTheme) window.initWeatherTheme(this);

		Log.log(`[weather] Initializing server-side provider with instance ID: ${this.instanceId}`);

		this.sendSocketNotification("INIT_WEATHER", {
			instanceId: this.instanceId,
			weatherProvider: this.config.weatherProvider,
			...this.config
		});

		// Serverseitiges Abrufen - keine clientseitige Planung nötig

		// Eigene Filter hinzufügen
		this.addFilters();
	},

	// Aufräumen beim Ausblenden/Anhalten des Moduls
	stop () {
		if (this.instanceId) {
			this.sendSocketNotification("STOP_WEATHER", {
				instanceId: this.instanceId
			});
		}
	},

	// Benachrichtigungs-Handler überschreiben.
	notificationReceived (notification, payload, sender) {
		if (notification === "CALENDAR_EVENTS") {
			const senderClasses = sender.data.classes.toLowerCase().split(" ");
			if (senderClasses.indexOf(this.config.calendarClass.toLowerCase()) !== -1) {
				this.firstEvent = null;
				for (const event of payload) {
					if (event.location || event.geo) {
						this.firstEvent = event;
						Log.debug("[weather] First upcoming event with location: ", event);
						break;
					}
				}
			}
		} else if (notification === "INDOOR_TEMPERATURE") {
			this.indoorTemperature = this.roundValue(payload);
			this.updateDom(300);
		} else if (notification === "INDOOR_HUMIDITY") {
			this.indoorHumidity = this.roundValue(payload);
			this.updateDom(300);
		} else if (notification === "CURRENT_WEATHER_OVERRIDE" && this.config.allowOverrideNotification) {
			// Aktuelles Wetter mit Daten von lokalen Sensoren überschreiben
			if (this.currentWeatherObject) {
				Object.assign(this.currentWeatherObject, payload);
				this.updateDom(this.config.animationSpeed);
			}
		}
	},

	// Socket-Benachrichtigungen von node_helper verarbeiten
	socketNotificationReceived (notification, payload) {
		if (payload.instanceId !== this.instanceId) {
			return;
		}

		if (notification === "WEATHER_INITIALIZED") {
			Log.log(`[weather] Provider initialized, location: ${payload.locationName}`);
			this.fetchedLocationName = payload.locationName;
			this.updateDom();
			// Serverseitiges Abrufen - HTTPFetcher sendet WEATHER_DATA automatisch
		} else if (notification === "WEATHER_DATA") {
			this.handleWeatherData(payload);
		} else if (notification === "WEATHER_ERROR") {
			Log.error("[weather] Error from node_helper:", payload.error);
		}
	},

	handleWeatherData (payload) {
		const { type, data } = payload;

		if (!data) {
			return;
		}

		// Einfache Objekte in WeatherObject-Instanzen umwandeln
		switch (type) {
			case "current":
				this.currentWeatherObject = this.createWeatherObject(data);
				break;
			case "forecast":
			case "daily":
				this.weatherForecastArray = data.map((d) => this.createWeatherObject(d));
				break;
			case "hourly":
				this.weatherHourlyArray = data.map((d) => this.createWeatherObject(d));
				break;
			default:
				Log.warn(`Unknown weather data type: ${type}`);
				break;
		}

		this.updateAvailable();
	},

	createWeatherObject (data) {
		const weather = new WeatherObject();
		Object.assign(weather, {
			...data,
			// In moment-Objekte umwandeln, damit die Vorlage kompatibel bleibt
			date: data.date ? moment(data.date) : null,
			sunrise: data.sunrise ? moment(data.sunrise) : null,
			sunset: data.sunset ? moment(data.sunset) : null
		});
		return weather;
	},

	// Die Vorlage je nach Anzeigetyp auswählen.
	getTemplate () {
		switch (this.config.type.toLowerCase()) {
			case "current":
				return `${this.getThemeDir()}current.njk`;
			case "hourly":
				return `${this.getThemeDir()}hourly.njk`;
			case "daily":
			case "forecast":
				return `${this.getThemeDir()}forecast.njk`;
			//Ungültige Werte sollen das "Loading..." aus forecast verwenden
			default:
				return `${this.getThemeDir()}forecast.njk`;
		}
	},

	// Alle Daten zur Vorlage hinzufügen.
	getTemplateData () {
		const now = new Date();
		// Vergangene Einträge herausfiltern, aber die aktuelle Stunde behalten (z. B. 0:00 um 0:10 anzeigen).
		// Das sorgt für einheitliches Verhalten bei allen Providern, unabhängig davon,
		// ob ein Provider vergangene Einträge selbst filtert.
		const startOfHour = new Date(now);
		startOfHour.setMinutes(0, 0, 0);
		const upcomingHourlyData = this.weatherHourlyArray
			?.filter((entry) => entry.date?.valueOf() >= startOfHour.getTime());
		const hourlySourceData = upcomingHourlyData?.length ? upcomingHourlyData : this.weatherHourlyArray;

		const increment = this.config.hourlyForecastIncrements;
		const keepByConfiguredIncrement = (_entry, index) => {
			// Das bestehende Versatzverhalten von hourlyForecastIncrements beibehalten.
			return (index + 1) % increment === increment - 1;
		};

		const hourlyData = hourlySourceData?.filter(keepByConfiguredIncrement);

		return {
			config: this.config,
			current: this.currentWeatherObject,
			forecast: this.weatherForecastArray,
			hourly: hourlyData,
			indoor: {
				humidity: this.indoorHumidity,
				temperature: this.indoorTemperature
			}
		};
	},

	// Was tun, wenn der Wetter-Provider neue Informationen hat?
	updateAvailable () {
		Log.log("[weather] New weather information available.");
		if (window.updateWeatherTheme) {
			window.updateWeatherTheme(this);
		} else {
			this.updateDom(300);
		}

		const currentWeather = this.currentWeatherObject;

		if (currentWeather) {
			this.sendNotification("CURRENTWEATHER_TYPE", { type: currentWeather.weatherType?.replace("-", "_") });
		}

		const notificationPayload = {
			currentWeather: this.config.units === "imperial"
				? WeatherUtils.convertWeatherObjectToImperial(currentWeather?.simpleClone()) ?? null
				: currentWeather?.simpleClone() ?? null,
			forecastArray: this.config.units === "imperial"
				? this.getForecastArray()?.map((ar) => WeatherUtils.convertWeatherObjectToImperial(ar.simpleClone())) ?? []
				: this.getForecastArray()?.map((ar) => ar.simpleClone()) ?? [],
			hourlyArray: this.config.units === "imperial"
				? this.getHourlyArray()?.map((ar) => WeatherUtils.convertWeatherObjectToImperial(ar.simpleClone())) ?? []
				: this.getHourlyArray()?.map((ar) => ar.simpleClone()) ?? [],
			locationName: this.fetchedLocationName,
			providerName: this.config.weatherProvider
		};

		this.sendNotification("WEATHER_UPDATED", notificationPayload);
	},

	getForecastArray () {
		return this.weatherForecastArray;
	},

	getHourlyArray () {
		return this.weatherHourlyArray;
	},

	// scheduleUpdate entfernt - alle Provider nutzen serverseitiges Abrufen über HTTPFetcher

	roundValue (temperature) {
		if (temperature === null || temperature === undefined) {
			return "";
		}
		const decimals = this.config.roundTemp ? 0 : 1;
		const roundValue = parseFloat(temperature).toFixed(decimals);
		if (roundValue === "NaN") {
			return "";
		}
		return roundValue === "-0" ? 0 : roundValue;
	},

	addFilters () {
		this.nunjucksEnvironment().addFilter(
			"formatTime",
			(date) => {
				return formatTime(this.config, date);
			}
		);

		this.nunjucksEnvironment().addFilter(
			"unit",
			(value, type, valueUnit) => {
				let formattedValue;
				if (type === "temperature") {
					if (value === null || value === undefined) {
						formattedValue = "";
					} else {
						formattedValue = `${this.roundValue(WeatherUtils.convertTemp(value, this.config.tempUnits))}°`;
						if (this.config.degreeLabel) {
							if (this.config.tempUnits === "metric") {
								formattedValue += "C";
							} else if (this.config.tempUnits === "imperial") {
								formattedValue += "F";
							} else {
								formattedValue += "K";
							}
						}
					}
				} else if (type === "precip") {
					if (value === null || isNaN(value)) {
						formattedValue = "";
					} else {
						formattedValue = WeatherUtils.convertPrecipitationUnit(value, valueUnit, this.config.units);
					}
				} else if (type === "humidity") {
					formattedValue = `${value}%`;
				} else if (type === "wind") {
					formattedValue = WeatherUtils.convertWind(value, this.config.windUnits);
				}
				return formattedValue;
			}
		);

		this.nunjucksEnvironment().addFilter(
			"roundValue",
			(value) => {
				return this.roundValue(value);
			}
		);

		this.nunjucksEnvironment().addFilter(
			"decimalSymbol",
			(value) => {
				return value.toString().replace(/\./g, this.config.decimalSymbol);
			}
		);

		this.nunjucksEnvironment().addFilter(
			"calcNumSteps",
			(forecast) => {
				return Math.min(forecast.length, this.config.maxNumberOfDays);
			}
		);

		this.nunjucksEnvironment().addFilter(
			"calcNumEntries",
			(dataArray) => {
				return Math.min(dataArray.length, this.config.maxEntries);
			}
		);

		this.nunjucksEnvironment().addFilter(
			"opacity",
			(currentStep, numSteps) => {
				if (this.config.fade && this.config.fadePoint < 1) {
					if (this.config.fadePoint < 0) {
						this.config.fadePoint = 0;
					}
					const startingPoint = numSteps * this.config.fadePoint;
					const numFadesteps = numSteps - startingPoint;
					if (currentStep >= startingPoint) {
						return 1 - (currentStep - startingPoint) / numFadesteps;
					} else {
						return 1;
					}
				} else {
					return 1;
				}
			}
		);
	}
});
