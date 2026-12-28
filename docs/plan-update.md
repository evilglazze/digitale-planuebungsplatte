# Plan: Update aus der Anwendung (Version 0.18)

Stand: 28.12.2026. Status: Vorschlag, noch nicht freigegeben. Gehört zu `docs/todo.md`.

## Ziel

1. Die Übungsleitung sieht, dass es eine neue Version gibt, und kann nachlesen, was sich geändert hat.
2. Sie stößt das Update im Browser an. Der Server lädt die Version von GitHub, tauscht die Dateien aus und startet neu.
3. Eigene Daten bleiben unberührt. Geht etwas schief, läuft die bisherige Version weiter.

## Ausgangslage

- Der Server kennt seine Version nicht: In `package.json` steht seit Beginn `0.1.0`.
- Ein Programm kann sich nicht zuverlässig selbst austauschen und neu starten. Unter Windows, macOS und Linux startet heute je ein Skript den Server direkt.
- Laufende Übungen überstehen einen Neustart bereits, alle Fenster verbinden sich von selbst wieder. Darauf baut das Update auf.
- GitHub liefert zu jedem Release Text, Archiv und dessen Prüfsumme ohne Anmeldung.
- Das Archiv ist rund 46 MB groß.

## Ablauf für die Übungsleitung

1. **Hinweis:** Ein Punkt am Knopf „Mehr“ und dort der Eintrag „Update auf 0.18 verfügbar“, dazu eine Zeile auf der Startseite. Kein Fenster, das eine Übung stört. Teilnehmende und Beobachtende sehen nichts.
2. **Neuerungen ansehen:** Ein Dialog zeigt installierte und neue Version sowie die Release-Texte aller Versionen dazwischen.
3. **Jetzt aktualisieren:** Rückfrage, dann Fortschritt (Herunterladen, Prüfen, Austauschen, Neustart). Danach laden sich die Fenster der Übungsleitung neu, und eine Meldung bestätigt die neue Version. Teilnehmende sehen kurz den Verbindungshinweis; ihre Seite lädt sich ebenfalls neu, sobald der Server eine andere Version meldet.
4. „Nach Updates suchen“ gibt es im selben Dialog, ebenso einen Schalter für die automatische Suche.

## Technik

### Version und Suche
- `package.json` trägt ab jetzt die echte Version, zu jedem Release angepasst.
- Der Server fragt beim Start und danach höchstens alle 12 Stunden bei GitHub nach. Entwürfe und Vorabversionen zählen nicht. Verglichen wird nach Zahlen, `V0.16` und `v0.16` gelten gleich.
- GitHub sieht dabei nur die Internetadresse des Servers. Es werden keine Angaben zu Übungen oder Personen gesendet. Mit `PLAN_UPDATE=0` ist die Funktion ganz abgeschaltet.
- Ohne Internet oder bei einem Fehler passiert nichts, der Dialog nennt den Grund.

### Austausch
- Neu ist ein kleines Startprogramm `server/starter.js`. Es startet den Server, tauscht nach dessen Ende ein vorbereitetes Update ein und startet ihn wieder. Die Startskripte rufen künftig dieses Programm auf.
- **Vorbereiten bei laufendem Server:** Archiv in einen Zwischenordner laden, Prüfsumme vergleichen, entpacken, Vollständigkeit und Syntax prüfen, Mindestversion von Node.js, Schreibrechte und freien Platz prüfen. Erst danach wird der Server beendet.
- **Eintauschen:** Bisherige Dateien werden gesichert, dann ersetzt. Startet der neue Server nicht, stellt das Startprogramm die alte Version wieder her.
- **`data/` wird nie angefasst.** Gelöscht werden nur Dateien, die zur alten Version gehörten und in der neuen fehlen. Eigene Dateien im Ordner bleiben.
- `start-windows.cmd` wird beim Update nicht überschrieben, weil Windows laufende Skripte zeilenweise nachliest. Sie bleibt deshalb bewusst kurz.
- Entpackt wird mit Bordmitteln von Node.js, ohne neue Abhängigkeit. Pfade, die aus dem Ordner herausführen, werden abgelehnt.

### Wer darf aktualisieren
- Nur die Übungsleitung, geprüft auf dem Server wie bei den übrigen geschützten Anfragen.
- Installiert wird ausschließlich das neueste offizielle Release dieses Repositorys. Adresse oder Version lassen sich im Browser nicht vorgeben.
- Gesperrt, solange in einer Übung ein Einsatz läuft oder in einer anderen Übung jemand verbunden ist. Der Dialog nennt den Grund.
- Die Prüfsumme schützt vor beschädigten Downloads, nicht vor einem übernommenen GitHub-Konto. Das Konto sollte deshalb mit Zwei-Faktor-Anmeldung gesichert sein.

### Wo es nur beim Hinweis bleibt
- Wird der Server ohne Startprogramm betrieben (eigener Dienst, Dev-Abgleich) oder liegt ein Git-Ordner vor, zeigt der Dialog die Neuerungen und einen Link zum Download, aber keinen Knopf zum Aktualisieren.
- Demo und Einweisung zeigen nichts davon.

## Schnittstellen

- `GET /api/update`: installierte und neue Version, Release-Texte, Zustand und Fortschritt (nur Übungsleitung)
- `POST /api/update/search`, `POST /api/update/install`, `PUT /api/update/settings` (nur Übungsleitung)
- `GET /api/version`: installierte Version, damit sich Fenster nach dem Update neu laden
- Keine neuen WebSocket-Pakettypen. Release-Texte werden als Text mit wenigen Formatierungen dargestellt, nie als HTML übernommen.

## Nebenbefund: Port unter Windows

`start-windows.cmd` startet seit dem ersten Release auf Port 8099, README und Schnellstart nennen 8080. Vorschlag: Das Skript nutzt ab 0.18 ebenfalls 8080, mit Hinweis im Release-Text für alle, die 8099 in Lesezeichen, Firewall oder Proxy eingetragen haben.

## Etappen

- **A: Hinweis und Neuerungen.** Echte Version, Suche, Punkt, Dialog mit Release-Texten.
- **B: Update anstoßen.** Startprogramm, Vorbereiten, Eintauschen, Zurückstellen, Neuladen der Fenster.

Beide gehören in dasselbe Release. Auf 0.18 muss man noch einmal von Hand aktualisieren, ab dann geht es per Knopf.

## Prüfung

- Neuer Test `npm run test:update` gegen einen nachgebauten GitHub-Dienst in einer temporären Kopie: erfolgreiches Update, falsche Prüfsumme, abgebrochener Download, unvollständiges Archiv, fremde Pfade, nicht startende neue Version, laufender Einsatz, `data/` bleibt Byte für Byte gleich, Übung läuft danach weiter.
- Rechteprüfung: Teilnehmende und Fremde werden abgewiesen.
- Browsertest: Hinweis und Dialog auf Notebook, Tablet und Smartphone, nichts davon bei Teilnehmenden.
- Von Hand unter Windows: ein Update von einer Probeversion, weil sich das hier nicht nachstellen lässt.
