const ipaddr = require("ipaddr.js");
const Log = require("logger");

/**
 * Prüft, ob eine Client-IP einem Eintrag in der Whitelist entspricht
 * @param {string} clientIp - Die zu prüfende IP-Adresse
 * @param {string[]} whitelist - Array von IP-Adressen oder CIDR-Bereichen
 * @returns {boolean} True, wenn die IP erlaubt ist
 */
const isIpInList = (clientIp, whitelist) => {
	try {
		const addr = ipaddr.process(clientIp);

		return whitelist.some((entry) => {
			try {
				// CIDR-Schreibweise
				if (entry.includes("/")) {
					const [rangeAddr, prefixLen] = ipaddr.parseCIDR(entry);
					return addr.match(rangeAddr, prefixLen);
				}

				// Einzelne IP-Adresse - ipaddr.process beide normalisieren lassen
				const allowedAddr = ipaddr.process(entry);
				return addr.toString() === allowedAddr.toString();
			} catch {
				Log.warn(`Invalid whitelist entry: ${entry}`);
				return false;
			}
		});
	} catch {
		Log.warn(`Failed to parse client IP: ${clientIp}`);
		return false;
	}
};

/**
 * Ermittelt eine Client-IP für Express- und Socket.IO-Anfragen.
 * X-Forwarded-For wird vom Client geliefert und daher standardmässig ignoriert. Es wird nur vertraut, wenn der
 * direkte Gegenüber selbst ein konfigurierter vertrauenswürdiger Proxy ist; die ermittelte IP ist dann der letzte Eintrag in der
 * Kette, der kein vertrauenswürdiger Proxy ist (der echte Client), da vertrauenswürdige Proxys rechts anhängen.
 * Fällt auf die direkte Gegenüber-IP zurück, wenn der Gegenüber kein vertrauenswürdiger Proxy ist. Gibt undefined zurück, wenn ein
 * vertrauenswürdiger Proxy keine brauchbare Client-IP liefert.
 * @param {object} req - Eingehendes Anfrageobjekt (Express-Anfrage oder Socket.IO-Handshake-Anfrage)
 * @param {string[]} [trustedProxies] - IP-Adressen/CIDR-Bereiche von Reverse-Proxys, die X-Forwarded-For setzen dürfen
 * @returns {string|undefined} Die ermittelte Client-IP-Adresse oder undefined, wenn die Gegenüber-Adresse nicht verfügbar ist
 */
const resolveClientIp = (req, trustedProxies = []) => {
	const directIp = req.socket?.remoteAddress || req.connection?.remoteAddress || req.ip;

	const peerIsTrustedProxy = Array.isArray(trustedProxies) && trustedProxies.length > 0 && isIpInList(directIp, trustedProxies);
	if (!peerIsTrustedProxy) {
		return directIp;
	}

	const forwardedFor = req.headers?.["x-forwarded-for"];
	if (typeof forwardedFor !== "string") {
		return directIp;
	}

	// Der vertrauenswürdige Proxy hängt rechts an, daher ist der letzte Nicht-Proxy-Eintrag der echte Client.
	const forwardedIps = forwardedFor.split(",").map((entry) => entry.trim());
	const clientIp = forwardedIps.findLast((ip) => ip && !isIpInList(ip, trustedProxies));

	return clientIp;
};

/**
 * Prüft, ob ein Browser-Origin zum Host passt, der den Spiegel ausliefert.
 * Nicht-Browser-Clients (Electron clientonly, curl, node_helpers) senden kein Origin und sind erlaubt.
 * @param {object} req - Eingehendes Anfrageobjekt
 * @returns {boolean} True, wenn der Origin derselbe Host ist oder fehlt
 */
const isSameOrigin = (req) => {
	const origin = req.headers?.origin;
	if (!origin) return true;

	const host = req.headers?.host;
	if (!host) return false;

	try {
		return new URL(origin).host === new URL(`http://${host}`).host;
	} catch {
		return false;
	}
};

/**
 * Ermittelt, warum eine Anfrage abgelehnt wird, oder null, wenn sie erlaubt ist.
 * Erzwingt zuerst Same-Origin (CSRF-Schutz), danach die optionale IP-Whitelist.
 * @param {object} req - Eingehende Express- oder Socket.IO-Anfrage
 * @param {string[]} whitelist - Array erlaubter IP-Adressen oder CIDR-Bereiche (leer = jede IP)
 * @param {string[]} [trustedProxies] - IP-Adressen/CIDR-Bereiche von Reverse-Proxys, die X-Forwarded-For setzen dürfen
 * @returns {string|null} Ein lesbarer Ablehnungsgrund oder null, wenn erlaubt
 */
const accessDenialReason = (req, whitelist, trustedProxies) => {
	// Steuerzeichen aus dem vom Angreifer kontrollierten Origin-Header vor dem Protokollieren entfernen
	if (!isSameOrigin(req)) return `Origin ${String(req.headers?.origin).replace(/[\r\n]/g, "")} is not allowed`;

	if (Array.isArray(whitelist) && whitelist.length > 0) {
		const clientIp = resolveClientIp(req, trustedProxies);
		if (!clientIp) {
			Log.warn("Could not determine client IP from trusted proxy headers");
			return "Client IP could not be determined";
		}
		if (!isIpInList(clientIp, whitelist)) return `IP ${clientIp} is not allowed`;
	}

	return null;
};

/**
 * Erzeugt eine Express-Middleware, die Same-Origin und die IP-Whitelist durchsetzt.
 * @param {string[]} whitelist - Array erlaubter IP-Adressen oder CIDR-Bereiche
 * @param {string[]} [trustedProxies] - IP-Adressen/CIDR-Bereiche von Reverse-Proxys, die X-Forwarded-For setzen dürfen
 * @returns {import("express").RequestHandler} Express-Middleware-Funktion
 */
const ipAccessControl = (whitelist, trustedProxies) => {
	return (req, res, next) => {
		const reason = accessDenialReason(req, whitelist, trustedProxies);
		if (!reason) return next();

		Log.warn(`${reason} to access the mirror`);
		res.status(403).send("This device is not allowed to access your mirror. <br> Please check your config.js or config.js.sample to change this.");
	};
};

/**
 * Erzeugt einen Socket.IO-`allowRequest`-Handler, der dieselben Regeln wie die HTTP-Middleware durchsetzt.
 * @param {string[]} whitelist - Array erlaubter IP-Adressen oder CIDR-Bereiche
 * @param {string[]} [trustedProxies] - IP-Adressen/CIDR-Bereiche von Reverse-Proxys, die X-Forwarded-For setzen dürfen
 * @returns {(req: object, callback: (err: string | null, success: boolean) => void) => void} Socket.IO-allowRequest-Handler
 */
const socketIpAccessControl = (whitelist, trustedProxies) => {
	return (req, callback) => {
		const reason = accessDenialReason(req, whitelist, trustedProxies);
		if (!reason) return callback(null, true);

		Log.warn(`${reason} to connect to the mirror socket`);
		callback("This device is not allowed to access your mirror.", false);
	};
};

module.exports = { ipAccessControl, socketIpAccessControl };
