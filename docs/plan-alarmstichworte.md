# Plan: Alarmstichworte konfigurierbar (Release 0.17)

Stand: 27.12.2026. Status: umgesetzt, Test auf den Geräten steht aus.

## Anlass

Die Alarmstichworte unterscheiden sich je nach Bundesland. Ein Wohnungsbrand mit Menschenleben in Gefahr heißt in Hessen F2Y, ein B3 gibt es dort nicht. Die Anwendung kennt bisher nur eine feste Liste: B1–B4, H1–H4, G1–G4, W1–W4, S1–S4, U1–U3, D1–D4.

## Ist-Zustand

- Die Liste steht dreimal fest in `public/index.html`: Einsatzdialog, Lagemeldung der Teilnehmenden, Lagemeldung erfassen (Übungsleitung).
- Dasselbe Muster (`B[1-4]|H[1-4]|…`) erkennt an elf Stellen das Stichwort am Anfang des Textes, zum Beispiel beim Laden eines Szenarios. Ein F2Y würde nirgends erkannt.
- „Höhere Alarmstufe“ wird aus Buchstabe und Ziffer berechnet. F2 → F2Y → F3 lässt sich so nicht vergleichen.
- Die fünf Schnellwahl-Knöpfe sind fest. „ABC 2“ passt zu keiner Stufe der Liste, die Stufe muss danach von Hand gewählt werden.
- Server und Debriefing speichern das Stichwort als Text und sind von der Liste unabhängig.

## Ziel

Die Übungsleitung legt einmal fest, welche Stichworte gelten. Danach verwenden alle Dialoge und Geräte diese Liste.

## Bedienung

**Mehr → Verwaltung → Alarmstichworte**, zweispaltig wie „Einheiten & Führung“:

- **Links die Kategorien** (B, F, H …) mit Kürzel und Bezeichnung. Antippen zeigt rechts ihre Stufen.
- **Rechts die Stufen** der gewählten Kategorie mit Kürzel und freiwilligem Vorschlag für das Alarmstichwort. Oben die niedrigste, unten die höchste; sortiert wird durch Ziehen am Griff (Maus, Finger, Pfeiltasten).
- **Darunter die Schnellwahl** für den Einsatzdialog: Stufe, Alarmstichwort, Gefahrensymbol.
- **Mitgelieferte Liste wiederherstellen** nach Rückfrage. Doppelte Kürzel werden im Formular gemeldet.

Im Einsatzdialog steht die Alarmstufe über dem Alarmstichwort. Wer eine Stufe wählt, bekommt ihren Vorschlag ins Feld darunter; eigener Text wird nicht überschrieben. Bei einer Erhöhung wechselt ein unveränderter Vorschlag mit („B2 – Zimmerbrand“ wird „B3 – Wohnhausbrand“). In allen Auswahllisten steht der Vorschlag neben dem Kürzel. Die Reihenfolge in der Kategorie bestimmt, was als Erhöhung gilt. In eine andere Kategorie darf wie bisher immer gewechselt werden.

## Bewusst nicht dabei

- **Vorlagen je Bundesland:** Sie müssten recherchiert, fachlich geprüft und bei jeder Änderung eines Landes nachgezogen werden. Wer die Anwendung einsetzt, kennt die eigene Liste.
- **Liste als Skript in `public/`** (etwa `stichworte.js`): Ein Update würde sie überschreiben, und ein Tippfehler könnte die Anwendung lahmlegen. Deshalb liegt sie als Datei in `data/`, wie Einheiten und Fahrzeugtypen.
- Mehrere Listen zur Auswahl je Einsatz und Fahrzeugvorschläge je Stichwort.

## Technik

- Neue Datei `data/alarm-keywords.json` (`formatVersion 1`): Kategorien mit Stufen sowie Schnellwahl. Fehlt sie, gilt die heutige Liste; bestehende Installationen ändern sich also nicht.
- Neue Route `/api/alarm-keywords`: Lesen für alle, Schreiben nur mit Übungsleitungs-Token, geprüft (Länge, Anzahl, doppelte Kürzel) und atomar gespeichert.
- Neues Modul `public/alarm_keywords.js` als einzige Stelle für Auswahl, Erkennen und Vergleichen. Es ersetzt die drei Listen und alle elf Muster. Bei mehreren Treffern gilt das längste Kürzel, F2Y also vor F2.
- **Kein neuer WebSocket-Pakettyp:** Die Fenster lesen die Liste beim Start und beim Öffnen der betroffenen Dialoge.
- **Alte Szenarien und Debriefings** bleiben unverändert. Steht dort ein Stichwort, das die aktuelle Liste nicht kennt, zeigt die Auswahl „B3 (nicht in der Liste)“ und behält es bei, bis jemand ein anderes wählt.
- Die Liste gilt für den ganzen Server, nicht je Übung.
- Eine Kategorie lässt sich umsortieren, eine umbenannte Stufe nimmt ihre Schnellwahl mit, eine gelöschte entfernt sie.
- Einweisung und Demo-Website nutzen immer die mitgelieferte Liste, damit ihre Aufgaben („Wählen Sie B3“) stimmen.

## Prüfung

Automatisch: U-14, U-15 (Rechte), K-140 bis K-142 (Browser).

- Rechte: Teilnehmende und Beobachtende können lesen, aber nicht schreiben; ungültige Listen werden abgelehnt.
- Browser: hessische Stichworte eintragen, mit F2Y alarmieren, auf F3Y erhöhen, Rückschritt auf F2 wird abgelehnt, Neuladen behält alles, Debriefing zeigt F2Y und die Erhöhung.
- Altes Szenario mit H3 unter hessischer Liste laden und alarmieren.
- Ohne die neue Datei verhält sich alles wie in 0.16.
