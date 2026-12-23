# To-do-Liste Weiterentwicklung

Stand: 23.12.2026. Reihenfolge = Priorität. Erledigte Punkte abhaken und mit Commit versehen.

## 0. Voraussetzung

- [x] Nachtest 2 bestanden: 14 von 14 Prüfungen, keine Befunde (Teststand laut Vorgabe `bd5ceb6` oder neuer)
- [x] Stand als stabile Version festgehalten: Release 0.5 (`v0.5`)

## 1. Karte und Platzierung (nächstes Thema)

**Anlass:** Springende Zeichen und ähnliche Positionsfehler sind in der Vergangenheit wiederholt aufgetreten. Deshalb kommt die technische Grundlage vor neuen Funktionen.

**Ziel:** Ein Zeichen steht in allen Fenstern, in 2D und 3D sowie nach Zoomen, Neuladen und Wiederverbinden an derselben Stelle.

### 1a. Stabilität

- [x] Umsetzungsplan ausarbeiten: `docs/plan-karte-platzierung.md`
- [x] Umsetzungsplan freigegeben (Etappe 1)
- [x] Etappe 1: Ziehen in 2D/3D, Platzieren auf der leeren Planfläche und Duplizieren korrigiert
- [x] Etappe 1 manuell nachgetestet: 8 von 9 Prüfungen bestanden, KP-09 (Taktik-Brett) durch Entfernen erledigt
- [x] Taktik-Brett entfernt; bei Kartenausfall bleiben Zeichen sichtbar
- [x] Entfernung des Taktik-Bretts manuell nachgetestet: keine Auffälligkeiten
- [x] Stand vor Etappe 2 festgehalten: Release 0.6 (`v0.6`)
- [x] Bekannte Fälle springender Zeichen sammeln und als automatische Browsertests nachstellen: `npm run test:karte`. Fenstergröße und gleichzeitiges Verschieben folgen mit Etappe 2 und 3
- [x] Kartenauswahl entschieden (23.12.2026): nur noch Straßenkarte mit Gebäuden und topografische Karte, beide kostenlos von basemap.de; kein Esri, vorerst kein Luftbild. Einzelheiten in `docs/plan-karte-platzierung.md`
- [ ] Neue Kartenauswahl umsetzen: basemap.de einbinden, Esri vollständig entfernen, alte Szenarien und Debriefings mit Luftbild auf die Straßenkarte umleiten
- [ ] 3D-Ansicht im gleichen Maßstab wie 2D starten (bisher doppelt so stark vergrößert)
- [ ] Nur noch echte Koordinaten (`lat`/`lng`) speichern und übertragen; Bildschirmpunkte (`x`/`y`) erst bei der Anzeige berechnen. Alte Szenarien und Debriefings müssen ladbar bleiben
- [ ] Einzelne Änderungen statt der kompletten Zeichenliste (`TOKENS_SYNC`) übertragen, damit sich gleichzeitige Änderungen nicht überschreiben; der Server führt den Stand
- [ ] Gemeinsame Darstellung von Zeichen und Zeichnungen für Hauptkarte, 3D und die Karten im Einsatzdialog
- [x] Eingebautes Szenario „Verkehrsunfall mit eingeklemmter Person“ (`getBuiltInPresets()`): Zeichen „Betriebsstoffe“ (`rod_vu_3`) lag rund 260 km neben dem Einsatzort

### 1b. Nutzen für die Ausbildung

- [ ] Schlauchleitungen mit Länge und Anzahl der Schläuche, dazu ein Messwerkzeug
- [ ] Maßstäblicher Fahrzeugumriss beim Heranzoomen (Länge und Breite je Fahrzeugtyp)
- [ ] Erkundungsradius je Element einstellbar (bisher fest 28 m Luftlinie)

### 1c. Bedienung

- [ ] Zeichnungen nachträglich bearbeiten (verschieben, Punkte, Radius)
- [ ] Rückgängig auch für Zeichen (setzen, verschieben, löschen)
- [ ] Ebenen ein- und ausblenden, Beschriftungen ohne Überdeckung

## 2. Schrittweise Modernisierung (Option B)

- [ ] Laufende Übungen dauerhaft speichern (z. B. SQLite), damit sie einen Server-Neustart überstehen
- [ ] `public/index.html` in Module aufteilen, TypeScript einführen
- [ ] Langfristig: MapLibre als einzige Kartenbibliothek für 2D und 3D

## 3. Weitere offene Punkte

- [ ] Verdeckte Zeichen serverseitig ausfiltern, damit sie Teilnehmende nicht erreichen (Stufe C, bekannte Befunde N-22/N-23 in `npm run test:rechte`)
- [ ] `Quick-Start.html` aktualisieren oder entfernen (veraltete Einzeldatei-Kopie)

## Bewusst nicht geplant

- Offline-Karten: Kartendaten kommen weiterhin von Onlinediensten.
- Kartendienste, die Kosten verursachen können (z. B. Esri): Die App soll kostenlos bleiben.
- Luftbild: vorerst nicht. Spätere Ergänzung über offene Daten der Bundesländer möglich, falls es in der Ausbildung fehlt.
