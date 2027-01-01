# To-do-Liste Weiterentwicklung

Stand: 01.01.2027. Reihenfolge = Priorität. Erledigte Punkte abhaken und mit Commit versehen.

## Fahrplan (Vorschlag vom 24.12.2026, ab „Test mit mehreren Geräten“ noch nicht freigegeben)

| Schritt | Inhalt | Begründung |
|---|---|---|
| Release 0.12 | Drehgriff, Platzbedarf der Drehleiter, fester Kartenausschnitt im Debriefing | Umgesetzt und getestet, als `v0.12` vorbereitet |
| Release 0.13 | Leiterpark der Drehleiter ausfahren und schwenken | Umgesetzt und getestet, als `v0.13` vorbereitet |
| Release 0.14 | Rückgängig für Zeichen, Zeichnungen nachträglich bearbeiten, Schläuche mit Kupplungen, Erkundungsradius je Element, einzelne Kachel nachladen | Umgesetzt und getestet, als `v0.14` vorbereitet |
| Release 0.15 | Laufende Übungen überstehen einen Server-Neustart, verdeckte Zeichen serverseitig ausfiltern, fehlerhafte Daten beenden den Server nicht mehr | Umgesetzt und getestet, als `v0.15` vorbereitet |
| Release 0.16 | Ebenen, ausweichende Beschriftungen, eigene Ansicht für Smartphone und Tablet quer, Rundgang und Einweisung zum Mitmachen | Umgesetzt, als `v0.16` vorbereitet; Einweisung auf echten Geräten noch offen |
| Release 0.17 | Neue große Ansicht am Notebook, geführte Einweisung mit Markern und Textvorschlägen, konfigurierbare Alarmstichworte, Vertretung unbesetzter Funktionen, Wind und Wetter während der Übung, Debriefing auf Tablet und Smartphone | Umgesetzt und getestet, als `v0.17` vorbereitet |
| Unbesetzte Funktionen | Übungsleitung vertritt unbesetzte Führungsfunktionen: Status, Aufträge, Rückmeldungen, Wechsel und Ausfall (`docs/plan-unbesetzte-funktionen.md`) | Umgesetzt und getestet, in 0.17 enthalten |
| Release 0.18 | Update aus der Anwendung: Hinweis, Neuerungen, Aktualisieren per Knopf (`docs/plan-update.md`) | Umgesetzt und unter Windows getestet |
| Release 0.19 | Räumliche 3D-Ansicht: Fahrzeuge als Körper, Schilder, Schläuche, Brände, Zeichnen und Messen (`docs/plan-3d-fahrzeuge.md`) | Umgesetzt und getestet, als `v0.19` veröffentlicht |
| Release 0.20 | Befunde aus dem durchgespielten Übungstest: Übungsende bei allen, Status nur vorwärts und für alle mit Ausrückstärke, „Platte leeren“ mit Rückfrage und Rückgängig, lange Lagetexte; Handbuch und Installationsanleitung überarbeitet | Umgesetzt und getestet, als `v0.20` vorbereitet |
| Test mit mehreren Geräten | Übungsleitung und mindestens drei Teilnehmende gleichzeitig | Bisher nur mit zwei Geräten geprüft |
| 1.0 | Befunde aus dem Gerätetest | Erste Version für den regelmäßigen Einsatz |
| Danach | `index.html` schrittweise aufteilen; TypeScript und MapLibre allein nur bei Bedarf | Kein unmittelbarer Nutzen für die Ausbildung |

## 0. Voraussetzung

- [x] Nachtest 2 bestanden: 14 von 14 Prüfungen, keine Befunde (Teststand laut Vorgabe `bd5ceb6` oder neuer)
- [x] Stand als stabile Version festgehalten: Release 0.5 (`v0.5`)

## 1. Karte und Platzierung (nächstes Thema)

**Anlass:** Springende Zeichen und ähnliche Positionsfehler sind in der Vergangenheit wiederholt aufgetreten. Deshalb kommt die technische Grundlage vor neuen Funktionen.

**Ziel:** Ein Zeichen steht in allen Fenstern, in 2D und 3D sowie nach Zoomen, Neuladen und Wiederverbinden an derselben Stelle.

### 1a. Stabilität

- [x] Umsetzungsplan ausarbeiten: `docs/plan-karte-platzierung.md`
- [x] Umsetzungsplan freigegeben (Etappe 1)
- [x] Etappe 1: Ziehen in 2D/3D, Platzieren auf der leeren Planfläche und Duplizieren korrigiert
- [x] Etappe 1 manuell nachgetestet: 8 von 9 Prüfungen bestanden, KP-09 (Taktik-Brett) durch Entfernen erledigt
- [x] Taktik-Brett entfernt; bei Kartenausfall bleiben Zeichen sichtbar
- [x] Entfernung des Taktik-Bretts manuell nachgetestet: keine Auffälligkeiten
- [x] Stand vor Etappe 2 festgehalten: Release 0.6 (`v0.6`)
- [x] Bekannte Fälle springender Zeichen sammeln und als automatische Browsertests nachstellen: `npm run test:karte`, einschließlich geänderter Fenstergröße
- [x] Etappe 3: Nur noch echte Koordinaten (`lat`/`lng`) speichern und übertragen; Bildschirmpunkte (`x`/`y`) erst bei der Anzeige berechnen. Alte Szenarien und Debriefings müssen ladbar bleiben
- [x] Etappe 3 manuell nachgetestet: 9 von 10 bestanden, Hinweis zum PNG-Export (KO-06) behoben
- [x] Einzelne Änderungen statt der kompletten Zeichenliste (`TOKENS_SYNC`) übertragen, damit sich gleichzeitige Änderungen nicht überschreiben; der Server führt den Stand (Test mit mehreren Geräten steht noch aus)
- [x] Zeichnungen (`DRAWINGS_SYNC`) ebenso einzeln übertragen, damit beim gleichzeitigen Zeichnen nichts verloren geht (Test mit mehreren Geräten steht noch aus)
- [x] Etappe 4: Gemeinsame Darstellung von Zeichen und Zeichnungen für Hauptkarte, 3D und die Karten im Einsatzdialog
- [x] Dabei: Das Symbol selbst auf der Koordinate zentrieren. Bisher zählt die Beschriftung mit, sodass Symbole etwas oberhalb ihrer Koordinate stehen; der unsichtbare Rahmen mancher Fahrzeuge ist deutlich größer als das Symbol
- [x] Etappe 4 manuell nachgetestet (Nachtest 6): 9 von 11 bestanden, 1 Hinweis ohne Fehler, 1 nicht anwendbar; Kartenbild im Debriefing-PDF korrigiert
- [x] Einzelne Zeichnungen manuell nachgetestet (Nachtest 7): 4 von 6 bestanden, 1 Hinweis (ZE-05), 1 nicht anwendbar (ZE-06, Debriefing-Verlauf; automatisch durch K-46 geprüft)
- [x] Hinweis aus ZE-05 behoben: Fällt das Netz aus, ohne dass der Browser es meldet (Browser-Offline, Router-Ausfall), erscheint nach rund 10 Sekunden der Verbindungshinweis; Nachweis automatisch durch K-47/K-48. Manuell bestätigt mit eigenem Server und abgeschaltetem WLAN am Notebook: Hinweise richtig, danach alle Änderungen zwischen Übungsleitung und Teilnehmenden abgeglichen. Der Offline-Schalter der Browser-Entwicklerwerkzeuge eignet sich nicht als Testmethode
- [x] Störung der Übungsleitung: Was Teilnehmende währenddessen tun, wird im Debriefing-Verlauf nachgetragen; Einsatzprotokoll und Fahrzeugstatus werden beim Wiederverbinden nicht mehr mit dem alten Stand überschrieben (S-41 bis S-43, K-46, K-49, K-50)
- [x] iPad als Teilnehmer: Knöpfe auf der Karte (Zeichenwerkzeuge, Fahrzeuge, Status, Lagemeldung) reagierten in Safari nicht auf Antippen. Ursache behoben, Werkzeugleiste auf Tablets vollständig sichtbar (K-51, K-52); am echten iPad bestätigt, ebenso Abgleich, Einsatzprotokoll und Debriefing nach einer Störung der Übungsleitung
- [x] iPad: Gesetzte Zeichen ließen sich nicht (2D) oder nur in kleinen Schritten (3D) verschieben. In 2D wanderte die Karte mit, in 3D brach das Ziehen ab; beides behoben (K-53) und am echten iPad bestätigt
- [x] iPad: Beim Verschieben in 2D blieb in Safari ein Abbild des Fahrzeugs stehen, der untere Seitenrand war abgeschnitten. Ursachen im Stylesheet behoben und am echten iPad bestätigt
- [x] Stand vor der neuen Kartenauswahl festgehalten: Release 0.7 (`v0.7`)
- [x] Neue Kartenauswahl als Release 0.8 vorbereitet (`v0.8`)
- [x] Vollständiges Debriefing beim Neuladen, einheitliche Darstellung und Ebenenfolge als Release 0.9 vorbereitet (`v0.9`)
- [x] Debriefing: Lädt die Übungsleitung ihre Seite neu, werden Ereignisse der Teilnehmenden aus diesem Zeitraum im Verlauf nachgetragen (S-44, K-59 bis K-61); manuell getestet und bestätigt
- [x] Debriefing-Wiedergabe und HTML-Export auf die gemeinsame Darstellung (`map_rendering.js`) umgestellt (K-62 bis K-65); manuell getestet und bestätigt
- [x] Hauptkarte in 2D: Zeichnungen lagen über den Beschriftungen der Zeichen und strichen sie durch. Jetzt liegen die Zeichen oben, wie in 3D, Wiedergabe und Export (K-66); manuell getestet und bestätigt
- [x] Kartenauswahl entschieden (23.12.2026): nur noch Straßenkarte mit Gebäuden und topografische Karte, beide kostenlos von basemap.de; kein Esri, vorerst kein Luftbild. Einzelheiten in `docs/plan-karte-platzierung.md`
- [x] Neue Kartenauswahl umgesetzt: basemap.de eingebunden, Esri entfernt, alte Szenarien und Debriefings mit Luftbild öffnen mit der Straßenkarte (K-54 bis K-56, K-58); auf Notebook und iPad getestet, Ersatzkarte im Ausland nur automatisch geprüft
- [x] Ersatzkarte: Nach einer kurzen Störung blieb sie stehen, bis die Karte verschoben wurde. Jetzt versucht die App es nach 5, dann 10, 20 und höchstens 30 Sekunden erneut und kehrt von selbst zu basemap.de zurück (K-67); manueller Test steht noch aus
- [x] Feld für den MapTiler-Schlüssel entfernt
- [x] 3D-Ansicht startet im gleichen Maßstab wie 2D (K-57)
- [x] Eingebautes Szenario „Verkehrsunfall mit eingeklemmter Person“ (`getBuiltInPresets()`): Zeichen „Betriebsstoffe“ (`rod_vu_3`) lag rund 260 km neben dem Einsatzort

### 1b. Nutzen für die Ausbildung

- [x] Schlauchleitungen mit Länge und Anzahl der Schläuche (K-68, Plan: `docs/plan-schlauchlaengen.md`); manuell an Notebook und iPad getestet und bestätigt
- [x] Leitungsenden rasten an Zeichen ein, angeschlossene Fahrzeuge und Hydranten sind gesperrt (K-69 bis K-71, S-45 bis S-47, N-25, N-26); manuell an Notebook und iPad getestet und bestätigt
- [x] Messwerkzeug (K-72, K-73); manuell an Notebook und iPad getestet und bestätigt
- [x] Schlauchleitungen, Messwerkzeug und Rückkehr von der Ersatzkarte als Release 0.10 vorbereitet (`v0.10`)
- [x] Maßstäblicher Fahrzeugumriss beim Heranzoomen, dazu Straßen in Metern (K-74 bis K-77, S-48, U-13, Plan: `docs/plan-fahrzeugumriss.md`); manuell getestet und bestätigt
- [x] Seitenansichten der Fahrzeuge folgen in 3D der gedrehten Karte (K-78); manuell getestet und bestätigt
- [x] Größenregler bei Fahrzeugen entfernt (K-79); manuell getestet und bestätigt
- [x] Karte bleibt nach einem abgebrochenen Abruf nicht mehr leer: Ersatzkarte lädt sich selbst neu, ein fehlendes Kachelverzeichnis von basemap.de löst den Wechsel aus (K-80)
- [x] Zoomknöpfe in 3D erreichbar, Zoomanzeige folgt der 3D-Karte, 2D/3D richtig hervorgehoben (K-81)
- [x] Oberfläche auf Notebooks entzerrt: Kopfbereich zweizeilig mit den Menüs „Verwaltung“ und „Hilfe“, Seitenleisten einklappbar, Einsatzleiste und 2D/3D-Umschalter getrennt (K-82 bis K-85); manuell getestet und bestätigt
- [x] Bedienung vereinheitlicht: Laschen an den Seitenleisten, Menü „Szenario“, gleiches × und Esc in allen Dialogen, Rückfragen, Werkzeug „Bereich“, größere Trefferflächen (K-86 bis K-88); manuell getestet und bestätigt
- [x] Einsatzdialog: Knöpfe aller drei Schritte in der festen Fußzeile (K-89); manuell getestet und bestätigt
- [x] Fahrzeugumriss und überarbeitete Oberfläche als Release 0.11 vorbereitet (`v0.11`)
- [x] Drehgriff am Fahrzeug und Platzbedarf der Drehleiter nach HAUS-Regel (K-90 bis K-93, S-49, P-17, Etappe B in `docs/plan-fahrzeugumriss.md`), manuell getestet
- [x] Debriefing: Selbst gewählter Kartenausschnitt bleibt beim Wechsel der Ereignisse stehen (K-94); manuell getestet und bestätigt
- [x] Drehgriff, Platzbedarf der Drehleiter und fester Kartenausschnitt im Debriefing als Release 0.12 vorbereitet (`v0.12`)
- [x] Leiterpark der Drehleiter ausfahren (12 m Nennausladung) und in 45°-Schritten schwenken, Fahrzeug so lange gesperrt (K-95 bis K-98, P-18, P-19, N-36 bis N-38, Plan: `docs/plan-leiterpark.md`); manuell getestet
- [x] Leiterpark als Release 0.13 vorbereitet (`v0.13`)
- [x] Einzelne Kachel nach abgerissenem Abruf von selbst erneut laden, höchstens fünf Versuche (K-109)
- [x] Debriefing: gewählte Ansicht (2D oder 3D) richtig hervorgehoben (K-111)
- [x] Einzelne fehlgeschlagene Kachel schaltet bei langsamem Netz nicht mehr die ganze Karte auf die Ersatzkarte um (K-109)
- [x] iPad: Beim schnellen Verschieben der Karte blieben in Safari Abbilder des Gerätehauses stehen. Schattenfilter entfernt, eigene Grafikebene (K-110); am iPad getestet und bestätigt
- [x] Erkundungsradius je Element einstellbar, 5 bis 150 m, im Inspektor und im Einsatzdialog (K-107, K-108); manuell getestet und bestätigt

### 1c. Bedienung

- [x] Zeichnungen nachträglich bearbeiten (verschieben, Punkte, Knicke, Radius, Notiztext, Leitungsenden), Schläuche mit Kupplungen im Abstand der Schlauchlängen (K-103 bis K-106); manuell getestet und bestätigt
- [x] Rückgängig auch für Zeichen (aufstellen, verschieben, drehen, löschen), gemeinsam mit Zeichnungen, auch in 3D (K-99 bis K-102, P-20, N-39); manuell getestet und bestätigt
- [x] Rückgängig, Zeichnungen bearbeiten, Schläuche mit Kupplungen, Erkundungsradius und Kachelnachladen als Release 0.14 vorbereitet (`v0.14`)
- [x] Ebenen ein- und ausblenden (Plan: `docs/plan-ebenen.md`, Etappe A; K-116 bis K-118); manuell getestet und bestätigt
- [x] Hinweispunkt am Knopf „Ebenen“, wenn andere in einer ausgeblendeten Ebene etwas ergänzen (K-119); manuell getestet und bestätigt
- [x] Beschriftungen ohne Überdeckung (Etappe B in `docs/plan-ebenen.md`, K-120 bis K-122); auf dem iPhone getestet und bestätigt
- [ ] Bedienoberfläche insgesamt auf allen Geräten prüfen und verbessern: Notebook, Beamer, Tablet hoch und quer, Smartphone. Ziel auf dem Smartphone: für Teilnehmende halbwegs nutzbar (Alarm, Aufträge, Meldungen, Fahrzeugstatus, Karte ansehen), keine vollwertige Übungsleitung. Erst Bestandsaufnahme mit Bildern je Gerät und Rolle, dann Entwurf zur Freigabe, dann Umsetzung in Etappen. Smartphone: `docs/plan-smartphone.md`, Etappe 1 (Teilnehmende im Hochformat) umgesetzt und auf dem iPhone bestätigt, Etappe 2 (Übungsleitung, Beobachtende, Querformat) umgesetzt; Schreiben im Querformat bewusst nicht weiter ausgebaut. Tablet quer nach `docs/plan-tablet.md` umgesetzt (K-129 bis K-132) und auf dem iPad bestätigt. Danach Bestandsaufnahme für Notebook und Beamer
- [x] Interaktive Einweisung, nur über einen Knopf aufrufbar: Rundgang in der Anwendung (Etappe A), Einweisung zum Mitmachen von der Startseite (Etappe B); Plan: `docs/plan-einweisung.md`, K-133 bis K-135
- [x] Demo-Website mit Klickhilfe: geführte Aufgaben für alle drei Rollen und die Übungsleitung, auf Rechner, Tablet und Smartphone (hoch und quer) automatisch bis zum Ende durchgespielt
- [x] Seltene Browser-Fehlermeldung „Cannot read properties of null (reading 'getZoom')“ behoben: Die Kartenbibliothek rechnete nach einer Größenänderung noch ein Bild lang weiter, auch wenn die Karte gerade ausgeblendet wurde

## 2. Schrittweise Modernisierung (Option B)

- [x] Laufende Übungen dauerhaft speichern, damit sie einen Server-Neustart überstehen, „Übung fortsetzen“ auf der Startseite, Aufbewahrung 24 Stunden (Plan: `docs/plan-ausfallsicherheit.md`, Etappe A; S-50 bis S-60, K-112, K-113); auf dem Windows-Server mit hartem Beenden, danach mit Notebook und iPad getestet und bestätigt
- [ ] `public/index.html` in Module aufteilen, TypeScript einführen
- [ ] Langfristig: MapLibre als einzige Kartenbibliothek für 2D und 3D

## 3. Weitere offene Punkte

- [x] Verdeckte Zeichen serverseitig ausfiltern, damit sie Teilnehmende nicht erreichen (Stufe C; Plan: `docs/plan-ausfallsicherheit.md`, Etappe B; N-22, N-23, N-40 bis N-42, P-21, P-22, K-114, K-115); manuell getestet und bestätigt
- [x] Beschädigte Daten oder unverständliche Nachrichten eines Geräts beenden den Server nicht mehr (S-61)
- [x] Ausfallsicherheit als Release 0.15 vorbereitet (`v0.15`)
- [x] Ebenen, Beschriftungen, Smartphone- und Tabletansicht sowie Einweisung als Release 0.16 vorbereitet (`v0.16`)
- [x] Rundgang auf dem iPhone getestet
- [x] Startseite bietet nur noch die zuletzt benutzte Übung zum Fortsetzen an, ältere eingeklappt, leere gar nicht (K-113)
- [x] Oberfläche am Notebook und Monitor an Tablet und Smartphone angeglichen, Präsentation ohne verdeckte Zeichen, Nachalarm-Countdown auf allen Geräten (Plan: `docs/plan-desktop.md`; K-136 bis K-139)
- [x] Alarmstichworte konfigurierbar: Kategorien, Stufen und Schnellwahl (Plan: `docs/plan-alarmstichworte.md`; U-14, U-15, K-140 bis K-143); die Stufe schlägt das Alarmstichwort vor
- [x] Kräfte in der Lage: ein Feld statt zwei (Fahrzeuge mit Status und laufendem Nachalarm), ab dem ersten Alarm gefüllt (K-144)
- [x] Übungsleitung vertritt unbesetzte Führungsfunktionen (Plan: `docs/plan-unbesetzte-funktionen.md`; K-145); abgelehnte Aufträge blockieren nicht mehr, Restzeit des Nachalarms sehen alle (K-146, K-147, P-28)
- [x] Windstärke und Temperatur während der Übung ändern, Änderungen mit vorherigen Bedingungen im Debriefing (K-148, K-149)
- [x] Debriefing auf Tablet und Smartphone vollständig bedienbar (K-150)
- [x] `readme.md` neu gefasst, Stand als Release 0.17 vorbereitet (`v0.17`)
- [x] Update aus der Anwendung (Plan: `docs/plan-update.md`; `npm run test:update`, U-16, K-151, K-152)
- [x] Update unter Windows getestet: gelungenes Update und Rückkehr nach absichtlich defekter Version (28.12.2026)
- [x] Übung vollständig durchgespielt (Übungsleitung, vier Führungskräfte, Beamer) und die Fehler behoben: Übungsende bei allen, Auswertung schließt sich überall, „Platte leeren“ mit Rückfrage und Rückgängig, Status für alle mit Ausrückstärke je Fahrzeug, Rollen und Kräfteauswahl ohne Umwege, Protokoll mit dem Neuesten oben (K-158 bis K-161, S-67, S-68)
- [x] Fahrzeugstatus nur vorwärts (2 → 3 → 4 → 1 → 2), auch bei „Status für alle“ (K-162, S-69)
- [x] Langer Lagetext: Alarm, Leitstellenmeldung, Auftrag und Meldung bleiben bestätigbar; der nächste Einsatz übernimmt nur die Meldung ohne Kopf der vorherigen Alarmierung; der Beamer zeigt fremde Fahrzeuge mit richtigem Status (K-163)
- [x] Hilfen, Handbuch und Dokumentation auf Aktualität geprüft; Installationsanleitung neu gefasst, Quelle in `docs/handbuch/`
- [ ] Status 5 löst bei der Übungsleitung (Leitstelle) einen Sprechwunsch aus; Status 0 (Notruf) mit eigenem Ablauf erst später
- [ ] Aus dem Übungstest, noch zu planen: Tablet im Hochformat als eigene Ansicht statt der gestauchten Kopfleiste
- [ ] Aus dem Übungstest, noch zu planen: Fahrzeugleiste bei vielen Fahrzeugen begrenzen, höchstens drei Hinweise gleichzeitig, Auswertung auf dem Beamer gut lesbar, Adresse unter „Teilnehmer“, Rückfrage vor einem neuen Übungscode, Nachträge zu offenen Aufträgen, einheitliche Worte, Farben und Reihenfolge der Knöpfe
- [ ] Alarmstichworte auf Notebook und iPad testen, vor allem Sortieren per Finger
- [ ] Neue große Ansicht auf Notebook, Beamer und iPad im Übungsbetrieb testen
- [ ] Rundgang auf Notebook und iPad testen, Einweisung und Klickhilfe der Demo auf Notebook, iPad und iPhone
- [x] Schnellstartanleitung `Quick-Start.html` aktualisiert (Bilder, Internetverbindung, Übung fortsetzen, Aktualisieren), alte Einzeldateiversion `legacy/` entfernt

## Mögliche Weiterentwicklungen

Ideen für die Zukunft, keine beschlossenen Vorhaben und ohne Priorität.

Derzeit keine offenen Ideen.

## Bewusst nicht geplant

- Offline-Karten: Kartendaten kommen weiterhin von Onlinediensten.
- Kartendienste, die Kosten verursachen können (z. B. Esri): Die App soll kostenlos bleiben.
- Luftbild: vorerst nicht. Spätere Ergänzung über offene Daten der Bundesländer möglich, falls es in der Ausbildung fehlt.
