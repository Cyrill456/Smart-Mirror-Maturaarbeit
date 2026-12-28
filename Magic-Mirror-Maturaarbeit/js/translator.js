import "../translations/translations.js";

export const Translator = (() => {

	/**
	 * Eine JSON-Datei per fetch laden.
	 * @param {string} file Pfad der zu ladenden Datei.
	 * @returns {Promise<object>} die Übersetzungen in der angegebenen Datei
	 */
	const loadJSON = async (file) => {
		const baseHref = document.baseURI;
		const url = new URL(file, baseHref);

		try {
			const response = await fetch(url);
			if (!response.ok) {
				throw new Error(`Unexpected response status: ${response.status}`);
			}
			return await response.json();
		} catch {
			Log.error(`Loading json file =${file} failed`);
			return null;
		}
	};

	return {
		coreTranslations: {},
		coreTranslationsFallback: {},
		translations: {},
		translationsFallback: {},

		/**
		 * Eine Übersetzung für einen Schlüssel eines Moduls laden.
		 * @param {Module} module Das Modul, für das die Übersetzung geladen wird.
		 * @param {string} key Der Schlüssel des zu übersetzenden Textes.
		 * @param {object} variables Die in der Übersetzungsvorlage zu verwendenden Variablen (optional)
		 * @returns {string} der übersetzte Schlüssel
		 */
		translate (module, key, variables = {}) {

			/**
			 * Kombiniert Vorlage und Variablen wie:
			 * template: "Bitte warte {timeToWait}, bevor du mit {work} weitermachst."
			 * variables: {timeToWait: "2 Stunden", work: "Malen"}
			 * zu: "Bitte warte 2 Stunden, bevor du mit Malen weitermachst."
			 * @param {string} template Text mit Platzhalter
			 * @param {object} variables Variablen für den Platzhalter
			 * @returns {string} die mit den Variablen gefüllte Vorlage
			 */
			const createStringFromTemplate = (template, variables) => {
				if (Object.prototype.toString.call(template) !== "[object String]") {
					return template;
				}
				let templateToUse = template;
				if (variables.fallback && !template.match(new RegExp("{.+}"))) {
					templateToUse = variables.fallback;
				}
				return templateToUse.replace(new RegExp("{([^}]+)}", "g"), (_unused, varName) => {
					return varName in variables ? variables[varName] : `{${varName}}`;
				});
			};

			if (this.translations[module.name] && key in this.translations[module.name]) {
				return createStringFromTemplate(this.translations[module.name][key], variables);
			}

			if (key in this.coreTranslations) {
				return createStringFromTemplate(this.coreTranslations[key], variables);
			}

			if (this.translationsFallback[module.name] && key in this.translationsFallback[module.name]) {
				return createStringFromTemplate(this.translationsFallback[module.name][key], variables);
			}

			if (key in this.coreTranslationsFallback) {
				return createStringFromTemplate(this.coreTranslationsFallback[key], variables);
			}

			return key;
		},

		/**
		 * Eine Übersetzungsdatei (json) laden und die Daten merken.
		 * @param {Module} module Das Modul, für das die Übersetzungsdatei geladen wird.
		 * @param {string} file Pfad der zu ladenden Datei.
		 * @param {boolean} isFallback Flag, das Fallback-Übersetzungen kennzeichnet.
		 */
		async load (module, file, isFallback) {
			Log.log(`[translator] ${module.name} - Load translation${isFallback ? " fallback" : ""}: ${file}`);

			if (this.translationsFallback[module.name]) {
				return;
			}

			const json = await loadJSON(module.file(file));
			const property = isFallback ? "translationsFallback" : "translations";
			this[property][module.name] = json;
		},

		/**
		 * Die Kernübersetzungen laden.
		 * @param {string} lang Die Sprachkennung der Kernsprache.
		 */
		async loadCoreTranslations (lang) {
			if (lang in globalThis.translations) {
				Log.log(`[translator] Loading core translation file: ${globalThis.translations[lang]}`);
				this.coreTranslations = await loadJSON(globalThis.translations[lang]);
			} else {
				Log.log("[translator] Configured language not found in core translations.");
			}

			await this.loadCoreTranslationsFallback();
		},

		/**
		 * Den Fallback der Kernübersetzungen laden.
		 * Die erste in translations.js definierte Sprache wird verwendet.
		 */
		async loadCoreTranslationsFallback () {
			const first = Object.keys(globalThis.translations)[0];
			if (first) {
				Log.log(`[translator] Loading core translation fallback file: ${globalThis.translations[first]}`);
				this.coreTranslationsFallback = await loadJSON(globalThis.translations[first]);
			}
		}
	};
})();
