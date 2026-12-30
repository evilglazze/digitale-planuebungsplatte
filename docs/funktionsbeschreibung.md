# 🚒 Fachliche Funktionsbeschreibung – Digitale Planübungsplatte

Diese Beschreibung dient als fachliche Referenz für die Weiterentwicklung der **Digitalen Planübungsplatte** (z. B. zur Einbindung in Claude Code). Sie erklärt den Ausbildungszweck, die Rollen und Führungsstrukturen, den typischen Übungsablauf sowie sämtliche Kernfunktionen aus feuerwehrtaktischer Sicht.

---

## 1. Ausbildungszweck und Grundprinzip

Die **Digitale Planübungsplatte** ist ein browserbasiertes Ausbildungswerkzeug für die **Führungs- und Einsatzausbildung der Feuerwehr** (z. B. Truppführer-, Gruppenführer-, Zugführer- und Verbandsführerausbildung sowie Stabs-/Führungsunterstützungsübungen).

Sie überträgt das klassische analoge Planübungskonzept (Lagekarte, Modellfahrzeuge, taktische Zeichen, Lagemeldungen) in eine vernetzte Echtzeit-Umgebung:
- **Übungsleitung** bereitet Lagen vor, steuert Einsatzentwicklung, Erkundungsergebnisse, Leitstelle und Nachbesprechung.
- **Teilnehmende** übernehmen konkrete Führungsfunktionen, treffen taktische Entscheidungen auf der Karte, erteilen Aufträge, geben Lagemeldungen ab und melden Digitalfunk-Status.
- **Beobachtende (Observer)** verfolgen die Lageentwicklung passiv und schreibgeschützt (z. B. auf Beamer/Smartboard oder eigenen Endgeräten).

---

## 2. Betriebsarten & Sitzungsmodell

1. **Netzwerkbetrieb (Standard):**
   - Die Übungsleitung startet auf `start.html` eine Übungssitzung und erhält einen **6-stelligen Übungscode** sowie die lokalen IPv4-Netzwerkadressen des Servers.
   - Teilnehmende treten über ihren Browser mit eindeutigem **Benutzernamen** und **Übungscode** bei.
2. **Ein-PC- / Beamer-Betrieb:**
   - Übungsleitung und zusätzliche Teilnehmer- oder Observer-Fenster laufen parallel auf demselben Rechner (über `http://localhost:8099` unter Windows, sonst `http://localhost:8080`, bzw. die Schaltfläche **Teilnehmer beobachten**).

**Internetverbindung:** Karten, Kartentechnik und Gestaltung werden online geladen. Fällt während einer Übung nur der Kartenserver aus, bleiben Zeichen, Zeichnungen und Positionen erhalten.

**Neustart des Servers:** Der Server speichert die laufende Übung nach jeder Änderung. Wird er beendet, neu gestartet oder stürzt er ab, verbinden sich alle geöffneten Fenster danach von selbst wieder, und die Übung geht mit Lage, Protokoll, Rollen und offenen Aufträgen weiter. Bis 10 Minuten Unterbrechung läuft die Übungszeit weiter, danach steht sie und wird von der Übungsleitung wieder gestartet. Wurde das Fenster der Übungsleitung geschlossen, bietet die Startseite unter „Laufende Übungen“ die Schaltfläche „Übung … fortsetzen“ an, im selben Browser und unter derselben Adresse wie beim Erstellen. Angeboten wird die zuletzt benutzte Übung, ältere stehen eingeklappt darunter. Leere Übungen ohne Einsatz, Zeichen und Teilnehmende erscheinen nicht. 24 Stunden nach der letzten Änderung wird eine Übung gelöscht; gespeicherte Debriefings, Szenarien und Bilder bleiben.

---

## 3. Rollenmodell & Führungsstruktur (DV 100)

Die Anwendung unterscheidet zwischen der steuernden **Übungsleitung** und den **Teilnehmenden** mit zugewiesenen Führungsfunktionen:

| Rolle | Vergabe | Fachliche Aufgabe & Berechtigungen |
| :--- | :--- | :--- |
| **Übungsleitung** | 1× pro Sitzung | Steuert Gesamtübung: pflegt Stammdaten/Kataloge, löst Einsätze aus, weist Teilnehmenden Rollen zu, deckt verdeckte Lageelemente manuell auf, versendet Leitstellenmeldungen, dokumentiert eingehende Funksprüche und leitet das Debriefing. |
| **Einsatzleiter (EL)** | Exklusiv (max. 1×) | Führt den Gesamteinsatz: sieht alle alarmierten Kräfte, stellt das Führungsfahrzeug der Einsatzleitung auf, setzt dessen Funkstatus, gibt Lagemeldungen an die Leitstelle ab, löst Nachalarme aus und erteilt Aufträge an Einheitsführer. |
| **Einheitsführer (EinFü)** | 1× je aktivierter Einheit | Führt die Fahrzeuge seiner taktischen Einheit (z. B. Löschzug), soweit diese keinem eigenen Fahrzeugführer unterstehen. Empfängt Aufträge vom Einsatzleiter, meldet auf dem Dienstweg nach oben und erteilt Aufträge an unterstellte Fahrzeugführer. |
| **Fahrzeugführer (FzFü)** | 1× je aktiviertem Fahrzeug | Stellt sein zugewiesenes Fahrzeug auf, bewegt es auf der Platte, setzt dessen Digitalfunk-Status (inkl. Ausrückstärke bei Status 3), empfängt Aufträge vom Einheitsführer und gibt Meldungen an diesen ab. |
| **Observer** | Beliebig oft | Passiver, schreibgeschützter Beobachtungsmodus: wählt einen verbundenen Teilnehmer aus und spiegelt dessen Kartenausschnitt (2D/3D), Aufträge, Nachalarm-Countdowns und Pop-ups live. |

### Fachliche Rückfallberechtigung
Ist in einer Übung **kein Einsatzleiter** besetzt, dürfen Einheitsführer alarmierter Einheiten (bzw. Fahrzeugführer alarmierter Fahrzeuge ohne besetzten Einheitsführer) ebenfalls Lagemeldungen an die Leitstelle abgeben und Nachalarme auslösen.

### Vertretung unbesetzter Funktionen
Jede Führungsfunktion ist immer vertreten: durch einen Teilnehmenden oder, wenn sie unbesetzt ist, durch die **Übungsleitung**. Sie setzt den Status unbesetzter Fahrzeuge (einzeln oder für die ganze Einheit), erteilt Aufträge, solange der Einsatzleiter fehlt, und empfängt Aufträge und Meldungen an unbesetzte Funktionen. An besetzten Vorgesetzten vorbei geht es nicht. Fällt eine Führungskraft aus, entscheidet die Übungsleitung selbst, ob sie vertritt; offene Aufträge gehen mit der Funktion über.

---

## 4. Stammdaten & Katalogverwaltung

Vor oder zwischen Übungen pflegt die Übungsleitung dauerhaft gespeicherte Grundlagen:

1. **Fahrzeugtypen (`vehicle-types.json`):**
   - Pflege verfügbarer Fahrzeugtypen mit unveränderlicher technischer ID, Anzeigename, **Standard-Ausrückstärke** (*Führer / Mannschaft / Atemschutzgeräteträger*), Länge und Breite für den maßstäblichen Umriss, bei Drehleitern die Abstützung je Seite sowie optional eigener SVG-Grafik (max. 256 KiB).
   - Löschschutz bei aktiver Verwendung in Stammdaten oder Szenarien.
2. **Taktische Zeichen (`tactical-symbol-types.json`):**
   - Pflege der Nicht-Fahrzeugzeichen über fünf fachliche Kategorien:
     - *Einheiten / Formationen* (z. B. Trupp, Staffel, Gruppe, Zug, AGT, ASÜ)
     - *Führung / Orte* (z. B. Befehlsstelle, Abschnittsleitung, Bereitstellungsraum, Patientenablage, Sammelplatz, RTH-Landeplatz)
     - *Löschwasser* (Unterflurhydrant, Überflurhydrant, offenes Gewässer)
     - *Material* (Tragkraftspritze, B-/C-/D-/Schaumstrahlrohr, Verteiler, Material-/Schrottablage, Beleuchtung, Leiter, Lüfter)
     - *Gefahren* (Entstehungsbrand, Vollbrand, VU, Gefahrgut/ABC, Vermisst, Verletzt, Einsturz, Explosion, Hochwasser, Ölspur, Baum, POI)
   - Unterstützung eigener SVG-Grafiken, Schutz eingebauter Systemzeichen sowie automatischer **Szenario-Symbolsnapshots** für rückwärtskompatible Szenarien.
3. **Einheiten & Führung (`organization.json`):**
   - Anlegen konkreter **Fahrzeuginstanzen** (Fahrzeugtyp, Funkrufname wie `5-44-1`, Standardstärke, Option *Fahrzeugführer*).
   - Zusammenfassen von Fahrzeugen zu **taktischen Einheiten** (z. B. Löschzug, Option *Einheitsführer*).
   - Optionale Aktivierung einer übergeordneten **Einsatzleitung** samt Führungsfahrzeug (z. B. KdoW / ELW).

**Updates:** Die Übungsleitung erfährt in der Anwendung von neuen Versionen, liest die Neuerungen und stößt das Update an. Bei laufendem Einsatz ist es gesperrt. Eigene Daten bleiben unverändert, und schlägt der Start der neuen Version fehl, läuft die bisherige weiter.

---
4. **Alarmstichworte (`alarm-keywords.json`):**
   - Kategorien (z. B. F – Brand) mit Stufen von niedrig nach hoch (Kürzel und optional ein vorgeschlagenes Alarmstichwort, das beim Wählen der Stufe übernommen wird), per Ziehen sortierbar, weil sich die Stichworte je nach Bundesland unterscheiden. Die Reihenfolge bestimmt, was als Alarmstufenerhöhung gilt.
   - Schnellwahl für den Einsatzdialog (Stufe, Stichwort, Gefahrensymbol).
   - Ohne eigene Datei gilt die mitgelieferte Liste. Szenarien und Debriefings behalten ihr Stichwort als Text.

## 5. Einsatzvorbereitung, Szenarien & Alarmierung

### Neuen Einsatz anlegen
Die Übungsleitung erfasst:
- **Alarmstichwort & Alarmstufe** (mitgeliefert B1–B4, H1–H4, G1–G4, W1–W4, S1–S4, U1–U3, D1–D4, eigene über die Verwaltung; Schnellwahl),
- **Einsatzzeit** und **Einsatzadresse** (inkl. Adresssuche auf der Vorschaukarte),
- **Initiale Einsatzmeldung / Lagebeschreibung**,
- **Alarmierte Kräfte** (ganze Einheiten/Züge oder Einzelfahrzeuge aus den Stammdaten; ohne Stammdaten Fahrzeugtypen nach Stückzahl),
- **Initiales Gefahrensymbol** auf der Karte (wahlweise sofort sichtbar oder zunächst verdeckt, mit Aufdeckungsmodus und optionalem Erkundungsbild).

### Wirkung der Alarmierung
- Bei den betroffenen Teilnehmenden öffnet sich ein **bestätigungspflichtiges Alarm-Pop-up** mit Stichwort, Adresse, Lage und den für ihren Führungsbereich relevanten Fahrzeugen.
- Der **Einsatz-Timer** startet automatisch (während der Übung pausierbar und auf `1×`, `5×` oder `15×` beschleunigbar).

### Szenarien speichern & laden (`scenarios.json`)
- Vollständige Übungslagen (Kartenausschnitt, Kartenebene, Einsatzdaten, Wind/Wetter, gesetzte Zeichen, Zeichnungen und Symbol-Snapshot) lassen sich speichern, aktualisieren, filtern sowie als JSON ex- und importieren.
- Szenarien werden über den Einsatzdialog geöffnet: **„Vorschau & Alarm“** zeigt Übersicht und Kartenvorschau und alarmiert erst auf Knopfdruck (bei laufendem Einsatz mit Rückfrage); **„Bearbeiten“** ändert ein Szenario ohne Alarmierung und ohne Auswirkung auf eine laufende Übung.
- Beim Alarmieren eines Szenarios fragt die Anwendung automatisch bis zu zwei reale **OpenStreetMap-Hydranten** im Umkreis von 250 m ab und setzt sie auf die Karte.

---

## 6. Taktische Lagearbeit in 2D und 3D

1. **Kartenebenen & Umgebung:**
   - **2D-Karten:** Straßenkarte mit Gebäuden und Hausnummern sowie Topografische Karte mit Höhenlinien, beide von basemap.de. Außerhalb Deutschlands und bei einem Ausfall von basemap.de springt automatisch OpenFreeMap ein (dort ohne Hausnummern).
   - **3D-Gebäudeansicht:** Bei aktiver Straßenkarte umschaltbar auf dreh- und neigbare 3D-Gebäudekörper; Fahrzeuge stehen als maßstäbliche Körper, übrige Zeichen als Schilder auf Pfosten, Schläuche liegen als Rohre am Boden, Brände erscheinen als Flammen mit Rauch in Windrichtung. Aufstellen, Zeichnen, Messen und Bearbeiten gehen wie in 2D (Punkte liegen am Boden). „Körper“ schaltet im eigenen Fenster auf die flache Darstellung um.
   - **Orientierung & Rahmenbedingungen:** Definierbares Heimat-Gerätehaus (Startpunkt), Planquadrat-Raster (`A1–H8` in drei Größen), Kartenausschnitt fixieren (*Platte fixieren*), synchronisierte **Windrichtung** (45°-Schritte) und **Wetterlage**.
   - **Ebenen:** Fahrzeuge, Einheiten & Führung, Gefahren & Lage, Wasser & Material, Schlauchleitungen, Zeichnungen & Notizen und Beschriftungen lassen sich je Fenster ausblenden (2D und 3D, alle Rollen). Die Lage bleibt unverändert; Aufgedecktes und selbst Aufgestelltes oder Gezeichnetes blendet seine Ebene wieder ein. Ergänzen andere etwas, bleibt der Filter bestehen und ein pulsierender Punkt weist darauf hin.
   - **Beschriftungen ohne Überdeckung (2D):** Stehen Zeichen dicht beieinander, weicht eine Beschriftung aus oder tritt zurück, bis herangezoomt oder das Zeichen ausgewählt wird. Vorrang haben das ausgewählte Zeichen, dann Fahrzeuge, Einheiten & Führung, Gefahren, Wasser & Material. 3D, Wiedergabe und Lagebilder zeigen immer alle Beschriftungen unter dem Symbol.
   - **Große Ansicht (Notebook, Monitor, Beamer, ab 1024 Punkten Breite):** Eine Kopfzeile mit Rolle, Einsatzzeit und Einsatz, rechts eine Knopfleiste mit den häufigen Funktionen der Rolle, alles Weitere unter „Mehr“. Zeichenauswahl links und Lage rechts (Reiter „Lage“, „Kräfte“, „Einsatz“) lassen sich einklappen, Werkzeuge bleiben sichtbar. Alarmierte Fahrzeuge, laufender Nachalarm und offener Auftrag stehen auf der Karte. Die Präsentation zeigt nur Stichwort, Adresse, Zeit und Karte, verdeckte Zeichen fehlen dort.
   - **Tablet quer (Touchgeräte von 1024 bis 1399 Punkten Breite):** Eine Kopfzeile mit Rolle, Einsatzzeit, Einsatz, Wind und Wetter, eine Knopfleiste rechts mit allen häufigen Funktionen der Rolle, Zeichenauswahl und Lage als Leisten über der Karte, Werkzeuge nur beim Zeichnen. Aufbau und Funktionen wie in der großen Ansicht.
   - **Smartphone (hoch und quer):** Eine eigene Ansicht ordnet dieselben Funktionen für den Daumen: Einsatz als eine Zeile oben, laufender Auftrag und alarmierte Fahrzeuge auf der Karte, eine Leiste unten (quer: rechts) mit den wichtigsten Knöpfen der Rolle, alles Weitere unter „Mehr“. Die Übungsleitung behält damit den Überblick (Teilnehmende und Rollen, Einsatzzeit, Wind und Wetter, Lage und Protokoll, Einsatzende), vorbereitet wird am Notebook oder Tablet. Beobachtende wählen, wem sie zusehen, und lesen Protokoll und Einsatzdaten. Rechte und Abläufe sind dieselben.
   - **Einweisung:** „Bedienung kennenlernen“ auf der Startseite öffnet eine erfundene Lage zum Mitmachen (Übungsleitung sieben, Teilnehmende acht Aufgaben), ohne Übungscode, ohne Verbindung zur laufenden Übung und ohne Speicherung. Der Rundgang unter „Hilfe“ zeigt in der laufenden Übung die Stellen der eigenen Ansicht, ändert nichts und endet mit Alarm, Auftrag oder Meldung. Beides startet nie von selbst.
2. **Taktische Zeichen:**
   - Alarmierte Fahrzeuge werden über Schnellzugriff-Chips im Einsatz-HUD auf der Platte positioniert (jeweils einmalig).
   - Freie taktische Zeichen werden per Klick oder Drag & Drop aus der linken Palette gesetzt und im **Objekt-Inspektor** bearbeitet (Funkrufname/Bezeichnung, Auftrag/Zusatzinfo, Drehung, Größe außer bei Fahrzeugen, Verdeckt-Status). Fahrzeuge lassen sich auch auf der Karte am Drehgriff drehen. Für Drehleitern der 30-m-Klasse zeigt die Karte auf Wunsch den Platzbedarf nach der HAUS-Regel (Abstützung, Drehbereich, Freiraum, Abstandskreise 7 m und 9 m). Der Leiterpark lässt sich mit 12 m Nennausladung ausfahren und in 45°-Schritten schwenken; das Fahrzeug steht so lange fest.
   - Der letzte eigene Schritt (Aufstellen, Verschieben, Drehen, Löschen, Zeichnen) lässt sich zurücknehmen, auch mehrmals nacheinander.
3. **Taktische Zeichnungen (in 2D):**
   - *B-Leitung* (blau) und *C-Leitung* (rot) als Schläuche mit Kupplungen im Abstand der Schlauchlängen, *Angriffs-/Vornahmepfeil*, *Bereich* mit *Arbeitsbereich* (rot), *Absperrbereich* (gelb), *Äußerer Bereich* (grün), *Freihand-Stift* und *Textnotiz*.
   - Vorhandene Zeichnungen lassen sich nachträglich ändern: verschieben, Punkte und Knicke ziehen, Radius und Notiztext ändern, Leitungen an- und abkuppeln.
   - **Schlauchlängen:** An jeder B- und C-Leitung stehen Länge und Anzahl der Schläuche, z. B. „B · 87 m · 5 Schläuche“ (B 20 m, C 15 m, aufgerundet). Gemessen wird in der Ebene, ohne Reserve, Höhenunterschiede und Stockwerke. Sehr kurze Leitungen zeigen die Angabe erst beim Antippen.
   - **Anschließen:** Leitungsenden rasten an Fahrzeugen, Wasserentnahmestellen, Verteilern, Tragkraftspritzen, Strahl- und Schaumrohren sowie Trupps ein, nicht an verdeckten Zeichen. Angeschlossene Fahrzeuge und Wasserentnahmestellen lassen sich erst wieder bewegen, wenn die Leitung entfernt ist, auch durch die Übungsleitung. Bei den übrigen Zeichen wandert das Leitungsende mit.
   - **Messen:** Punkte nacheinander antippen, angezeigt werden die Gesamtstrecke und der Schlauchbedarf („87 m · 5 B oder 6 C“). Die Messung sieht nur die messende Person, sie wird nicht übertragen, gespeichert oder im Debriefing festgehalten.
   - **Abkuppeln:** Wer ein Fahrzeug bewegen darf, darf auch fremde Leitungen an diesem Fahrzeug entfernen.

---

## 7. Verdeckte Lageelemente, POI & Erkundung

Verdeckte Elemente überträgt der Server erst mit dem Aufdecken an die Geräte der Teilnehmenden, vorher sind sie dort auch mit technischen Hilfsmitteln nicht auffindbar.

Um eine realistische Lageerkundung abzubilden, können Gefahrenpunkte und spezielle **POI – Erkundungspunkte** zunächst verborgen vorbereitet werden:
- **Aufdeckungsmodus „Automatisch bei Annäherung“:** Sobald Teilnehmende ein erkundungsfähiges Fahrzeug oder eine Einheit (z. B. Trupp, AGT, Gruppenführer, Löschfahrzeug, ELW) in den Umkreis des Objekts bringen (je Element **5 bis 150 m**, Vorgabe 28 m), wird das Objekt automatisch für alle sichtbar.
- **Aufdeckungsmodus „Nur manuell durch Übungsleitung“:** Das Objekt bleibt verborgen, bis die Übungsleitung es nach entsprechender Erkundungsmeldung manuell freigibt.
- **Erkundungsbilder:** Gefahren- und POI-Symbole können mit Fotos (PNG, JPG, WebP bis 8 MB aus Upload oder dauerhafter Bildbibliothek) verknüpft werden. Nach dem Aufdecken öffnet ein Bild-Badge am Symbol die Großansicht.

---

## 8. Funk, Befehlskette & Einsatzprotokoll

1. **Hierarchische Auftragskommunikation (Befehlskette):**
   - **Abwärts (Aufträge):** Einsatzleiter erteilen Aufträge an Einheitsführer; Einheitsführer erteilen Aufträge an unterstellte Fahrzeugführer. Aufträge erscheinen beim Empfänger als bestätigungspflichtiges Pop-up sowie als *Aktueller Auftrag* und werden über **Erledigt melden** abgeschlossen.
   - **Aufwärts (Meldungen):** Fahrzeugführer melden an ihren Einheitsführer; Einheitsführer melden an den Einsatzleiter.
   - **Fehlt eine Ebene:** Aufträge und Meldungen überspringen einen unbesetzten Vorgesetzten. Endet die Kette, tritt die Übungsleitung ein. Was auf sie wartet, steht in der Liste „Offen“ über dem Einsatzprotokoll.
2. **Leitstellenkommunikation:**
   - **Meldung der Leitstelle:** Die Übungsleitung sendet Funksprüche oder Lagebilder entweder als Broadcast an alle oder gezielt an ausgewählte Teilnehmende (mit Empfangsbestätigung).
   - **Lagemeldung & Nachalarm:** Berechtigte Führungskräfte senden Lagemeldungen (optional mit Alarmstufenerhöhung) und fordern Kräfte per **Nachalarm** an (60-Sekunden-Anfahrtscountdown bis zur Freigabe auf der Platte; ihn führt der Server, er läuft auch ohne den Anforderer weiter, das Eintreffen steht im Debriefing). Zusätzlich kann die Übungsleitung per Funk eingegangene Meldungen direkt im Einsatzprotokoll erfassen.
3. **Digitalfunk-Status (0–6) & Ausrückstärke:**
   - Führungskräfte setzen für ihre Fahrzeuge die Status `0` bis `6` (`0` = Prioritärer Sprechwunsch, `1` = Einsatzbereit über Funk, `2` = Einsatzbereit auf Wache, `3` = Einsatz übernommen / Anfahrt, `4` = Einsatzstelle erreicht, `5` = Sprechwunsch, `6` = Nicht einsatzbereit).
   - Bei **Status 3** wird die konkrete **Ausrückstärke** (`Führer/Mannschaft (PA-Träger)`, z. B. `1/8 (4PA)`) erfasst und für den Einsatz festgeschrieben. Wer mehrere Fahrzeuge führt, setzt den Status für alle in einem Schritt und gibt dabei je Fahrzeug eine eigene Stärke an.
   - Der Status folgt dem Einsatzablauf `2` → `3` → `4` → `1` → `2` und geht nie zurück; `5`, `6` und `0` sind jederzeit möglich. Beim Setzen für alle bleiben Fahrzeuge unverändert, die schon weiter sind.

---

## 9. Übungsende & Debriefing (Nachbesprechung)

Beim Beenden eines Einsatzes entscheidet die Übungsleitung zwischen **Platte leeren** oder **Debriefing starten**:
- **Übungsende:** Mit dem Debriefing endet die Übung. Teilnehmende und Beobachtende sehen „Übung beendet“, Eingaben zählen nicht mehr. Startet die Übungsleitung die Uhr wieder, geht die Übung weiter.
- **Chronologische Timeline & 2D/3D-Replay:** Alle relevanten Ereignisse (Alarmierung, Aufträge, Meldungen, Statuswechsel, Rollenwechsel, Aufdeckungen, Bewegungen, Zeichnungen, Wind und Wetter) werden mit Übungszeit aufgezeichnet. Jeder Eintrag rekonstruiert den damaligen Lage- und Kommunikationszustand und lässt sich per Zeitleiste oder Wiedergabe-Funktion in **2D und 3D** abspielen.
- **Mehrkriterien-Filter:** Filterung nach Ereignisart (*Führung, Aufträge, Meldungen, Status, Lage, Alarmierung*), Organisationsbezug (*Einsatzleitung, Einheit, Fahrzeug*) und *Nur Kommunikation*.
- **Live-Übertragung & Exporte:** Die Übungsleitung kann die Debriefing-Ansicht inklusive Kameraposition live auf alle Teilnehmergeräte übertragen. Alle Erkundungs- und Leitstellenbilder werden eingebettet, und das Debriefing kann im Archiv gespeichert sowie als **PNG**, **JSON**, eigenständige **HTML-Datei** oder **PDF / Druckansicht** exportiert werden.
