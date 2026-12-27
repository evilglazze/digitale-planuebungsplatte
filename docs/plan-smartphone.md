# Plan: Oberfläche auf dem Smartphone

Für das Tablet im Querformat gilt `docs/plan-tablet.md`.

Stand: 27.12.2026. Status: freigegeben, Etappe 1 umgesetzt und auf dem iPhone bestätigt (`public/phone_view.js`, K-123 bis K-125). Etappe 2 umgesetzt (K-126 bis K-128), auf dem iPhone angesehen. Entscheidung: Im Querformat verdeckt die Bildschirmtastatur beim Schreiben fast alles. Das wird nicht weiter ausgebaut, gearbeitet wird auf dem Smartphone hochkant.

## Ausgangslage

Auf dem iPhone (402 Punkte breit) bleibt nach dem Alarm kaum Karte übrig:

- Teilnehmende: Der Rollenhinweis verdeckt Suche und Ansichtshinweis. Der Einsatzkasten mit Knöpfen in vier Reihen und die Werkzeugleiste liegen über der Karte. „Meldung abgeben“ und „Auftrag erteilen“ stehen auch dann da, wenn sie gerade nicht nutzbar sind.
- Übungsleitung: Die Kopfzeile bricht in sechs Reihen um und füllt mit Suche und Zeit fast die halbe Seite.
- Suche, „Platte fixieren“, Wind und Wetter ragen rechts aus dem Bild.

## Ziel

- **Teilnehmende** können auf dem Smartphone mitüben: Alarm und Aufträge bestätigen, melden, Aufträge erteilen, Status setzen, eigene Fahrzeuge aufstellen, Karte ansehen.
- **Übungsleitung** behält unterwegs den Überblick. Vorbereiten und Führen der Übung bleiben Aufgaben für Notebook oder Tablet.
- Ab 768 Punkten Breite ändert sich nichts.

## Aufbau (Hochformat)

1. **Kopfzeile, eine Zeile:** Rolle und Einheit, Einsatzzeit, Hilfe. Bei der Übungsleitung Verbindung und Pause.
2. **Einsatz, eine Zeile:** Stichwort und Adresse. Antippen klappt Alarmzeit, Einsatzmeldung, Wind und Wetter auf.
3. **Karte** mit Ebenen und 2D/3D. Statushinweis, Maßstab und Zoomknöpfe entfallen, gezoomt wird mit zwei Fingern.
4. **Laufender Auftrag** als Karte über der Leiste, mit „Erledigt“. Nur sichtbar, wenn es einen gibt. Antippen zeigt den ganzen Text.
5. **Alarmierte Kräfte** in einer Reihe zum Wischen. Antippen stellt das Fahrzeug auf, wie bisher.
6. **Leiste unten**, mit dem Daumen erreichbar:

| Rolle | Leiste | Unter „Mehr“ |
|---|---|---|
| Einsatzleiter, Einheitsführer | Melden, Auftrag, Status, Mehr | Nachalarm, Lage & Protokoll, Zeichen aufstellen, Zeichnen und messen, Zur Einsatzstelle |
| Fahrzeugführer | Melden, Status, Zeichen, Mehr | wie oben, soweit erlaubt |
| Beobachtende | Karte, Lage & Protokoll, Mehr | nur Ansicht, nichts Schreibendes |
| Übungsleitung | Karte, Zeichen, Lage & Protokoll, Mehr | Neuer Einsatz, Szenario, Wind und Wetter, Debriefing und Einsatzende, Verwaltung |

„Melden“ fragt nach, wohin: an die vorgesetzte Führungskraft oder als Lagemeldung ins Einsatzprotokoll. Was eine Rolle nicht darf, erscheint nicht. Was nur gerade nicht geht, ist blass und nennt beim Antippen den Grund.

„Zeichnen und messen“ blendet die Werkzeugleiste anstelle der Kräfte und des Auftrags ein, mit „Fertig“ zum Schließen.

## Umsetzung

- Eigene Datei `public/phone_view.js` mit eigenen Regeln unter 768 Punkten Breite. Die neuen Knöpfe lösen die vorhandenen aus, Rechte und Abläufe bleiben unverändert. Keine Änderung an Server, Paketen und Datenformaten.
- Vorhandene IDs bleiben bestehen, die bisherigen Leisten werden auf dem Smartphone nur ausgeblendet.
- Knöpfe mindestens 44 Punkte hoch, Abstand zum unteren Rand des iPhone beachten.
- Dialoge auf dem Smartphone von unten, Eingabefelder mit 16 Punkten Schrift, sonst zoomt Safari hinein.

## Etappen

1. ✅ Teilnehmende im Hochformat, mit allen Dialogen, die sie brauchen (Alarm, Auftrag, Meldung, Status, Nachalarm).
2. ✅ Übungsleitung, Beobachtende und Querformat.
3. Bestandsaufnahme für Notebook, Beamer und Tablet, danach ein eigener Entwurf.

Abweichungen vom Entwurf in Etappe 1: Fahrzeugführer haben „Zeichen“ statt „Karte“ in der Leiste, weil die Karte ohnehin zu sehen ist. „Mehr“ enthält zusätzlich „Karte fixieren“. Ohne Führungsfunktion stehen „Zeichen“ und „Lage“ in der Leiste.

Festlegungen in Etappe 2:

- Leiste der Übungsleitung: Zeichen, Lage, Teilnehmer, Mehr. „Teilnehmer“ zeigt Verbindung und Rollen, Antippen öffnet die Rollenzuweisung. Pause liegt in der Kopfzeile.
- Leiste der Beobachtenden: Teilnehmer (wem zusehen), Protokoll, Einsatz. Nur Ansicht.
- Querformat: eine Kopfzeile, die Leiste steht rechts. Gilt nur für Touchgeräte unter 500 Punkten Höhe, damit niedrige Fenster am Notebook unverändert bleiben.
- Die Zeichenauswahl rollt auf dem Smartphone als Ganzes, Kartenwahl und Planquadrate stehen am Ende.

## Prüfung

- iPhone klein und groß sowie Android, jede Rolle: nichts ragt heraus, nichts überdeckt sich, alle Knöpfe sind mindestens 44 Punkte hoch.
- Eine vollständige Auftragskette per Finger, ohne die Ansicht zu wechseln.
- Ab 768 Punkten unverändert; Drehen des Geräts während einer Eingabe verliert nichts.
- Von Hand auf dem iPhone, weil Safari sich anders verhält als die Testumgebung.
