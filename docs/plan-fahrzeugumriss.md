# Plan: Maßstäblicher Fahrzeugumriss

Stand: 23.12.2026. Status: Etappe A umgesetzt, manuell getestet und bestätigt. Etappe B offen.

## Ziel

Beim Heranzoomen erscheint ein Fahrzeug in seiner wirklichen Größe. Teilnehmende beurteilen damit Aufstellung, Abstände zu Gebäuden und Platzbedarf, zum Beispiel einer Drehleiter.

## Ausgangslage

Fahrzeuge sind bisher Seitenansichten mit fester Größe (108 Bildpunkte breit), unabhängig von der Zoomstufe. Ein HLF (angenommen 8,5 × 2,5 m) wäre maßstäblich so groß:

| Zoomstufe | 18 | 19 | 20 | 21 | 22 |
|---|---|---|---|---|---|
| Bildpunkte | 23 × 7 | 46 × 13 | 91 × 27 | 183 × 54 | 366 × 108 |

Ein Umriss ist also erst ab etwa Stufe 19 bis 20 sinnvoll.

### Was die Karte maßstäblich zeigt (geprüft an basemap.de)

- **Gebäude und Plätze** sind echte Flächen. Abstände dazu sind im Rahmen der Kartengenauigkeit aussagekräftig.
- **Straßen** zeichnet der Kartenstil mit fester Breite in Bildpunkten. Eine Gemeindestraße wirkt auf Stufe 20 nur rund 2 m breit, auf Stufe 21 rund 1 m. Ein maßstäbliches HLF stünde breiter als die Straße da.
- **Straßenbreiten** stehen zum Teil in den Kartendaten. Stichprobe an zehn Orten: bei Bundes-, Landes- und Kreisstraßen meist vorhanden, bei Gemeindestraßen meist nicht (Hannover 3 von 520 Abschnitten, Köln 0 von 570, München 416 von 884).

Folge: Ob ein Fahrzeug durch eine Wohnstraße passt, kann die Karte nicht belegen. Bordsteine, parkende Autos, Poller und Bäume fehlen ebenfalls.

## Etappe A: Umriss und maßstäbliche Straßen

Fahrzeugtypen:

- Neue Felder Länge und Breite in Metern unter „Fahrzeugtypen“, freiwillig
- Mitgelieferte Typen erhalten übliche Richtwerte, die sich an die eigenen Fahrzeuge anpassen lassen
- Ohne Maße bleibt die bisherige Darstellung. Boote und Hubschrauber erhalten zunächst keine Maße

Darstellung:

- Ab Zoomstufe 20 ersetzt der Umriss bei allen Fahrzeugen zugleich die Seitenansicht. Verwendet werden die vorhandenen Draufsichten der 28 Fahrzeugtypen, eigene Typen erhalten eine einfache Form
- Darunter bleibt alles wie bisher
- Richtung: Der Umriss folgt der Drehung. Bei 0° zeigt die Front nach links, wie bei den Seitenansichten
- Fahrzeuge haben keinen Größenregler mehr, früher gespeicherte Größen werden nicht mehr angewendet
- Gleich in 2D, 3D (liegt auf dem Boden), Einsatzdialog, Lagebild, Debriefing-Wiedergabe, PDF und HTML-Export
- Antippen und Ziehen bleiben auch bei kleinem Umriss mit dem Finger gut möglich

Straßen:

- Beim Heranzoomen werden Straßen in Metern gezeichnet: mit der Breite aus den Kartendaten, sonst mit einem üblichen Wert je Straßenart
- Angenommene Breiten sind als Schätzung zu verstehen. Hinweis dazu in Hilfe und Handbuch
- Auf der Ersatzkarte bleibt die bisherige Straßendarstellung

## Etappe B: Bedienung und Drehleiter

- Drehgriff am ausgewählten Fahrzeug, per Maus und Finger. Bisher gibt es nur den Regler im Objekt-Inspektor
- Abstützbreite als weiteres freiwilliges Maß je Fahrzeugtyp, vor allem für die DLK, als gestrichelte Fläche um den Umriss, je Fahrzeug ein- und ausschaltbar

## Technische Umsetzung

- `data/vehicle-types.json`: Formatversion 3 mit `dimensions` (`length`, `width`, in Etappe B `supportWidth`) oder `null`. Die bisherige Prüfung lässt nur genau vier Felder zu, deshalb ist eine neue Version mit automatischer Übernahme der Version 2 nötig
- **Kein einfacher Rückweg:** Eine ältere App-Version kann eine Datei der Version 3 nicht lesen. Der Server legt daher vor der Umstellung eine Sicherungskopie an, der Release-Text weist darauf hin
- `server/server.js`: Prüfung der Maße (Länge 1 bis 30 m, Breite 0,5 bis 10 m), keine neuen Endpunkte oder WebSocket-Pakettypen
- `public/map_rendering.js`: Draufsicht im Zeichen selbst, über die projizierten Fahrzeugecken auf die Karte gelegt. So stimmt sie auch in der geneigten 3D-Ansicht und lässt sich wie bisher ziehen
- `public/map_layers.js`: Straßenbreiten im Kartenstil zwischen Stufe 17 und 18 fließend auf Meter umstellen, für alle Karten an einer Stelle
- Szenarien und Debriefings halten die damaligen Maße im Symbol-Snapshot fest, spätere Änderungen verfälschen alte Übungen nicht. Ältere Debriefings ohne Maße zeigen die Seitenansicht, ältere Szenarien verwenden die heutigen Maße
- Hilfen, Handbuch, Funktionsbeschreibung und technische Dokumentation

## Prüfung

- Umriss gegen bekannte Strecken in mehreren Zoomstufen, Drehungen und in der geneigten 3D-Ansicht
- Umschaltung beim Zoomen ohne Springen der Position, Ziehen per Maus und Finger, Schlauchleitungen und Fahrzeugsperre
- Straßenbreite entspricht dem Wert aus den Kartendaten, übrige Zoomstufen unverändert
- Übernahme von Formatversion 2, Sicherungskopie, ungültige Maße, Rechte (`npm run test:rechte`)
- Gleiche Darstellung in Wiedergabe und Export, alte Szenarien und Debriefings unverändert ladbar
- Danach manueller Test an Notebook und iPad

## Entscheidungen

| Frage | Vorschlag |
|---|---|
| Darstellung beim Heranzoomen | Umriss ersetzt die Seitenansicht |
| Maße | je Fahrzeugtyp, nicht je einzelnem Fahrzeug |
| Straßen ohne Breitenangabe | üblicher Wert je Straßenart, als Schätzung benannt |
| Reihenfolge | Etappe A mit Test, danach Etappe B |

## Nicht enthalten

Wendekreis und Schleppkurven, automatische Aussage „passt“ oder „passt nicht“, Ausladung und Arbeitsbereich der Drehleiter, Anschluss der Schläuche an Pumpenausgängen, Luftbilder.
