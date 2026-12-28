// DEUTSCH-KOMMENTARE
// News-Modul von MagicMirror, ergänzt um eine Detailansicht.
// Ein Tipp irgendwo in einer News-Zeile öffnet Quelle, Titel und den längeren Text.
// Der Rest dieser Datei ist das ursprüngliche MagicMirror-Modul und holt die Schlagzeilen.

Module.register("newsfeed", {
	// Standardwerte der Modul-Einstellungen.
	defaults: {
		feeds: [
			{
				title: "New York Times",
				url: "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml",
				encoding: "UTF-8" //ISO-8859-1
			}
		],
		showAsList: false,
		showSourceTitle: true,
		showPublishDate: true,
		broadcastNewsFeeds: true,
		broadcastNewsUpdates: true,
		showDescription: false,
		showTitleAsUrl: false,
		wrapTitle: true,
		wrapDescription: true,
		truncDescription: true,
		lengthDescription: 400,
		hideLoading: false,
		reloadInterval: 5 * 60 * 1000, // alle 5 Minuten
		updateInterval: 10 * 1000,
		animationSpeed: 2.5 * 1000,
		maxNewsItems: 0, // 0 für unbegrenzt
		ignoreOldItems: false,
		ignoreOlderThan: 24 * 60 * 60 * 1000, // 1 Tag
		removeStartTags: "",
		removeEndTags: "",
		startTags: [],
		endTags: [],
		prohibitedWords: [],
		scrollLength: 500,
		logFeedWarnings: false,
		dangerouslyDisableAutoEscaping: false,
		allowedBasicHtmlTags: []
	},

	// Benötigte Skripte festlegen.
	getScripts () {
		return ["moment.js"];
	},

	//Benötigte Stile festlegen.
	getStyles () {
		return ["newsfeed.css"];
	},

	// Benötigte Übersetzungen festlegen.
	getTranslations () {
		// Die Übersetzungen für die Standardmodule stehen in den zentralen Übersetzungsdateien.
		// Deshalb können wir einfach false zurückgeben. Sonst müssten wir ein Wörterbuch zurückgeben.
		// Wenn du ein eigenes Modul mit Übersetzungen baust, schau in die Dokumentation.
		return false;
	},

	// Startablauf festlegen.
	start () {
		Log.info(`Starting module: ${this.name}`);

		// Sprache setzen.
		moment.locale(globalThis.config.language);

		this.newsItems = [];
		this.loaded = false;
		this.error = null;
		this.activeItem = 0;
		this.scrollPosition = 0;
		this.articleIframe = null;
		this.articleContainer = null;
		this.articleFrameCheckPending = false;
		this.articleUnavailable = false;

		this.registerFeeds();

		this.isShowingDescription = this.config.showDescription;
	},

	// Socket-Benachrichtigungs-Handler überschreiben.
	socketNotificationReceived (notification, payload) {
		if (notification === "NEWS_ITEMS") {
			this.generateFeed(payload);

			if (!this.loaded) {
				if (this.config.hideLoading) {
					this.show();
				}
				this.scheduleUpdateInterval();
			}

			this.loaded = true;
			this.error = null;
		} else if (notification === "NEWSFEED_ERROR") {
			this.error = this.translate(payload.error_type);
			this.scheduleUpdateInterval();
		} else if (notification === "ARTICLE_URL_STATUS") {
			if (this.config.showFullArticle) {
				this.articleFrameCheckPending = false;
				this.articleUnavailable = !payload.canFrame;
				if (!this.articleUnavailable) {
					// Artikel darf im Rahmen angezeigt werden — jetzt die untere Leiste verschieben, damit gescrollt werden kann
					document.getElementsByClassName("region bottom bar")[0].classList.add("newsfeed-fullarticle");
				}
				this.updateDom(100);
				if (this.articleUnavailable) {
					// Kurz die Meldung zeigen, dass der Artikel nicht verfügbar ist, dann zur normalen News-Ansicht zurückkehren
					setTimeout(() => {
						this.resetDescrOrFullArticleAndTimer();
						this.updateDom(500);
					}, 3000);
				}
			}
		}
	},

	//getDom überschreiben, um den Fall des ganzen Artikels mit Fehlerbehandlung zu behandeln
	getDom () {
		if (this.config.showFullArticle) {
			this.activeItemHash = this.newsItems[this.activeItem]?.hash;
			const wrapper = document.createElement("div");
			if (this.articleFrameCheckPending) {
				// Noch auf die serverseitige Rahmen-Prüfung warten
				wrapper.innerHTML = `<div class="small dimmed">${this.translate("LOADING")}</div>`;
			} else if (this.articleUnavailable) {
				wrapper.innerHTML = `<div class="small dimmed">${this.translate("NEWSFEED_ARTICLE_UNAVAILABLE")}</div>`;
			} else {
				const container = document.createElement("div");
				container.className = "newsfeed-fullarticle-container";
				container.scrollTop = this.scrollPosition;
				const iframe = document.createElement("iframe");
				iframe.className = "newsfeed-fullarticle";
				// Immer die direkte Artikel-URL verwenden — der CORS-Proxy ist für das serverseitige
				// Holen von RSS-Feeds da, nicht für iframes im Browser.
				const item = this.newsItems[this.activeItem];
				iframe.src = item ? (typeof item.url === "string" ? item.url : item.url.href) : "";
				this.articleIframe = iframe;
				this.articleContainer = container;
				container.appendChild(iframe);
				wrapper.appendChild(container);
			}
			return Promise.resolve(wrapper);
		}
		const rendered = Module.prototype.getDom.call(this);
		return Promise.resolve(rendered).then((dom) => {
			this.attachNewsClicks(dom);
			return dom;
		});
	},

	// Macht jede News-Zeile antippbar, nicht nur den Text.
	attachNewsClicks (root) {
		if (!root || typeof root.querySelectorAll !== "function") return;
		const rows = root.querySelectorAll(".newsfeed-list li");
		rows.forEach((row, index) => {
			row.classList.add("newsfeed-clickable");
			row.addEventListener("click", (event) => {
				event.preventDefault();
				event.stopPropagation();
				this.openNewsDetail(index);
			});
		});
	},

	// Entfernt HTML aus dem Meldungstext, damit nur der lesbare Satz bleibt.
	plainNewsText (html) {
		const holder = document.createElement("div");
		holder.innerHTML = String(html || "");
		return (holder.textContent || "").replace(/\s+/g, " ").trim();
	},

	// Öffnet die Meldung gross und hält das Weiterblättern der News an.
	openNewsDetail (index) {
		const item = this.newsItems[index];
		if (!item) return;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		this.renderNewsDetail(item);
	},

	// Schliesst die grosse Meldung und lässt die News wieder weiterblättern.
	closeNewsDetail () {
		const overlay = document.getElementById("newsfeed-detail");
		if (overlay) overlay.remove();
		if (!this.timer) this.scheduleUpdateInterval();
	},

	// Zeichnet das Fenster mit Quelle, Titel und dem längeren Text der Meldung.
	renderNewsDetail (item) {
		const existing = document.getElementById("newsfeed-detail");
		if (existing) existing.remove();

		const overlay = document.createElement("div");
		overlay.id = "newsfeed-detail";
		overlay.className = "newsfeed-detail";

		const panel = document.createElement("div");
		panel.className = "newsfeed-detail-panel";

		const top = document.createElement("div");
		top.className = "newsfeed-detail-top";

		const close = document.createElement("button");
		close.type = "button";
		close.className = "newsfeed-detail-close";
		close.textContent = "✕";
		close.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			this.closeNewsDetail();
		});

		const source = document.createElement("div");
		source.className = "newsfeed-detail-source";
		const when = item.pubdate ? moment(new Date(item.pubdate)).fromNow() : "";
		source.textContent = [item.sourceTitle, when].filter(Boolean).join(" · ");

		top.appendChild(close);
		top.appendChild(source);

		const title = document.createElement("div");
		title.className = "newsfeed-detail-title";
		title.textContent = item.title || "";

		const body = document.createElement("div");
		body.className = "newsfeed-detail-body";
		const text = this.plainNewsText(item.description);
		body.textContent = text || "Zu dieser Meldung gibt es keinen weiteren Text.";

		panel.appendChild(top);
		panel.appendChild(title);
		panel.appendChild(body);
		overlay.appendChild(panel);

		overlay.addEventListener("click", (event) => {
			if (event.target === overlay) this.closeNewsDetail();
		});
		panel.addEventListener("click", (event) => event.stopPropagation());

		document.body.appendChild(overlay);
	},

	//Das Holen des Vorlagennamens überschreiben
	getTemplate () {
		if (this.config.feedUrl) {
			return "oldconfig.njk";
		}
		return "newsfeed.njk";
	},

	//Vorlagendaten überschreiben und zurückgeben, was für die aktuelle Vorlage verwendet wird
	getTemplateData () {
		if (this.activeItem >= this.newsItems.length) {
			this.activeItem = 0;
		}
		this.activeItemCount = this.newsItems.length;
		if (this.error) {
			this.activeItemHash = undefined;
			return {
				error: this.error
			};
		}
		if (this.newsItems.length === 0) {
			this.activeItemHash = undefined;
			return {
				empty: true
			};
		}

		const item = this.newsItems[this.activeItem];
		this.activeItemHash = item.hash;

		const items = this.newsItems.map((item) => {
			item.publishDate = moment(new Date(item.pubdate)).fromNow();
			return item;
		});

		return {
			loaded: true,
			config: this.config,
			sourceTitle: item.sourceTitle,
			publishDate: moment(new Date(item.pubdate)).fromNow(),
			title: item.title,
			url: this.getActiveItemURL(),
			description: item.description,
			items: items
		};
	},

	getActiveItemURL () {
		const item = this.newsItems[this.activeItem];
		if (item) {
			return typeof item.url === "string" ? item.url : item.url.href;
		} else {
			return "";
		}
	},

	/**
	 * Registriert die Feeds, die vom Backend verwendet werden sollen.
	 */
	registerFeeds () {
		for (const feed of this.config.feeds) {
			this.sendSocketNotification("ADD_FEED", {
				feed: feed,
				config: this.config
			});
		}
	},

	/**
	 * Holt eine Feed-Eigenschaft anhand des Namens
	 * @param {object} feed Ein Feed-Objekt.
	 * @param {string} property Der Name der Eigenschaft.
	 * @returns {string} Der Wert der angegebenen Eigenschaft für den Feed.
	 */
	getFeedProperty (feed, property) {
		let res = this.config[property];
		const f = this.config.feeds.find((feedItem) => feedItem.url === feed);
		if (f && f[property]) res = f[property];
		return res;
	},

	/**
	 * Erzeugt eine geordnete Liste von Einträgen für dieses eingerichtete Modul.
	 * @param {object} feeds Ein Objekt mit Feeds, das der Node-Helper zurückgegeben hat.
	 */
	generateFeed (feeds) {
		let newsItems = [];
		for (const feed in feeds) {
			const feedItems = feeds[feed];
			if (this.subscribedToFeed(feed)) {
				for (const item of feedItems) {
					item.sourceTitle = this.titleForFeed(feed);
					if (!(this.getFeedProperty(feed, "ignoreOldItems") && Date.now() - new Date(item.pubdate) > this.getFeedProperty(feed, "ignoreOlderThan"))) {
						newsItems.push(item);
					}
				}
			}
		}
		newsItems.sort((a, b) => {
			const dateA = new Date(a.pubdate);
			const dateB = new Date(b.pubdate);
			return dateB - dateA;
		});

		if (this.config.maxNewsItems > 0) {
			newsItems = newsItems.slice(0, this.config.maxNewsItems);
		}

		if (this.config.prohibitedWords.length > 0) {
			newsItems = newsItems.filter((item) => {
				for (const word of this.config.prohibitedWords) {
					if (item.title.toLowerCase().indexOf(word.toLowerCase()) > -1) {
						return false;
					}
				}
				return true;
			}, this);
		}
		newsItems.forEach((item) => {
			//Ausgewählte Tags am Anfang von RSS-Feed-Einträgen entfernen (Titel oder Beschreibung)
			if (this.config.removeStartTags === "title" || this.config.removeStartTags === "both") {
				for (const startTag of this.config.startTags) {
					if (item.title.slice(0, startTag.length) === startTag) {
						item.title = item.title.slice(startTag.length, item.title.length);
					}
				}
			}

			if (this.config.removeStartTags === "description" || this.config.removeStartTags === "both") {
				if (this.isShowingDescription) {
					for (const startTag of this.config.startTags) {
						if (item.description.slice(0, startTag.length) === startTag) {
							item.description = item.description.slice(startTag.length, item.description.length);
						}
					}
				}
			}

			//Ausgewählte Tags am Ende von RSS-Feed-Einträgen entfernen (Titel oder Beschreibung)
			if (this.config.removeEndTags) {
				for (const endTag of this.config.endTags) {
					if (item.title.slice(-endTag.length) === endTag) {
						item.title = item.title.slice(0, -endTag.length);
					}
				}

				if (this.isShowingDescription) {
					for (const endTag of this.config.endTags) {
						if (item.description.slice(-endTag.length) === endTag) {
							item.description = item.description.slice(0, -endTag.length);
						}
					}
				}
			}
		});

		// aktualisierte News-Einträge holen und sie senden
		const updatedItems = [];
		newsItems.forEach((value) => {
			if (this.newsItems.findIndex((value1) => value1 === value) === -1) {
				// Eintrag zur Liste der aktualisierten Einträge hinzufügen
				updatedItems.push(value);
			}
		});

		// prüfen, ob aktualisierte Einträge vorhanden sind; wenn ja und wenn diese Updates gesendet werden sollen, dann tun wir das
		if (this.config.broadcastNewsUpdates && updatedItems.length > 0) {
			this.sendNotification("NEWS_FEED_UPDATE", { items: updatedItems });
		}

		this.newsItems = newsItems;
	},

	/**
	 * Prüft, ob dieses Modul eingerichtet ist, diesen Feed anzuzeigen.
	 * @param {string} feedUrl URL des zu prüfenden Feeds.
	 * @returns {boolean} True, wenn er abonniert ist, sonst false
	 */
	subscribedToFeed (feedUrl) {
		for (const feed of this.config.feeds) {
			if (feed.url === feedUrl) {
				return true;
			}
		}
		return false;
	},

	/**
	 * Gibt den Titel für die bestimmte Feed-URL zurück.
	 * @param {string} feedUrl URL des Feeds
	 * @returns {string} Der Titel des Feeds
	 */
	titleForFeed (feedUrl) {
		for (const feed of this.config.feeds) {
			if (feed.url === feedUrl) {
				return feed.title || "";
			}
		}
		return "";
	},

	/**
	 * Sichtbare Aktualisierung planen.
	 */
	scheduleUpdateInterval () {
		this.updateDom(this.config.animationSpeed);

		// NewsFeed senden, falls nötig
		if (this.config.broadcastNewsFeeds) {
			this.sendNotification("NEWS_FEED", { items: this.newsItems });
		}

		// #2638 Timer löschen, falls er schon existiert
		if (this.timer) clearInterval(this.timer);

		this.timer = setInterval(() => {

			/*
			 * Wenn Animationen eingeschaltet sind, das DOM nur aktualisieren, wenn sich wirklich ändert, was angezeigt wird.
			 * (Eine Schlagzeile zu sich selbst zu animieren sieht unschön aus.)
			 * Fälle:
			 *
			 * Anzahl Einträge | Anzahl Einträge | Anzeige-
			 * bei letzter     |   gerade jetzt  | verhalten
			 * Aktualisierung  |                 |
			 * ----------------------------------------------------
			 *     0           |      0          | nicht aktualisieren
			 *     0           |     >0          | aktualisieren
			 *     1           |   0 oder >1     | aktualisieren
			 *     1           |      1          | nur aktualisieren, wenn sich die Eintragsdetails (Hash-Wert) geändert haben
			 *    >1           |    beliebig     | aktualisieren
			 *
			 * (Hinweis: activeItemCount und activeItemHash werden in getTemplateData() gesetzt.)
			 */
			if (this.newsItems.length > 1 || this.newsItems.length !== this.activeItemCount || this.activeItemHash !== this.newsItems[0]?.hash) {
				this.activeItem++; // das ist in Ordnung, wenn newsItems.Length==1; getTemplateData wickelt den Wert wieder um
				this.updateDom(this.config.animationSpeed);
			}

			// NewsFeed senden, falls nötig
			if (this.config.broadcastNewsFeeds) {
				this.sendNotification("NEWS_FEED", { items: this.newsItems });
			}
		}, this.config.updateInterval);
	},

	resetDescrOrFullArticleAndTimer () {
		this.isShowingDescription = this.config.showDescription;
		this.config.showFullArticle = false;
		this.scrollPosition = 0;
		this.articleIframe = null;
		this.articleContainer = null;
		this.articleFrameCheckPending = false;
		this.articleUnavailable = false;
		// Ausrichtung der unteren Leiste zurücksetzen
		document.getElementsByClassName("region bottom bar")[0].classList.remove("newsfeed-fullarticle");
		if (!this.timer) {
			this.scheduleUpdateInterval();
		}
	},

	notificationReceived (notification) {
		const before = this.activeItem;
		if (notification === "MODULE_DOM_CREATED" && this.config.hideLoading) {
			this.hide();
		} else if (notification === "ARTICLE_NEXT") {
			this.activeItem++;
			if (this.activeItem >= this.newsItems.length) {
				this.activeItem = 0;
			}
			this.resetDescrOrFullArticleAndTimer();
			Log.debug(`[newsfeed] going from article #${before} to #${this.activeItem} (of ${this.newsItems.length})`);
			this.updateDom(100);
		} else if (notification === "ARTICLE_PREVIOUS") {
			this.activeItem--;
			if (this.activeItem < 0) {
				this.activeItem = this.newsItems.length - 1;
			}
			this.resetDescrOrFullArticleAndTimer();
			Log.debug(`[newsfeed] going from article #${before} to #${this.activeItem} (of ${this.newsItems.length})`);
			this.updateDom(100);
		}
		else if (notification === "ARTICLE_MORE_DETAILS") {
			if (this.config.showFullArticle === true) {
				// iframe wird schon angezeigt — nach unten scrollen
				this.scrollPosition += this.config.scrollLength;
				if (this.articleContainer) this.articleContainer.scrollTop = this.scrollPosition;
				Log.debug(`[newsfeed] scrolling down, offset: ${this.scrollPosition}`);
			} else if (this.isShowingDescription) {
				// Beschreibung ist sichtbar — zum ganzen Artikel wechseln
				this.showFullArticle();
			} else {
				// nur der Titel ist sichtbar — zuerst die Beschreibung zeigen
				this.isShowingDescription = true;
				Log.debug("[newsfeed] showing article description");
				this.updateDom(100);
			}
		} else if (notification === "ARTICLE_SCROLL_UP") {
			if (this.config.showFullArticle === true) {
				this.scrollPosition = Math.max(0, this.scrollPosition - this.config.scrollLength);
				if (this.articleContainer) this.articleContainer.scrollTop = this.scrollPosition;
				Log.debug(`[newsfeed] scrolling up, offset: ${this.scrollPosition}`);
			}
		} else if (notification === "ARTICLE_LESS_DETAILS") {
			this.resetDescrOrFullArticleAndTimer();
			Log.debug("[newsfeed] showing only article titles again");
			this.updateDom(100);
		} else if (notification === "ARTICLE_TOGGLE_FULL") {
			if (this.config.showFullArticle) {
				this.activeItem++;
				this.resetDescrOrFullArticleAndTimer();
			} else {
				this.showFullArticle();
			}
		} else if (notification === "ARTICLE_INFO_REQUEST") {
			const infoItem = this.newsItems[this.activeItem];
			if (infoItem) {
				this.sendNotification("ARTICLE_INFO_RESPONSE", {
					title: infoItem.title,
					source: infoItem.sourceTitle,
					date: infoItem.pubdate,
					desc: infoItem.description,
					url: typeof infoItem.url === "string" ? infoItem.url : infoItem.url.href
				});
			}
		}
	},

	showFullArticle () {
		const item = this.newsItems[this.activeItem];
		const hasUrl = item && item.url && (typeof item.url === "string" ? item.url : item.url.href);
		if (!hasUrl) {
			Log.debug("[newsfeed] no article URL available, skipping full article view");
			return;
		}
		this.isShowingDescription = false;
		this.config.showFullArticle = true;
		// Serverseitig prüfen, ob die Artikel-URL das Einbetten erlaubt.
		// Die CSS-Klasse der unteren Leiste wird erst hinzugefügt, wenn klar ist, dass das iframe angezeigt wird.
		this.articleFrameCheckPending = true;
		this.articleUnavailable = false;
		const rawUrl = typeof item.url === "string" ? item.url : item.url.href;
		this.sendSocketNotification("CHECK_ARTICLE_URL", { url: rawUrl });
		clearInterval(this.timer);
		this.timer = null;
		Log.debug("[newsfeed] showing full article");
		this.updateDom(100);
	}
});
