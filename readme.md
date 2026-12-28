# 🚒 Digitale Planübungsplatte

**Führungsausbildung der Feuerwehr im Browser:** Lage auf echter Karte, Rollen nach Führungsorganisation, Aufträge und Meldungen auf dem Dienstweg, am Ende ein Debriefing, in dem sich jede Entscheidung noch einmal ansehen lässt.

![Lizenz](https://img.shields.io/badge/Lizenz-CC%20BY--NC--SA%204.0-lightgrey.svg)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2020-green.svg)
![Plattform](https://img.shields.io/badge/Server-Windows%20%7C%20Linux%20%7C%20macOS-blue.svg)
![Geräte](https://img.shields.io/badge/Ger%C3%A4te-Notebook%20%7C%20Tablet%20%7C%20Smartphone-blue.svg)

**[⬇ Neueste Version herunterladen](../../releases/latest)** · **[📖 Benutzerhandbuch (PDF)](<public/Benutzerhandbuch Digitale Planübungsplatte.pdf>)**

![Ansicht der Übungsleitung mit Karte, Fahrzeugen, Zeichenauswahl und Einsatzprotokoll](docs/handbuch/bilder/hauptansicht.jpg)

> **Projektstatus:** in aktiver Weiterentwicklung. Bitte neue Versionen vor dem Ausbildungsdienst in einer kurzen Testübung ausprobieren.

---

## Worum geht es?

Die Übungsleitung legt auf der Karte eine Lage an und alarmiert. Die Teilnehmenden sitzen mit eigenem Notebook, Tablet oder Smartphone daran und führen als Einsatzleiter, Einheitsführer oder Fahrzeugführer: Sie stellen Fahrzeuge auf, erkunden, erteilen Aufträge und melden zurück. Alle sehen dieselbe Karte, aber jeder nur das, was er in seiner Rolle wissen kann.

Es braucht dafür einen Rechner mit Node.js und für alle anderen nur einen Browser. Konten und Installation auf den Geräten der Teilnehmenden entfallen.

## Das kann die Planübungsplatte

### 🗺️ Karte und Lage
- Straßenkarte mit Gebäuden und Hausnummern, topografische Karte und 3D-Ansicht
- Fahrzeuge, Einheiten, Führung, Wasser, Material und Gefahren platzieren, drehen und beschriften
- beim Heranzoomen maßstäbliche Fahrzeugumrisse auf Straßen in wirklicher bzw. geschätzter Breite
- B- und C-Leitungen mit Länge und Schlauchanzahl, die an Fahrzeugen, Hydranten und Verteilern einrasten
- Drehleiter mit Platzbedarf nach HAUS-Regel, Leiterpark zum Ausfahren und Schwenken
- Messwerkzeug, Pfeile, Bereiche, Freihandzeichnung, Notizen und Rückgängig
- Ebenen im eigenen Fenster ausblenden

### 👥 Rollen und Führung
- Einsatzleiter, Einheitsführer, Fahrzeugführer und Beobachtende mit eigenen Rechten
- Aufträge abwärts, Meldungen aufwärts, jeweils mit Bestätigung
- unbesetzte Führungsfunktionen vertritt die Übungsleitung, so lässt sich auch in kleiner Runde üben
- Fahrzeuge, Einheiten und Führungsorganisation nach dem eigenen Standort anlegen

### 📟 Einsatz steuern
- Einsätze Schritt für Schritt vorbereiten, als Szenario speichern, weitergeben und wieder laden
- frei einstellbare Alarmstichworte, passend zum eigenen Bundesland
- Alarmierung, Nachalarm mit Anfahrtszeit, Funkstatus 0 bis 6 und Ausrückstärke
- Leitstellenmeldungen, auf Wunsch mit Bild
- Übungszeit mit 1-, 5- und 15-facher Geschwindigkeit
- Wind, Temperatur und Wetterlage auch während der Übung ändern

### 🔎 Erkundung
- Gefahren und Erkundungspunkte bleiben verdeckt, bis sich jemand nähert oder die Übungsleitung sie aufdeckt
- Erkundungsradius je Element einstellbar, Bilder aus einer eigenen Bibliothek
- verdeckte Elemente verlassen im Netzwerkbetrieb den Server nicht, sie lassen sich also auch nicht im Browser nachschlagen

### 🎬 Debriefing
- jede Handlung mit Übungszeit und Urheber im Zeitverlauf
- Lage, Aufträge, Führungsorganisation und Wetter zu jedem Zeitpunkt rekonstruieren, in 2D und 3D
- live mit den Teilnehmenden ansehen
- Archiv sowie Ausgabe als PNG, HTML, PDF und JSON

![Debriefing mit Zeitverlauf, rekonstruierter Lage und Ereignisdetails](docs/handbuch/bilder/debriefing.jpg)

### 📱 Auf jedem Gerät
Notebook und Beamer, Tablet und Smartphone haben jeweils eine eigene Anordnung. Teilnehmende können auf jedem Gerät mitüben; für die Übungsleitung empfiehlt sich ein Notebook oder Tablet.

![Smartphone-Ansicht eines Einheitsführers: laufender Auftrag, Menü und Zeichnen](docs/handbuch/bilder/smartphone.jpg)

### 🔄 Updates aus der Anwendung
Neue Versionen meldet die Planübungsplatte selbst, zeigt die Neuerungen und aktualisiert sich auf Knopfdruck.

### 🎓 Einstieg ohne Vorkenntnisse
„Bedienung kennenlernen“ auf der Startseite führt in etwa fünf Minuten durch eine kleine erfundene Übung. In der laufenden Anwendung zeigt der Rundgang unter „Hilfe“ die wichtigsten Stellen.

---

## 🚀 Installation und Start

**Voraussetzungen:** [Node.js](https://nodejs.org) 20 oder neuer auf dem Server-Rechner, ein aktueller Browser auf allen Geräten und eine Internetverbindung für alle. Karten, Kartentechnik und Gestaltung werden online geladen.

1. Das Archiv der [neuesten Version](../../releases/latest) herunterladen und vollständig entpacken.
2. Das passende Startskript ausführen:

   | System | Start |
   |---|---|
   | Windows | Doppelklick auf `start-windows.cmd` |
   | macOS | `./start-macos.command` |
   | Linux | `./start-linux.sh` |

   Unter macOS und Linux kann einmalig `chmod +x start-macos.command` bzw. `chmod +x start-linux.sh` nötig sein.
3. Der Browser öffnet sich von selbst. Falls nicht: unter Windows `http://localhost:8099`, unter macOS und Linux `http://localhost:8080` aufrufen.

Alles Nötige liegt bei, `npm install` ist nicht erforderlich. Die Schnellstartanleitung `Quick-Start.html` im Archiv zeigt die Schritte mit Bildern und hilft bei der Fehlersuche.

<details>
<summary><b>Aus dem Repository starten</b></summary>

```bash
git clone https://github.com/evilglazze/digitale-planuebungsplatte.git
```

```bash
cd digitale-planuebungsplatte
```

```bash
npm start
```

Der Server läuft dann auf Port 8080. Ein anderer Port lässt sich über die Umgebungsvariable `PORT` einstellen, unter Windows steht er in `start-windows.cmd`.
</details>

### Auf eine neue Version aktualisieren

**Ab Version 0.18 per Knopf:** Gibt es ein neues Release, zeigt die Startseite und bei der Übungsleitung der Knopf „Mehr“ einen Hinweis. „Jetzt aktualisieren“ lädt die neue Version, prüft sie und startet den Server neu. Der Ordner `data/` und die Startskripte bleiben unverändert. Startet die neue Version nicht, kommt die bisherige zurück.

Das funktioniert nur, wenn der Server über das Startskript oder `npm start` läuft. In einem Git-Ordner bleibt es beim Hinweis. Mit der Umgebungsvariable `PLAN_UPDATE=0` ist die Funktion ganz abgeschaltet.

**Ältere Versionen (0.2 bis 0.17) per Skript:** Server beenden und den Ordner der alten Version auf [`aktualisieren-windows.cmd`](Support/update-alte-versionen/) ziehen, unter Linux und macOS `node aktualisieren.js "/Pfad/zur/alten/Version"` aufrufen. Beide Dateien gehören zusammen in einen Ordner. Das Skript holt die neueste Version, lässt `data/` und die Startskripte unverändert und sichert die ersetzten Dateien.

<details>
<summary><b>Von Hand aktualisieren (bis Version 0.17)</b></summary>

1. Server beenden.
2. Das neue Archiv in einen **neuen** Ordner entpacken.
3. Den Inhalt des bisherigen Ordners `data/` übernehmen.
4. Server starten und alle Browserfenster neu laden (Strg+F5).
</details>

## 🧭 So läuft eine Übung ab

1. **Übung starten:** Auf der Startseite „Netzwerkübung starten“ wählen. Übungscode und Netzwerkadresse gehen an die Teilnehmenden.
2. **Rollen verteilen:** Die Teilnehmenden treten mit Name und Code bei, die Übungsleitung weist ihnen Führungsfunktionen zu.
3. **Lage vorbereiten:** Über „Neuer Einsatz“ Stichwort, Ort, Kräfte, Gefahren und Wetter festlegen oder ein Szenario laden.
4. **Alarmieren und führen:** Fahrzeuge aufstellen, erkunden, Aufträge erteilen, melden, nachalarmieren.
5. **Auswerten:** „Einsatz beenden“ öffnet das Debriefing.

**Ohne Netzwerk** genügt ein Rechner: Übungsleitung und Teilnehmerfenster laufen nebeneinander, zum Beispiel auf Notebook und Beamer.

**Wenn etwas ausfällt:** Der Server speichert die Übung nach jeder Änderung. Nach einem Neustart verbinden sich offene Fenster von selbst wieder, und es geht mit Lage, Protokoll, Rollen und Aufträgen weiter. Eine Übung wird 24 Stunden nach der letzten Änderung gelöscht; Debriefings, Szenarien und Bilder bleiben.

---

## 📚 Dokumentation

| Dokument | Inhalt |
|---|---|
| [Benutzerhandbuch](<public/Benutzerhandbuch Digitale Planübungsplatte.pdf>) | Alle Funktionen mit Bildern, auch aus der Anwendung aufrufbar |
| `Quick-Start.html` | Installation, Start, Beitritt und Fehlersuche |
| Hilfen in `public/` | Kurzhilfen für Übungsleitung, Teilnehmende und Startseite |
| [Funktionsbeschreibung](docs/funktionsbeschreibung.md) | Fachliches Konzept, Rollen und Übungsablauf |
| Technische Dokumentation in `Support/` | Architektur, Datenformate, Schnittstellen |
| [Ordnerstruktur](docs/ordnerstruktur.md) | Aufbau des Projekts |
| [To-do-Liste](docs/todo.md) | Was erledigt ist und was ansteht |

## 🔐 Sicherheit und Datenschutz

- Die Anwendung ist für das **eigene, vertrauenswürdige Netz** gedacht. Eine Anmeldung mit Benutzerkonten gibt es nicht.
- Die Übungsleitung lässt sich nur in dem Browser öffnen, in dem die Übung gestartet wurde, oder direkt am Server-Rechner. Szenarien, Bilder, Debriefings und Stammdaten sind für andere Geräte gesperrt.
- **Hinter einem Reverse-Proxy auf demselben Rechner** erscheinen alle Zugriffe als lokale Zugriffe und erhielten damit die Rechte der Übungsleitung. In diesem Fall den Server unbedingt mit der Umgebungsvariable `PLAN_LOKAL_VERTRAUEN=0` starten.
- Für die Suche nach neuen Versionen fragt der Server bei GitHub nach, ohne Angaben zu Übungen oder Personen. Sie lässt sich im Update-Dialog abschalten.
- Übungsdaten bleiben auf dem eigenen Server im Ordner `data/`. Kartenausschnitte und Ortssuchen gehen an die jeweiligen Onlinedienste.
- Vor dem Veröffentlichen eines Forks prüfen, ob `data/` eigene Szenarien, Bilder oder Debriefings enthält.

---

## 🤖 Wie dieses Projekt entsteht

Die Planübungsplatte ist ein **Vibecoding-Projekt**: viel Feuerwehrpraxis, viele Anforderungen, und den Code schreibt die KI.

**Der Mensch** bringt fast 20 Jahre aktiven Feuerwehrdienst mit, davon über zehn als Führungskraft. Er gibt Ziele und Anforderungen vor, trifft die fachlichen Entscheidungen und testet auf echten Geräten. Die fachlichen Inhalte haben außerdem mehrere Führungskräfte der Freiwilligen Feuerwehr unabhängig voneinander geprüft.

**Die KI** setzt um:

| | Beitrag |
|---|---|
| **Claude** von Anthropic, mit [Claude Code](https://claude.com/claude-code) | Entwicklung seit Version 0.5: Fehleranalyse, Planung, Programmierung, automatische Tests, Handbuch und Hilfen |
| **Microsoft 365 Copilot** (GPT-5) | Erste Fassung bis Version 0.4, auf der alles Weitere aufbaut |

Weil auch eine KI Fehler macht, prüfen automatische Tests Rechte, Synchronisation und Bedienung in echten Browserfenstern. Was Claude bei der Arbeit am Code beachten muss, steht offen in [`CLAUDE.md`](CLAUDE.md).

## 🛠️ Mitwirken

Fehlerberichte, Ideen und Pull Requests sind willkommen, gern auch aus der Ausbildungspraxis ohne eine Zeile Code.

**Fehler oder Wunsch melden:** bitte über [GitHub Issues](../../issues) mit Gerät, Browser, Rolle, den Schritten bis zum Fehler und möglichst einem Bildschirmfoto.

**Code beitragen:** Repository forken, eigenen Branch anlegen, Änderung in den Ansichten von Übungsleitung und Teilnehmenden testen, Pull Request mit kurzer Beschreibung stellen. Der Aufbau ist bewusst schlicht: Node.js mit `ws`, im Browser reines JavaScript mit Leaflet und MapLibre, kein Build-Schritt.

| Prüfung | Befehl |
|---|---|
| Syntax des Servers | `npm run check` |
| Rechte, Rollen und Uploads | `npm run test:rechte` |
| Synchronisation, Neuladen, Neustart, Debriefing-Archiv | `npm run test:sync` |
| Update aus der Anwendung | `npm run test:update` |
| Karte und Oberfläche im echten Browser | `npm run test:karte` |

Die Tests laufen in einer temporären Kopie und lassen `data/` unberührt. `test:karte` braucht zusätzlich ein separat installiertes Playwright und Internetzugang.

## ⚖️ Lizenz und Quellen

[CC BY-NC-SA 4.0](LICENSE): Nutzen, Weitergeben und Anpassen ist kostenlos erlaubt, zum Beispiel für Feuerwehren, Hilfsorganisationen und Ausbildungseinrichtungen. Das ursprüngliche Projekt ist zu nennen, Bearbeitungen stehen unter derselben Lizenz. Kommerzielle Nutzung, etwa Verkauf oder kostenpflichtiges Hosting, ist nicht erlaubt.

Kartendaten: © GeoBasis-DE / BKG, CC BY 4.0. Ersatzkarte: © OpenFreeMap, © OpenMapTiles, © OpenStreetMap-Mitwirkende.

Platzbedarf der Drehleiter: Richtwerte der HAUS-Regel, Ausgabe 9 vom 15.03.2022 (Jan Ole Unger, Nils Beneke, DREHLEITER.info). Maßgeblich bleibt die Bedienungsanleitung des Fahrzeugs.
