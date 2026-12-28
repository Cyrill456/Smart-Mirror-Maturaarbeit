const crypto = require("node:crypto");
const { htmlToText } = require("html-to-text");
const Log = require("logger");

// DEUTSCH-KOMMENTARE
// Hilfsfunktionen für einzelne News-Einträge.
// Bereinigt HTML und wandelt einen Feed-Eintrag in das MagicMirror-Format um.

// html-to-text-Formatierer, der ein erlaubtes Inline-Tag um seinen Inhalt wieder ausgibt,
// damit Feeds mit echten <em>/<strong>-Elementen ihre Hervorhebung behalten. `br` ist ein leeres
// Element, deshalb wird es als einzelnes, in sich geschlossenes Tag ohne Kinder und ohne Schlusstag ausgegeben.
const keepTagFormatter = (elem, walk, builder, formatOptions) => {
	const { tagName } = formatOptions;
	if (tagName === "br") {
		builder.addLiteral("<br>");
		return;
	}
	builder.addLiteral(`<${tagName}>`);
	walk(elem.children, builder);
	builder.addLiteral(`</${tagName}>`);
};

/**
 * Bereinigt einen Feed-Text, behält nur die gegebene Erlaubnisliste einfacher
 * Formatierungs-Tags und entschärft alles andere.
 *
 * Der Ansatz arbeitet nur mit einer Erlaubnisliste und ist deshalb sicher, um ihn ohne weiteres Escaping anzuzeigen:
 * html-to-text entfernt zuerst jedes echte Markup (Skripte, Links, Bilder, …) und
 * wandelt Entities in Text um, danach wird ALLES HTML-escaped und NUR die genauen,
 * attributfreien Tags der Erlaubnisliste werden wiederhergestellt. Keine Attribute, Event-Handler
 * oder anderen Tags können überleben, deshalb ist beliebige HTML-/Skript-Einschleusung unmöglich.
 * @param {string} html - Der rohe Titel oder die Beschreibung aus dem Feed.
 * @param {string[]} [allowedTags] - Tags, die behalten werden, bereits vom Aufrufer geprüft.
 * @returns {string} Sicheres HTML, das höchstens die erlaubten Formatierungs-Tags enthält.
 */
const sanitizeBasicHtml = (html, allowedTags = []) => {
	// `br` behält sein Standardverhalten "zu einem Leerzeichen zusammenfassen", ausser es ist ausdrücklich erlaubt.
	const keepTagSelectors = allowedTags.map((tagName) => ({ selector: tagName, format: "keepTag", options: { tagName } }));

	const text = htmlToText(html, {
		wordwrap: false,
		formatters: { keepTag: keepTagFormatter },
		selectors: [
			{ selector: "a", options: { ignoreHref: true, noAnchorUrl: true } },
			{ selector: "br", format: "inlineSurround", options: { prefix: " " } },
			{ selector: "img", format: "skip" },
			...keepTagSelectors
		]
	});

	const escaped = text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");

	if (allowedTags.length === 0) {
		return escaped;
	}

	// Nach dem Escaping nur die genauen, attributfreien erlaubten Öffnungs- und Schlusstags wiederherstellen.
	const restoreAllowedTags = new RegExp(`&lt;(/?(?:${allowedTags.join("|")}))&gt;`, "g");
	return escaped.replace(restoreAllowedTags, "<$1>");
};

/**
 * Wandelt einen rohen feedparser-Eintrag in das Newsfeed-Eintragsformat von MagicMirror um.
 * @param {object} item - Der geparste Feed-Eintrag von feedparser.
 * @param {object} [options] - Optionen für die Normalisierung.
 * @param {string[]} [options.allowedBasicHtmlTags] - Inline-Tags, die die Bereinigung überstehen dürfen.
 * @param {boolean} [options.useCorsProxy] - Ob der Artikel des Eintrags den CORS-Proxy verwenden soll.
 * @param {boolean} [options.logFeedWarnings] - Ob eine Warnung protokolliert wird, wenn Titel oder Veröffentlichungsdatum fehlen.
 * @returns {{title:string, description:string, pubdate:string, url:string, useCorsProxy:boolean, hash:string}|null} Der normalisierte Eintrag, oder null wenn Titel oder pubdate fehlen.
 */
const normalizeFeedItem = (item, { allowedBasicHtmlTags = [], useCorsProxy = false, logFeedWarnings = false } = {}) => {
	// feedparser entfernt HTML aus item.title; den rohen Titel zurückholen, damit Inline-
	// Formatierungs-Tags (z. B. <em>) in Titeln sanitizeBasicHtml unten überstehen.
	const title = (item["rss:title"] && item["rss:title"]["#"]) || (item["atom:title"] && item["atom:title"]["#"]) || item.title;
	// feedparser gibt bei fehlender oder leerer description oder summary null zurück (nicht "").
	let description = item.description || item.summary || "";
	const pubdateValue = item.pubdate || item.date;
	const pubdate = pubdateValue instanceof Date ? pubdateValue.toISOString() : pubdateValue;
	const url = item.link || item.guid || "";

	if (!title || !pubdate) {
		if (logFeedWarnings) {
			Log.warn("Can't parse feed item:", item);
			Log.warn(`Title: ${title}`);
			Log.warn(`Description: ${description}`);
			Log.warn(`Pubdate: ${pubdate}`);
		}
		return null;
	}

	let displayTitle;
	if (allowedBasicHtmlTags.length > 0) {
		// Die eingerichteten einfachen Formatierungs-Tags in beiden Feldern behalten, alles andere entfernen
		description = sanitizeBasicHtml(description, allowedBasicHtmlTags);
		displayTitle = sanitizeBasicHtml(title, allowedBasicHtmlTags);
	} else {
		// Die Vorlage den Klartext genau einmal escapen lassen.
		const textOptions = {
			wordwrap: false,
			selectors: [
				{ selector: "a", options: { ignoreHref: true, noAnchorUrl: true } },
				{ selector: "br", format: "inlineSurround", options: { prefix: " " } },
				{ selector: "img", format: "skip" }
			]
		};
		description = htmlToText(description, textOptions);
		displayTitle = htmlToText(title, textOptions);
	}

	return {
		title: displayTitle,
		description,
		pubdate,
		url,
		useCorsProxy,
		// Hash über den Originaltitel, damit die Identität für Duplikate unabhängig von allowedBasicHtmlTags stabil bleibt
		hash: crypto.createHash("sha256").update(`${pubdate} :: ${title} :: ${url}`).digest("hex")
	};
};

module.exports = {
	sanitizeBasicHtml,
	normalizeFeedItem
};
