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

## Etappe B: Drehgriff und Platzbedarf der Drehleiter

Geplant am 24.12.2026, wartet auf Freigabe. Zwei Teile, gemeinsam umgesetzt und getestet.

### Teil 1: Drehgriff

Bisher lassen sich Fahrzeuge nur über Regler und 45°-Knöpfe im Objekt-Inspektor drehen. Bei eingeklappter Leiste oder am iPad ist das umständlich.

- Ist ein Fahrzeug ausgewählt, sitzt vor seiner Front ein runder Griff, mit einer kurzen Linie zum Fahrzeug. Ziehen dreht das Fahrzeug um seine Mitte, der Winkel steht währenddessen daneben
- Gleich in 2D und 3D, bei Seitenansicht und Umriss, per Maus und Finger (Trefferfläche 44 px)
- Sichtbar nur im Werkzeug „Auswahl“ und nur für Personen, die das Fahrzeug bewegen dürfen. Nicht im Beobachter-Modus
- Andere sehen die Drehung laufend mit. Im Debriefing steht je Drehung ein Eintrag
- Regler und 45°-Knöpfe bleiben
- Mit angeschlossenem Schlauch bleibt Drehen möglich wie bisher: Leitungen enden in der Fahrzeugmitte, ihre Länge ändert sich dabei nicht

### Teil 2: Platzbedarf der Drehleiter

Grundlage: Richtwerte der HAUS-Regel, Ausgabe 9 vom 15.03.2022 (Jan Ole Unger, Nils Beneke, DREHLEITER.info), für Drehleitern der Leiterklasse 30 m, Seiten 4 und 5:

| Maß | Bedeutung |
|---|---|
| 1,50 m ab Fahrzeugkante | volle Abstützbreite (je Hersteller 1,10 bis 1,40 m) |
| 2 m ab Fahrzeugkante, unbelastete Seite | drehender Hubrettungssatz, hinterer Überstand bis 1,60 m |
| 7 m Objekt bis Drehkranzmitte | maximale Rettungshöhe, Anleiterart „Frontal“ |
| 9 m Objekt oder Hindernis bis Drehkranzmitte | geringe Rettungshöhe, Durchleitern von Toreinfahrten |
| 10 m hinter dem Fahrzeug | Freiraum zum Ablegen des Auslegers |

Bei 2,5 m Fahrzeugbreite ergeben sich 5,5 m für die volle Abstützung und 6,0 m einschließlich Drehbereich auf der unbelasteten Seite.

- Fahrzeugtypen erhalten die Angabe „Drehleiter (Leiterklasse 30 m)“ mit der Abstützung je Seite in Metern. Bei der mitgelieferten DLK ist sie mit 1,5 m gesetzt und lässt sich an das eigene Fahrzeug anpassen. Die übrigen Werte sind fest
- Im Objekt-Inspektor einer Drehleiter gibt es zwei Einstellungen, voreingestellt ist beides aus:
  - **Platzbedarf:** aus, Anleitern nach links, Anleitern nach rechts (in Fahrtrichtung). Zeigt die Abstützung auf beiden Seiten, den Drehbereich von 2 m auf der abgewandten Seite und den Freiraum von 10 m hinter dem Fahrzeug
  - **Abstandskreise:** 7 m und 9 m um die Drehkranzmitte
- Darstellung als gestrichelte, leicht gefüllte Flächen unter dem Umriss, mit Maßangabe. Zu sehen, sobald der Umriss erscheint (ab Zoomstufe 20), in 2D, 3D, Lagebild, Wiedergabe, PDF und HTML-Export
- Die Drehkranzmitte liegt laut Draufsicht der DLK bei 78 % der Fahrzeuglänge ab Front, bei 10 m also 2,2 m vor dem Heck. Das ist aus der Zeichnung abgeleitet, nicht aus der HAUS-Regel
- Bedienen darf, wer das Fahrzeug bewegen darf
- Hilfe und Handbuch nennen Quelle und Autoren und weisen darauf hin, dass Richtwerte die Bedienungsanleitung des Fahrzeugs nicht ersetzen. Das PDF selbst kommt nicht in das Projekt

### Umsetzung

- Der Griff liegt als eigenes Element über der Karte, nicht im Zeichen. So bleibt er beim Ziehen bestehen, wenn gleichzeitig ein neuer Stand eintrifft (Safari bricht das Ziehen sonst ab). Der Winkel wird aus Koordinaten berechnet, damit er auch in der gedrehten und geneigten 3D-Ansicht stimmt
- Übertragen wird mit dem vorhandenen `broadcastTokenChange()`, höchstens etwa zehnmal je Sekunde und einmal beim Loslassen. Keine neuen Pakettypen oder Endpunkte
- `vehicle-types.json`: Formatversion 4 mit `dimensions.support` (Abstützung je Seite in Metern, 0,5 bis 3 m, oder `null` für andere Fahrzeuge). Übernahme der Versionen 1 bis 3 mit Sicherungskopie. Version 0.11 kann die neue Datei nicht lesen
- Am Fahrzeug stehen `ladderSide` (`left`, `right`; fehlt = aus) und `ladderRings` (`true`; fehlt = aus). Der Server prüft die Werte. Szenarien übernehmen das Feld beim Speichern und Laden, ältere bleiben unverändert ladbar
- Debriefing: Maß im Symbol-Snapshot, Einträge „Platzbedarf angezeigt/ausgeblendet“ und „gedreht“. Ältere Debriefings bleiben unverändert

### Prüfung

- Drehen in 2D und 3D per Maus und Finger, bei gedrehter und geneigter Karte, während ein anderes Fenster Zeichen verändert
- Griff fehlt bei fremden Fahrzeugen, im Beobachter-Modus und in anderen Werkzeugen. Ziehen und Antippen der Fahrzeuge bleiben unverändert
- Flächen und Kreise gegen bekannte Strecken, alle Einstellungen, mehrere Drehungen
- Szenario speichern und laden, Neuladen, Wiedergabe und Export
- Übernahme der Versionen 1 bis 3, ungültige Maße, Rechte
- Danach manueller Test an Notebook und iPad

## Technische Umsetzung

- `data/vehicle-types.json`: Formatversion 3 mit `dimensions` (`length`, `width`) oder `null`. Die bisherige Prüfung lässt nur genau vier Felder zu, deshalb ist eine neue Version mit automatischer Übernahme der Version 2 nötig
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
| Maße der Drehleiter (Etappe B) | Richtwerte der HAUS-Regel, Abstützung je Fahrzeugtyp anpassbar |
| Länge der Abstützfläche (Etappe B) | ganze Fahrzeuglänge, vereinfacht |

## Nicht enthalten

Wendekreis und Schleppkurven, automatische Aussage „passt“ oder „passt nicht“, Ausladung und Benutzungsfeld der Drehleiter, schmale Abstützung, Werte für Hubarbeitsbühnen, Gelenkdrehleitern und andere Leiterklassen, Freileitungen, Anschluss der Schläuche an Pumpenausgängen, Luftbilder.
