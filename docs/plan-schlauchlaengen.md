# Plan: Schlauchlängen, Andocken und Messwerkzeug

Stand: 23.12.2026. Status: Etappen A bis C umgesetzt. A und B am Notebook bestätigt; iPad-Test und Test des Messwerkzeugs stehen aus.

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

Die Länge wird immer aus den Koordinaten berechnet und nicht gespeichert. Bestehende Szenarien und Debriefings zeigen sie dadurch ebenfalls. Datenformat, Server und WebSocket-Pakete bleiben in dieser Etappe unverändert.

## Etappe B: Andocken an Zeichen und Fahrzeugsperre

Andocken:

- Beginnt oder endet eine Leitung nahe an einem passenden Zeichen, rastet das Ende auf dessen Position ein. Das Zeichen wird beim Zeichnen hervorgehoben, beim Loslassen ist die Leitung angeschlossen
- Passende Zeichen: Fahrzeuge, Hydranten und andere Wasserentnahmestellen, Verteiler, Tragkraftspritzen, Strahl- und Schaumrohre, Trupps
- Verdeckte Zeichen docken nie an, sonst verriete das Einrasten ihre Lage
- Fangbereich in Bildschirmpunkten, per Finger größer als mit der Maus. Außerhalb davon endet die Leitung frei wie bisher
- Gerastet wird auf die Mitte des Zeichens. Pumpenausgänge und Fahrzeugseiten folgen frühestens mit dem maßstäblichen Fahrzeugumriss

Verhalten angeschlossener Zeichen:

- Fahrzeuge und Wasserentnahmestellen sind gesperrt, solange eine Leitung angeschlossen ist. Ein Versuch zeigt: „HLF 20“ ist angeschlossen. Zuerst die Schlauchleitung entfernen.
- Verteiler, Strahlrohre und Trupps bleiben beweglich. Das Leitungsende wandert mit, Länge und Anzahl passen sich an
- Im Dialog „Neuer Einsatz“ gilt die Sperre nicht, dort wandern alle Leitungsenden mit
- Wird ein angeschlossenes Zeichen gelöscht, bleibt die Leitung mit freiem Ende liegen
- Die Sperre gilt auch für die Übungsleitung und wird vom Server geprüft, damit gleichzeitige Aktionen sie nicht umgehen
- Neues Recht: Wer ein Fahrzeug bewegen darf, darf auch fremde Leitungen an diesem Fahrzeug entfernen. Bisher dürfen Teilnehmende nur eigene Zeichnungen löschen, ein anderer Trupp könnte sonst das Fahrzeug festsetzen

Eine Leitung merkt sich dazu zusätzlich die Kennungen der Zeichen an Anfang und Ende. Die Angaben sind freiwillig, ältere Szenarien und Debriefings bleiben gültig. Neue WebSocket-Pakettypen sind nicht nötig.

## Etappe C: Messwerkzeug

- Neuer Knopf „Messen“ in der Zeichenleiste, nur in 2D wie die übrigen Werkzeuge
- Punkte nacheinander antippen, die Gesamtstrecke erscheint an der Linie: „87 m · 5 B oder 6 C“
- Letzten Punkt zurücknehmen, neu beginnen, beenden (Knöpfe, am Notebook zusätzlich Esc)
- Nur im eigenen Fenster: keine Übertragung, keine Speicherung, kein Eintrag im Debriefing
- Für Übungsleitung und Teilnehmende. Reine Beobachter bleiben ohne Werkzeuge

## Technische Umsetzung

- `public/map_rendering.js`: Längenberechnung und Beschriftung in `drawingShapes()`, neue Funktionen in `drawingExportSource()` aufnehmen
- `public/index.html`: Auswahlleiste, Messwerkzeug (Zeichenfläche, Bedienung per Maus und Finger)
- `server/server.js`: Sperre angeschlossener Fahrzeuge, Recht zum Entfernen fremder Leitungen am eigenen Fahrzeug
- `public/debriefing.js`: Text im Verlauf, angeschlossene Zeichen nennen („von Überflurhydrant zu HLF 20“)
- Beide Hilfen, Handbuch, Funktionsbeschreibung und technische Dokumentation

## Prüfung

- Länge gegen bekannte Strecken, in verschiedenen Zoomstufen gleich, unabhängig vom Zittern der Hand
- Anzahl an den Grenzen (genau 20 m, knapp darüber)
- Beschriftung in allen Ansichten gleich, Altbestände zeigen Längen
- Andocken per Maus und Finger, in verschiedenen Zoomstufen, nicht an verdeckte Zeichen; Sperre am Server, auch bei gleichzeitigem Anschließen und Verschieben; Rechte (`npm run test:rechte`)
- Messen überträgt und speichert nichts, Bedienung per Finger, Verschieben und Zoomen der Karte während der Messung
- Danach manueller Test an Notebook und iPad

## Entscheidungen

| Frage | Vorschlag |
|---|---|
| Schlauchlängen | B 20 m und C 15 m, fest vorgegeben |
| Schlauchreserve | kein automatischer Zuschlag, die Reserve planen die Teilnehmenden selbst |
| Sperre | nur Fahrzeuge und Wasserentnahmestellen, auch für die Übungsleitung |
| Sichtbarkeit | Länge und Anzahl für alle sichtbar |

## Nicht enthalten

Druckverlust, Wasserlieferung, Verstärkerpumpen, Abgleich mit der Beladung der Fahrzeuge und nachträgliches Bearbeiten der Leitungen (eigener Punkt in `docs/todo.md`).
