const translations = {
	en: "translations/en.json", // Englisch
	af: "translations/af.json", // Afrikaans
	az: "translations/az.json", // Aserbaidschanisch
	bg: "translations/bg.json", // Bulgarisch
	ca: "translations/ca.json", // Katalanisch
	cs: "translations/cs.json", // Tschechisch
	cv: "translations/cv.json", // Tschuwaschisch
	cy: "translations/cy.json", // Walisisch (Cymraeg)
	da: "translations/da.json", // Dänisch
	de: "translations/de.json", // Deutsch
	el: "translations/el.json", // Griechisch
	eo: "translations/eo.json", // Esperanto
	es: "translations/es.json", // Spanisch
	et: "translations/et.json", // Estnisch
	fi: "translations/fi.json", // Finnisch (Suomi)
	fr: "translations/fr.json", // Französisch
	fy: "translations/fy.json", // Friesisch (Frysk)
	gl: "translations/gl.json", // Galicisch (Galego)
	gu: "translations/gu.json", // Gujarati
	he: "translations/he.json", // Hebräisch
	hi: "translations/hi.json", // Hindi
	hr: "translations/hr.json", // Kroatisch
	hu: "translations/hu.json", // Ungarisch
	id: "translations/id.json", // Indonesisch
	is: "translations/is.json", // Isländisch
	it: "translations/it.json", // Italienisch
	ja: "translations/ja.json", // Japanisch
	ko: "translations/ko.json", // Koreanisch
	lt: "translations/lt.json", // Litauisch
	"ms-my": "translations/ms-my.json", // Malaiisch
	nb: "translations/nb.json", // Norwegisch (Bokmål)
	nl: "translations/nl.json", // Niederländisch
	nn: "translations/nn.json", // Norwegisch (Nynorsk)
	pl: "translations/pl.json", // Polnisch
	pt: "translations/pt.json", // Portugiesisch
	"pt-br": "translations/pt-br.json", // Brasilianisches Portugiesisch
	ro: "translations/ro.json", // Rumänisch
	ru: "translations/ru.json", // Russisch
	sk: "translations/sk.json", // Slowakisch
	sv: "translations/sv.json", // Schwedisch (Svenska)
	th: "translations/th.json", // Thai
	tlh: "translations/tlh.json", // Klingonisch
	tr: "translations/tr.json", // Türkisch
	uk: "translations/uk.json", // Ukrainisch
	"zh-cn": "translations/zh-cn.json", // Vereinfachtes Chinesisch
	"zh-tw": "translations/zh-tw.json" // Traditionelles Chinesisch
};

globalThis.translations = translations;

if (typeof module !== "undefined") {
	module.exports = translations;
}
