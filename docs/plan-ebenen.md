# Plan: Ebenen ein- und ausblenden

Stand: 26.12.2026. Status: Etappe A umgesetzt (`public/layers.js`, K-116 bis K-118), manuell getestet und bestätigt. Etappe B umgesetzt (`public/label_placement.js`, K-120 bis K-122), auf dem iPhone getestet und bestätigt. Zusätzlich zum Plan stehen Beschriftungen auch nach der Seite versetzt unter oder über dem Symbol; bei wenig Platz entfällt zuerst die Notiz. „gesetzt von …“ und sich überdeckende Leitungslängen treten ebenfalls zurück.

## Ziel

In einer großen Lage liegen Fahrzeuge, Schläuche, Gefahren und Beschriftungen dicht beieinander. Jedes Fenster soll vorübergehend ausblenden können, was gerade stört, ohne die Lage zu verändern.

## Etappe A: Ebenen

### Bedienung

- Neuer Knopf „Ebenen“ auf der Karte neben „2D/3D“. Er ist auch bei eingeklappten Seitenleisten, auf dem iPad und im Präsentationsmodus erreichbar. Er öffnet eine kleine Liste mit Häkchen:

| Ebene | Inhalt |
|---|---|
| Fahrzeuge | Alle Fahrzeuge, mit Platzbedarf und Leiterpark |
| Einheiten & Führung | Taktische Einheiten und Führungszeichen |
| Gefahren & Lage | Brand, Rauch, Personen und übrige Gefahrenzeichen |
| Wasser & Material | Hydranten, Verteiler und übriges Material |
| Schlauchleitungen | B- und C-Leitungen |
| Zeichnungen & Notizen | Pfeile, Bereiche, Freihand, Notizen |
| Beschriftungen | Namen und Notizen an Zeichen sowie die Längen an den Leitungen |

- Darunter „Alles einblenden“. Sobald etwas ausgeblendet ist, zeigt der Knopf die Anzahl in Orange, damit niemand vergisst, dass etwas fehlt.
- Gilt gleich in 2D und 3D. Planquadrate und Kartenhintergrund bleiben, wo sie sind.

### Regeln

- **Nur im eigenen Fenster:** Ausblenden wird nicht übertragen und nicht gespeichert. Nach dem Neuladen ist alles wieder sichtbar.
- **Nichts Unsichtbares bedienen:** Ausgeblendetes lässt sich nicht antippen, verschieben oder löschen. Eine Auswahl wird beim Ausblenden aufgehoben. Leitungen rasten nicht an ausgeblendeten Zeichen ein.
- **Nichts Neues übersehen:** Wer selbst ein Zeichen aufstellt oder zeichnet, blendet dessen Ebene damit wieder ein. Dasselbe gilt, wenn ein verdecktes Zeichen aufgedeckt wird und wenn „Rückgängig“ etwas Ausgeblendetes betrifft.
- **Die Übung läuft unverändert weiter:** Aufdeckung durch Annäherung, Sperren durch Leitungen und die Anzahl der Zeichen hängen nicht von der Anzeige ab.
- **„Platte leeren“** löscht weiterhin alles. Ist etwas ausgeblendet, weist die Rückfrage darauf hin.
- **Beobachtende:** Sie blenden für sich ein und aus, sonst bleibt ihr Fenster schreibgeschützt. Die Auswahl der beobachteten Person wird nicht übernommen.
- **Debriefing, Szenario und Exporte** enthalten immer alles.

### Umsetzung

- Zuordnung von Zeichen und Zeichnungen zu Ebenen an einer Stelle in `public/map_rendering.js`, Zustand nur im Fenster. Keine Änderung an Server, Paketen und Datenformaten.
- Anwendung beim Zeichnen von Zeichen, Zeichnungen und Platzbedarf (2D und 3D) sowie bei Treffern und beim Einrasten.
- Zeichen ohne bekannte Kategorie gehören zu „Wasser & Material“, damit nichts unausblendbar oder unauffindbar wird.
- Hilfen, Handbuch und technische Dokumentation ergänzen.

## Etappe B: Beschriftungen ohne Überdeckung

- Stehen Zeichen dicht beieinander, weicht eine Beschriftung aus: unter dem Symbol, sonst darüber, rechts oder links. Bleibt kein Platz, tritt sie zurück und erscheint beim Heranzoomen oder Antippen des Zeichens wieder.
- Vorrang haben das ausgewählte Zeichen, dann Fahrzeuge, Führung, Gefahren, Wasser und Material.
- Berechnet wird nach dem Zoomen und nach Änderungen, nicht während des Ziehens. So bleiben die Beschriftungen ruhig, und das Ziehen auf dem iPad wird nicht gestört.
- Nur auf der Hauptkarte in 2D. In 3D, in der Wiedergabe und in Exporten bleiben die Beschriftungen unter dem Symbol.

## Prüfung

- Jede Ebene einzeln in 2D und 3D, bei Übungsleitung, Teilnehmenden, Beobachtenden und im Präsentationsmodus, auch unter 1024 px Breite.
- Andere Fenster, Szenario, Debriefing und Exporte bleiben unverändert.
- Ausgeblendetes ist mit Maus und Finger nicht zu treffen, Darunterliegendes schon.
- Aufstellen, Aufdecken und Rückgängig blenden die Ebene wieder ein.
- Etappe B: 40 Zeichen auf engem Raum, keine zwei sichtbaren Beschriftungen überdecken sich, Dauer der Berechnung messen, kein Springen beim Ziehen.
- Von Hand mit Notebook und iPad.

## Reihenfolge

Erst A, dann B, jeweils mit eigenem Test. A bringt den größeren Nutzen: „Beschriftungen aus“ hilft sofort. Ob B danach noch nötig ist, zeigt der Test.

## Nicht enthalten

Eigene Ebenen anlegen, Zeichen einzeln ausblenden, Ebenen für andere Fenster vorgeben, Auswahl speichern.
