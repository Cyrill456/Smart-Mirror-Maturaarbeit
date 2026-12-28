/*
 * Brücke für SunCalc v2 (nur ESM-Einstieg):
 * Standardmodule erwarten weiterhin ein globales `SunCalc` aus getScripts()/Vendor-Laden.
 * Dies als kleinen Kompatibilitäts-Shim behalten, bis der Modullader vollständig ESM-first ist.
 */
import * as SunCalc from "../node_modules/suncalc/index.js";

globalThis.SunCalc = SunCalc;
