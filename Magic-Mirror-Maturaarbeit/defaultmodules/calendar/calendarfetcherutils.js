/**
 * @external Moment
 */
const moment = require("moment-timezone");
const ical = require("node-ical");

const Log = require("logger");

const CalendarFetcherUtils = {

	/**
	 * Anhand des Titels eines Ereignisses bestimmen, ob es aus der Ereignisliste ausgeschlossen werden soll
	 * @param {object} config die globale Konfiguration
	 * @param {string} title der Titel des Ereignisses
	 * @returns {object} excluded: true, wenn das Ereignis ausgeschlossen werden soll, sonst false
	 * until: das Datum, bis zu dem das Ereignis ausgeschlossen werden soll.
	 */
	shouldEventBeExcluded (config, title) {
		for (const filterConfig of config.excludedEvents) {
			const match = CalendarFetcherUtils.checkEventAgainstFilter(title, filterConfig);
			if (match) {
				return {
					excluded: !match.until,
					until: match.until
				};
			}
		}

		return {
			excluded: false,
			until: null
		};
	},

	/**
	 * Lokale Zeitzone holen.
	 * Diese Methode erleichtert das Testen, ob verschiedene Zeitzonen Probleme verursachen, indem diese Implementierung geändert wird.
	 * @returns {string} Zeitzone
	 */
	getLocalTimezone () {
		return moment.tz.guess();
	},

	/**
	 * Das Zeitfenster der zu behaltenden Ereignisse als [start, end] berechnen.
	 * Ohne includePastEvents beginnt das Fenster jetzt; sonst reicht es auch
	 * maximumNumberOfDays in die Vergangenheit.
	 * @param {object} config Benötigt includePastEvents (boolean) und maximumNumberOfDays (number).
	 * @returns {[Date, Date]} Beginn und Ende des Fensters.
	 */
	calculateFilterWindow (config) {
		const today = moment().startOf("day");
		const start = config.includePastEvents
			? today.clone().subtract(config.maximumNumberOfDays, "days").toDate()
			: new Date();
		const end = today.clone().add(config.maximumNumberOfDays, "days").toDate();
		return [start, end];
	},

	/**
	 * ICS-Daten ausserhalb des konfigurierten Zeitfensters vor dem Parsen verwerfen,
	 * damit node-ical nur Ereignisse verarbeiten muss, die tatsächlich angezeigt werden könnten.
	 * @param {string} rawICS Der rohe ICS-Text.
	 * @param {object} config Benötigt includePastEvents (boolean) und maximumNumberOfDays (number).
	 * @returns {Promise<string>} Der gefilterte ICS-Text.
	 */
	async preFilterICS (rawICS, config) {
		// ics-filter ist nur ESM, daher wird es aus dieser CommonJS-Datei dynamisch importiert.
		const { icsFilter } = await import("ics-filter");
		const [start, end] = CalendarFetcherUtils.calculateFilterWindow(config);
		return icsFilter(rawICS, start, end);
	},

	/**
	 * Die Ereignisse aus ical gemäss der angegebenen Konfiguration filtern
	 * @param {object} data die Kalenderdaten von ical
	 * @param {object} config Das Konfigurationsobjekt
	 * @returns {object[]} die gefilterten Ereignisse
	 */
	filterEvents (data, config) {
		const newEvents = [];

		Log.debug(`There are ${Object.entries(data).length} calendar entries.`);

		const now = moment();
		const pastLocalMoment = config.includePastEvents ? now.clone().startOf("day").subtract(config.maximumNumberOfDays, "days") : now;
		const futureLocalMoment
			= now
				.clone()
				.startOf("day")
				.add(config.maximumNumberOfDays, "days")
				// 1 Sekunde abziehen, damit Ereignisse, die mitten in der Nacht beginnen, sich nicht wiederholen.
				.subtract(1, "seconds");

		Object.values(data).forEach((event) => {
			if (event.type !== "VEVENT") {
				return;
			}

			const title = CalendarFetcherUtils.getTitleFromEvent(event);
			Log.debug(`title: ${title}`);

			// Schnell zurückkehren, wenn das Ereignis ausgeschlossen werden soll.
			const { excluded, until: eventFilterUntil } = CalendarFetcherUtils.shouldEventBeExcluded(config, title);
			if (excluded) {
				return;
			}

			Log.debug(`Event: ${title} | start: ${event.start} | end: ${event.end} | recurring: ${!!event.rrule}`);

			const location = CalendarFetcherUtils.unwrapParameterValue(event.location) || false;
			const geo = event.geo || false;
			const description = CalendarFetcherUtils.unwrapParameterValue(event.description) || false;

			let instances;
			try {
				instances = CalendarFetcherUtils.expandRecurringEvent(event, pastLocalMoment, futureLocalMoment);
			} catch (error) {
				Log.error(`Could not expand event "${title}": ${error.message}`);
				return;
			}

			for (const instance of instances) {
				const { event: instanceEvent, startMoment, endMoment, isRecurring, isFullDay } = instance;

				// Filterlogik
				if (endMoment.isBefore(pastLocalMoment) || startMoment.isAfter(futureLocalMoment)) {
					continue;
				}

				if (CalendarFetcherUtils.timeFilterApplies(now, endMoment, eventFilterUntil)) {
					continue;
				}

				const instanceTitle = CalendarFetcherUtils.getTitleFromEvent(instanceEvent);

				Log.debug(`saving event: ${instanceTitle}, start: ${startMoment.toDate()}, end: ${endMoment.toDate()}`);
				newEvents.push({
					title: instanceTitle,
					startDate: startMoment.format("x"),
					endDate: endMoment.format("x"),
					fullDayEvent: isFullDay,
					recurringEvent: isRecurring,
					class: event.class,
					firstYear: event.start.getFullYear(),
					location: CalendarFetcherUtils.unwrapParameterValue(instanceEvent.location) || location,
					geo: instanceEvent.geo || geo,
					description: CalendarFetcherUtils.unwrapParameterValue(instanceEvent.description) || description
				});
			}
		});

		newEvents.sort((a, b) => {
			return a.startDate - b.startDate;
		});

		return newEvents;
	},

	/**
	 * Holt den Titel aus dem Ereignis.
	 * @param {object} event Das zu prüfende Ereignisobjekt.
	 * @returns {string} Der Titel des Ereignisses oder "Event", wenn kein Titel gefunden wird.
	 */
	getTitleFromEvent (event) {
		return CalendarFetcherUtils.unwrapParameterValue(event.summary || event.description) || "Event";
	},

	/**
	 * Extrahiert den Zeichenkettenwert aus einem node-ical-ParameterValue-Objekt ({val, params})
	 * oder gibt den Wert unverändert zurück, wenn er bereits eine einfache Zeichenkette ist.
	 * Dies behandelt ICS-Eigenschaften mit Parametern, z. B. DESCRIPTION;LANGUAGE=de:Text.
	 * @param {string|object} value Der Rohwert von node-ical
	 * @returns {string|object} Der entpackte Zeichenkettenwert oder der ursprüngliche Wert, wenn kein ParameterValue
	 */
	unwrapParameterValue (value) {
		if (value && typeof value === "object" && typeof value.val !== "undefined") {
			return value.val;
		}
		return value;
	},

	/**
	 * Ermittelt, ob der vom Benutzer definierte Zeitfilter gelten soll
	 * @param {moment.Moment} now Datumsobjekt unter Verwendung des zuvor erzeugten Objekts zur Konsistenz
	 * @param {moment.Moment} endDate Moment-Objekt für das Enddatum des Ereignisses
	 * @param {string} filter Die vom Enddatum abzuziehende Zeit, um zu bestimmen, ob ein Ereignis angezeigt werden soll
	 * @returns {boolean} True, wenn das Ereignis herausgefiltert werden soll, sonst false
	 */
	timeFilterApplies (now, endDate, filter) {
		if (filter) {
			const until = filter.split(" "),
				value = parseInt(until[0]),
				increment = until[1].slice(-1) === "s" ? until[1] : `${until[1]}s`, // Daten für moment.js anpassen
				filterUntil = moment(endDate.format()).subtract(value, increment);

			return now.isBefore(filterUntil);
		}

		return false;
	},

	/**
	 * Ermittelt, ob der vom Benutzer definierte Titelfilter gelten soll
	 * @param {string} title der Titel des Ereignisses
	 * @param {string} filter die zu suchende Zeichenkette, kann auch ein regulärer Ausdruck sein
	 * @param {boolean} useRegex true, wenn ein regulärer Ausdruck verwendet werden soll, sonst wird der Filter nur als Zeichenkette gesucht
	 * @param {string} regexFlags Flags, die auf den regulären Ausdruck angewendet werden sollen
	 * @returns {boolean} True, wenn der Titel herausgefiltert werden soll, sonst false
	 */
	titleFilterApplies (title, filter, useRegex, regexFlags) {
		if (useRegex) {
			let regexFilter = filter;
			// Bei führendem Schrägstrich auch einen abschliessenden annehmen
			if (filter[0] === "/") {
				// Führende und abschliessende Schrägstriche entfernen
				regexFilter = filter.slice(1, -1);
			}
			return new RegExp(regexFilter, regexFlags).test(title);
		} else {
			return title.includes(filter);
		}
	},

	/**
	 * Erkennt jährliche Regeln, die den Monatstag von DTSTART in BYMONTHDAY wiederholen, aber BYMONTH weglassen,
	 * wie sie von mehreren Kalender-Clients exportiert werden (typischerweise für Geburtstage), z. B.
	 *
	 *   DTSTART;VALUE=DATE:20231002
	 *   RRULE:FREQ=YEARLY;WKST=MO;INTERVAL=1;BYMONTHDAY=2
	 *
	 * RFC 5545 macht BYMONTHDAY bei FREQ=YEARLY zu einem *erweiternden* Regelteil, daher liefert ein konformer
	 * Expander den 2. jedes Monats - das Ereignis erscheint zwölfmal im Jahr
	 * statt einmal. Die Clients, die dies erzeugen, und die Weboberflächen, die es darstellen, zeigen es
	 * alle einmal im Jahr am Datum von DTSTART, daher folgen wir der erkennbaren Absicht des Autors.
	 *
	 * Die Erkennung liest rrule.origOptions, das nur die Teile enthält, die der Autor tatsächlich
	 * geschrieben hat (nicht die von node-ical ergänzten Standards), daher ist ein fehlendes BYMONTH eindeutig. Sie
	 * bleibt bewusst eng und lässt Regeln unberührt, die wirklich erweitern: BYMONTHDAY muss
	 * genau einen Wert gleich dem Monatstag von DTSTART enthalten (nur Wiederholung von DTSTART), und
	 * kein anderer BYxxx-Teil darf die Wiederholung formen.
	 * @param {object} event Das wiederkehrende Ereignisobjekt
	 * @returns {boolean} True, wenn die Regel auf den Monat von DTSTART beschränkt werden soll
	 */
	isYearlyRuleMissingByMonth (event) {
		const options = event.rrule?.origOptions;
		if (!options || options.freq !== "YEARLY") {
			return false;
		}

		const isSingleMonthDay = Array.isArray(options.byMonthDay) && options.byMonthDay.length === 1;
		// Jeder andere BYxxx-Teil bedeutet, dass die Regel die Wiederholung absichtlich formt.
		const hasShapingPart = Boolean(options.byMonth || options.byDay || options.byYearDay || options.byWeekNo || options.bySetPos);
		if (!isSingleMonthDay || hasShapingPart) {
			return false;
		}

		return options.byMonthDay[0] === event.start.getDate();
	},

	/**
	 * Erweitert ein wiederkehrendes Ereignis mit node-ical in einzelne Ereignisinstanzen.
	 * Behandelt RRULE-Erweiterung, EXDATE-Filterung, RECURRENCE-ID-Überschreibungen und laufende Ereignisse.
	 * @param {object} event Das wiederkehrende Ereignisobjekt
	 * @param {moment.Moment} pastLocalMoment Die vergangene Datumsgrenze
	 * @param {moment.Moment} futureLocalMoment Die zukünftige Datumsgrenze
	 * @returns {object[]} Array von Ereignisinstanzen mit startMoment/endMoment in der lokalen Zeitzone
	 */
	expandRecurringEvent (event, pastLocalMoment, futureLocalMoment) {
		const localTimezone = CalendarFetcherUtils.getLocalTimezone();
		// Die elf fälschlichen Monate verwerfen, die eine jährliche Regel ohne BYMONTH erzeugt.
		const confineToStartMonth = CalendarFetcherUtils.isYearlyRuleMissingByMonth(event);
		const startMonth = event.start.getMonth();

		return ical
			.expandRecurringEvent(event, {
				from: pastLocalMoment.toDate(),
				to: futureLocalMoment.toDate(),
				includeOverrides: true,
				excludeExdates: true,
				expandOngoing: true
			})
			.filter((inst) => !confineToStartMonth || inst.start.getMonth() === startMonth)
			.map((inst) => {
				let startMoment, endMoment;
				if (inst.isFullDay) {
					startMoment = moment.tz([inst.start.getFullYear(), inst.start.getMonth(), inst.start.getDate()], localTimezone);
					endMoment = moment.tz([inst.end.getFullYear(), inst.end.getMonth(), inst.end.getDate()], localTimezone);
				} else {
					startMoment = moment(inst.start).tz(localTimezone);
					endMoment = moment(inst.end).tz(localTimezone);
				}
				// Ereignisse ohne DTEND (z. B. Erinnerungen) erhalten von node-ical start === end;
				// bis zum Tagesende verlängern, damit sie im Kalender sichtbar bleiben.
				if (startMoment.valueOf() === endMoment.valueOf()) endMoment = endMoment.endOf("day");
				return { event: inst.event, startMoment, endMoment, isRecurring: inst.isRecurring, isFullDay: inst.isFullDay };
			});
	},

	/**
	 * Prüft, ob ein Ereignistitel einer bestimmten Filterkonfiguration entspricht.
	 * @param {string} title Der zu prüfende Ereignistitel
	 * @param {string|object} filterConfig Die Filterkonfiguration (Zeichenkette oder Objekt)
	 * @returns {object|null} Objekt mit {until: string|null} bei Treffer, sonst null
	 */
	checkEventAgainstFilter (title, filterConfig) {
		let filter = filterConfig;
		let testTitle = title.toLowerCase();
		let until = null;
		let useRegex = false;
		let regexFlags = "g";

		if (filter instanceof Object) {
			if (typeof filter.until !== "undefined") {
				until = filter.until;
			}

			if (typeof filter.regex !== "undefined") {
				useRegex = filter.regex;
			}

			if (filter.caseSensitive) {
				filter = filter.filterBy;
				testTitle = title;
			} else if (useRegex) {
				filter = filter.filterBy;
				testTitle = title;
				regexFlags += "i";
			} else {
				filter = filter.filterBy.toLowerCase();
			}
		} else {
			filter = filter.toLowerCase();
		}

		if (CalendarFetcherUtils.titleFilterApplies(testTitle, filter, useRegex, regexFlags)) {
			return { until };
		}

		return null;
	}
};

if (typeof module !== "undefined") {
	module.exports = CalendarFetcherUtils;
}
