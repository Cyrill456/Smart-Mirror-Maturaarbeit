/**
 * Basiert auf der Arbeit von
 *
 * notificationFx.js v1.0.0
 * https://tympanus.net/codrops/
 *
 * Lizenziert unter der MIT-Lizenz.
 * https://opensource.org/licenses/mit-license.php
 *
 * Copyright 2014, Codrops
 * https://tympanus.net/codrops/
 */

/**
 * Ein Objekt mit einem anderen erweitern
 * @param {object} target Das Objekt, das erweitert wird
 * @param {object} source Das Objekt, das das Ziel erweitert und vorhandene Schlüssel überschreibt
 * @returns {object} Das zusammengeführte Objekt
 */
const extend = (target, source) => {
	for (const key in source) {
		if (Object.hasOwn(source, key)) {
			target[key] = source[key];
		}
	}
	return target;
};

/**
 * Benachrichtigungsfenster mit einstellbarem Layout und Effekt, automatischem Schliessen und Schliessen per Klick.
 */
export class NotificationFx {

	/**
	 * Standardoptionen, gemeinsam für alle Instanzen, sofern sie nicht überschrieben werden.
	 */
	static defaultOptions = {

		/*
		 * Element, an das die Benachrichtigung angehaengt wird
		 * Standard ist document.body
		 */
		wrapper: document.body,
		// Die Nachricht
		message: "yo!",
		// Layout-Typ: growl|attached|bar|other
		layout: "growl",

		/*
		 * Effekte für das gewählte Layout:
		 * für growl-Layout: scale|slide|genie|jelly
		 * für attached-Layout: flip|bouncyflip
		 * für other-Layout: boxspinner|cornerexpand|loadingcircle|thumbslider
		 * ...
		 */
		effect: "slide",

		/*
		 * Hinweis, Warnung, Fehler, Erfolg
		 * fügt die Klasse ns-type-warning, ns-type-error oder ns-type-success hinzu
		 */
		type: "notice",

		/*
		 * Wenn der Benutzer die Benachrichtigung nicht schliesst, entfernen wir sie
		 * nach der folgenden Zeit
		 */
		ttl: 6000,
		boxClassName: "ns-box",
		// Rückrufe
		onClose () {
			return false;
		},
		onOpen () {
			return false;
		}
	};

	/**
	 * @param {object} options Die Einstellungen
	 */
	constructor (options) {
		this.options = extend({}, NotificationFx.defaultOptions);
		extend(this.options, options);
		this.#init();
	}

	/**
	 * Einige Variablen initialisieren und merken
	 */
	#init () {
		// HTML-Struktur erzeugen
		this.ntf = document.createElement("div");
		this.ntf.className = `${this.options.boxClassName} ns-${this.options.layout} ns-effect-${this.options.effect} ns-type-${this.options.type}`;
		let strinner = "<div class=\"ns-box-inner\">";
		strinner += this.options.message;
		strinner += "</div>";
		this.ntf.innerHTML = strinner;

		// an den Body oder das in options.wrapper angegebene Element anhaengen
		this.options.wrapper.insertBefore(this.ntf, this.options.wrapper.nextSibling);

		// nach [options.ttl] Millisekunden schliessen
		if (this.options.ttl) {
			this.dismissttl = setTimeout(() => {
				if (this.active) {
					this.dismiss();
				}
			},
			this.options.ttl);
		}

		// Ereignisse starten
		this.#initEvents();
	}

	/**
	 * Ereignisse starten
	 */
	#initEvents () {
		// Benachrichtigung per Tipp schliessen, falls ein Touchscreen vorhanden ist
		this.ntf.querySelector(".ns-box-inner").addEventListener("click", () => {
			this.dismiss();
		});
	}

	/**
	 * Die Benachrichtigung anzeigen
	 */
	show () {
		this.active = true;
		this.ntf.classList.remove("ns-hide");
		this.ntf.classList.add("ns-show");
		this.options.onOpen();
	}

	/**
	 * Die Benachrichtigung schliessen
	 * @param {boolean} [close] am Ende den Rückruf onClose aufrufen
	 */
	dismiss (close = true) {
		this.active = false;
		clearTimeout(this.dismissttl);
		this.ntf.classList.remove("ns-show");
		setTimeout(() => {
			this.ntf.classList.add("ns-hide");

			// Rückruf
			if (close) {
				this.options.onClose();
			}
		},
		25);

		// nach dem Ende der Animation die Benachrichtigung aus dem DOM entfernen
		const onEndAnimationFn = (ev) => {
			if (ev.target === this.ntf) {
				this.ntf.removeEventListener("animationend", onEndAnimationFn);

				if (ev.target.parentNode === this.options.wrapper) {
					this.options.wrapper.removeChild(this.ntf);
				}
			}
		};

		this.ntf.addEventListener("animationend", onEndAnimationFn);
	}
}

// Brücke: alert.js wird als klassisches Skript geladen und nutzt dies als globale Variable.
globalThis.NotificationFx = NotificationFx;
