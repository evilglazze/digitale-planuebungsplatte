# Plan: Interaktive Einweisung

Stand: 27.12.2026. Status: beide Etappen umgesetzt, Auslieferung mit Release 0.16. Gehört zu `docs/todo.md` (Bedienung).

## Ziel

Neue Übungsleitungen und Teilnehmende lernen die Bedienung direkt in der Anwendung, ohne vorher das Handbuch zu lesen. Vorbild ist die Einführung der Family App: Eine Stelle nach der anderen wird hervorgehoben, eine Karte daneben erklärt sie, dazu „Schritt 3 von 9“, „Zurück“, „Weiter“ und „Beenden“.

Die Einweisung startet **nie von selbst** und fragt auch nicht nach. Sie wird immer über einen Knopf aufgerufen.

## Ausgangslage

- Hilfe und Handbuch öffnen sich in eigenen Fenstern. In der Anwendung selbst führt nichts durch die Bedienung.
- Vor dem Alarm sind bei Teilnehmenden „Melden“, „Auftrag“ und „Status“ noch nicht vorhanden. Ein Rundgang könnte dort gerade das Wichtigste nicht zeigen.
- Die Demo-Website hat bereits eine fertige Lage und spielt die übrigen Führungskräfte. Ohne Netzwerkübung läuft die Anwendung schon heute ganz im Browser.

## Zwei Wege

| | Rundgang | Einweisung zum Mitmachen |
| --- | --- | --- |
| Aufruf | In der Anwendung unter „Hilfe“ | Auf der Startseite in beiden Karten: „Bedienung kennenlernen“ |
| Wann | In der laufenden Übung | Vorher, ohne Übungscode und ohne Übungsleitung |
| Umgebung | Die echte Übung, nur Zeigen | Eigene Übungslage, alles darf ausprobiert werden |
| Weiter geht es | Mit „Weiter“ oder Antippen der Stelle | Mit „Weiter“, sobald die Aufgabe erledigt ist (die Bestätigung bleibt so lange stehen), oder mit „Überspringen“ |
| Dauer | etwa 2 Minuten | etwa 5 Minuten |

Der Aufruf von der Startseite ist sinnvoll: Teilnehmende können sich vor dem Übungsabend einarbeiten, am eigenen Gerät und ohne eine Übung zu stören.

## Etappe A: Rundgang

Die Schritte richten sich nach Rolle und Gerät. Was nicht vorhanden oder nicht erlaubt ist, wird ausgelassen.

- **Übungsleitung:** Neuer Einsatz und Szenarien, Zeichen aufstellen, Zeichnen und messen, Karte und Ebenen, Lage und Protokoll, Teilnehmer und Rollen, Einsatzzeit und Wetter, Verdecktes aufdecken, Debriefing, Hilfe.
- **Teilnehmende:** Einsatzdaten, Karte bewegen und fixieren, Fahrzeuge und Zeichen, Status, Meldung abgeben, Aufträge, Lage und Protokoll, Hilfe. Vor dem Alarm entfallen Status, Meldung und Auftrag, stattdessen steht dort, dass sie mit dem Alarm erscheinen.
- **Beobachtende:** Teilnehmer auswählen, Protokoll, Einsatz, Ebenen, Hilfe.

Regeln:

- Es wird nichts angelegt, geändert, geöffnet oder übertragen. Bei eingeklappter Leiste zeigt der Rahmen auf deren Lasche.
- **Alarm, Auftrag oder Leitstellenmeldung beenden den Rundgang sofort.** Er darf in einer Übung nie etwas verdecken.
- Gleiche Ansicht am Notebook, auf dem Tablet und auf dem Smartphone. Bedienbar auch mit Tastatur (Pfeiltasten, Esc).
- Wird das Gerät gedreht, springt der Rahmen an die neue Stelle.

## Etappe B: Einweisung zum Mitmachen

Eine kleine erfundene Lage (Wohnungsbrand, ein Löschzug) mit Aufgaben. Zu Beginn steht, dass nichts gespeichert wird, danach nennt jede Karte Einweisung oder Aufgabe.

- **Teilnehmende:** Alarm bestätigen, Karte bewegen, Fahrzeug auf Status 4 setzen, Fahrzeug verschieben, Trupp aufstellen, Auftrag bestätigen, Lagemeldung abgeben, Auftrag erledigt melden. Die Gegenseite spielt die Anwendung.
- **Übungsleitung:** Einsatz anlegen und alarmieren, Zeichen aufstellen, Schlauchleitung zeichnen, letzten Schritt zurücknehmen, verdeckte Person aufdecken, Meldung im Protokoll lesen, Debriefing öffnen.
- Ziele auf der Karte sind mit „Hierhin“ markiert, Texte als Vorschlag eingetragen und änderbar.
- Zum Schluss: „Noch einmal“ oder „Zur Startseite“.

Absicherung: Die Einweisung verbindet sich nicht mit dem Server und sieht keine laufende Übung. Speichern, Hochladen und Löschen sind gesperrt, denn am Server-Rechner selbst wären sie sonst erlaubt. Einstellungen des Browsers und das gemerkte Übungsleitungs-Token bleiben unberührt.

Auf dem Smartphone wird nur die Einweisung für Teilnehmende angeboten, weil die Übungsleitung dort bewusst nicht vollständig bedienbar ist.

## Technik

- Neue Datei `public/tour.js`: Rahmen, Karte und Schritte je Rolle, für beide Etappen gemeinsam. Jeder Schritt sucht seine Stelle bei jedem Ausrichten neu, weil Leisten und Karte laufend neu gezeichnet werden.
- Etappe B: neue Datei `public/tour_uebung.js` mit eigener Lage und Gegenspieler, geladen nur bei `index.html?einweisung=…`. Die Datei ist bewusst eigenständig: `demo-schicht.js` der Demo-Website ersetzt den ganzen Server und hat eine andere Lage, gemeinsam wäre nur wenig.
- Kein neues Paket, kein neuer Endpunkt, kein neues Datenformat, keine Änderung an Rechten. `start.html` bekommt zwei Schaltflächen und passt jetzt auch auf schmale Bildschirme.
- Pflege: Umbenannte Knöpfe würden Schritte ins Leere laufen lassen. Eine Prüfung geht deshalb alle Schritte in allen Rollen und Größen durch und meldet jede fehlende Stelle.

## Prüfung

- Browserprüfungen: jeder Schritt findet seine Stelle, Karte vollständig im Fenster, nichts wird übertragen, Alarm beendet den Rundgang, Ansicht danach wie zuvor (Notebook, Tablet, Smartphone, alle Rollen).
- Etappe B zusätzlich: alle Aufgaben lösbar, mit Maus und Finger; Ordner `data/` danach unverändert, laufende Übung unberührt.
- Test auf Notebook, iPad und iPhone, danach Hilfen, Handbuch, Schnellstartanleitung und Demo-Website.

## Reihenfolge

Beide Etappen wurden zusammen umgesetzt und gehören zu Release 0.16.
