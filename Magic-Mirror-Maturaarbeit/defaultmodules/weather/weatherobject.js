/* global SunCalc, WeatherUtils */

/**
 * @external Moment
 */
class WeatherObject {

	/**
	 * Konstruktor für ein WeatherObject
	 */
	constructor () {
		this.date = null;
		this.windSpeed = null;
		this.windFromDirection = null;
		this.sunrise = null;
		this.sunset = null;
		this.temperature = null;
		this.minTemperature = null;
		this.maxTemperature = null;
		this.weatherType = null;
		this.humidity = null;
		this.precipitationAmount = null;
		this.precipitationUnits = null;
		this.precipitationProbability = null;
		this.feelsLikeTemp = null;
	}

	cardinalWindDirection () {
		if (this.windFromDirection > 11.25 && this.windFromDirection <= 33.75) {
			return "NNE";
		} else if (this.windFromDirection > 33.75 && this.windFromDirection <= 56.25) {
			return "NE";
		} else if (this.windFromDirection > 56.25 && this.windFromDirection <= 78.75) {
			return "ENE";
		} else if (this.windFromDirection > 78.75 && this.windFromDirection <= 101.25) {
			return "E";
		} else if (this.windFromDirection > 101.25 && this.windFromDirection <= 123.75) {
			return "ESE";
		} else if (this.windFromDirection > 123.75 && this.windFromDirection <= 146.25) {
			return "SE";
		} else if (this.windFromDirection > 146.25 && this.windFromDirection <= 168.75) {
			return "SSE";
		} else if (this.windFromDirection > 168.75 && this.windFromDirection <= 191.25) {
			return "S";
		} else if (this.windFromDirection > 191.25 && this.windFromDirection <= 213.75) {
			return "SSW";
		} else if (this.windFromDirection > 213.75 && this.windFromDirection <= 236.25) {
			return "SW";
		} else if (this.windFromDirection > 236.25 && this.windFromDirection <= 258.75) {
			return "WSW";
		} else if (this.windFromDirection > 258.75 && this.windFromDirection <= 281.25) {
			return "W";
		} else if (this.windFromDirection > 281.25 && this.windFromDirection <= 303.75) {
			return "WNW";
		} else if (this.windFromDirection > 303.75 && this.windFromDirection <= 326.25) {
			return "NW";
		} else if (this.windFromDirection > 326.25 && this.windFromDirection <= 348.75) {
			return "NNW";
		} else {
			return "N";
		}
	}

	/**
	 * Ermittelt, ob als Nächstes die Sonne unter- oder aufgeht. Nutzt die aktuelle Zeit und nicht
	 * das Datum aus der Wettervorhersage.
	 * @param {Moment} date ein optionales Datum, für das die nächste
	 * Aktion ermittelt werden soll. Nur in Tests nützlich, Standard ist die aktuelle Zeit.
	 * @returns {string|null} "sunset", "sunrise" oder null, wenn Sonnendaten fehlen
	 */
	nextSunAction (date = moment()) {
		// null zurückgeben, wenn Sonnenaufgangs-/Sonnenuntergangsdaten fehlen
		if (!this.sunrise || !this.sunset) {
			return null;
		}
		return date.isBetween(this.sunrise, this.sunset) ? "sunset" : "sunrise";
	}

	feelsLike () {
		if (this.feelsLikeTemp) {
			return this.feelsLikeTemp;
		}
		return WeatherUtils.calculateFeelsLike(this.temperature, this.windSpeed, this.humidity);
	}

	/**
	 * Prüft, ob das weatherObject zur Tageszeit liegt.
	 * @returns {boolean} true, wenn es Tageszeit ist
	 */
	isDayTime () {
		// Standardmässig Tageszeit annehmen, wenn Sonnenaufgangs-/Sonnenuntergangsdaten fehlen
		if (!this.sunrise || !this.sunset) {
			return true;
		}
		const now = !this.date ? moment() : this.date;
		return now.isBetween(this.sunrise, this.sunset, undefined, "[]");
	}

	/**
	 * Die Zeit von Sonnenaufgang / Sonnenuntergang je nach Ort aktualisieren. Das kann
	 * genutzt werden, wenn der Provider diese Daten nicht selbst liefert. Dann wird hier SunCalc
	 * verwendet, um sie anhand des Orts zu berechnen.
	 * @param {number} lat Breitengrad
	 * @param {number} lon Längengrad
	 */
	updateSunTime (lat, lon) {
		const now = !this.date ? new Date() : this.date.toDate();
		const times = SunCalc.getTimes(now, lat, lon);
		this.sunrise = moment(times.sunrise);
		this.sunset = moment(times.sunset);
	}

	/**
	 * In ein einfaches Objekt klonen, um Mutation und Veralten der Legacy-Bibliothek zu verhindern.
	 *
	 * Bevor Werte an andere Module übergeben werden, müssen veränderliche Werte sicher geklont werden.
	 * Besonders das 'moment'-Objekt ist nicht unveränderlich, daher könnten die ursprünglichen Werte 'date', 'sunrise', 'sunset' von anderen Modulen beschädigt oder geändert werden.
	 * @returns {object} einfacher Objektklon des ursprünglichen weatherObject
	 */
	simpleClone () {
		const toFlat = ["date", "sunrise", "sunset"];
		const clone = { ...this };
		for (const prop of toFlat) {
			clone[prop] = clone?.[prop]?.valueOf() ?? clone?.[prop];
		}
		return clone;
	}
}

/*************** DIE ZEILE DARUNTER NICHT BEARBEITEN ***************/
if (typeof module !== "undefined") {
	module.exports = WeatherObject;
}
