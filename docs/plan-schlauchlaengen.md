# Plan: Schlauchlängen und Messwerkzeug

Stand: 23.12.2026. Status: Vorschlag, noch nicht umgesetzt.

## Ziel

Teilnehmende sehen beim Einzeichnen einer Leitung sofort, wie lang sie ist und wie viele Schläuche sie brauchen. Mit dem Messwerkzeug prüfen sie Entfernungen, ohne etwas in die Lage einzutragen.

## Etappe A: Schlauchleitungen mit Länge

- Beschriftung an jeder B- und C-Leitung, schon während des Zeichnens: „B · 87 m · 5 Schläuche“
- Schlauchlängen: B 20 m, C 15 m. Anzahl = Länge geteilt durch Schlauchlänge, aufgerundet
- Gemessen wird der gezeichnete Verlauf in der Ebene. Höhenunterschiede, Stockwerke und Schlauchreserve sind nicht enthalten
- Zittern der Hand verfälscht die Länge nicht: Kleine Abweichungen (unter etwa 1 m) werden für die Messung geglättet, die gezeichnete Linie bleibt unverändert
- Auf dem Bildschirm sehr kurze Leitungen erhalten keine Beschriftung, damit die Karte lesbar bleibt. Beim Antippen steht die Länge immer in der Auswahlleiste
- Sichtbar in 2D, 3D, Einsatzdialog, Lagebild, Debriefing-Wiedergabe, PDF und HTML-Export
- Debriefing-Verlauf: „B-Schlauchleitung eingezeichnet (87 m, 5 Schläuche).“

Die Länge wird immer aus den Koordinaten berechnet und nicht gespeichert. Bestehende Szenarien und Debriefings zeigen sie dadurch ebenfalls. Datenformat, Server und WebSocket-Pakete bleiben unverändert.

## Etappe B: Messwerkzeug

- Neuer Knopf „Messen“ in der Zeichenleiste, nur in 2D wie die übrigen Werkzeuge
- Punkte nacheinander antippen, die Gesamtstrecke erscheint an der Linie: „87 m · 5 B oder 6 C“
- Letzten Punkt zurücknehmen, neu beginnen, beenden (Knöpfe, am Notebook zusätzlich Esc)
- Nur im eigenen Fenster: keine Übertragung, keine Speicherung, kein Eintrag im Debriefing
- Für Übungsleitung und Teilnehmende. Reine Beobachter bleiben ohne Werkzeuge

## Technische Umsetzung

- `public/map_rendering.js`: Längenberechnung und Beschriftung in `drawingShapes()`, neue Funktionen in `drawingExportSource()` aufnehmen
- `public/index.html`: Auswahlleiste, Messwerkzeug (Zeichenfläche, Bedienung per Maus und Finger)
- `public/debriefing.js`: Text im Verlauf
- Beide Hilfen, Handbuch, Funktionsbeschreibung und technische Dokumentation

## Prüfung

- Länge gegen bekannte Strecken, in verschiedenen Zoomstufen gleich, unabhängig vom Zittern der Hand
- Anzahl an den Grenzen (genau 20 m, knapp darüber)
- Beschriftung in allen Ansichten gleich, Altbestände zeigen Längen
- Messen überträgt und speichert nichts, Bedienung per Finger, Verschieben und Zoomen der Karte während der Messung
- Danach manueller Test an Notebook und iPad

## Entscheidungen

| Frage | Vorschlag |
|---|---|
| Schlauchlängen | B 20 m und C 15 m, fest vorgegeben |
| Schlauchreserve | kein automatischer Zuschlag, die Reserve planen die Teilnehmenden selbst |
| Sichtbarkeit | Länge und Anzahl für alle sichtbar |

## Nicht enthalten

Druckverlust, Wasserlieferung, Verstärkerpumpen, Abgleich mit der Beladung der Fahrzeuge und nachträgliches Bearbeiten der Leitungen (eigener Punkt in `docs/todo.md`).
