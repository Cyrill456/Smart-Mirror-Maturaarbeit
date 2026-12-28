const WeatherUtils = {

	/**
	 * Wind (von m/s) in die Beaufort-Skala umrechnen
	 * @param {number} speedInMS die Windgeschwindigkeit, die umgerechnet werden soll
	 * @returns {number} die Geschwindigkeit in Beaufort
	 */
	beaufortWindSpeed (speedInMS) {
		const windInKmh = this.convertWind(speedInMS, "kmh");
		const speeds = [1, 5, 11, 19, 28, 38, 49, 61, 74, 88, 102, 117, 1000];
		for (const [index, speed] of speeds.entries()) {
			if (speed > windInKmh) {
				return index;
			}
		}
		return 12;
	},

	/**
	 * Einen Wert in einer gegebenen Einheit in eine Zeichenkette mit umgerechnetem
	 * Wert und einem Nachsatz passend zum Ausgabe-Einheitensystem umwandeln.
	 * @param {number} value - Der umzurechnende Wert.
	 * @param {string} valueUnit - Die Einheit, die der Wert hat. Standard ist mm.
	 * @param {string} outputUnit - Das Einheitensystem (imperial/metric), das der Rückgabewert haben soll.
	 * @returns {string} - Eine Zeichenkette mit dem Wert und einem Einheiten-Nachsatz.
	 */
	convertPrecipitationUnit (value, valueUnit, outputUnit) {
		if (value === null || value === undefined || isNaN(value)) {
			return "";
		}
		if (valueUnit === "%") return `${value.toFixed(0)} ${valueUnit}`;

		let convertedValue = value;
		let conversionUnit;
		if (outputUnit === "imperial") {
			convertedValue = this.convertPrecipitationToInch(value, valueUnit);
			conversionUnit = "in";
		} else {
			conversionUnit = valueUnit ? valueUnit : "mm";
		}

		return `${convertedValue.toFixed(2)} ${conversionUnit}`;
	},

	/**
	 * Niederschlagswert in Zoll umrechnen
	 * @param {number} value der umzurechnende Niederschlagswert
	 * @param {string} valueUnit kann 'mm' oder 'cm' sein
	 * @returns {number} der umgerechnete Niederschlagswert
	 */
	convertPrecipitationToInch (value, valueUnit) {
		if (valueUnit && valueUnit.toLowerCase() === "cm") return value * 0.3937007874;
		else return value * 0.03937007874;
	},

	/**
	 * Temperatur (von Grad C) je nach Konfiguration in imperiale oder metrische Einheit umrechnen
	 * @param {number} tempInC die Temperatur in Celsius, die umgerechnet werden soll
	 * @param {string} unit kann 'imperial' oder 'metric' sein
	 * @returns {number} die umgerechnete Temperatur
	 */
	convertTemp (tempInC, unit) {
		return unit === "imperial" ? tempInC * 1.8 + 32 : tempInC;
	},

	/**
	 * Temperatur (von Grad C) in metrische Einheit umrechnen
	 * @param {number} tempInF die Temperatur in Fahrenheit, die umgerechnet werden soll
	 * @returns {number} die umgerechnete Temperatur
	 */
	convertTempToMetric (tempInF) {
		return ((tempInF - 32) * 5) / 9;
	},

	/**
	 * Windgeschwindigkeit in eine andere Einheit umrechnen.
	 * @param {number} windInMS die Windgeschwindigkeit in Meter/Sekunde, die umgerechnet werden soll
	 * @param {string} unit kann 'beaufort', 'kmh', 'knots, 'imperial' (mph)
	 * oder 'metric' (mps) sein
	 * @returns {number} die umgerechnete Windgeschwindigkeit
	 */
	convertWind (windInMS, unit) {
		switch (unit) {
			case "beaufort":
				return this.beaufortWindSpeed(windInMS);
			case "kmh":
				return (windInMS * 3600) / 1000;
			case "knots":
				return windInMS * 1.943844;
			case "imperial":
				return windInMS * 2.2369362920544;
			case "metric":
			default:
				return windInMS;
		}
	},

	/*
	 * Die Himmelsrichtung des Windes in einen Wert umrechnen
	 */
	convertWindDirection (windDirection) {
		const windCardinals = {
			N: 0,
			NNE: 22,
			NE: 45,
			ENE: 67,
			E: 90,
			ESE: 112,
			SE: 135,
			SSE: 157,
			S: 180,
			SSW: 202,
			SW: 225,
			WSW: 247,
			W: 270,
			WNW: 292,
			NW: 315,
			NNW: 337
		};

		return windCardinals.hasOwnProperty(windDirection) ? windCardinals[windDirection] : null;
	},

	convertWindToMetric (mph) {
		return mph / 2.2369362920544;
	},

	convertWindToMs (kmh) {
		return kmh * 0.27777777777778;
	},

	/**
	 * Übernommen von https://community.home-assistant.io/t/calculating-apparent-feels-like-temperature/370834/18
	 * @param {number} temperature Temperatur in Grad Celsius
	 * @param {number} windSpeed Windgeschwindigkeit in Meter/Sekunde
	 * @param {number} humidity relative Luftfeuchtigkeit in Prozent
	 * @returns {number} die gefühlte Temperatur in Grad Celsius
	 */
	calculateFeelsLike (temperature, windSpeed, humidity) {
		const windInMph = this.convertWind(windSpeed, "imperial");
		const tempInF = this.convertTemp(temperature, "imperial");

		let HI;
		let WC = tempInF;

		// Windchill für bestimmte Bedingungen berechnen
		if (tempInF <= 70 && windInMph >= 3) {
			WC = 35.74 + (0.6215 * tempInF) - 35.75 * Math.pow(windInMph, 0.16) + ((0.4275 * tempInF) * Math.pow(windInMph, 0.16));
		}

		// Steadman Heat Index Vorberechnung
		const STEADMAN_HI = 0.5 * (tempInF + 61.0 + ((tempInF - 68.0) * 1.2) + (humidity * 0.094));

		if (STEADMAN_HI >= 80) {
			// Rothfusz-Komplex
			const ROTHFUSZ_HI = -42.379 + 2.04901523 * tempInF + 10.14333127 * humidity - 0.22475541 * tempInF * humidity - 0.00683783 * tempInF * tempInF - 0.05481717 * humidity * humidity + 0.00122874 * tempInF * tempInF * humidity + 0.00085282 * tempInF * humidity * humidity - 0.00000199 * tempInF * tempInF * humidity * humidity;

			HI = ROTHFUSZ_HI;

			if (humidity < 13 && tempInF > 80 && tempInF < 112) {
				const ADJUSTMENT = ((13 - humidity) / 4) * Math.pow(Math.abs(17 - (tempInF - 95)), 0.5) / 17; // sqrt Teil
				HI = HI - ADJUSTMENT;
			} else if (humidity > 85 && tempInF > 80 && tempInF < 87) {
				const ADJUSTMENT = ((humidity - 85) / 10) * ((87 - tempInF) / 5);
				HI = HI + ADJUSTMENT;
			}

		} else { HI = STEADMAN_HI; }

		// Feuchte Lastberechnung FL
		let FL;
		if (tempInF < 50) { FL = WC; }
		else if (tempInF >= 50 && tempInF < 70) { FL = ((70 - tempInF) / 20) * WC + ((tempInF - 50) / 20) * HI; }
		else if (tempInF >= 70) { FL = HI; }

		return this.convertTempToMetric(FL);
	},

	/**
	 * Die Werte des Wetterobjekts in imperiale Einheiten umrechnen
	 * @param {object} weatherObject das Wetterobjekt
	 * @returns {object} das Wetterobjekt mit in imperiale Einheiten umgerechneten Werten
	 */
	convertWeatherObjectToImperial (weatherObject) {
		if (!weatherObject || Object.keys(weatherObject).length === 0) return null;

		const imperialWeatherObject = { ...weatherObject };

		if ("feelsLikeTemp" in imperialWeatherObject) imperialWeatherObject.feelsLikeTemp = this.convertTemp(imperialWeatherObject.feelsLikeTemp, "imperial");
		if ("maxTemperature" in imperialWeatherObject) imperialWeatherObject.maxTemperature = this.convertTemp(imperialWeatherObject.maxTemperature, "imperial");
		if ("minTemperature" in imperialWeatherObject) imperialWeatherObject.minTemperature = this.convertTemp(imperialWeatherObject.minTemperature, "imperial");
		if ("precipitationAmount" in imperialWeatherObject) imperialWeatherObject.precipitationAmount = this.convertPrecipitationToInch(imperialWeatherObject.precipitationAmount, imperialWeatherObject.precipitationUnits);
		if ("temperature" in imperialWeatherObject) imperialWeatherObject.temperature = this.convertTemp(imperialWeatherObject.temperature, "imperial");
		if ("windSpeed" in imperialWeatherObject) imperialWeatherObject.windSpeed = this.convertWind(imperialWeatherObject.windSpeed, "imperial");

		return imperialWeatherObject;
	}
};

if (typeof module !== "undefined") {
	module.exports = WeatherUtils;
}
