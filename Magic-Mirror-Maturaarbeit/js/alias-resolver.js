// Interne Alias-Zuordnung für Standard- und Drittanbieter-Module.
// Stellt kurze require-Bezeichner bereit: "logger" und "node_helper".
// Für eine spätere ESM-Migration durch eine öffentliche Export/Import-Schnittstelle ersetzen.

const path = require("node:path");
const Module = require("node:module");

const root = path.join(__dirname, "..");

// Diese Liste klein halten; keine neuen Aliase ohne Architekturprüfung hinzufügen.
const ALIASES = {
	logger: "js/logger.js",
	node_helper: "js/node_helper.js"
};

// Jetzt in absolute Pfade auflösen.
const resolved = Object.fromEntries(
	Object.entries(ALIASES).map(([k, rel]) => [k, path.join(root, rel)])
);

// Mehrfaches Patchen verhindern, falls diese Datei mehr als einmal geladen wird.
if (!Module._mmAliasPatched) {
	const origResolveFilename = Module._resolveFilename;
	Module._resolveFilename = (request, parent, isMain, options) => {
		if (Object.prototype.hasOwnProperty.call(resolved, request)) {
			return resolved[request];
		}
		return origResolveFilename.call(this, request, parent, isMain, options);
	};
	Module._mmAliasPatched = true; // eine nicht aufzählbare Markierung wäre hier übertrieben
}
