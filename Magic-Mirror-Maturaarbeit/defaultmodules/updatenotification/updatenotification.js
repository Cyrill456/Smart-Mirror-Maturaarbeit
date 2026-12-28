Module.register("updatenotification", {
	defaults: {
		updateInterval: 10 * 60 * 1000, // alle 10 Minuten
		refreshInterval: 24 * 60 * 60 * 1000, // ein Tag
		ignoreModules: [],
		sendUpdatesNotifications: false,
		updates: [],
		updateTimeout: 2 * 60 * 1000, // maximale Updatedauer
		updateAutorestart: false, // MM automatisch neu starten, wenn das Update fertig ist?
		useModulesFromConfig: true // wenn `false`, über das modules-Verzeichnis iterieren
	},

	suspended: false,
	moduleList: {},
	needRestart: false,
	updates: [],

	start () {
		Log.info(`Starting module: ${this.name}`);
		this.addFilters();
		setInterval(() => {
			this.moduleList = {};
			this.updateDom(2);
		}, this.config.refreshInterval);
	},

	suspend () {
		this.suspended = true;
	},

	resume () {
		this.suspended = false;
		this.updateDom(2);
	},

	notificationReceived (notification) {
		switch (notification) {
			case "DOM_OBJECTS_CREATED":
				this.sendSocketNotification("CONFIG", this.config);
				this.sendSocketNotification("MODULES", Object.keys(Module.definitions));
				break;
			case "SCAN_UPDATES":
				this.sendSocketNotification("SCAN_UPDATES");
				break;
		}
	},

	socketNotificationReceived (notification, payload) {
		switch (notification) {
			case "REPO_STATUS":
				this.updateUI(payload);
				break;
			case "UPDATES":
				this.sendNotification("UPDATES", payload);
				break;
			case "UPDATE_STATUS":
				this.updatesNotifier(payload);
				break;
		}
	},

	getStyles () {
		return [`${this.name}.css`];
	},

	getTemplate () {
		return `${this.name}.njk`;
	},

	getTemplateData () {
		return { moduleList: this.moduleList, updatesList: this.updates, suspended: this.suspended, needRestart: this.needRestart };
	},

	updateUI (payload) {
		if (payload && payload.behind > 0) {
			// wenn für dieses Modul noch keine Infos gesehen wurden
			if (this.moduleList[payload.module] === undefined) {
				// speichern
				this.moduleList[payload.module] = payload;
				this.updateDom(2);
			}
		} else if (payload && payload.behind === 0) {
			// wenn das Modul in der Liste WAR, aber nicht sein sollte
			if (this.moduleList[payload.module] !== undefined) {
				// entfernen
				delete this.moduleList[payload.module];
				this.updateDom(2);
			}
		}
	},

	addFilters () {
		this.nunjucksEnvironment().addFilter("diffLink", (text, status) => {
			if (status.module !== "MagicMirror") {
				return text;
			}

			const localRef = status.hash;
			const remoteRef = status.tracking.replace(/.*\//, "");
			return `<a href="https://github.com/MagicMirrorOrg/MagicMirror/compare/${localRef}...${remoteRef}" class="xsmall dimmed difflink" target="_blank">${text}</a>`;
		});
	},

	updatesNotifier (payload, done = true) {
		if (this.updates[payload.name] === undefined) {
			this.updates[payload.name] = {
				name: payload.name,
				done: done
			};

			if (payload.error) {
				this.sendSocketNotification("UPDATE_ERROR", payload.name);
				this.updates[payload.name].done = false;
			} else {
				if (payload.updated) {
					delete this.moduleList[payload.name];
					this.updates[payload.name].done = true;
				}
				if (payload.needRestart) {
					this.needRestart = true;
				}
			}

			this.updateDom(2);
		}
	}
});
