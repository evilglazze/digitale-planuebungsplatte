# Plan: Alarmstichworte konfigurierbar (Release 0.17)

Stand: 27.12.2026. Status: Vorschlag, noch nicht freigegeben.

## Anlass

Die Alarmstichworte unterscheiden sich je nach Bundesland. Ein Wohnungsbrand mit Menschenleben in Gefahr heißt in Hessen F2Y, ein B3 gibt es dort nicht. Die Anwendung kennt bisher nur eine feste Liste: B1–B4, H1–H4, G1–G4, W1–W4, S1–S4, U1–U3, D1–D4.

## Ist-Zustand

- Die Liste steht dreimal fest in `public/index.html`: Einsatzdialog, Lagemeldung der Teilnehmenden, Lagemeldung erfassen (Übungsleitung).
- Dasselbe Muster (`B[1-4]|H[1-4]|…`) erkennt an neun Stellen das Stichwort am Anfang des Textes, zum Beispiel beim Laden eines Szenarios. Ein F2Y würde nirgends erkannt.
- „Höhere Alarmstufe“ wird aus Buchstabe und Ziffer berechnet. F2 → F2Y → F3 lässt sich so nicht vergleichen.
- Die fünf Schnellwahl-Knöpfe sind fest. „ABC 2“ passt zu keiner Stufe der Liste, die Stufe muss danach von Hand gewählt werden.
- Server und Debriefing speichern das Stichwort als Text und sind von der Liste unabhängig.

## Ziel

Die Übungsleitung legt einmal fest, welche Stichworte gelten. Danach verwenden alle Dialoge und Geräte diese Liste.

## Bedienung

**Mehr → Verwaltung → Alarmstichworte**, neben Einheiten, Fahrzeugtypen und Zeichen:

- **Vorlage laden:** Rheinland-Pfalz (heutige Liste), Hessen, Bayern oder leer beginnen. Vor dem Ersetzen wird gefragt.
- **Gruppen**, zum Beispiel „F – Brand“, mit ihren Stichworten von niedrig nach hoch. Ergänzen, ändern, löschen, umsortieren.
- **Stichwort:** Kürzel (`F2Y`, `B 3 PERSON`, `H KLEMM 1 Y`) und kurze Bedeutung („Wohngebäude, Menschenleben in Gefahr“).
- **Schnellwahl:** Knöpfe im Einsatzdialog mit Stichwort, Text und Lagesymbol, ebenfalls änderbar.

Im Einsatzdialog und in den Lagemeldungen steht die Bedeutung in der Auswahl neben dem Kürzel. Die Reihenfolge in der Gruppe bestimmt, was als Erhöhung gilt. In eine andere Gruppe darf wie bisher immer gewechselt werden.

## Vorlagen

| Vorlage | Grundlage | Umfang |
|---|---|---|
| Rheinland-Pfalz | bisherige Liste der Anwendung | unverändert; eine amtliche Landesliste war öffentlich nicht zu finden, Bedeutungen bitte fachlich prüfen |
| Hessen | Gemeinsamer Runderlass Einsatzstichworte vom August 2024, gültig ab 01.10.2024 | Brand- und Hilfeleistungsstichworte, ohne Rettungsdienst |
| Bayern | Alarmierungsbekanntmachung, Anlage 1 (BayMBl. 2020 Nr. 461) | Brand, THL, ABC, ohne Rettungsdienst |

Hessen erlaubt örtliche Untergliederungen (F2 W, F2.1). Auch deshalb bleiben Vorlagen änderbar. Übernommen werden nur Kürzel und kurze eigene Bedeutungen, die Quelle steht in Hilfe und Handbuch. Fahrzeugvorschläge je Stichwort gehören nicht dazu.

## Technik

- Neue Datei `data/alarm-keywords.json` (`formatVersion 1`): Gruppen mit Stichworten sowie Schnellwahl. Fehlt sie, gilt die heutige Liste; bestehende Installationen ändern sich also nicht.
- Neue Route `/api/alarm-keywords`: Lesen für alle, Schreiben nur mit Übungsleitungs-Token, geprüft (Länge, Anzahl, doppelte Kürzel) und atomar gespeichert.
- Neues Modul `public/alarm_keywords.js` als einzige Stelle für Auswahl, Erkennen und Vergleichen. Es ersetzt die drei Listen und alle neun Muster. Bei mehreren Treffern gilt das längste Kürzel, F2Y also vor F2.
- **Kein neuer WebSocket-Pakettyp:** Die Fenster lesen die Liste beim Start und beim Öffnen der betroffenen Dialoge.
- **Alte Szenarien und Debriefings** bleiben unverändert. Steht dort ein Stichwort, das die aktuelle Liste nicht kennt, zeigt die Auswahl „B3 (nicht in der Liste)“ und behält es bei, bis jemand ein anderes wählt.
- Die Liste gilt für den ganzen Server, nicht je Übung.
- Einweisung und Demo-Website nutzen immer die mitgelieferte Liste, damit ihre Aufgaben („Wählen Sie B3“) stimmen.

## Etappen

- **A – Grundlage:** Datei, Route, Modul, alle Dialoge umgestellt. Sichtbar ändert sich noch nichts, außer dass „ABC 2“ in der Schnellwahl zu „G2“ wird.
- **B – Verwaltung und Vorlagen:** Dialog, drei Vorlagen, Schnellwahl.
- **C – Abschluss:** Hilfen, Handbuch, technische Dokumentation, Demo, Release 0.17.

A und B gehören zusammen in ein Release.

## Prüfung

- Rechte: Teilnehmende und Beobachtende können lesen, aber nicht schreiben; ungültige Listen werden abgelehnt.
- Browser: Hessen laden, mit F2Y alarmieren, auf F3Y erhöhen, Rückschritt auf F2 wird abgelehnt, Neuladen behält alles, Debriefing zeigt F2Y und die Erhöhung.
- Altes Szenario mit H3 unter hessischer Liste laden und alarmieren.
- Ohne die neue Datei verhält sich alles wie in 0.16.

## Offene Entscheidungen

1. Eine Liste je Server (Vorschlag) oder mehrere Listen, aus denen man je Einsatz wählt?
2. Genügen Rheinland-Pfalz, Hessen und Bayern als Vorlagen für 0.17?
