# Plan: Unbesetzte Führungsfunktionen vertritt die Übungsleitung

Stand: 28.12.2026, Etappen A bis C umgesetzt (für Version 0.17).

## Anlass

Kleine Übungen bestehen oft nur aus Übungsleitung (ÜL) und ein oder zwei Teilnehmenden. Fahrzeuge ohne Teilnehmende bewegt die ÜL, kann für sie aber keinen Status setzen. Aufträge erteilen und Rückmeldungen empfangen kann sie gar nicht.

## Grundsatz

**Jede Führungsfunktion ist immer vertreten: durch einen Teilnehmenden oder, wenn sie unbesetzt ist, durch die Übungsleitung.** Heute hat eine unbesetzte Funktion niemanden, und die Kette reißt an dieser Stelle.

## Befunde (am Server nachgestellt, Stand f3bb362)

| Nr. | Lage | Heute |
|---|---|---|
| 1 | ÜL will Status eines unbesetzten Fahrzeugs setzen | Kein Weg in der Oberfläche. Der Server verteilt so einen Status, merkt ihn sich aber nicht; mit dem nächsten Status eines Teilnehmenden ist er wieder weg |
| 2 | Nur ÜL und Einheits- oder Fahrzeugführer | Auftrag der ÜL abgelehnt, „Meldung abgeben“ gesperrt. Es bleibt nur die Lagemeldung an die Leitstelle |
| 3 | Einsatzleiter und Fahrzeugführer, Einheitsführer fehlt | Der Fahrzeugführer kann weder melden noch eine Lagemeldung abgeben noch Aufträge bekommen |
| 4 | Einsatzleiter und Fahrzeugführer eines Fahrzeugs ohne Einheit | Wie 3, aber dauerhaft, weil es keinen Einheitsführer geben kann |
| 5 | Einsatzleiter, daneben unbesetzte Einheit | Der Einsatzleiter kann dieser Einheit keinen Auftrag geben, obwohl die ÜL sie steuert |
| 6 | Funktion wechselt bei offenem Auftrag | Der alte Inhaber darf nicht mehr quittieren, der neue auch nicht. Der Auftrag bleibt für immer offen, und der alte Inhaber bekommt auch in neuer Funktion keinen Auftrag mehr |
| 7 | Einsatzleiter verliert die Verbindung | Er zählt weiter als besetzt: Der Einheitsführer darf weder Lagemeldung noch Nachalarm, seine Meldungen gehen ins Leere |
| 8 | Wer nachalarmiert hat, lädt neu oder ist weg | Die Kräfte treffen nie ein, weil die 60 Sekunden nur in seinem Fenster laufen. Gilt laut Code auch für die ÜL |
| 9 | Auftrag an eine nicht alarmierte Einheit | Wird angenommen, der Empfänger hat aber keine Fahrzeuge im Einsatz |

## Zielbild

### Wer führt wen

| Funktion | Vorgesetzter für Meldungen und Aufträge |
|---|---|
| Fahrzeugführer | Einheitsführer; fehlt er oder hat das Fahrzeug keine Einheit: Einsatzleiter; fehlt auch er: ÜL |
| Einheitsführer | Einsatzleiter; fehlt er: ÜL |
| Einsatzleiter | Keiner, er spricht wie bisher mit der Leitstelle (ÜL) |

- **Aufträge der ÜL** gehen an alle, deren Vorgesetzter unbesetzt ist. An einem besetzten Vorgesetzten vorbei geht es nicht, sonst übt niemand die Befehlskette.
- **Aufträge des Einsatzleiters** gehen an besetzte Einheitsführer, an Fahrzeugführer ohne Einheitsführer und an unbesetzte Einheiten oder Einzelfahrzeuge. Letztere nimmt die ÜL entgegen, setzt sie um und meldet sie erledigt.
- Empfänger müssen im Einsatz sein.
- Lagemeldung und Nachalarm ohne Einsatzleiter bleiben unverändert.

### Oberfläche der ÜL

- **Status:** Im Bereich „Kräfte“ steht an jedem Fahrzeug, wer es führt. Fahrzeuge ohne Teilnehmende lassen sich antippen, dann öffnet sich der vorhandene Statusdialog samt Stärke bei Status 3. Zusätzlich „für alle unbesetzten Fahrzeuge der Einheit“, damit ein nachalarmierter Zug mit einem Schritt auf Status 3 oder 4 geht.
- **Auftrag erteilen:** Eigener Knopf neben „Meldung der Leitstelle“, auf Tablet und Notebook auch in der Knopfleiste, auf dem Smartphone unter „Mehr“. Es ist derselbe Dialog wie beim Einsatzleiter.
- **Rückmeldungen:** Kein Fenster, das die ÜL unterbricht, sondern eine Liste „Offen“ über dem Einsatzprotokoll: Erledigtmeldungen bestätigen, Aufträge an vertretene Einheiten annehmen und erledigt melden. Der pulsierende Punkt an „Lage“ weist darauf hin.
- **Absender:** Beim Teilnehmenden steht „Einsatzleitung (Übungsleitung)“, im Protokoll und Debriefing ebenso.

## Umsetzung

### Etappe A: Status durch die ÜL (Befund 1)

- Server: Status der ÜL genauso prüfen, merken und protokollieren wie den der Teilnehmenden. Besetzte Fahrzeuge verbundener Teilnehmender lehnt er ab.
- Fenster: Führung je Fahrzeug anzeigen, Statusdialog für die ÜL öffnen, Sammelstatus je Einheit.

### Etappe B: Aufträge und Meldungen (Befunde 2 bis 5 und 9)

- Server: `directSuperior()` und `directSubordinates()` nach der Tabelle oben. Die ÜL erhält einen festen Absender, damit offene Aufträge ihr Neuladen überstehen (`JOIN_ACK.communicationMessages`). Offene Aufträge zählen je Funktion, nicht je Person, weil die ÜL mehrere Einheiten zugleich vertritt.
- Fenster: Dieselben Regeln in `organization.js` und `communication.js`, Knopf und Liste „Offen“ für die ÜL.
- Keine neuen Pakettypen: `ASSIGNMENT_*` und `COMMUNICATION_REPORT_CREATED` genügen.

### Etappe C: Wechsel und Ausfall (Befunde 6 bis 8)

- Offene Aufträge gehören zur Funktion: Der Nachfolger übernimmt sie, ohne Nachfolger die ÜL. Diese kann sie auch abschließen.
- Getrennte Teilnehmende sind in der Teilnehmerliste gekennzeichnet. „Vertreten“ hebt die Zuordnung auf und überträgt alles der ÜL. Kein Automatismus, weil ein gesperrtes iPad sonst nach Sekunden seine Rolle verlöre.
- Der Server zählt die 60 Sekunden des Nachalarms und lässt die Kräfte eintreffen, auch nach Neuladen, Ausfall oder Neustart. Mehrere Nachalarme laufen getrennt. Das Eintreffen erscheint als eigener Eintrag im Debriefing.

## Prüfung

- `tests/rechtepruefung.js`: jede Zeile der Befundtabelle, dazu Gegenproben (ÜL kann keinen besetzten Vorgesetzten umgehen, Teilnehmende können sich nicht als ÜL ausgeben).
- `tests/synchronisation.js`: Neuladen der ÜL mit offenem Auftrag, Rollenwechsel, Nachalarm ohne Anforderer, Neustart des Servers.
- `tests/kartenplatzierung.js`: Übung nur mit ÜL und einem Fahrzeugführer von Alarm bis Debriefing, große Ansicht, Tablet und Smartphone.
- Danach Rollenmatrix, Hilfen, Handbuch, Funktionsbeschreibung, Einweisung und Demo nachziehen.

## Bewusst nicht enthalten

- Aufträge der ÜL an den Einsatzleiter: Dafür gibt es die Meldung der Leitstelle mit Bestätigung.
- Selbsttätige Statuswechsel oder automatisch fahrende Fahrzeuge.
