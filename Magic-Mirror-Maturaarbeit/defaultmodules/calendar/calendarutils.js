const CalendarUtils = {

	/**
	 * Den ersten Buchstaben einer Zeichenkette grossschreiben
	 * @param {string} string Die grosszuschreibende Zeichenkette
	 * @returns {string} Die Zeichenkette mit grossem Anfangsbuchstaben
	 */
	capFirst (string) {
		return string.charAt(0).toUpperCase() + string.slice(1);
	},

	/**
	 * Diese Funktion nimmt eine Zahl (12 oder 24) und gibt eine moment.js-LocaleSpecification mit dem
	 * entsprechenden Zeitformat für die Kalenderanzeige zurück. Wenn keine Zahl angegeben ist (oder die Eingabe sonst ungültig ist),
	 * wird ein localeSpecification-Objekt mit dem Zeitformat der Systemlocale zurückgegeben.
	 * @param {number} timeFormat Gibt das 12- oder 24-Stunden-Zeitformat an
	 * @returns {moment.LocaleSpecification} formatierte Zeit
	 */
	getLocaleSpecification (timeFormat) {
		switch (timeFormat) {
			case 12: {
				return { longDateFormat: { LT: "h:mm A" } };
			}
			case 24: {
				return { longDateFormat: { LT: "HH:mm" } };
			}
			default: {
				return { longDateFormat: { LT: moment.localeData().longDateFormat("LT") } };
			}
		}
	},

	/**
	 * Kürzt eine Zeichenkette, wenn sie länger als maxLength ist, und hängt Auslassungspunkte an
	 * @param {string} string Zu kürzende Textzeichenkette
	 * @param {number} maxLength Die maximale Länge der Zeichenkette
	 * @param {boolean} wrapEvents Den Text umbrechen, nachdem die Zeile maxLength erreicht hat
	 * @param {number} maxTitleLines Die maximale Anzahl vertikaler Zeilen, bevor der Ereignistitel abgeschnitten wird
	 * @returns {string} Die gekürzte Zeichenkette
	 */
	shorten (string, maxLength, wrapEvents, maxTitleLines) {
		if (typeof string !== "string") {
			return "";
		}

		// Die Reihenfolge ist wichtig: "&" muss zuerst maskiert werden, sonst würden die darunter ergänzten Entitäten erneut maskiert.
		const escapeHtml = (value) => value
			.replaceAll("&", "&amp;")
			.replaceAll("<", "&lt;")
			.replaceAll(">", "&gt;")
			.replaceAll("\"", "&quot;")
			.replaceAll("'", "&#39;");

		if (wrapEvents === true) {
			const words = string.split(" ");
			let temp = "";
			let currentLine = "";
			let line = 0;

			for (let i = 0; i < words.length; i++) {
				const word = words[i];
				if (currentLine.length + word.length < (typeof maxLength === "number" ? maxLength : 25) - 1) {
					// max - 1, um ein Leerzeichen zu berücksichtigen
					currentLine += `${word} `;
				} else {
					line++;
					if (line > maxTitleLines - 1) {
						if (i < words.length) {
							currentLine += "…";
						}
						break;
					}

					if (currentLine.length > 0) {
						temp += `${escapeHtml(currentLine)}<br>${escapeHtml(word)} `;
					} else {
						temp += `${escapeHtml(word)}<br>`;
					}
					currentLine = "";
				}
			}

			return (temp + escapeHtml(currentLine)).trim();
		} else {
			if (maxLength && typeof maxLength === "number" && string.length > maxLength) {
				return `${escapeHtml(string.trim().slice(0, maxLength))}…`;
			} else {
				return escapeHtml(string.trim());
			}
		}
	},

	/**
	 * Wandelt den Titel eines Ereignisses zur Verwendung um.
	 * Ersetzt Textteile wie in config.titleReplace definiert.
	 * @param {string} title Der umzuwandelnde Titel.
	 * @param {object} titleReplace Objektdefinition der im Titel zu ersetzenden Teile
	 *                 Objektdefinition:
	 *                    search: {string,required} RegEx im Format //x oder einfache zu suchende Zeichenkette. Für die (Geburtstags-)Jahresberechnung muss das zum Jahr passende Element in einer RegEx-Gruppe stehen
	 *                    replace: {string,required} Ersatzzeichenkette, darf Treffergruppen-Verweise enthalten (letzteres ist für die Jahresberechnung erforderlich)
	 *                    yearmatchgroup: {number,optional} Treffergruppe für das Jahreselement
	 * @returns {string} Der umgewandelte Titel.
	 */
	titleTransform (title, titleReplace) {
		let transformedTitle = title;
		for (const tr in titleReplace) {
			const transform = titleReplace[tr];
			if (typeof transform === "object") {
				if (typeof transform.search !== "undefined" && transform.search !== "" && typeof transform.replace !== "undefined") {
					const regParts = transform.search.match(/^\/(.+)\/([gim]*)$/);
					let needle = new RegExp(transform.search, "g");
					if (regParts) {
						// das ausgewertete Muster ist ein regulärer Ausdruck mit Flags.
						needle = new RegExp(regParts[1], regParts[2]);
					}

					let replacement = transform.replace;
					if (typeof transform.yearmatchgroup !== "undefined" && transform.yearmatchgroup !== "") {
						const yearmatch = [...title.matchAll(needle)];
						if (yearmatch.length > 0 && yearmatch[0].length >= transform.yearmatchgroup + 1 && yearmatch[0][transform.yearmatchgroup] * 1 >= 1900) {
							const calcage = new Date().getFullYear() - yearmatch[0][transform.yearmatchgroup] * 1;
							const searchstr = `$${transform.yearmatchgroup}`;
							replacement = replacement.replace(searchstr, calcage);
						}
					}
					transformedTitle = transformedTitle.replace(needle, replacement);
				}
			}
		}
		return transformedTitle;
	}
};

if (typeof module !== "undefined") {
	module.exports = CalendarUtils;
}
