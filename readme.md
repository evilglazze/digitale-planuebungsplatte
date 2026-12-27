# 🚒 Digitale Planübungsplatte

Eine browserbasierte Planübungsplatte für die **Führungsausbildung der Feuerwehr**. Sie verbindet Einsatzdaten, Kartenlage, taktische Zeichen und Zeichnungen, Übungsleiter-/Teilnehmeransichten sowie eine zeitbezogene Auswertung in einer gemeinsamen Anwendung.

![Lizenz](https://img.shields.io/badge/Lizenz-CC%20BY--NC--SA%204.0-lightgrey.svg)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2020-green.svg)
![Plattform](https://img.shields.io/badge/Plattform-Windows%20%7C%20Linux%20%7C%20macOS-blue.svg)

> **Projektstatus:** Das Projekt befindet sich in aktiver Weiterentwicklung. Für produktive Ausbildungsnutzung empfiehlt sich, neue Versionen zunächst in einer Testübung zu prüfen.

---

## 🤖 Entwicklung, KI & fachliche Grundlage

> **Vibecoding-Projekt:** Die Anwendung und ein Großteil der Dokumentation wurden vollständig mittels künstlicher Intelligenz entwickelt. Konzeption, Anforderungen, fachliche Entscheidungen und laufende Tests wurden durch den Projektinitiator gesteuert; die technische Umsetzung, Code-Erstellung, Überarbeitung und ein großer Teil der Dokumentation erfolgten im intensiven Dialog mit **Microsoft 365 Copilot auf Basis von GPT-5**. Kurz gesagt: sehr viel Feuerwehrpraxis, sehr viele Anforderungen und sehr viel Vibecoding.
>
> Die fachlichen Inhalte der Anwendung basieren auf **fast 20 Jahren aktivem Feuerwehrdienst**, über zehn davon als Führungskraft. Vor der Veröffentlichung wurden die Inhalte zudem **unabhängig voneinander von mehreren Führungskräften der Freiwilligen Feuerwehr geprüft**.
>
> **KI-Credit:** Microsoft 365 Copilot (GPT-5) – technische Umsetzung, Code-Generierung, Debugging, Dokumentation und iterative Weiterentwicklung im Rahmen des Vibecoding-Prozesses.

---

## ✨ Funktionsumfang

### Einsatz- und Übungssteuerung
- Einsätze vorbereiten und alarmieren
- Einsatzstichwort, Adresse, Lagebeschreibung und alarmierte Kräfte verwalten
- Einsatz-Timer mit **1×, 5× und 15×**
- Windrichtung und Wetterlage setzen
- Einsatzprotokoll für Meldungen und Übungsverlauf

### Karte und taktische Lage
- 2D-Kartenansicht und 3D-Gebäudedarstellung
- Straßenkarte mit Gebäuden und Hausnummern sowie topografische Karte (basemap.de, © GeoBasis-DE / BKG, CC BY 4.0)
- Ortssuche und definierbarer Startpunkt / Gerätehaus
- fixierbarer Kartenausschnitt
- Planquadrate A1–H8
- Ebenen (Fahrzeuge, Leitungen, Beschriftungen usw.) im eigenen Fenster ein- und ausblendbar
- Beschriftungen weichen auf der 2D-Karte einander aus, statt sich zu überdecken
- Einheitliche Oberfläche auf Notebook, Beamer und Tablet: eine Kopfzeile, Knopfleiste rechts, Zeichenauswahl und Lage einklappbar; Präsentation ohne verdeckte Zeichen
- Eigene Ansicht auf dem Tablet im Querformat: viel Karte, Knöpfe am Daumen, Seitenleisten bei Bedarf
- Eigene Ansicht auf dem Smartphone, hoch und quer: mitüben als Teilnehmende, Überblick für Übungsleitung und Beobachtende

### Einweisung
- „Bedienung kennenlernen“ auf der Startseite: erfundene Übung zum Mitmachen für Übungsleitung und Teilnehmende, etwa 5 Minuten, ohne Übungscode, nichts wird gespeichert
- Rundgang unter „Hilfe“: zeigt in der laufenden Übung die wichtigsten Stellen der eigenen Ansicht

### Taktische Zeichen und Zeichnungen
- Fahrzeuge, Einheiten, Führung, Wasser, Material und Gefahren
- Verwaltung verfügbarer Fahrzeugtypen (Bezeichnung, Standardstärke, Länge und Breite, optionale eigene SVG-Darstellung bis 256 KiB sowie Löschschutz bei Verwendung)
- Zeichen platzieren, verschieben, drehen und skalieren, Fahrzeuge direkt am Drehgriff
- Platzbedarf der Drehleiter nach HAUS-Regel einblenden (Abstützung, Drehbereich, Freiraum, Abstandskreise)
- Leiterpark der Drehleiter ausfahren und schwenken (12 m Nennausladung)
- Rückgängig für Zeichen und Zeichnungen (letzte eigene Schritte)
- Zeichnungen nachträglich bearbeiten, Schläuche mit Kupplungen im Abstand der Schlauchlängen
- Erkundungsradius je verdecktem Element einstellbar (5 bis 150 m)
- Bezeichnung sowie Auftrag / Zusatzinfo direkt am Zeichen
- B- und C-Schlauchleitungen mit Länge und Anzahl der Schläuche; die Enden rasten an Fahrzeugen, Hydranten und Verteilern ein, angeschlossene Fahrzeuge bleiben stehen
- Messwerkzeug für Entfernungen und Schlauchbedarf, nur im eigenen Fenster sichtbar
- Maßstäblicher Fahrzeugumriss (Draufsicht) ab Zoomstufe 20, dazu Straßen in ihrer wirklichen bzw. geschätzten Breite
- Pfeile
- Arbeits-, Absperr- und äußere Bereiche
- Freihandzeichnung und Textnotizen
- einzelne Zeichnungen auswählen und löschen

### Übungsleiter- und Teilnehmeransicht
- lokaler **Ein-PC-Modus** mit separatem Teilnehmerfenster
- Netzwerkmodus mit Sitzungscode
- verbundene Teilnehmende werden in der Übungsleiteransicht angezeigt
- neu beitretende Teilnehmende erhalten den aktuellen Übungszustand
- Teilnehmeransicht mit eingeschränkten Funktionen und eigener Zeichenberechtigung

### Kommunikation
- bestätigungspflichtige Alarmierung
- Leitstellenmeldungen, optional mit Bild
- Lagemeldungen der Teilnehmenden
- Nachalarmierungen
- Digitalfunk-Status 0 bis 6

### POI, verdeckte Gefahren und Erkundungsbilder
- vorbereitete, für Teilnehmende zunächst verdeckte Objekte
- automatische Aufdeckung bei Annäherung
- manuelle Aufdeckung durch die Übungsleitung
- POI / Erkundungspunkte
- dauerhaft gespeicherte Bildbibliothek
- PNG, JPEG und WebP bis 8 MB

### Debriefing
- chronologische Timeline des Übungsverlaufs
- Filter nach Einsatz, Status, Meldungen und Lage
- Rekonstruktion des Lagezustands zu einem Ereignis
- Replay in 2D und, bei geeigneter Kartenansicht, in 3D
- Live-Freigabe des Debriefings an Teilnehmende
- Synchronisierung der 3D-Kamera inklusive Mittelpunkt, Zoom, Neigung und Drehung
- PNG-, HTML- und PDF-/Druckausgabe
- Debriefing-Archiv

Der ausführliche Funktionsumfang ist im beiliegenden **Benutzerhandbuch** (`public/Benutzerhandbuch Digitale Planübungsplatte.pdf`, Quelle in `docs/handbuch/`) aus Anwendersicht und mit Bildschirmansichten dokumentiert.

---

## 🧰 Voraussetzungen

- **Node.js 20 oder neuer**
- npm
- ein aktueller Webbrowser

Alle Geräte benötigen eine Internetverbindung: Kartendaten, Kartentechnik und Gestaltung der Oberfläche werden online geladen. Fällt während einer Übung nur der Kartenserver aus, bleiben Zeichen, Zeichnungen und Positionen erhalten.

---

## 🚀 Installation & Start

### Variante A: Fertiges Release-Archiv herunterladen (Empfohlen)
1. Lade das aktuelle Archiv unter **[Releases](../../releases)** herunter und entpacke es in einen beliebigen Ordner.
2. Starte die Anwendung direkt über das passende Startskript für dein Betriebssystem (siehe Schritt 2 unten).

### Variante B: Repository klonen

```bash
git clone https://github.com/evilglazze/digitale-planuebungsplatte.git
cd digitale-planuebungsplatte
```

#### 1. Abhängigkeiten installieren (optional, wird von den Startskripten geprüft)

```bash
npm install
```

#### 2. Anwendung starten

Plattformabhängig stehen Startskripte sowohl im Repository als auch im Release-Archiv zur Verfügung:

- **Windows:** Doppelklick auf `start-windows.cmd` oder im Terminal ausführen:
  ```cmd
  start-windows.cmd
  ```
- **Linux:** *(ggf. vorher einmalig `chmod +x start-linux.sh` setzen)*
  ```bash
  ./start-linux.sh
  ```
- **macOS:** *(ggf. vorher einmalig `chmod +x start-macos.command` setzen)*
  ```bash
  ./start-macos.command
  ```
- **Alternativ direkt über npm:**
  ```bash
  npm start
  ```

Danach die Anwendung im Browser öffnen:

```text
http://localhost:8080
```

#### Hinweis zum Linux-Starter
Der Linux-Starter (`start-linux.sh`) prüft Node.js und npm, verlangt Node.js 20 oder neuer und kontrolliert, ob das benötigte Modul `ws` verfügbar ist. Fehlende oder unvollständige Abhängigkeiten werden automatisch installiert. Wenn eine `package-lock.json` vorhanden ist, wird zunächst `npm ci` verwendet und bei einem Fehlschlag auf `npm install` zurückgegriffen.

---

## 🖥️ Betriebsarten

### Ein-PC-Modus
Übungsleitung und Teilnehmeransicht laufen auf demselben Rechner. Über **Teilnehmer-Fenster** kann eine eigenständige Teilnehmeransicht für einen zweiten Bildschirm oder Beamer geöffnet werden. Ein Benutzername oder Übungscode ist hierfür nicht erforderlich.

### Netzwerkmodus
1. Auf der Startseite **Netzwerkübung starten** wählen.
2. Den erzeugten Übungscode an die Teilnehmenden weitergeben.
3. Zusätzlich die auf der Startseite angezeigte Netzwerkadresse weitergeben.
4. Teilnehmende öffnen diese Adresse im Browser.
5. Benutzername und Übungscode eingeben und **Beitreten** wählen.

Die Übungsleitungsansicht zeigt Sitzungscode, Verbindungsstatus und verbundene Teilnehmende an.

**Schutz der Übungsleitung:** Die Übungsleitung kann nur aus dem Browser geöffnet bzw. fortgesetzt werden, in dem die Netzwerkübung gestartet wurde (geheimer Schlüssel im Browser), oder direkt am Server-Rechner. Stammdaten, Kataloge, Szenarien, Bildbibliothek und Debriefings sind für andere Geräte im Netz gesperrt.

**Neustart des Servers:** Der Server speichert die laufende Übung nach jeder Änderung. Wird er beendet, neu gestartet oder stürzt er ab, verbinden sich alle geöffneten Fenster danach von selbst wieder, und die Übung geht mit Lage, Protokoll, Rollen und offenen Aufträgen weiter. Bis 10 Minuten Unterbrechung läuft die Übungszeit weiter, danach steht sie und wird von der Übungsleitung wieder gestartet. Wurde das Fenster der Übungsleitung geschlossen, bietet die Startseite unter **Laufende Übungen** die Schaltfläche **Übung … fortsetzen** an, im selben Browser und unter derselben Adresse wie beim Erstellen. Angeboten wird die zuletzt benutzte Übung, ältere stehen eingeklappt darunter. Leere Übungen ohne Einsatz, Zeichen und Teilnehmende erscheinen nicht. 24 Stunden nach der letzten Änderung wird eine Übung gelöscht; gespeicherte Debriefings, Szenarien und Bilder bleiben.

---

## 🧭 Typischer Übungsablauf

1. Betriebsart wählen und ggf. Teilnehmende verbinden.
2. Kartenbereich und Kartenebene vorbereiten.
3. **Neuer Einsatz** öffnen und Einsatzdaten erfassen.
4. Alarmierte Kräfte auswählen.
5. Optional Gefahren, POI und Erkundungsbilder vorbereiten.
6. Wind, Wetter und Raster einstellen.
7. Einsatz alarmieren.
8. Lage mit taktischen Zeichen, Zeichnungen, Meldungen, Status und Nachalarm weiterentwickeln.
9. **Einsatz beenden** wählen und Debriefing starten.
10. Timeline und Karten-Replay gemeinsam auswerten.
11. Bei Bedarf PNG, HTML oder PDF erzeugen.
12. Übung abschließen und Platte leeren.

---

## 💾 Szenarien

Vorbereitete Lagen können als Szenario gespeichert und später wieder geladen werden. Gespeichert werden unter anderem Einsatzdaten, Kartenstatus, Wetter, Wind, taktische Zeichen und Zeichnungen.

Die Szenarioverwaltung unterstützt außerdem JSON-Import/-Export. Szenarien werden immer im Einsatzdialog geöffnet: „Vorschau & Alarm“ zeigt die Übersicht mit Kartenvorschau und alarmiert erst auf Knopfdruck, „Bearbeiten“ öffnet einen Bearbeitungsmodus ohne Alarmierung, in dem der vorhandene Stand überschrieben oder eine neue Variante gespeichert werden kann – ohne Auswirkung auf eine laufende Übung.

---

## 📚 Dokumentation

Im Projekt und im Release-Archiv befinden sich zusätzliche Dokumentationen:

- Benutzerhandbuch der Digitalen Planübungsplatte
- Technische Dokumentation der Digitalen Planübungsplatte
- Hilfe zur Modusauswahl
- Hilfe für Übungsleitung
- Hilfe für Teilnehmende

Die Hilfe und das Benutzerhandbuch sind zusätzlich direkt aus der Anwendung erreichbar.

---

## 📂 Projektstruktur

```text
digitale-planuebungsplatte/
├── public/                 # Browser-Anwendung, Hilfen und Handbuch
│   ├── index.html
│   ├── start.html
│   ├── map_rendering.js
│   ├── dialogs.js
│   ├── poi_features.js
│   └── debriefing.js
├── server/                 # Node.js-Server
├── data/                   # Szenarien, Fahrzeugtypen, Bilder, Debriefings und Sitzungsdaten
├── Quick-Start.html        # Schnellstartanleitung
├── start-windows.cmd
├── start-linux.sh
├── start-macos.command
├── package.json
├── package-lock.json
├── LICENSE
└── README.md
```

---

## 🔐 Vor einer öffentlichen Bereitstellung

Wenn ein Fork oder eine angepasste Installation veröffentlicht wird, sollte geprüft werden, ob `data/` lokale Übungsszenarien, Debriefings oder Bilder enthält, die nicht für eine Veröffentlichung bestimmt sind.

Für Änderungen an Rechten, Rollen oder Uploads steht mit `npm run test:rechte` eine automatische Rechte- und Upload-Prüfung bereit (startet den Server in einer temporären Kopie; `data/` bleibt unberührt). `npm run test:sync` prüft auf dieselbe Weise Neuladen, Wiederverbindung, Einsatzprotokoll, Timer und das Debriefing-Archiv. `npm run test:karte` prüft Platzieren und Verschieben von Zeichen in echten Browserfenstern und benötigt dafür ein separat installiertes Playwright sowie Internetzugang.

`node_modules/` sollte nicht in das Repository aufgenommen werden; die Node-Abhängigkeiten werden über `package.json` beziehungsweise `package-lock.json` installiert.

---

## 🤝 Mitwirken

Fehlerberichte, Verbesserungsvorschläge und Pull Requests sind herzlich willkommen.

Für Änderungen empfiehlt sich:

1. Repository forken.
2. Einen eigenen Branch für die Änderung anlegen (`git checkout -b feature/meine-verbesserung`).
3. Änderung lokal testen, nach Möglichkeit sowohl in der Übungsleiter- als auch in der Teilnehmeransicht.
4. Pull Request mit einer kurzen Beschreibung des Problems und der vorgenommenen Änderung erstellen.

Bei Änderungen an Synchronisierung, taktischen Zeichen oder Debriefing sollte insbesondere das Verhalten im Ein-PC- und Netzwerkmodus geprüft werden.

---

## 🐛 Fehler und Feature-Wünsche

Bitte **GitHub Issues** verwenden und nach Möglichkeit angeben:

- Betriebssystem
- Browser
- Ein-PC- oder Netzwerkmodus
- reproduzierbare Schritte
- erwartetes Verhalten
- tatsächliches Verhalten
- relevante Screenshots oder Fehlermeldungen
- ggf. Server-Log und dazugehörige Debriefing.json

---

## ⚖️ Lizenz

Dieses Projekt steht unter der **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)** Lizenz.

- ✅ **Erlaubt:** Kostenlose Nutzung, Vervielfältigung, Anpassung und Weiterentwicklung (z. B. für Feuerwehren, Hilfsorganisationen und Ausbildungseinrichtungen).
- ❌ **Nicht erlaubt:** Jegliche kommerzielle Nutzung, insbesondere der Verkauf der Software oder kostenpflichtige Hosting-Angebote.
- ℹ️ **Bedingung:** Namensnennung des ursprünglichen Projekts und Weitergabe von Bearbeitungen unter derselben Lizenz.

Weitere Details findest du in der Datei [LICENSE](LICENSE).

---

## 🚒 Hintergrund

Die Digitale Planübungsplatte ist als Werkzeug für die Feuerwehr-Führungsausbildung gedacht. Ziel ist es, Lageentwicklung, taktische Entscheidungen und anschließende Auswertung in einer gemeinsamen browserbasierten Arbeitsumgebung abzubilden.
