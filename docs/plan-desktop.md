# Plan: Große Ansicht (Notebook, Monitor, Beamer)

Stand: umgesetzt, Test im Übungsbetrieb offen.

## Ausgangslage

Gemessen an der bisherigen Oberfläche bei 1366 × 768 Punkten:

- Die Karte bekam 70 % des Fensters, mit Lage und Zeichenauswahl 49 %.
- 60 von 71 Texten waren kleiner als 12 Punkte, 40 von 58 Bedienelementen niedriger als 32 Punkte.
- Zwei Kopfzeilen und die Einsatzleiste nannten Einsatz, Zeit und Knöpfe an drei Stellen.
- In der Präsentation blieben Kopfzeile und verdeckte Zeichen stehen.

## Lösung

Die Anordnung von Tablet und Smartphone gilt auch am großen Bildschirm, mit festen Seiten statt Leisten über der Karte. Funktionen und Rechte bleiben unverändert.

| Bereich | Inhalt |
|---|---|
| Kopfzeile | Rolle, Einsatzzeit, Einsatz in Rot, Wind und Wetter |
| Leiste rechts | Häufige Knöpfe der Rolle, zuletzt „Mehr“ |
| Links | Zeichenauswahl, darunter „Karte und Startpunkt“ eingeklappt |
| Rechts | Reiter „Lage“, „Kräfte“, „Einsatz“; Eigenschaften beim Anklicken eines Zeichens |
| Auf der Karte | Alarmierte Fahrzeuge, laufender Nachalarm, offener Auftrag, 2D/3D, Ebenen, Zoom, Werkzeuge |
| Präsentation | Stichwort, Adresse, Zeit und Karte, ohne verdeckte Zeichen |

- Petrol bedeutet ausgewählt, Rot nur noch Einsatz und Gefahr.
- Texte haben mindestens 12 Punkte, auf Bildschirmen ab 1700 Punkten Breite wird alles etwas größer.
- Von 768 bis 1023 Punkten Breite (Tablet hochkant, schmales Fenster) gilt weiter die bisherige Kopfleiste.
- Der Countdown eines laufenden Nachalarms erscheint auch auf Smartphone und Tablet.

## Prüfung

K-82 bis K-85, K-88, K-133 bis K-139 in `tests/kartenplatzierung.js`.
