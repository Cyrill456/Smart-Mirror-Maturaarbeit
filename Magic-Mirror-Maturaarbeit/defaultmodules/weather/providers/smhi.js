const Log = require("logger");
const { getSunTimes, isDayTime, validateCoordinates } = require("../provider-utils");
const WeatherProvider = require("../weatherprovider");

/**
 * Serverseitiger Wetter-Provider für SMHI (Schwedisches Meteorologisches und Hydrologisches Institut)
 * Nur Schweden, metrisches System
 *
 * API: SNOW1gv1 — https://opendata.smhi.se/metfcst/snow1gv1
 * Migriert von PMP3gv2 (veraltet seit 2026-03-31, liefert HTTP 404)
 *
 * Version: 2.0.1 (2026-04-02)
 *
 * Wichtige Unterschiede zu PMP3gv2:
 * - URL: snow1g/version/1 (vorher pmp3g/version/2)
 * - Zeitschlüssel: "time" (vorher "validTime")
 * - Datenstruktur: flaches Objekt entry.data.X (vorher parameters[].find().values[0])
 * - Parameternamen: lesbar (air_temperature, wind_speed usw.)
 * - Koordinaten: flach [lon, lat] (vorher verschachtelt [[lon, lat]])
 * - Niederschlagstypen: andere Wertzuordnung (1=Regen, nicht Schnee)
 */

/**
 * Ordnet den benutzerseitigen Konfigurationswert precipitationValue den SNOW1gv1-Parameternamen zu.
 * Erhält die Abwärtskompatibilität mit bestehenden MagicMirror-Konfigurationen.
 */
const PRECIP_VALUE_MAP = {
	pmin: "precipitation_amount_min",
	pmean: "precipitation_amount_mean",
	pmedian: "precipitation_amount_median",
	pmax: "precipitation_amount_max"
};

class SMHIProvider extends WeatherProvider {
	constructor (config) {
		super();
		this.config = {
			lat: 0,
			lon: 0,
			precipitationValue: "pmedian", // pmin, pmean, pmedian, pmax
			type: "current",
			updateInterval: 5 * 60 * 1000,
			...config
		};

		// precipitationValue prüfen
		if (!Object.keys(PRECIP_VALUE_MAP).includes(this.config.precipitationValue)) {
			Log.warn(`[smhi] Invalid precipitationValue: ${this.config.precipitationValue}, using pmedian`);
			this.config.precipitationValue = "pmedian";
		}
	}

	initialize () {
		try {
			// SMHI erlaubt höchstens 6 Nachkommastellen
			validateCoordinates(this.config, 6);
			this.#initializeFetcher();
		} catch (error) {
			Log.error("[smhi] Initialization failed:", error);
			if (this.onErrorCallback) {
				this.onErrorCallback({
					message: error.message,
					translationKey: "MODULE_ERROR_UNSPECIFIED"
				});
			}
		}
	}


	#initializeFetcher () {
		const url = this.#getUrl();

		this._createJSONFetcher({
			url,
			reloadInterval: this.config.updateInterval,
			logContext: "weatherprovider.smhi"
		}, (data) => this.#handleResponse(data));
	}

	#handleResponse (data) {
		try {
			if (!data.timeSeries || !Array.isArray(data.timeSeries)) {
				throw new Error("Invalid weather data");
			}

			const coordinates = this.#resolveCoordinates(data);
			let weatherData;

			switch (this.config.type) {
				case "current":
					weatherData = this.#generateCurrentWeather(data.timeSeries, coordinates);
					break;
				case "forecast":
				case "daily":
					weatherData = this.#generateForecast(data.timeSeries, coordinates);
					break;
				case "hourly":
					weatherData = this.#generateHourly(data.timeSeries, coordinates);
					break;
				default:
					Log.error(`[smhi] Unknown weather type: ${this.config.type}`);
					if (this.onErrorCallback) {
						this.onErrorCallback({
							message: `Unknown weather type: ${this.config.type}`,
							translationKey: "MODULE_ERROR_UNSPECIFIED"
						});
					}
					return;
			}

			if (this.onDataCallback) {
				this.onDataCallback(weatherData);
			}
		} catch (error) {
			Log.error("[smhi] Error processing weather data:", error);
			if (this.onErrorCallback) {
				this.onErrorCallback({
					message: error.message,
					translationKey: "MODULE_ERROR_UNSPECIFIED"
				});
			}
		}
	}

	#generateCurrentWeather (timeSeries, coordinates) {
		const closest = this.#getClosestToCurrentTime(timeSeries);
		return this.#convertWeatherDataToObject(closest, coordinates);
	}

	#generateForecast (timeSeries, coordinates) {
		const filled = this.#fillInGaps(timeSeries);
		return this.#convertWeatherDataGroupedBy(filled, coordinates, "day");
	}

	#generateHourly (timeSeries, coordinates) {
		const filled = this.#fillInGaps(timeSeries);
		return this.#convertWeatherDataGroupedBy(filled, coordinates, "hour");
	}

	/**
	 * Den Zeitreiheneintrag finden, der der aktuellen Zeit am nächsten liegt.
	 * SNOW1gv1 verwendet "time" statt "validTime" von PMP3gv2.
	 * @param {Array<object>} times - Array von SNOW1gv1-Zeitreiheneinträgen.
	 * @returns {object} Der Zeitreiheneintrag, der der aktuellen Zeit am nächsten liegt.
	 */
	#getClosestToCurrentTime (times) {
		const now = new Date();
		let minDiff = null;
		let closest = times[0];

		for (const time of times) {
			const entryTime = new Date(time.time);
			const diff = Math.abs(entryTime - now);

			if (minDiff === null || diff < minDiff) {
				minDiff = diff;
				closest = time;
			}
		}

		return closest;
	}

	/**
	 * Einen einzelnen SNOW1gv1-Zeitreiheneintrag in ein MagicMirror-Wetterobjekt umwandeln.
	 *
	 * SNOW1gv1-Datenstruktur: entry.data.parameter_name (flaches Objekt)
	 * PMP3gv2 verwendete: entry.parameters[{name, values}] (Array von Objekten)
	 * @param {object} weatherData - Ein einzelner SNOW1gv1-Zeitreiheneintrag.
	 * @param {object} coordinates - Objekt mit Eigenschaften lat und lon.
	 * @returns {object} Wetterdatenobjekt im MagicMirror-Format.
	 */
	#convertWeatherDataToObject (weatherData, coordinates) {
		const date = new Date(weatherData.time);
		const { sunrise, sunset } = getSunTimes(date, coordinates.lat, coordinates.lon);
		const isDay = isDayTime(date, sunrise, sunset);

		const current = {
			date: date,
			humidity: this.#paramValue(weatherData, "relative_humidity"),
			temperature: this.#paramValue(weatherData, "air_temperature"),
			windSpeed: this.#paramValue(weatherData, "wind_speed"),
			windFromDirection: this.#paramValue(weatherData, "wind_from_direction"),
			weatherType: this.#convertWeatherType(this.#paramValue(weatherData, "symbol_code"), isDay),
			feelsLikeTemp: this.#calculateApparentTemperature(weatherData),
			sunrise: sunrise,
			sunset: sunset,
			snow: 0,
			rain: 0,
			precipitationAmount: 0
		};

		// Benutzerkonfiguration (pmedian/pmean/pmin/pmax) dem SNOW1gv1-Parameternamen zuordnen
		const precipParamName = PRECIP_VALUE_MAP[this.config.precipitationValue];
		const precipitationValue = this.#paramValue(weatherData, precipParamName);
		const pcat = this.#paramValue(weatherData, "predominant_precipitation_type_at_surface");

		// SNOW1gv1-Zuordnung der Niederschlagstypen (unterscheidet sich von PMP3gv2!):
		//   0  = kein Niederschlag
		//   1  = Regen
		//   2  = Schneeregen (Mischung aus Schnee und Regen)
		//   5  = Schnee / gefrierender Regen
		//   6  = gefrierender gemischter Niederschlag
		//   11 = Nieselregen / leichter Regen
		switch (pcat) {
			case 1: // Regen
			case 11: // Nieselregen / leichter Regen
				current.rain = precipitationValue;
				current.precipitationAmount = precipitationValue;
				break;
			case 2: // Schneeregen / gemischter Regen und Schnee
				current.snow = precipitationValue / 2;
				current.rain = precipitationValue / 2;
				current.precipitationAmount = precipitationValue;
				break;
			case 5: // Schnee / gefrierender Regen
			case 6: // Gefrierender gemischter Niederschlag
				current.snow = precipitationValue;
				current.precipitationAmount = precipitationValue;
				break;
			case 0:
			default:
				break;
		}

		return current;
	}

	#convertWeatherDataGroupedBy (allWeatherData, coordinates, groupBy = "day") {
		const result = [];
		let currentWeather = null;
		let dayWeatherTypes = [];

		const allWeatherObjects = allWeatherData.map((data) => this.#convertWeatherDataToObject(data, coordinates));

		for (const weatherObject of allWeatherObjects) {
			const objDate = new Date(weatherObject.date);

			// Prüfen, ob eine neue Gruppe nötig ist (Tages- oder Stundenwechsel)
			const needNewGroup = !currentWeather || !this.#isSamePeriod(currentWeather.date, objDate, groupBy);

			if (needNewGroup) {
				currentWeather = {
					date: objDate,
					temperature: weatherObject.temperature,
					minTemperature: Infinity,
					maxTemperature: -Infinity,
					snow: 0,
					rain: 0,
					precipitationAmount: 0,
					sunrise: weatherObject.sunrise,
					sunset: weatherObject.sunset
				};
				dayWeatherTypes = [];
				result.push(currentWeather);
			}

			// Wettertypen während der Tagesstunden erfassen
			const { sunrise: daySunrise, sunset: daySunset } = getSunTimes(objDate, coordinates.lat, coordinates.lon);
			const isDay = isDayTime(objDate, daySunrise, daySunset);

			if (isDay) {
				dayWeatherTypes.push(weatherObject.weatherType);
			}

			// Median-Wettertyp aus den Tagesstunden verwenden
			if (dayWeatherTypes.length > 0) {
				currentWeather.weatherType = dayWeatherTypes[Math.floor(dayWeatherTypes.length / 2)];
			} else {
				currentWeather.weatherType = weatherObject.weatherType;
			}

			// Min/Max und Niederschlag zusammenfassen
			currentWeather.minTemperature = Math.min(currentWeather.minTemperature, weatherObject.temperature);
			currentWeather.maxTemperature = Math.max(currentWeather.maxTemperature, weatherObject.temperature);
			currentWeather.snow += weatherObject.snow;
			currentWeather.rain += weatherObject.rain;
			currentWeather.precipitationAmount += weatherObject.precipitationAmount;
		}

		return result;
	}

	#isSamePeriod (date1, date2, groupBy) {
		if (groupBy === "hour") {
			return date1.getFullYear() === date2.getFullYear()
			  && date1.getMonth() === date2.getMonth()
			  && date1.getDate() === date2.getDate()
			  && date1.getHours() === date2.getHours();
		} else { // Tag
			return date1.getFullYear() === date2.getFullYear()
			  && date1.getMonth() === date2.getMonth()
			  && date1.getDate() === date2.getDate();
		}
	}

	/**
	 * Lücken in Zeitreihendaten für die Gruppierung nach Vorhersage/Stunden füllen.
	 * SNOW1gv1 hat variable Zeitschritte: 1h (0-48h), 2h (49-72h), 6h (73-132h), 12h (133h+).
	 * Verwendet den Schlüssel "time" statt "validTime" von PMP3gv2.
	 * @param {Array<object>} data - Array von SNOW1gv1-Zeitreiheneinträgen.
	 * @returns {Array<object>} Zeitreihe mit stündlichen Lücken, gefüllt mit Daten des vorherigen Eintrags.
	 */
	#fillInGaps (data) {
		if (data.length === 0) return [];

		const result = [];
		result.push(data[0]);

		for (let i = 1; i < data.length; i++) {
			const from = new Date(data[i - 1].time);
			const to = new Date(data[i].time);
			const hours = Math.floor((to - from) / (1000 * 60 * 60));

			// Lücken mit dem vorherigen Datenpunkt füllen (bei j=1 beginnen, da j=0 schon eingefügt ist)
			for (let j = 1; j < hours; j++) {
				const current = { ...data[i - 1] };
				const newTime = new Date(from);
				newTime.setHours(from.getHours() + j);
				current.time = newTime.toISOString();
				result.push(current);
			}

			// Ursprünglichen Datenpunkt einfügen
			result.push(data[i]);
		}

		return result;
	}

	/**
	 * Koordinaten aus der SNOW1gv1-Antwort extrahieren.
	 * SNOW1gv1 liefert einen flachen GeoJSON-Punkt: { coordinates: [lon, lat] }
	 * PMP3gv2 lieferte verschachtelt: { coordinates: [[lon, lat]] }
	 * @param {object} data - Das vollständige SNOW1gv1-API-Antwortobjekt.
	 * @returns {object} Objekt mit Eigenschaften lat und lon.
	 */
	#resolveCoordinates (data) {
		const coords = data?.geometry?.coordinates;

		if (Array.isArray(coords) && coords.length >= 2 && typeof coords[0] === "number") {
			// SNOW1gv1-Flachformat: [lon, lat]
			return {
				lat: coords[1],
				lon: coords[0]
			};
		}

		Log.warn("[smhi] Invalid coordinate structure in response, using config values");
		return {
			lat: this.config.lat,
			lon: this.config.lon
		};
	}

	/**
	 * Gefühlte Temperatur anhand von Luftfeuchtigkeit und Wind berechnen.
	 * Verwendet SNOW1gv1-Parameternamen.
	 * @param {object} weatherData - Ein einzelner SNOW1gv1-Zeitreiheneintrag.
	 * @returns {number|null} Gefühlte Temperatur in °C, oder Roh-Temperatur, wenn Daten fehlen.
	 */
	#calculateApparentTemperature (weatherData) {
		const Ta = this.#paramValue(weatherData, "air_temperature");
		const rh = this.#paramValue(weatherData, "relative_humidity");
		const ws = this.#paramValue(weatherData, "wind_speed");

		if (Ta === null || rh === null || ws === null) {
			return Ta; // Ausweichlösung: Roh-Temperatur, wenn Daten fehlen
		}

		const p = (rh / 100) * 6.105 * Math.exp((17.27 * Ta) / (237.7 + Ta));
		return Ta + 0.33 * p - 0.7 * ws - 4;
	}

	/**
	 * Parameterwert aus der flachen SNOW1gv1-Datenstruktur holen.
	 * SNOW1gv1: weatherData.data.parameter_name (direkter Eigenschaftszugriff)
	 * PMP3gv2 verwendete: weatherData.parameters.find(p => p.name === name).values[0]
	 *
	 * Gibt null zurück, wenn der Parameter fehlt oder dem SMHI-Fehlwert (9999) entspricht.
	 * @param {object} weatherData - Ein einzelner SNOW1gv1-Zeitreiheneintrag.
	 * @param {string} name - Der nachzuschlagende SNOW1gv1-Parametername.
	 * @returns {number|null} Der Parameterwert, oder null, wenn er fehlt.
	 */
	#paramValue (weatherData, name) {
		const value = weatherData.data?.[name];

		if (value === undefined || value === null) {
			return null;
		}

		// SMHI verwendet 9999 als Fehlwert-Kennzeichen für alle Parameter
		if (value === 9999) {
			return null;
		}

		return value;
	}

	/**
	 * SMHI symbol_code (1-27) in MagicMirror-Wettericon-Namen umwandeln.
	 * Die Symbolcodes sind bei PMP3gv2 und SNOW1gv1 identisch.
	 * @param {number} input - SMHI-Wert symbol_code (1-27).
	 * @param {boolean} isDayTime - Ob die aktuelle Zeit in den Tagesstunden liegt.
	 * @returns {string|null} MagicMirror-Wettericon-Name, oder null, wenn unbekannt.
	 */
	#convertWeatherType (input, isDayTime) {
		switch (input) {
			case 1:
				return isDayTime ? "day-sunny" : "night-clear"; // Klarer Himmel
			case 2:
				return isDayTime ? "day-sunny-overcast" : "night-partly-cloudy"; // Fast klarer Himmel
			case 3:
			case 4:
				return isDayTime ? "day-cloudy" : "night-cloudy"; // Wechselnde/halbklare Bewölkung
			case 5:
			case 6:
				return "cloudy"; // Bewölkt/bedeckt
			case 7:
				return "fog";
			case 8:
			case 9:
			case 10:
				return "showers"; // Leichte/mässige/starke Regenschauer
			case 11:
			case 21:
				return "thunderstorm";
			case 12:
			case 13:
			case 14:
			case 22:
			case 23:
			case 24:
				return "sleet"; // Leichter/mässiger/starker Schneeregen (Schauer)
			case 15:
			case 16:
			case 17:
			case 25:
			case 26:
			case 27:
				return "snow"; // Leichter/mässiger/starker Schnee (Schauer/Schneefall)
			case 18:
			case 19:
			case 20:
				return "rain"; // Leichter/mässiger/starker Regen
			default:
				return null;
		}
	}

	/**
	 * SNOW1gv1-Vorhersage-URL aufbauen.
	 * Geändert von: pmp3g/version/2
	 * Geändert zu:   snow1g/version/1
	 * @returns {string} Die vollständige SNOW1gv1-API-URL für die konfigurierten Koordinaten.
	 */
	#getUrl () {
		const lon = this.config.lon.toFixed(6);
		const lat = this.config.lat.toFixed(6);
		return `https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${lon}/lat/${lat}/data.json`;
	}
}

module.exports = SMHIProvider;
