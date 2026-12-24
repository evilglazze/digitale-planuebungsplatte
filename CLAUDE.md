# CLAUDE.md – Digitale Planübungsplatte

## Projektüberblick
Browserbasierte Planübungsplatte für die Führungsausbildung der Feuerwehr (Node.js ≥ 20 + WebSocket-Server + Vanilla JS / Tailwind / Leaflet / MapLibre GL Frontend).
- **Sprache:** Code-Kommentare, UI-Texte, Fehlermeldungen und Dokumentation konsequent auf **Deutsch**.
- **Lizenz:** CC BY-NC-SA 4.0 (`LICENSE`).

## Start & Betrieb
- **Server starten:** `npm start` (oder `./start-linux.sh` / `start-windows.cmd` / `start-macos.command`), Standardport `8080`.
- **Einstiegspunkte:** `http://localhost:8080/start.html` (Startseite / Session-Erstellung) und `http://localhost:8080/index.html` (Hauptanwendung).
- **Abhängigkeiten:** Minimalistisch halten (aktuell nur `ws` in `package.json`; keine Build-Pipeline oder Bundler).

## Wichtige Dateien & Module
- `server/server.js` – HTTP- & WebSocket-Server, REST-Endpunkte (`/api/sessions`, `/api/vehicle-types`, `/api/tactical-symbol-types`, `/api/organization`, `/api/scenarios`, `/api/images`, `/api/debriefings`), atomare Dateispeicherung und serverseitige Rechte-/Rollenautorisierung.
- `public/index.html` – Hauptoberfläche, zentraler Laufzeitzustand (`window.state`), 2D-Leaflet-Karte, 3D-MapLibre-Ansicht, Zeichen-Canvas, Laufzeitkataloge und Verwaltungsmodale für Fahrzeugtypen und taktische Zeichen.
- `public/organization.js` – Stammdatenverwaltung (`organization.json`), Rollenzuweisung (`incident_commander`, `unit_leader`, `vehicle_leader`, `observer`) und Rechteberechnung (`window.planPermissions`).
- `public/communication.js` – Hierarchische Befehlskette (Aufträge abwärts, Meldungen aufwärts).
- `public/map_layers.js` – Einzige Stelle für Kartenhintergründe (Hauptkarte, 3D, Einsatzdialog, Debriefing, HTML-Export).
- `public/map_rendering.js` – Einzige Stelle für das Aussehen von Zeichen und Zeichnungen (Hauptkarte, 3D, Einsatzdialog, Debriefing-Wiedergabe und HTML-Export). Darstellung nur hier ändern; das Symbol sitzt mittig auf der Koordinate, Beschriftung und Notiz hängen darunter. Die Wiedergabe gibt damaliges Symbol und damaligen Fahrzeugstatus über `options` vor. Der HTML-Export übernimmt die Zeichnungsfunktionen per `drawingExportSource()` als Quelltext; sie dürfen nur dort aufgeführte Funktionen und Konstanten verwenden.
- `public/vehicle_top_views.js` – Draufsichten der mitgelieferten Fahrzeugtypen für den maßstäblichen Umriss (Vorlagen in `Support/feuerwehr_fahrzeuge_svg/draufsicht/`).
- `public/poi_features.js` – POI-Erkundungspunkte, Erkundungsbilder und Auto-/Manual-Reveal.
- `public/dialogs.js` – Einzige Stelle für das Schließen von Dialogen (×, Esc, Rückfrage bei ungespeicherten Eingaben). Neue Dialoge dort in `DIALOGS` eintragen; bestätigungspflichtige (Alarmierung, eingehende Aufträge/Meldungen) bewusst nicht. Rückfragen mit `planDialogs.ask()` statt `confirm()`. Farben: Blau = Hauptaktion, Grün = Alarmieren/Bestätigen, Rot = Löschen/Beenden.
- `public/debriefing.js` – Event-Recorder, Snapshots (`FORMAT_VERSION = 21`), 2D/3D-Replay sowie PNG-, HTML-, JSON- und PDF-Exporte.
- `data/` – Persistierte JSON-Daten (`vehicle-types.json`, `tactical-symbol-types.json`, `organization.json`, `scenarios.json`), Bilder (`images/`) und Debriefings (`debriefings/`). Lokale Test-/Sessiondaten nicht unabsichtlich verändern.
- `Support/Technische Dokumentation Digitale Planübungsplatte.html` & `public/Hilfe *.html` – Referenz für Architektur, Datenformate und Anwenderfunktionen.
- `docs/funktionsbeschreibung.md` – Fachliche Referenz (Ausbildungszweck, Rollen nach DV 100, Übungsablauf, Kernfunktionen). Bei fachlichen Fragen zuerst hier nachlesen.
- `docs/todo.md` – Priorisierte To-do-Liste der Weiterentwicklung. Vor neuen Vorhaben lesen, nach Abschluss Punkte abhaken.
- `docs/ordnerstruktur.md` – Aufbau des Projekt- und Release-Verzeichnisses.
- `docs/handbuch/` – Quelle des Benutzerhandbuchs (`Benutzerhandbuch.html` + `bilder/`). Das PDF `public/Benutzerhandbuch Digitale Planübungsplatte.pdf` (in der App über „Handbuch“ verlinkt) wird mit `node docs/handbuch/pdf-erzeugen.js` neu erzeugt; Änderungen nur an der HTML-Quelle vornehmen.

## Technische Besonderheiten
- **Monolithische, teils komprimierte Dateien:** `public/index.html` umfasst rund 10.700 Zeilen, `public/start.html` steht in einer einzigen Zeile, `server/server.js` enthält sehr lange Einzeilen. Für Änderungen eindeutige Ankerstellen suchen (z. B. per `grep -a`, da `index.html` von grep als Binärdatei erkannt wird) und keine ungefragten Umformatierungen vornehmen.
- **Kartenquellen:** nur basemap.de (`buildings`, `topo`), Ersatz bei Ausfall und außerhalb Deutschlands ist OpenFreeMap. Keine kostenpflichtigen Dienste (Esri) einbauen. `attachFallbackMap()` wird per `toString()` in den HTML-Export übernommen und darf nichts von außerhalb verwenden. MapLibre zählt eine Zoomstufe niedriger als Leaflet: `toGlZoom()`/`fromGlZoom()` verwenden. Pfade unter `/api/` sind Routen in `server/server.js`, es gibt **keinen** Ordner `api/`.
- **Laufzeitordner:** `data/debriefings/`, `data/logs/` und `data/sessions/` sind nicht im Repo, sondern werden vom Server beim Start bzw. bei Bedarf angelegt.
- **Formatversionen der Daten:** `vehicle-types.json` = `formatVersion 3` (v1 und v2 werden automatisch migriert, die alte Datei bleibt als `.bak` daneben), `tactical-symbol-types.json` = `formatVersion 1`, Szenarien = `formatVersion 2` (ohne Angabe = v1), Debriefing-Snapshots = `FORMAT_VERSION 21` (`public/debriefing.js`). Bei Formatänderungen Migration und Rückwärtskompatibilität beachten.
- **Übungsleitungs-Token & REST-Schutz:** `POST /api/sessions` liefert `{ sessionCode, trainerToken }`; `start.html` speichert das Token in `localStorage` (`ffw_trainer_token_v1_<CODE>`), `index.html` sendet es beim Trainer-`JOIN` und als Header `X-Uebungsleitung-Token` bei `/api/`-Anfragen. Schreibende REST-Aufrufe sowie das Lesen von Szenarien, Bildern und Debriefings erfordern das Token (`requiresTrainer()` in `server/server.js`). Anfragen vom Server-Rechner selbst gelten als Übungsleitung; `PLAN_LOKAL_VERTRAUEN=0` schaltet diese Ausnahme ab.
- **Gesamtstand & Neuladen:** Der Server hält den aktuellen Sitzungsstand (`currentSessionSnapshot()` in `server/server.js`) und liefert ihn bei spätem Beitritt (`SYNC`/`FULL_SYNC`) sowie an eine neu ladende Übungsleitung (`JOIN_ACK.restore`). Offene Aufträge gehen per `JOIN_ACK.communicationMessages` an neu ladende Teilnehmende. Die Übungsleitung darf beim ersten Beitritt einer Seite **nicht** ihren leeren Anfangszustand verteilen. Ereignisse der Teilnehmenden merkt sich der Server, bis sie im gesicherten Debriefing der Übungsleitung stehen (`confirmedEventSeq()`), und liefert sie nach Störung oder Neuladen nach (`JOIN_ACK.missed`). Laufende Sitzungen liegen nur im Arbeitsspeicher; nach einem Server-Neustart sind sie verloren.
- **Zeichen und Zeichnungen nur einzeln übertragen:** Änderungen an vorhandenen Zeichen mit `broadcastTokenChange(token, ['label'])` bzw. `broadcastTokenRemoval([uid])` senden (`TOKENS_SYNC` mit `changed`/`removed`), nie die ganze Liste. Der Server (`applyTokenPacket()`) wendet jede Änderung einzeln an, bestätigt sie dem Absender und schickt bei Ablehnung den gültigen Stand (`correction: true`). Für Zeichnungen gilt dasselbe: `broadcastDrawingChange([zeichnung])` bzw. `broadcastDrawingRemoval([id])` (`DRAWINGS_SYNC` mit `changed`/`removed`, Server: `applyDrawingPacket()`). `FULL_SYNC` ohne Zeichenersatz (Timer, Beitritt) braucht `keepTokens: true`. Aufdeckungen durch Annäherung löst nur das Fenster der Übungsleitung aus.
- **Zeichenobjekte nie festhalten:** Jeder `FULL_SYNC` ersetzt alle Objekte in `state.tokens`. In Ereignisbehandlern Zeichen daher immer über die `uid` nachschlagen. `#tokens-layer` nutzt Leaflet-Ebenenpunkte, Klicks liefern Plattenpunkte; umrechnen mit `boardToTokenPoint()`.
- **Antippen auf iPad/iPhone:** Safari verwirft einen Klick, wenn sich zwischen Antippen (`pointerdown`) und Klick Inhalte der Seite ändern. In `pointerdown`-Behandlern übergeordneter Bereiche (z. B. `#board-container`) Knöpfe und Leisten daher ausnehmen und dort nichts neu zeichnen.
- **Ziehen per Finger:** Leaflet verschiebt die Karte über `touchstart`; `stopPropagation()` auf `pointerdown` genügt daher nicht. Das berührte Element (auch Kindelemente) muss bis zum Loslassen im DOM bleiben, sonst bricht das Ziehen ab. Zeichen beim Ziehen nicht mit CSS-Filtern oder Übergängen versehen, Safari lässt sonst Abbilder stehen.
- **Nur Koordinaten speichern:** Zeichen, Notizen und Zeichnungspunkte tragen ausschließlich `lat`/`lng`. Bildschirmpunkte nie am Objekt ablegen, sondern bei der Anzeige berechnen (`geoToTokenScreen()`, `geoToScreen()`, `drawingScreenPoints()`); der Server entfernt `x`/`y`. Altbestände wandeln `withGeoCoordinates()` (Szenarien) und `migrateDebrief()` (Debriefings) beim Laden um, die Dateien bleiben unverändert.
- **Schlauchleitungen:** Länge und Anzahl berechnet `hoseMeasure()` in `map_rendering.js`, nie speichern. Angeschlossene Enden (`startUid`/`endUid`) setzt `alignHoseEnds()` im Fenster und gleichlautend in `server/server.js` nach; beide Fassungen zusammen ändern. Angeschlossene Fahrzeuge und Wasserentnahmestellen sperrt der Server (`isHoseLocked()`), auch für die Übungsleitung.
- **Fahrzeugumriss:** Ab `OUTLINE_ZOOM` ersetzt `updateTokenOutline()` in `map_rendering.js` die Seitenansicht durch die maßstäbliche Draufsicht (Klasse `as-outline`). Leaflet-Karten mit Zeichen brauchen dafür einmalig `attachTokenOutlines(map)`; Projektionen müssen ungerundete Bildpunkte liefern (`map.project()`, nicht `latLngToLayerPoint()`). Maße stehen als `dimensions` am Fahrzeugtyp und im Symbol-Snapshot. Straßenbreiten setzt `attachRealRoadWidths()` in `map_layers.js`; beide Funktionen gehen per `toString()` in den HTML-Export.
- **`Quick-Start.html`** ist eine eigenständige Einzeldatei-Kopie der Anwendung. Änderungen an `public/index.html` werden dort **nicht** automatisch übernommen.
- **Bestehende WebSocket-Pakettypen** (nicht ungefragt erweitern):
  - Lage & Karte: `FULL_SYNC`, `TOKEN_ADDED`, `TOKEN_MOVED`, `TOKENS_SYNC`, `DRAWINGS_SYNC`, `CAMERA_SYNC`, `DISPATCH_UPDATED`, `HOME_STATION_UPDATED`, `WIND_UPDATED`, `WEATHER_UPDATED`, `AUTO_REVEAL`, `MANUAL_REVEAL`
  - Alarmierung & Status: `ALARM_RECEIVED`, `STUDENT_HELLO`, `STUDENT_ALARM_ACK`, `VEHICLE_STATUS_CHANGED`, `REALARM_REQUESTED`, `REALARM_ALERT`, `REALARM_ARRIVED`
  - Kommunikation: `STATUS_REPORT_ADDED`, `INCIDENT_LOG_SYNC`, `CONTROL_CENTER_MESSAGE`, `CONTROL_CENTER_ACK`, `ASSIGNMENT_CREATED`, `ASSIGNMENT_ACK`, `ASSIGNMENT_COMPLETED`, `ASSIGNMENT_COMPLETION_ACK`, `COMMUNICATION_REPORT_CREATED`, `ROLE_ASSIGNMENT_CHANGED`
  - Debriefing: `DEBRIEFING_REMOTE_OPEN`, `DEBRIEFING_REMOTE_STATE`, `DEBRIEFING_REMOTE_CAMERA`, `DEBRIEFING_REMOTE_CLOSE`

## Harte Leitplanken & Konventionen
1. **Keine ungefragte Fachlogik bei UI-Aufgaben:** Wenn reine UI-/Layout-Optimierungen angefragt sind, dürfen keine neuen Features, API-Endpunkte, WebSocket-Pakettypen oder Datenmodell-Änderungen eingeführt werden.
2. **DOM-IDs & Modul-Hooks stabil halten:** Vorhandene IDs, CSS-Klassen (`.trainer-only`, `.cat-tab`, `.tool-btn`, `.color-swatch` etc.) und globale Schnittstellen (`window.state`, `window.planPermissions`, `window.planOrganization*`, `window.planCommunication`, `window.Debriefing`) dürfen nicht brechen.
3. **Rollen- & Ansichtsmodi beachten:** Alle Änderungen müssen in allen Ansichten funktionieren:
   - Trainer-Ansicht (Standard)
   - Teilnehmer-Ansicht (`?role=student` / `body.student-window-mode`)
   - Passiver Observer-Modus (`?role=observer` / `body.observer-mode` / zugewiesene Observer-Rolle – strikt schreibgeschützt)
   - Präsentationsmodus (`body.presentation-mode`) sowie Responsive-Layout (`< 1024px`)
4. **2D- und 3D-Konsistenz:** Zeichenwerkzeuge sind nur in 2D aktiv; 3D projiziert vorhandene Tokens und Zeichnungen georeferenziert über MapLibre GL + SVG-Overlay.
5. **Sicherheit & Validierung:** SVG-Uploads (max. 256 KiB) und Bild-Uploads (max. 8 MB) unterliegen strikten lokalen und serverseitigen Prüfungen – keine Lockerungen vornehmen.

## Arbeitsweise für Änderungen
- Vor größeren Änderungen zuerst betroffene Stellen lesen und einen kurzen Umsetzungsplan vorschlagen.
- Nach Änderungen Syntax/Startfähigkeit prüfen (`npm run check` bzw. `node --check server/server.js` sowie Prüfung der Browser-Konsole in Trainer- und Teilnehmer-Ansicht).
- Bei Änderungen an Rechten, Rollen, WebSocket-Paketen oder Uploads `npm run test:rechte` ausführen (`tests/rechtepruefung.js`: startet den Server in einer temporären Kopie, `data/` bleibt unberührt; Ergebnis OK / BEFUND / FEHLER, optional `-- --bericht bericht.md`). Bestehende BEFUND-Einträge dokumentieren bekannte Lücken – neue BEFUNDE dürfen nicht hinzukommen.
- Bei Änderungen an Synchronisation, Neuladen/Wiederverbindung, Einsatzprotokoll, Timer oder Debriefing-Archiv `npm run test:sync` ausführen (`tests/synchronisation.js`, ebenfalls in temporärer Kopie; Ergebnis OK / FEHLER).
- Bei Änderungen an Karte, Platzierung, Ziehen (2D/3D) oder der Zeichendarstellung `npm run test:karte` ausführen (`tests/kartenplatzierung.js`, echte Browserfenster in temporärer Kopie). Benötigt ein außerhalb des Projekts installiertes Playwright und Internetzugang; Playwright nicht in `package.json` aufnehmen.
- Bei funktionalen Änderungen prüfen, ob `public/Hilfe für Übungsleiter.html`, `public/Hilfe für Teilnehmer.html`, `Support/Technische Dokumentation Digitale Planübungsplatte.html` `readme.md` oder die Dokumente in `docs/` nachgezogen werden müssen.
