# Plan: Ausfallsicherheit (Version 0.15)

Stand: 26.12.2026. Status: Etappe A umgesetzt (Aufbewahrung auf Wunsch 24 Stunden) und am 26.12.2026 auf dem Windows-Server mit hartem Beenden bestätigt; der Durchgang mit Notebook und iPad steht aus. Etappe B umgesetzt, Test von Hand steht aus.

## Ziel

1. Eine laufende Übung übersteht einen Neustart oder Absturz des Servers. Alle Fenster verbinden sich von selbst wieder und arbeiten weiter.
2. Verdeckte Zeichen erreichen Teilnehmende und Beobachtende erst, wenn sie aufgedeckt sind (Befunde N-22 und N-23).

## Ausgangslage

- Der Server hält Übungen nur im Arbeitsspeicher. Nach einem Neustart kennt er den Übungscode nicht mehr, die Fenster zeigen „Übung nicht mehr vorhanden“.
- Der Server führt bereits einen vollständigen, geprüften Stand (`currentSessionSnapshot()`), und die Fenster können sich nach einer Störung neu verbinden und abgleichen. Darauf baut der Plan auf; an der Oberfläche ändert sich fast nichts.
- Übungen werden im Arbeitsspeicher nie gelöscht. Beim dauerhaften Speichern braucht es deshalb eine Regel zum Aufräumen.
- Verdeckte Zeichen gehen mit Position, Beschriftung und Bild an alle Fenster und werden dort nur ausgeblendet. Über die Entwicklerwerkzeuge des Browsers sind sie lesbar.

## Etappe A: Übungen dauerhaft speichern

### Ablage

- Eine JSON-Datei je Übung: `data/sessions/<CODE>/uebung.json`, mit `formatVersion: 1`, unteilbar geschrieben (erst Zwischendatei, dann umbenennen) wie die übrigen Dateien in `data/`.
- Kein SQLite, anders als in der To-do-Liste angedacht: In Node 22 gilt es noch als experimentell, in Node 20 (unsere Mindestversion) fehlt es. Es brauchte also eine zusätzliche Abhängigkeit, die Lage einer Übung ist dagegen nur wenige zehn Kilobyte groß.
- Bilder der Übung liegen schon heute unter `data/sessions/<CODE>/images/` und bleiben unverändert.

### Was gespeichert wird

- Zeichen, Zeichnungen, Einsatzdaten, Protokoll, Fahrzeugstatus und -stärken, Rollen, offene Aufträge und Meldungen, offene Nachalarme, Übungszeit, Wind, Wetter, Kartenausschnitt.
- Ereignisse der Teilnehmenden, die noch nicht im Debriefing der Übungsleitung gesichert sind, samt laufender Nummer. Sonst bekäme das Debriefing nach dem Neustart eine Lücke.
- Kennungen bereits verarbeiteter Nachrichten. Sonst würde eine nach dem Neustart erneut gesendete Meldung doppelt gezählt.
- Vom Schlüssel der Übungsleitung nur der Prüfwert (SHA-256), nicht der Schlüssel selbst. `data/` wird beim Aktualisieren kopiert und soll keine Zugangsdaten enthalten.
- Nicht gespeichert: Verbindungen und Beobachtungen. Sie entstehen beim Wiederverbinden neu.

### Wann gespeichert wird

- Spätestens eine halbe Sekunde nach einer Änderung. Zwischenschritte beim Ziehen lösen nichts aus.
- Zusätzlich beim geordneten Beenden (Strg+C). Darauf verlässt sich der Plan nicht: Beim Schließen des Fensters oder bei Stromausfall bleibt dafür oft keine Zeit.
- Schlägt das Schreiben fehl (Datenträger voll, fehlende Rechte), läuft die Übung weiter. Der Server vermerkt es im Protokoll, und die Übungsleitung erhält einmalig einen Hinweis.

### Nach dem Neustart

- Der Server lädt zuerst die gespeicherten Übungen und nimmt erst dann Verbindungen an. Eine beschädigte Datei wird übersprungen und umbenannt, sie verhindert den Start nicht.
- Die Fenster zeigen wie bei jeder Störung den Hinweis und verbinden sich neu.
- Die Ereignisnummern springen nach dem Laden ein Stück vor. Ging die letzte halbe Sekunde verloren, würden neue Ereignisse sonst Nummern tragen, die die Übungsleitung schon als erhalten führt, und im Debriefing fehlen.
- Übungszeit: Bei einer Unterbrechung bis 10 Minuten läuft sie weiter, wie bei einem Netzausfall. Bei längerer Unterbrechung steht sie beim zuletzt gespeicherten Wert und ist angehalten.

### Aufräumen

- Gelöscht wird `uebung.json`, wenn 24 Stunden nichts geändert wurde und niemand verbunden ist. Übungsbilder, Szenarien und Debriefings rührt das Aufräumen nicht an.

### Startseite

- Hat die Übungsleitung das Browserfenster geschlossen, fehlt heute ein Weg zurück. Die Startseite zeigt deshalb Übungen, deren Schlüssel in diesem Browser liegt und die der Server noch kennt: „Übung ABC123 fortsetzen“, mit Einsatzstichwort und letzter Änderung.
- Dafür ist ein neuer Abruf nötig: `GET /api/sessions/<CODE>`, nur mit gültigem Schlüssel.

## Etappe B: Verdeckte Zeichen zurückhalten

- Der Server erstellt für alle außer der Übungsleitung eine gefilterte Fassung jedes Pakets, an einer einzigen Stelle vor dem Senden:

| Vorgang | Übungsleitung | Alle anderen |
|---|---|---|
| Gesamtstand, später Beitritt | vollständig | ohne verdeckte Zeichen |
| Verdecktes Zeichen aufgestellt, bewegt, geändert | Paket | nichts |
| Zeichen wird aufgedeckt | Paket | vollständiges Zeichen, erscheint neu |
| Sichtbares Zeichen wird verdeckt | Paket | Zeichen wird entfernt |
| Abgelehnte Änderung (Korrektur) | gültiger Stand | verdeckte Zeichen gelten als entfernt |

- Keine neuen Pakettypen. Die Fenster verarbeiten „vollständiges Zeichen“ und „entfernt“ schon heute.
- Gilt auch für Teilnehmende mit Beobachterrolle und für Beobachtungsfenster.
- Unverändert: automatische Aufdeckung, violetter Kreis, Ansicht der Übungsleitung, Debriefing.
- N-22 und N-23 werden zu regulären Prüfungen, danach soll es keine offenen Befunde mehr geben.

## Prüfung

**Etappe A** (`npm run test:sync`)
- Server mitten in der Übung hart beenden und neu starten: Lage, Zeichnungen, Protokoll, Status, Rollen, offener Auftrag, Nachalarm und Übungszeit stimmen.
- Ereignis kurz vor und während des Ausfalls: genau einmal im Protokoll und im Debriefing.
- Beschädigte, fremde und zu alte Dateien; nicht beschreibbarer Ordner.
- Falscher Schlüssel wird nach dem Neustart abgelehnt, der richtige angenommen; der Schlüssel steht nicht in der Datei.
- Ablauf im Browser mit Übungsleitung und Teilnehmer, danach vollständiges Debriefing.

**Etappe B** (`npm run test:rechte`, `npm run test:karte`)
- In keiner Nachricht an Teilnehmende oder Beobachtende steht ein verdecktes Zeichen, über alle Pakettypen hinweg, auch nach Neuladen und Neustart.
- Aufdecken (automatisch, von Hand) und erneutes Verdecken in 2D und 3D, mit Bild, mit Rückgängig, mit angeschlossener Leitung.

**Von Hand:** Notebook und iPad verbunden, Server beenden und neu starten, weiterarbeiten, Debriefing ansehen.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Speicherform | JSON-Datei je Übung statt SQLite |
| Übungszeit während des Ausfalls | Bis 10 Minuten weiterlaufen, danach anhalten |
| Aufbewahrung | 24 Stunden nach der letzten Änderung |
| „Übung fortsetzen“ auf der Startseite | Mit aufnehmen |
| Reihenfolge | Erst A, dann B, jeweils mit eigenem Test |

## Grenzen

- Bei Absturz oder Stromausfall kann etwa die letzte halbe Sekunde fehlen.
- Im Ein-PC-Betrieb ohne Übungscode gleichen sich die Fenster direkt im Browser ab. Dort gibt es keinen Serverstand, und verdeckte Zeichen werden weiterhin nur ausgeblendet.
- Beim Senden des Debriefings an Teilnehmende werden auch die verdeckten Zeichen übertragen. Das ist gewollt, die Übung ist dann beendet.
- Wer eine Übung mit 0.14 begonnen hat, verliert sie beim Aktualisieren auf 0.15 noch einmal. Die Speicherung gilt ab der ersten Übung mit 0.15.

## Nicht enthalten

Speichern im Internet, mehrere Server, Wiederherstellen älterer Zwischenstände einer Übung.
