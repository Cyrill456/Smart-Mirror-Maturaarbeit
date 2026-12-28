/*
 * Liste der Standardmodule
 * Die unten aufgeführten Module können ohne das Präfix 'default/' geladen werden. Der Ordnername default wird weggelassen.
 */
const defaultModules = ["alert", "calendar", "clock", "compliments", "helloworld", "newsfeed", "updatenotification", "weather"];

globalThis.defaultModules = defaultModules;

/*************** DIE ZEILE DARUNTER NICHT BEARBEITEN ***************/
if (typeof module !== "undefined") {
	module.exports = defaultModules;
}
