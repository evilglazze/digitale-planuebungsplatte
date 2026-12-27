# Plan: Oberfläche auf dem Tablet im Querformat

Stand: 27.12.2026. Status: freigegeben und umgesetzt (K-129 bis K-131), auf dem iPad angesehen und bestätigt. Gehört zu `docs/todo.md` (Bedienoberfläche auf allen Geräten).

## Ausgangslage

Geprüft an Bildern vom iPad Pro 11 Zoll quer und nachgemessen bei 1194 × 749 Punkten. Freie Karte, Anteil am Fenster:

| Ansicht | heute | Entwurf |
| --- | --- | --- |
| Übungsleitung, beide Leisten offen | 26 % | 79 % (Zeichenauswahl offen 58 %) |
| Einheitsführer, rechte Leiste offen | 43 % | 79 % (Lage offen 55 %) |

Der Kopfbereich braucht bis zu drei Reihen, Einsatzkasten und Werkzeugleiste liegen dauerhaft auf der Karte. Das Eingabefeld „Alarmierungszeit“ ragt in Safari rechts aus seinem Kasten.

## Entwurf

Zwischenweg: Aufbau wie auf dem Smartphone quer, aber mit mehr Knöpfen und Seitenleisten statt ganzer Seiten.

- Eine Kopfzeile: Rolle, Einsatzzeit, Einsatz (antippen klappt die Daten auf), Wind und Wetter.
- Knopfleiste rechts am Daumen. Übungsleitung: Neuer Einsatz, Zeichen, Zeichnen, Lage, Teilnehmer, Wetter, Sicht, Mehr. Teilnehmende: Melden, Auftrag, Status, Nachalarm, Zeichen, Zeichnen, Lage, Mehr, je nach Rolle.
- „Zeichen“ öffnet links, „Lage“ rechts, jeweils über der Karte. Erneutes Antippen schließt. Zeichen lassen sich weiter auf die Karte ziehen.
- Zeichenwerkzeuge erscheinen erst über „Zeichnen“.
- Alarmierte Kräfte und laufender Auftrag stehen unten auf der Karte.
- Ergänzt bei der Umsetzung: „Fixieren“ in der Leiste, Rückgängig als Knopf unten rechts auf der Karte, die Zeichenauswahl bleibt beim Aufstellen offen, „Mehr“ ist zweispaltig.
- Unter „Mehr“ kommen für die Übungsleitung dazu: Ortssuche, Teilnehmer beobachten, Kartenausschnitt übertragen, Lagebild, Präsentation. Auf dem Tablet darf keine Funktion fehlen.

Gilt für Touchgeräte quer von 1024 bis 1399 Punkten Breite (alle iPads). Notebook, Beamer und Tablet hochkant bleiben unverändert. Technisch eine Erweiterung von `public/phone_view.js`, ohne Änderungen an Server, Rechten oder Datenformaten.

- Nachtrag nach dem Test auf dem iPad („Sieht gut aus“): Punkt am Knopf „Lage“ für neue Protokolleinträge anderer, auch auf dem Smartphone (K-132). Am Desktop ist das Protokoll zu sehen, dort nicht nötig.

## Prüfung

- Browserprüfungen für Übungsleitung, alle Führungsfunktionen und Beobachtende bei 1024, 1194 und 1366 Punkten, mit Ziehen, Zeichnen, Drehen des Geräts und Bildschirmtastatur.
- Test auf dem iPad, danach Hilfen, Handbuch, Demo-Website und Release 0.16.
