# 📂 Ordner- und Dateistruktur – Digitale Planübungsplatte

Diese Übersicht beschreibt den Aufbau des Projekt- und Release-Verzeichnisses der **Digitalen Planübungsplatte** sowie die Aufgaben der einzelnen Verzeichnisse und Dateien.

---

## 🌳 Gesamtübersicht

```text
Digitale Planübungsplatte/
├── data/                               # Persistente Laufzeit-, Konfigurations- und Übungsdaten
│   ├── debriefings/                    # Gespeicherte Übungsauswertungen (JSON-Dateien) – zur Laufzeit angelegt
│   ├── images/                         # Bildverwaltung für Erkundungs- und Leitstellenbilder
│   │   ├── permanent/                  # Dauerhaft gespeicherte Bilder (PNG/JPG/WebP)
│   │   └── library.json                # Metadaten-Index der dauerhaften Bildbibliothek
│   ├── logs/                           # Strukturierte JSONL-Serverlogs (mit Rotation) – zur Laufzeit angelegt
│   ├── sessions/                       # Laufende Übungen (<CODE>/uebung.json) und Übungsbilder (<CODE>/images/) – zur Laufzeit angelegt
│   ├── alarm-keywords.json             # Eigene Alarmstichworte – erst nach der ersten Änderung vorhanden
│   ├── organization.json               # Stammdaten: Fahrzeuginstanzen, Einheiten & Einsatzleitung
│   ├── scenarios.json                  # Dauerhaft gespeicherte Übungsszenarien
│   ├── tactical-symbol-types.json      # Katalog der Nicht-Fahrzeugzeichen (inkl. eigener SVGs)
│   └── vehicle-types.json              # Katalog der Fahrzeugtypen (inkl. Standardstärke & SVGs)
├── docs/                               # Entwickler-Dokumentation
│   ├── funktionsbeschreibung.md        # Fachliche Funktionsbeschreibung
│   ├── demo-website/                   # Werbeseite mit Demo ohne Server, mit Klickhilfe
│   │   ├── bauen.js                    # Baut die fertige Website: node docs/demo-website/bauen.js <Zielordner>
│   │   └── quelle/                     # Seiten, Bilder, IIS-Einstellungen, Demo-Schicht
│   ├── handbuch/                       # Quelle des Benutzerhandbuchs (HTML, Bildschirmfotos, PDF-Skript)
│   │   ├── Benutzerhandbuch.html
│   │   ├── Installationsanleitung.html # Quelle der Installationsanleitung in Support/
│   │   ├── bilder/                     # Bildschirmansichten aus dem Beispielszenario
│   │   └── pdf-erzeugen.js             # Erzeugt beide PDF (Playwright + pdfunite)
│   ├── plan-*.md                       # Umsetzungspläne der einzelnen Vorhaben
│   ├── todo.md                         # Priorisierte To-do-Liste
│   └── ordnerstruktur.md               # Diese Übersicht
├── node_modules/                       # Installierte Node.js-Abhängigkeiten (z. B. WebSocket-Bibliothek ws)
├── public/                             # Web-Frontend, JavaScript-Module & Anwenderhilfen
│   ├── Benutzerhandbuch Digitale Planübungsplatte.pdf  # Erzeugt aus docs/handbuch/
│   ├── Hilfe Modusauswahl.html         # Hilfe zur Startseite (start.html)
│   ├── Hilfe für Teilnehmer.html       # Hilfe für Teilnehmende (Rollen, Lagearbeit, Funk)
│   ├── Hilfe für Übungsleiter.html     # Hilfe für die Übungsleitung (Vorbereitung & Steuerung)
│   ├── alarm_keywords.js               # Alarmstichworte: Auswahllisten, Erkennung, Verwaltung
│   ├── communication.js                # Hierarchische Befehlskette (Aufträge & Meldungen)
│   ├── debriefing.js                   # Event-Recorder, Snapshots, 2D/3D-Replay & Exporte
│   ├── index.html                      # Hauptanwendung (Karte, 3D, Zeichen, HUD, Verwaltung)
│   ├── organization.js                 # Stammdaten-UI, Rollenzuweisung & Rechteprüfung
│   ├── map_layers.js                   # Kartenhintergründe (basemap.de, Ersatzkarte OpenFreeMap)
│   ├── map_rendering.js                # Gemeinsame Darstellung von Zeichen & Zeichnungen (2D, 3D, Einsatzdialog, Debriefing)
│   ├── drawing_edit.js                 # Griffe zum nachträglichen Bearbeiten von Zeichnungen (2D und 3D)
│   ├── layers.js                       # Ebenen der Karte im eigenen Fenster ein- und ausblenden
│   ├── label_placement.js              # Beschriftungen auf der 2D-Karte ohne gegenseitige Überdeckung
│   ├── phone_view.js                   # Anordnung der Oberfläche auf Smartphone, Tablet quer und großen Bildschirmen
│   ├── tour.js                         # Rundgang („Hilfe“) und Rahmen der Einweisung
│   ├── tour_uebung.js                  # Einweisung zum Mitmachen (nur bei ?einweisung=)
│   ├── poi_features.js                 # POI-Erkundungspunkte, Bild-Badges & Aufdeckungslogik
│   ├── dialogs.js                      # Einheitliches Schließen der Dialoge (×, Esc) & Rückfragen
│   ├── update.js                       # Hinweis auf neue Versionen, Neuerungen, Aktualisieren
│   ├── vehicle_models_3d.js            # Körper, Schilder, Schläuche und Brände in der 3D-Ansicht
│   ├── vehicle_top_views.js            # Draufsichten der Fahrzeugtypen für den maßstäblichen Umriss
│   └── start.html                      # Startseite zur Sitzungserstellung und Anmeldung
├── server/                             # Node.js-Backend
│   ├── server.js                       # HTTP- & WebSocket-Server, REST-API, Validierung & Persistenz
│   ├── alarm_keywords.js               # Eigene Alarmstichworte prüfen und speichern
│   ├── starter.js                      # Startet den Server und tauscht vorbereitete Updates ein
│   ├── update.js                       # Sucht, lädt und prüft neue Versionen
│   └── session_storage.js              # Laufende Übungen speichern, laden und nach 24 Stunden löschen
├── Support/                            # Begleitdokumentation & SVG-Vorlagenbibliothek
│   ├── dev-abgleich/                   # Hält einen Testserver (Windows) auf dem Stand des Entwicklungsbranches, nicht Teil des Release
│   ├── feuerwehr_fahrzeuge_svg/        # Einzelne SVG-Grafiken der Feuerwehrfahrzeuge & Sammeldatei
│   │   └── draufsicht/                 # Draufsichten der 28 Fahrzeugtypen (Vorlagen für vehicle_top_views.js)
│   ├── Installationsanleitung Digitale Planübungsplatte.pdf
│   └── Technische Dokumentation Digitale Planübungsplatte.html
├── .update/                            # Zwischenablage für Updates – nach dem ersten Update vorhanden
├── tests/                              # Automatisierte Prüfungen
│   ├── rechtepruefung.js               # Rechte-, Upload- und Pfadprüfung (npm run test:rechte)
│   ├── update.js                       # Update aus der Anwendung mit nachgebautem GitHub (npm run test:update)
│   ├── kartenplatzierung.js            # Platzieren und Ziehen in 2D/3D im echten Browser (npm run test:karte)
│   └── synchronisation.js              # Neuladen, Wiederverbindung, Protokoll, Timer, Debriefing-Archiv (npm run test:sync)
├── CLAUDE.md                           # Arbeitsanweisungen & Leitplanken für Claude Code
├── LICENSE                             # Lizenzbedingungen (CC BY-NC-SA 4.0)
├── package.json                        # Projektmetadaten, Startskripte und Abhängigkeiten
├── package-lock.json                   # Exakte Versionssperre der Node.js-Pakete
├── Quick-Start.html                    # Schnellstartanleitung (Installation, Start, Beitritt, Fehlersuche)
├── readme.md                           # Projektbeschreibung für GitHub & Einstieg
├── start-linux.sh                      # Startskript für Linux (inkl. Node-/Dependency-Prüfung)
├── start-macos.command                 # Startskript für macOS
└── start-windows.cmd                   # Startskript für Windows
```

---

## 📁 Verzeichnisse im Detail

### 1. Hauptverzeichnis (Root)
Im obersten Verzeichnis liegen die Startskripte, Paketdefinitionen und Einstiegsdokumente:
* **`start-windows.cmd` / `start-linux.sh` / `start-macos.command`:** Betriebssystemspezifische Startskripte, die die Node.js-Umgebung prüfen und den Server starten.
* **`package.json` & `package-lock.json`:** Definieren die Projektkonfiguration (`npm start`) und die benötigte WebSocket-Abhängigkeit (`ws`).
* **`Quick-Start.html`:** Schnellstartanleitung: Installation, Serverstart, Ansichten, Beitritt, Netzwerk und Fehlersuche. Bilder sind eingebettet, sie lässt sich ohne laufenden Server öffnen.
* **`readme.md` & `LICENSE`:** Überblick über Funktionsumfang, Installation und die *CC BY-NC-SA 4.0*-Lizenz.
* **`CLAUDE.md` & `docs/`:** Arbeitsanweisungen für Claude Code sowie Entwickler-Dokumentation (Funktionsbeschreibung, Ordnerstruktur, Pläne, To-do-Liste).

### 2. `public/` – Browser-Anwendung & Anwenderhilfen
Alle Dateien in `public/` werden vom Webserver direkt an den Browser ausgeliefert:
* **`start.html`:** Einstiegsseite zur Erstellung einer Netzwerksitzung (6-stelliges Sitzungskürzel) oder zum Beitritt als Teilnehmer.
* **`index.html`:** Zentrale Arbeitsfläche mit 2D-Karte (Leaflet), 3D-Gebäudeansicht (MapLibre GL), Zeichenfläche (Canvas), Einsatz-HUD sowie den Verwaltungsdialogen für Fahrzeugtypen und taktische Zeichen.
* **`organization.js`:** Verwaltung von Fahrzeuginstanzen, taktischen Einheiten und der Einsatzleitung sowie die Rollenvergabe im laufenden Betrieb.
* **`communication.js`:** Abbildung der Befehlskette (Aufträge von oben nach unten, Meldungen auf dem Dienstweg nach oben).
* **`map_layers.js`:** Kartenquellen, Ersatzkarte und Quellenangaben an einer Stelle, genutzt von Hauptkarte, 3D-Ansicht, Einsatzdialog und Debriefing.
* **`map_rendering.js`:** Aussehen von taktischen Zeichen und Zeichnungen an einer Stelle, genutzt von Hauptkarte, 3D-Ansicht, Einsatzdialog, Debriefing-Wiedergabe und HTML-Export.
* **`drawing_edit.js`:** Nachträgliches Bearbeiten ausgewählter Zeichnungen in 2D und 3D (Griffe für Punkte, Knicke, Radius und Verschieben, Notiztext).
* **`layers.js`:** Ein- und Ausblenden der Kartenebenen (Fahrzeuge, Einheiten, Gefahren, Leitungen, Beschriftungen usw.) je Fenster.
* **`label_placement.js`:** Platz der Beschriftungen auf der 2D-Hauptkarte: ausweichen, bei Platzmangel zurücktreten.
* **`phone_view.js`:** Anordnung der Oberfläche für alle Rollen auf dem Smartphone, dem Tablet im Querformat und großen Bildschirmen: die vorhandenen Knöpfe werden ausgelöst.
* **`tour.js`:** Rundgang durch die eigene Ansicht sowie gelber Rahmen und Karte, die auch die Einweisung nutzt.
* **`tour_uebung.js`:** Einweisung zum Mitmachen mit erfundener Lage und gespielter Gegenseite; trennt das Fenster von Server und Browserspeicher.
* **`poi_features.js`:** Logik für verdeckte Lageobjekte, Erkundungspunkte (POI), Erkundungsbilder und die automatische Aufdeckung bei Annäherung.
* **`dialogs.js`:** Gleiches ×, Esc-Taste und Rückfrage bei ungespeicherten Eingaben für alle Dialoge.
* **`alarm_keywords.js`:** Alarmstichworte: mitgelieferte Liste, Auswahl, Erkennen der Stufe und Verwaltungsdialog.
* **`update.js`:** Hinweis auf neue Versionen, Neuerungen und Aktualisieren.
* **`vehicle_top_views.js` & `vehicle_models_3d.js`:** Draufsichten für den maßstäblichen Umriss sowie Körper, Schilder, Schläuche und Brände in 3D.
* **`debriefing.js`:** Chronologische Aufzeichnung aller Übungsereignisse, 2D/3D-Replay, Live-Übertragung an Teilnehmende sowie PNG-, JSON-, HTML- und PDF-Exporte.
* **`Benutzerhandbuch Digitale Planübungsplatte.pdf` & `Hilfe *.html`:** Direkt aus der Anwendung heraus aufrufbare Hilfeseiten und das vollständige Handbuch.

### 3. `server/` – Backend & Schnittstellen
* **`server/server.js`:** Der zentrale Node.js-Server. Er stellt alle statischen Dateien bereit, verwaltet WebSocket-Verbindungen für die Echtzeit-Synchronisierung, prüft Berechtigungen sowie SVG-/Bild-Uploads und speichert Änderungen atomar im Ordner `data/`.
* **`server/starter.js` & `server/update.js`:** Starten den Server, suchen und prüfen neue Versionen und tauschen sie ein; bei Fehlschlag kommt die bisherige zurück.
* **`server/session_storage.js`:** Speichert laufende Übungen und löscht sie 24 Stunden nach der letzten Änderung.
* **`server/alarm_keywords.js`:** Prüft und speichert eigene Alarmstichworte.
* **Kartendienste:** Die Browser laden Karten direkt von basemap.de (Ersatz: OpenFreeMap), der Server leitet keine Karten durch. Die Pfade unter `/api/` sind Routen in `server/server.js`; ein eigenes Verzeichnis `api/` existiert nicht.

### 4. `data/` – Persistente Daten & Übungsstände
Hier speichert der Server alle dauerhaften und sitzungsbezogenen Daten:
* **`vehicle-types.json`:** Definitionen aller verfügbaren Fahrzeugtypen (ID, Bezeichnung, Standardstärke, Länge und Breite sowie optionale eigene SVG-Grafik).
* **`tactical-symbol-types.json`:** Definitionen aller Nicht-Fahrzeugzeichen über die Kategorien *Einheiten*, *Führung*, *Wasser*, *Material* und *Gefahren*.
* **`alarm-keywords.json`:** Eigene Alarmstichworte (Kategorien, Stufen, Schnellwahl). Fehlt die Datei, gilt die mitgelieferte Liste aus `public/alarm_keywords.js`.
* **`organization.json`:** Dauerhaft angelegte Fahrzeuge (mit Funkrufnamen), Einheiten/Züge und die Einsatzleitung.
* **`scenarios.json`:** Gespeicherte Übungsszenarien inklusive Kartenausschnitt, Einsatzdaten, gesetzten Zeichen, Zeichnungen und Symbol-Snapshot.
* **`images/`:** Enthält unter `permanent/` dauerhaft gespeicherte Lage- und Erkundungsbilder samt Indexdatei `library.json`.
* **`debriefings/`:** Archiv aller abgeschlossenen und gespeicherten Debriefings im JSON-Format.
* **`sessions/` & `logs/`:** Laufende Übungen (`<CODE>/uebung.json`, 24 Stunden nach der letzten Änderung gelöscht) und sitzungsspezifische Uploads (z. B. `LOCAL/images/`) sowie rotierende Server-Diagnoseprotokolle.
* **Hinweis:** `debriefings/`, `logs/` und `sessions/` sind nicht im Repository enthalten, sondern werden vom Server beim Start bzw. bei Bedarf angelegt.

### 5. `Support/` & `node_modules/`
* **`Support/`:** Enthält die technische Dokumentation (`Technische Dokumentation Digitale Planübungsplatte.html`), die Installationsanleitung (`Installationsanleitung Digitale Planübungsplatte.pdf`) sowie unter `feuerwehr_fahrzeuge_svg/` alle einzelnen Fahrzeug-SVGs als Vorlagen. Alle Dateien sind nach der Fahrzeugtyp-ID der App benannt (z. B. `tlf.svg` = TLF 3000/4000, `tlf1625.svg` = TLF 16/25). Die Draufsichten in `draufsicht/` sind die Vorlagen für `public/vehicle_top_views.js`.
* **`node_modules/`:** Enthält die installierten Node.js-Pakete (insbesondere `ws` für WebSockets), sodass das Release-Archiv direkt ohne erneuten Download gestartet werden kann.
