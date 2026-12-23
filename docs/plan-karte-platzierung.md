# Umsetzungsplan Karte und Platzierung – Teil 1a „Stabilität“

Stand: 23.12.2026 · Status: **Etappe 1 umgesetzt und getestet; Taktik-Brett entfernt; neue Kartenauswahl entschieden, noch nicht umgesetzt; Etappen 2 bis 4 noch nicht begonnen** · Gehört zu `docs/todo.md`, Abschnitt 1a

**Ziel:** Ein Zeichen steht in allen Fenstern, in 2D und 3D sowie nach Zoomen, Neuladen und Wiederverbinden an derselben Stelle.

## Nachgestellte Ursachen

Alle vier Fälle wurden mit Stand `bd5ceb6` im Browser nachgestellt (Übungsleitung und ein Teilnehmer).

| Nr. | Auslöser | Folge | Ursache |
|---|---|---|---|
| V1 | Beim Ziehen in 2D trifft ein Paket mit der Zeichenliste ein | Zeichen bleibt mitten in der Bewegung stehen. Danach ignoriert das Fenster Verschiebungen dieses Zeichens durch andere | `renderAllTokens()` baut alle Elemente neu auf und entfernt das gezogene; `activeDraggingUid` bleibt gesetzt |
| V2 | Verschieben in 3D, nachdem irgendein Paket mit der Zeichenliste eingetroffen ist | Zeichen springt in allen Fenstern an die alte Position zurück | Der 3D-Marker hält das alte Zeichenobjekt fest. `dragend` ändert nur dieses, verteilt danach aber die Liste mit der alten Position |
| V3 | Zwei Personen ändern im selben Moment etwas | Eine Verschiebung geht verloren, die Fenster zeigen dauerhaft Unterschiedliches | Für fast jede Änderung wird die komplette Zeichenliste verteilt (`TOKENS_SYNC`) |
| V4 | Karte verschoben, dann auf „leere Planfläche“ gewechselt (auch automatisch bei Kartenausfall) | Neue Zeichen erscheinen um genau diese Verschiebung neben dem Klick | Zwei verschiedene Bildschirm-Bezugspunkte (Container und Kartenebene) |

Nur aus dem Code abgeleitet, noch nicht nachgestellt: Lehnt der Server eine Verschiebung ab, bleibt das Zeichen im eigenen Fenster trotzdem an der neuen Stelle, weil keine Korrektur zurückkommt.

## Etappen

Jede Etappe wird einzeln getestet, committet und kann für sich genutzt werden.

### Etappe 1 – Springende Zeichen beheben (V1, V2, V4) – umgesetzt

- Ziehen in 2D und 3D arbeitet mit der Zeichen-ID statt mit einem festgehaltenen Objekt
- Während des Ziehens bleibt das gezogene Element erhalten; Abbruch räumt `activeDraggingUid` sicher auf
- Einheitlicher Bezugspunkt beim Platzieren
- Szenario „Verkehrsunfall mit eingeklemmter Person“: Position von „Betriebsstoffe“ berichtigen
- Neuer Browsertest für alle Fälle; Playwright bleibt außerhalb der `package.json`

Keine Änderung an Datenformat oder Paketen. Risiko: gering.

Beim Umsetzen zusätzlich gefunden und behoben:

- Leichtes Zittern beim Anklicken verschob das Zeichen in den anderen Fenstern um wenige Pixel
- „Duplizieren“ setzte die Kopie nach dem Verschieben der Karte weit neben das Original
- Verschieben oder Zoomen der Karte während des Ziehens versetzte das Zeichen
- 3D: Verschiebungen durch andere waren erst nach der nächsten Neuzeichnung sichtbar
- 3D: Aufdeckung durch Annäherung kam bei Teilnehmenden nicht an

### Taktik-Brett entfernt (Entscheidung vom 22.12.2026)

Im manuellen Test (KP-09) zeigte sich, dass der Hintergrund des Taktik-Bretts alle Zeichen verdeckte, bereits seit Release 0.4. Ohne Internet war die Oberfläche ohnehin nicht nutzbar, und bei Kartenausfall schaltete die App selbst auf das Brett um. Deshalb ist es entfallen:

- Bei Kartenausfall bleibt die gewählte Ebene aktiv, es erscheint ein Hinweis
- Alte Szenarien: Elemente ohne Koordinaten werden beim Laden mit gleicher Anordnung um den Einsatzort gelegt
- Alte Debriefings: Wiedergabe weiterhin ohne Kartenhintergrund

### Kartenauswahl auf zwei Karten reduziert (Entscheidung vom 23.12.2026, noch nicht umgesetzt)

Die App soll kostenlos bleiben. Dienste, die Kosten verursachen können (Esri), scheiden deshalb aus. Das Luftbild entfällt vorerst: Es wirkt unruhig, und einen belegten kostenlosen Dienst für ganz Deutschland gibt es nicht.

| Bisher | Künftig |
|---|---|
| Gebäudekarte (OpenFreeMap) und Straßenkarte (Esri) | **Straßenkarte mit Gebäuden** und Hausnummern: basemap.de Farbe (`bm_web_col.json`), in 2D und 3D |
| Topografisch / Gelände (Esri) | **Topografische Karte** mit Höhenlinien und Schattierung: basemap.de Relief (`bm_web_top.json`), zunächst in 2D |
| Luftbild + Straßennamen (Esri) | entfällt, spätere Ergänzung möglich |

Die Kartenstile liegen unter `https://sgx.geodatenzentrum.de/gdz_basemapde_vektor/styles/`. Lizenz: CC BY 4.0, Quellenangabe „© GeoBasis-DE / BKG (Jahr des letzten Datenbezugs) CC BY 4.0“ ([Nutzungsbedingungen](https://sgx.geodatenzentrum.de/public/gdz/lizenz/deu/nutzungsbedingungen_basemapde.pdf)); kein Schlüssel nötig.

Bei der Umsetzung zu beachten:

- OpenFreeMap bleibt Ersatz bei Ausfall und außerhalb Deutschlands (dort ohne Hausnummern)
- Alte Szenarien und Debriefings bleiben ladbar: `osm` und `satellite` werden durch die Straßenkarte ersetzt; das mitgelieferte Szenario „Flächenbrand am Ortsrand“ erhält die topografische Karte
- Esri auch aus Einsatzdialog, Debriefing (Wiedergabe, Kartenbilder, HTML-Export) und den Server-Routen `/api/map-export` und `/api/map-tile/` entfernen
- 3D-Zoom berichtigen: MapLibre zählt eine Stufe niedriger als Leaflet, 3D startet deshalb bisher doppelt so stark vergrößert wie 2D
- Hilfen, Handbuch und technische Dokumentation nachziehen

Vorgeschlagen, noch nicht entschieden: Umsetzung vor Etappe 2, Entfall des Feldes für den MapTiler-Schlüssel sowie Etappe 4 gleich mit MapLibre als einziger Kartenbibliothek.

### Etappe 2 – Nur Änderungen übertragen (V3)

- `TOKENS_SYNC` erhält zusätzliche Felder für geänderte und gelöschte Zeichen; kein neuer Pakettyp
- Der Server wendet jede Änderung einzeln auf seinen Stand an und verteilt das Ergebnis
- Abgelehnte Änderungen: Absender erhält die gültige Position zurück
- Die komplette Liste bleibt nur für `FULL_SYNC` (Beitritt, Alarm, Neuladen)
- Einsatzprotokoll und Debriefing-Aufzeichnung (`queueTokenEdit()`) anpassen; `test:sync` und `test:rechte` erweitern

Risiko: mittel, betrifft alle Rollen und das Debriefing.

### Etappe 3 – Nur noch echte Koordinaten

- `lat`/`lng` als einzige gespeicherte Position; Bildschirmpunkte nur noch für die Anzeige
- Alte Szenarien und Debriefings werden beim Laden umgerechnet und bleiben nutzbar; Formatversionen anheben

Risiko: mittel, wegen der Altdaten. Vorher `data/` sichern.

### Etappe 4 – Gemeinsame Darstellung

- Eine Stelle im Code zeichnet Zeichen und Zeichnungen für Hauptkarte, 3D und Einsatzdialog

Risiko: mittel, viel sichtbare Oberfläche. Danach folgt Abschnitt 1b (Schlauchlängen, maßstäbliche Fahrzeuge).

## Abnahme

- Automatisch: Browsertest V1–V4, `test:sync`, `test:rechte` ohne neue Befunde
- Manuell: nach Etappe 1 und nach Etappe 3 je eine kurze Testdatei; nach Etappe 2 zusätzlich ein Test mit mehreren Geräten gleichzeitig
