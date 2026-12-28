import "./logger.js";
// basepath.js wird aus der aktiven Konfiguration erzeugt, bevor der Browser bedient wird.
import "../config/basepath.js";

// eslint-disable-next-line import-x/no-unresolved -- Socket.IO stellt dieses Modul zur Laufzeit bereit.
const socketIo = await import(/* @vite-ignore */ "/socket.io/socket.io.esm.min.js");
const { io } = socketIo;

if (typeof io !== "function") {
	throw new Error("Socket.IO client did not provide a callable io export.");
}

export { io };

export const MMSocket = function (moduleName) {
	if (typeof moduleName !== "string") {
		throw new Error("Please set the module name for the MMSocket.");
	}

	this.moduleName = moduleName;

	// Private Methoden
	const base = globalThis.config?.basePath ?? "/";
	this.socket = io(`/${this.moduleName}`, {
		path: `${base}socket.io`,
		pingInterval: 120000, // Pings alle 2 Minuten senden
		pingTimeout: 120000 // bis zu 2 Minuten auf ein Pong warten
	});

	let notificationCallback = () => {};

	const onevent = this.socket.onevent;
	this.socket.onevent = (packet) => {
		const args = packet.data || [];
		onevent.call(this.socket, packet); // ursprünglicher Aufruf
		packet.data = ["*"].concat(args);
		onevent.call(this.socket, packet); // zusätzlicher Aufruf für den Sammel-Handler
	};

	// Sammel-Handler registrieren.
	this.socket.on("*", (notification, payload) => {
		if (notification !== "*") {
			notificationCallback(notification, payload);
		}
	});

	// Öffentliche Methoden
	this.setNotificationCallback = (callback) => {
		notificationCallback = callback;
	};

	this.sendNotification = (notification, payload = {}) => {
		this.socket.emit(notification, payload);
	};
};

// Veraltete globale Brücke für Drittanbieter-Module, die io direkt verwenden.
globalThis.io = io;

// Veraltete globale Brücke für Drittanbieter-Module, die MMSocket direkt verwenden.
if (!globalThis.MMSocket) globalThis.MMSocket = MMSocket;
