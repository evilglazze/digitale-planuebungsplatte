# Plan: Leiterpark der Drehleiter ausfahren

Stand: 24.12.2026. Status: für Version 0.13 vorgesehen, noch nicht umgesetzt.

## Ziel

Eine ausgewählte Drehleiter kann ihren Leiterpark auf der Karte ausfahren und in 45°-Schritten um den Drehkranz schwenken. So ist anschaulich zu sehen, was vom Aufstellort aus in Reichweite liegt.

## Bedienung

- Im Objekt-Inspektor steht unter „Platzbedarf der Drehleiter“ der Knopf „Leiterpark ausfahren“ bzw. „einfahren“, daneben zwei Knöpfe zum Schwenken um 45° nach links und rechts.
- Ausgefahren wird zunächst in Fahrtrichtung, so wie die Leiter auf dem Fahrzeug liegt. Es gibt acht Stellungen, immer bezogen auf das Fahrzeug.
- Gezeichnet wird die Nennausladung von 12 m, an der Spitze beschriftet mit „12 m Nennausladung“. Sie zählt ab der äußeren Kante der Abstützung. Ab Drehkranzmitte ist der Leiterpark damit bei der mitgelieferten DLK 14,75 m lang (halbe Breite 1,25 m + Abstützung 1,5 m + 12 m), in allen acht Stellungen gleich.
- Sichtbar nach derselben Logik wie der Platzbedarf: ab Zoomstufe 20, in 2D und 3D, bei Teilnehmenden, in Wiedergabe und Export. Darunter bleibt die Seitenansicht, die Stellung geht nicht verloren.
- Solange der Leiterpark ausgefahren ist, bleibt das Fahrzeug stehen, wie mit angeschlossenem Schlauch und auch für die Übungsleitung. Ein Versuch zeigt den Hinweis: „DLK“ hat den Leiterpark ausgefahren. Zuerst einfahren.
- Anders als beim Schlauch ist auch das Drehen des Fahrzeugs gesperrt, denn es ist abgestützt. Drehgriff und Drehregler sind so lange ausgeblendet bzw. abgeschaltet.
- Bedienen darf den Leiterpark, wer das Fahrzeug bewegen darf. Alle anderen sehen ihn.
- Verfügbar für Fahrzeugtypen mit eingetragener Abstützung, also dieselben wie beim Platzbedarf.

## Umsetzung

- Neues Feld `ladderAngle` am Zeichen: 0, 45, … 315 oder `null` für eingefahren. Der Server prüft es in `cleanLadderFields()`. Übertragung mit `broadcastTokenChange()`, keine neuen Pakettypen.
- Darstellung nur in `public/map_rendering.js`. Der ausgefahrene Leiterpark gehört **über** Fahrzeuge und Beschriftungen, die Flächen des Platzbedarfs liegen darunter. Er kann deshalb nicht einfach als weitere Fläche in `ladderShapes()` ergänzt werden, sondern braucht in 2D, 3D, Wiedergabe und Export eine eigene Ebene darüber. Ob er sichtbar ist, entscheidet dieselbe Stelle wie beim Platzbedarf.
- Sperre im Fenster und auf dem Server an denselben Stellen wie `isHoseLocked()`, für `lat`, `lng` und zusätzlich `rotation`. Maßgeblich ist der gespeicherte Stand, eine Änderung kann also nicht zugleich einfahren und verschieben.
- In der Draufsicht der DLK ist die Leiter fest eingezeichnet. Sie wird als eigener Bestandteil gekennzeichnet, damit sie beim Ausfahren vom Fahrzeug verschwindet. Bei Fahrzeugtypen ohne diese Draufsicht wird der Leiterpark über den Umriss gezeichnet.
- Der ausgefahrene Leiterpark fängt keine Klicks ab: Zeichen darunter bleiben bedienbar.
- Keine Bewegung als Animation. Übergänge an Zeichen führten in Safari zu stehenden Abbildern.
- Szenarien und Lagebild übernehmen die Stellung. Debriefing: Ausfahren, Schwenken und Einfahren stehen im Verlauf, Wiedergabe und HTML-Export zeigen die damalige Stellung.
- Hilfen, Handbuch und technische Dokumentation ergänzen.

## Prüfung

- Länge (14,75 m ab Drehkranzmitte, seitlich 12 m ab Abstützung; bei geänderter Breite oder Abstützung entsprechend) und alle acht Winkel auf der Karte nachmessen, auch bei gedrehtem Fahrzeug, in 3D und beim Teilnehmer.
- Leiterpark und Platzbedarf erscheinen und verschwinden in allen Ansichten gemeinsam.
- Ausgefahren lässt sich das Fahrzeug weder verschieben noch drehen (2D, 3D, Maus, Finger, direkt am Server), nach dem Einfahren wieder normal.
- Rechte: fremde Teilnehmende und Beobachtende können nichts verstellen, ungültige Winkel verwirft der Server.
- Szenario, Neuladen, Debriefing und HTML-Export.
- Zeichen unter dem Leiterpark bleiben mit Maus und Finger bedienbar.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Reichweite 23 m oder 12 m | 12 m Nennausladung. Bei der DLK 23/12 sind 23 m die Nennrettungshöhe, nicht die waagerechte Reichweite |
| Messpunkt | Äußerster Punkt der Abstützung ([Nennausladung, Wikipedia-Spiegel](https://de-academic.com/dic.nsf/dewiki/1008859)); an der DIN EN 14043 selbst nicht geprüft |
| Gleiche Länge in alle Richtungen | Vereinfacht: Länge aus der seitlichen Stellung übernommen. Nach vorn, hinten und schräg liegt die Spitze deshalb nicht genau 12 m vor der Fahrzeugkante |
| Fahrzeug ausgefahren | Weder verschieben noch drehen |

## Nicht enthalten

Aufrichtwinkel, Leiterlänge in Zwischenstufen, Rettungskorb mit Belastung, Benutzungsfeld, Prüfung auf Hindernisse, räumliche Darstellung der aufgerichteten Leiter in 3D (sie liegt dort wie der Platzbedarf flach auf der Karte).
