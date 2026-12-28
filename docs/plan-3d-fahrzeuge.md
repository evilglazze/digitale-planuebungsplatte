# Plan: Fahrzeuge als einfache 3D-Körper

Stand: 28.12.2026. Status: Etappe 1 vom Betreiber getestet und für gut befunden, Etappe 2 (alle Fahrzeuge) und Schilder für alle übrigen Zeichen umgesetzt, dazu räumliche Schläuche, Flammen und Rauch, alles auch in der Debriefing-Wiedergabe. Nur im Branch `claude/3d-ansicht`. Nicht Teil eines Release.

## Umsetzung

- **Formen statt Texturen:** Die Körper bestehen aus Quadern, Seitenprofilen und Rädern (`VEHICLE_MODELS` in `public/vehicle_models_3d.js`), nicht aus den Zeichnungen wie im Prototyp. Front, Heck und Dach stimmen dadurch, Antennen und Löcher sind kein Thema mehr, und Texturen entfallen (kein Speicherbedarf dafür).
- **Alle Fahrzeugtypen:** Die 28 mitgelieferten Typen haben eigene Formen aus gemeinsamen Bauteilen (`truck()`, `van()`, `car()`, `hull()`). Boote und Hubschrauber haben keine Maße im Fahrzeugtyp und erhalten die des Modells. Eigene Typen mit Maßen werden je nach Länge als Pkw, Transporter oder Lkw in der Farbe ihrer Seitenansicht gezeigt, ohne Maße behalten sie ihr Symbol.
- **Schilder:** Alle übrigen Zeichen stehen auf einem Pfosten (`chooseSign()`, `drawSigns()`), dessen Fuß auf der Koordinate steht. Sie zeigen zur Kamera, behalten ihre Bildschirmgröße und liegen ganz in der Tiefe ihres Fußpunkts. Strahlrohre zeigen auf der Karte in ihre Richtung, in der Draufsicht liegen die Zeichen mittig wie in 2D. Verdeckte Teile scheinen halb durch. Das Bild entsteht aus dem SVG des Zeichens; bis es geladen ist oder falls es scheitert, bleibt das bisherige Zeichen stehen.
- **Schläuche:** B- und C-Leitungen liegen als Rohre mit Kupplungen am Boden (`hoseMesh()`), in ihrer Zeichenfarbe und zur Lesbarkeit dicker als in Wirklichkeit (Halbmesser setzt der Shader je Zoomstufe). Hinter Gebäuden scheinen sie durch, Fahrzeuge verdecken sie. Ihre Formen im SVG bleiben unsichtbar zum Antippen, Länge und Auswahlrahmen sichtbar.
- **Brände:** `FIRES` zeichnet „Entstehungsbrand“ und „Vollbrand“ in der geneigten Karte als Flammen mit Rauch, der mit dem Wind der Übung zieht (Windrichtung = Herkunft). In der Draufsicht erscheint das Zeichen. Rund 12 Bilder je Sekunde, nur solange Brände auf der sichtbaren 3D-Karte stehen; bei „Bewegung reduzieren“ stehen die Flammen still. Bei reinen Flammenbildern (`quiet()`) bleibt alles über der Karte unberührt.
- **Debriefing:** Die 3D-Wiedergabe nutzt dieselbe Ebene mit damaligem Symbol, damaliger Lage und Drehung (`replayModelItem()` in `debriefing.js`), auch bei Teilnehmenden und im PNG- und PDF-Bild. Der Knopf „Körper“ der Hauptkarte gilt mit. Der HTML-Export zeigt weiterhin die 2D-Karte.
- **Verdeckung:** Hinter Gebäuden scheinen die Fahrzeuge als orangefarbener Umriss durch.
- **Zeichnungen:** werden an den Fahrzeugkörpern ausgespart (`vehicleModelMask()`).
- **Greiffläche:** `.token-grip` umschließt den Körper und trägt auch den Auswahlrahmen.
- **Verdeckte Zeichen:** bei der Übungsleitung durchscheinend, in der Präsentation gar nicht. Teilnehmende erhalten sie vom Server ohnehin nicht.
- **Ersatzkarte und Grafikverlust:** Die Ebene wird nach `style.load` und `webglcontextrestored` neu angelegt.
- **Ausgefahrener Leiterpark:** aufgerichtet, Korb 14 m hoch bei 12 m Nennausladung. Die 23 m Nennrettungshöhe der DLK 23/12 wirkten auf der Karte zu lang; die Höhe ist reine Darstellung. Das weicht von „Nicht enthalten“ unten ab, weil ein waagerechter Leiterpark in 3D durch Häuser ragen würde.
- **Alle Zoomstufen:** Unterhalb von `OUTLINE_ZOOM` behalten die Körper ihre Bildschirmgröße (`enlarge`), stehen dann vor den Gebäuden, und der Leiterpark bleibt eingefahren, weil er vergrößert eine falsche Reichweite zeigen würde. Ohne „Körper“ und in 2D bleibt alles beim Alten.
- **Schalter:** Knopf „Körper“ neben „Draufsicht“, gilt nur im eigenen Fenster.
- **Zeichnen und Messen:** Alle Werkzeuge der Leiste gehen auch in 3D (`attachDrawSurface()` in `index.html`). Punkte liegen am Boden unter dem Zeiger, auch wenn dort ein Dach zu sehen ist. Leitungen entstehen schon beim Ziehen als Rohr und rasten am sichtbaren Körper oder Schild ein (`hoseDockDistance3d()`). Beim Zeichnen steht die Karte, rechte Maustaste und Mausrad bewegen sie weiter; beim Messen lässt sie sich verschieben.
- **Bearbeiten:** Ausgewählte Zeichnungen haben auch in 3D Griffe (`drawing_edit.js`), sie liegen am Boden und folgen der Karte. Teilnehmende können Zeichnungen in 3D auswählen und wie in 2D nur eigene ändern oder löschen.
- **Leistung:** auf dem PC, dem iPhone 17 Pro und einem Notebook mit Intel UHD 620 flüssig (dort höchstens 80 % Auslastung bei 20 Vollbränden). Zeichnen und Messen in 3D hat der Betreiber getestet.
- **Prüfung:** K-153 bis K-157 in `npm run test:karte`.

Die folgenden Abschnitte sind der ursprüngliche Plan vom 24.12.2026.

## Ziel

In der 3D-Ansicht erscheinen Fahrzeuge beim Heranzoomen als maßstäbliche Körper statt als flache Draufsicht am Boden. Größe, Ausrichtung und Abstand zu Gebäuden werden dadurch anschaulicher.

## Geltungsbereich

| Ansicht | Darstellung |
|---|---|
| 3D ab Zoomstufe 20 (`OUTLINE_ZOOM`), Hauptkarte und Debriefing-Wiedergabe | 3D-Körper |
| 3D weiter herausgezoomt | wie bisher Seitenansicht, 3D-Körper wären zu klein zum Unterscheiden |
| 2D, Einsatzdialog, HTML-Export | wie bisher, von oben ist nur die Draufsicht zu sehen |
| Fahrzeuge ohne Maße (RTB 1, RTB 2, MZB, RTH) | wie bisher Seitenansicht |

## Ergebnis der Prüfung

- **Vorlagen genügen:** Die Seitenansicht liefert Höhenprofil und Seitenwände, die Draufsicht das Dach. Für alle 24 Fahrzeugtypen mit Maßen ließ sich so automatisch ein Körper erzeugen (beim HLF 20 264 Dreiecke), ohne neue Bibliothek.
- **Nacharbeit an den Formen:** Antennen werden zu Blöcken (ELW 1 wird 3,9 m hoch, ELW 2 5,2 m), unter der Leiter der DLK klafft ein Loch. Front und Heck fehlen als Zeichnung.
- **Leistung:** Zeit je Bild auf Zoomstufe 20, gemessen ohne Grafikkarte und daher nur im Vergleich aussagekräftig:

| Fahrzeuge | heute | Prototyp |
|---|---|---|
| 30 | 61 ms | 61 ms |
| 100 | 98 ms | 75 ms |

- **Laden:** Alle 24 Körper waren in rund 0,6 Sekunden erzeugt.
- **Speicher (gerechnet):** knapp 100 MB Grafikspeicher für alle Typen in der Auflösung des Prototyps, rund 25 MB bei halber Auflösung.
- **Nicht geprüft:** echtes iPad, echte Grafikkarte, Antippen und Ziehen.

## Technische Umsetzung

- **Darstellung:** eigene MapLibre-Ebene (`type: 'custom'`, `renderingMode: '3d'`) in der vorhandenen 3D-Karte. Sie muss für Hauptkarte und Wiedergabe gemeinsam gelten und gehört daher zu `public/map_rendering.js`, gegebenenfalls mit eigener Datei für die Körper.
- **Körper:** im Browser aus `svg`, `VEHICLE_TOP_VIEWS` und `dimensions` erzeugen, nur für verwendete Typen und mit höchstens 512 Bildpunkten Texturbreite. Der weiße Rand der Vorlagen entfällt.
- **Höhe:** für die mitgelieferten Typen fest hinterlegen, Antennen nicht mitrechnen. Der Server und die Datenformate bleiben dadurch unverändert. Eine einstellbare Höhe bräuchte eine neue Formatversion von `vehicle-types.json` und ist nicht Teil des Versuchs.
- **Eigene Fahrzeugtypen:** Seitenwände aus der eigenen Grafik, einfaches Dach wie in `topViewMarkup()`.
- **Rückfall:** Kann ein Körper nicht erzeugt oder gezeichnet werden, bleibt der heutige Umriss.

### Zu lösende Punkte

1. **Verdeckung:** Gebäude verdecken 3D-Körper, heutige Zeichen bleiben immer sichtbar. Verdeckte Fahrzeuge müssen durchscheinen oder als Umriss erscheinen.
2. **Reihenfolge:** Zeichnungen liegen über der Karte und damit auch über den Körpern. Schlauchleitungen dürfen Fahrzeuge nicht durchstreichen.
3. **Antippen und Ziehen:** Die heutigen Zeichen bleiben als unsichtbare Greiffläche erhalten und müssen auch den höheren Fahrzeugkörper abdecken. Der Körper folgt beim Ziehen der Greiffläche.
4. **Ersatzkarte:** `attachFallbackMap()` tauscht den Kartenstil aus, dabei verschwinden eigene Ebenen (im Prototyp bestätigt). Nach jedem `style.load` neu einsetzen.
5. **Zustände:** Auswahl, verdeckte Zeichen (Übungsleitung und Teilnehmende), gesperrte Fahrzeuge und Beschriftung müssen erkennbar bleiben. Für Teilnehmende verdeckte Fahrzeuge dürfen nicht als Körper erscheinen.
6. **Wiedergabe:** damaliges Symbol und damalige Maße verwenden, nicht die heutigen.
7. **Bildexport:** Kartenbild und Zeichen werden getrennt aufgenommen. Körper dürfen weder fehlen noch zusammen mit dem Umriss doppelt erscheinen.

## Etappen

### Etappe 1: Begrenzter Versuch

- Nur HLF 20, DLK und RTW, abschaltbar, übrige Typen unverändert
- Verdeckung, Reihenfolge, Greiffläche, Zustände und Ersatzkarte gelöst
- Test an Notebook und iPad

**Entscheidung danach:** Nur weiterführen, wenn die Bedienung am iPad so zuverlässig ist wie heute, kein Fahrzeug unbemerkt hinter Gebäuden verschwindet und die Karte flüssig bleibt. Sonst bleibt es beim Umriss.

### Etappe 2: Alle Fahrzeugtypen

- Übrige Typen mit Maßen und eigene Fahrzeugtypen, bereinigte Vorlagen, Front und Heck
- Debriefing-Wiedergabe und Bildexport
- Hilfen, Handbuch, Funktionsbeschreibung und technische Dokumentation

## Prüfung

- Länge, Breite und Richtung wie beim Umriss (K-74 bis K-77), auch gedreht und geneigt
- Ziehen per Maus und Finger, Schlauchleitungen und Fahrzeugsperre in 3D
- Wechsel zur Ersatzkarte und zurück, Umschalten zwischen 2D und 3D
- Trainer-, Teilnehmer- und Observer-Ansicht sowie Präsentationsmodus
- `npm run test:karte`, danach manueller Test an Notebook und iPad

## Voraussetzung

Etappe B aus `docs/plan-fahrzeugumriss.md` (Drehgriff und Abstützbreite der Drehleiter) geht vor, weil sie für die Ausbildung mehr bringt.

## Nicht enthalten

Fertige 3D-Modelle mit Three.js (zusätzliche Bibliothek, Beschaffung, Lizenz und Pflege von 28 Modellen), Körper in 2D, Boote und Hubschrauber, aufgerichtete oder bewegliche Drehleiter, Schattenwurf.
