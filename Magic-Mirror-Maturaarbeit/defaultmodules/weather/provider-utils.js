/**
 * Gemeinsame Hilfsfunktionen für Wetter-Provider
 */

const SunCalc = require("suncalc");

/**
 * OpenWeatherMap-Icon-Codes in interne Wettertypen umwandeln
 * @param {string} weatherType - OpenWeatherMap-Icon-Code (z. B. "01d", "02n")
 * @returns {string|null} Interner Wettertyp
 */
const convertWeatherType = (weatherType) => {
	const weatherTypes = {
		"01d": "day-sunny",
		"02d": "day-cloudy",
		"03d": "cloudy",
		"04d": "cloudy-windy",
		"09d": "showers",
		"10d": "rain",
		"11d": "thunderstorm",
		"13d": "snow",
		"50d": "fog",
		"01n": "night-clear",
		"02n": "night-cloudy",
		"03n": "night-cloudy",
		"04n": "night-cloudy",
		"09n": "night-showers",
		"10n": "night-rain",
		"11n": "night-thunderstorm",
		"13n": "night-snow",
		"50n": "night-alt-cloudy-windy"
	};

	return weatherTypes.hasOwnProperty(weatherType) ? weatherTypes[weatherType] : null;
};

/**
 * Zeitzonenversatz auf ein Datum anwenden
 * @param {Date} date - Das Datum, auf das der Versatz angewendet wird
 * @param {number} offsetMinutes - Zeitzonenversatz in Minuten
 * @returns {Date} Datum mit angewendetem Versatz
 */
const applyTimezoneOffset = (date, offsetMinutes) => {
	const utcTime = date.getTime() + (date.getTimezoneOffset() * 60000);
	return new Date(utcTime + (offsetMinutes * 60000));
};

/**
 * Nachkommastellen für Koordinaten begrenzen (abschneiden, nicht runden)
 * @param {number} value - Der Koordinatenwert
 * @param {number} decimals - Maximale Anzahl Nachkommastellen
 * @returns {number} Wert mit begrenzten Nachkommastellen
 */
const limitDecimals = (value, decimals) => {
	const str = value.toString();
	if (str.includes(".")) {
		const parts = str.split(".");
		if (parts[1].length > decimals) {
			return parseFloat(`${parts[0]}.${parts[1].substring(0, decimals)}`);
		}
	}
	return value;
};

/**
 * Zeiten für Sonnenaufgang und Sonnenuntergang für ein Datum und einen Ort ermitteln
 * @param {Date} date - Das Datum, für das berechnet wird
 * @param {number} lat - Breitengrad
 * @param {number} lon - Längengrad
 * @returns {object} Objekt mit Date-Objekten für sunrise und sunset
 */
const getSunTimes = (date, lat, lon) => {
	const sunTimes = SunCalc.getTimes(date, lat, lon);
	return {
		sunrise: sunTimes.sunrise,
		sunset: sunTimes.sunset
	};
};

/**
 * Prüfen, ob eine gegebene Zeit in den Tagesstunden liegt
 * @param {Date} date - Das zu prüfende Datum/die Uhrzeit
 * @param {Date} sunrise - Zeit des Sonnenaufgangs
 * @param {Date} sunset - Zeit des Sonnenuntergangs
 * @returns {boolean} True, wenn es in den Tagesstunden liegt
 */
const isDayTime = (date, sunrise, sunset) => {
	if (!sunrise || !sunset) {
		return true; // Standardmässig Tag annehmen, wenn Zeiten fehlen
	}
	return date >= sunrise && date < sunset;
};

/**
 * Zeitzonenversatz als Zeichenkette formatieren (z. B. "+01:00", "-05:30")
 * @param {number} offsetMinutes - Zeitzonenversatz in Minuten (für lokal -new Date().getTimezoneOffset() verwenden)
 * @returns {string} Formatierte Versatz-Zeichenkette
 */
const formatTimezoneOffset = (offsetMinutes) => {
	const hours = Math.floor(Math.abs(offsetMinutes) / 60);
	const minutes = Math.abs(offsetMinutes) % 60;
	const sign = offsetMinutes >= 0 ? "+" : "-";
	return `${sign}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

/**
 * Datumszeichenkette im Format YYYY-MM-DD ermitteln (lokale Zeit)
 * @param {Date} date - Das zu formatierende Datum
 * @returns {string} Datumszeichenkette im Format YYYY-MM-DD
 */
const getDateString = (date) => {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
};

/**
 * Windgeschwindigkeit von km/h in m/s umrechnen
 * @param {number} kmh - Windgeschwindigkeit in km/h
 * @returns {number} Windgeschwindigkeit in m/s
 */
const convertKmhToMs = (kmh) => {
	return kmh / 3.6;
};

/**
 * Himmelsrichtung des Windes als Zeichenkette in Grad umrechnen
 * @param {string} direction - Himmelsrichtung (z. B. "N", "NNE", "SW")
 * @returns {number|null} Richtung in Grad (0-360) oder null, wenn unbekannt
 */
const cardinalToDegrees = (direction) => {
	const directions = {
		N: 0,
		NNE: 22.5,
		NE: 45,
		ENE: 67.5,
		E: 90,
		ESE: 112.5,
		SE: 135,
		SSE: 157.5,
		S: 180,
		SSW: 202.5,
		SW: 225,
		WSW: 247.5,
		W: 270,
		WNW: 292.5,
		NW: 315,
		NNW: 337.5
	};
	return directions[direction] ?? null;
};

/**
 * Koordinatengenauigkeit prüfen und begrenzen
 * @param {object} config - Konfigurationsobjekt mit Eigenschaften lat/lon
 * @param {number} maxDecimals - Maximale Nachkommastellen, die erhalten bleiben
 * @throws {Error} Wenn Koordinaten fehlen oder ungültig sind
 */
const validateCoordinates = (config, maxDecimals = 4) => {
	if (config.lat == null || config.lon == null
	  || !Number.isFinite(config.lat) || !Number.isFinite(config.lon)) {
		throw new Error("Latitude and longitude are required");
	}

	config.lat = limitDecimals(config.lat, maxDecimals);
	config.lon = limitDecimals(config.lon, maxDecimals);
};

module.exports = {
	convertWeatherType,
	applyTimezoneOffset,
	limitDecimals,
	getSunTimes,
	isDayTime,
	formatTimezoneOffset,
	getDateString,
	convertKmhToMs,
	cardinalToDegrees,
	validateCoordinates
};
