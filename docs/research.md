# Familienforschung

Im Editor öffnet **Forschung → Familienforschung** den aktuellen Stammbaum unter
`/research?treeId=…`. Derselbe Einstieg steht in den Kontobaum-Details bereit.
Der Zurück-Pfeil und die Personenlinks führen in genau diesen Baum zurück.

## Galerie

Vorhandene Personenbilder und neue Archivbilder erscheinen gemeinsam. Neue Bilder
können als PNG, JPEG, WebP, GIF oder AVIF bis 10 MiB hochgeladen werden. Titel,
Personenbezüge, Datum und optionale Ortskoordinaten sind bearbeitbar. Die Vorschau
ist ein modaler Dialog, der sich mit Escape schließen lässt. Bestehende
Personenbilder werden weiterhin im Personen-Editor gepflegt.

Fotos lassen sich auch direkt auf den Galeriebereich ziehen, einschließlich des
leeren Albums. Pro Ablage wird eine Datei eingelesen. Das Formular öffnet sich mit
Vorschau und Dateiname als Titel; gespeichert wird erst über **Foto speichern**.
Bei einem offenen Formular ersetzt die Ablage die Datei und erhält die Metadaten.

## Dokumente

Der Tab **Dokumente** sammelt beliebige Dateien bis 10 MiB, etwa PDF, Office-Dateien,
Textdateien, Bilder, Archive, Audio und Video, auch ohne bekannte Dateiendung.
Dokumente erhalten einen
Titel und optionale Personenbezüge. Sie lassen sich durchsuchen, herunterladen,
bearbeiten und nach Bestätigung entfernen. Dateien werden als Archivmedien gespeichert
und bleiben in GedFlow JSON, GEDCOM und der Baumhistorie erhalten. Sie erscheinen
nicht in der Fotogalerie. Originaldateiname und Dateiendung bleiben auch bei einer
Titeländerung erhalten. Neue Anhänge werden als binäre Downloads gespeichert;
auch HTML und SVG werden akzeptiert und nicht direkt in der Seite ausgeführt.
Bestehende PDF-Anhänge bleiben verfügbar.
Dateien lassen sich auf den Dokumentbereich ziehen. Titel und Personenbezüge
können vor **Dokument speichern** ergänzt werden. Während des Einlesens oder
Speicherns sowie bei reinem Lesezugriff sind Dateiablagen gesperrt. Die Dateiauswahl
über die bestehenden Schaltflächen bleibt per Tastatur nutzbar.

## Orte und Zeit

Der Tab **Orte** verwendet gespeicherte Koordinaten von Geburts-/Sterbeereignissen,
Wohnorten, weiteren Ereignissen und Archivbildern. Wohnorte erhalten im
Personen-Editor eine aufklappbare Koordinateneingabe. Pins öffnen die Personeninfos
mit Ereignisdatum, Lebensstatus und einem Sprung zum Stammbaum. Gemeinsame Orte
werden zusammengefasst, alle zugehörigen Personen bleiben im Popup erreichbar.
Das Popup trennt Personen durch eigene Abschnitte mit Name und Lebensstatus.
Geburt und Tod erscheinen mit Stern- und Kreuz-Icons samt zugänglichen Namen.
Die Aktionen zum Hervorheben und Öffnen im Stammbaum stehen als Icon-Buttons
mit Tooltips und mindestens 44 Pixel großen Bedienflächen unter den Lebensdaten.
Der aktuelle Kartenort wird
mit **An diesem Ort** gekennzeichnet. Doppelte Ereignisangaben entfallen, auch
Ereignisse ohne Datum bleiben erkennbar. Lange Listen scrollen innerhalb des
Popups mit einem schmalen Scrollbalken und Abstand zwischen Text und Scrollspur.
Ortsüberschrift und Schließen-Button bleiben oberhalb dieses Scrollbereichs
stehen, damit der Scrollbalken nicht in die Schließen-Fläche hineinragt.
Personen-Popups haben unabhängig von der Textlänge dieselbe Breite; auf schmalen
Bildschirmen wird sie gemeinsam an die verfügbare Breite angepasst.
Bei Personen mit mindestens zwei sichtbaren Kartenpositionen bietet das Popup
**Verbindungen hervorheben**. Die Verbindungslinie wird dicker und in den
Vordergrund gelegt; andere Linien, Richtungspfeile und nicht zugehörige Pins
werden abgeblendet. Gemeinsame Orte der ausgewählten Person bleiben sichtbar.
Der Kartenausschnitt und das geöffnete Popup bleiben bei der Auswahl erhalten.
Die Auswahl kann im Popup gewechselt oder über **Hervorhebung aufheben**
zurückgesetzt werden. Sie verändert keine Stammbaumdaten und gilt auch in der
Zeitansicht; die vorhandenen Filter und der Jahresregler gelten weiterhin.
Beim Überfahren einer Ereigniskarte oder beim Tastaturfokus auf einer Person
erscheint deren Verlauf vorübergehend hervorgehoben. Beim Verlassen kehrt die
angeklickte Auswahl zurück. Änderungen des Zeitraums oder der Filter löschen
diese Vorschau. Filter und ein Icon zum Aufheben der Auswahl liegen direkt in
der Kartenleiste; die Filter bleiben auch im Vollbild erreichbar.
Pins zeigen beim Überfahren oder Tastaturfokus eine abgeschwächte Vorschau
aller zugehörigen Personen: Linien werden leicht verstärkt, andere Verbindungen
bleiben deutlicher sichtbar als bei einer festen Auswahl. Beim Verlassen wird
die bisherige Auswahl wiederhergestellt.
Stationen derselben Person werden mit gerichteten Linien und Pfeilen verbunden;
undatierte oder ungefähre Reihenfolgen sind gestrichelt markiert. Diese Linien
sind keine rekonstruierten Reiserouten. Eine Personenliste unter der Karte entfällt.
Ortsnamen, einzelne Personen, Lebensstatus und Ortsarten können gefiltert werden.
Vollbild öffnet die Karte einschließlich Ortssuche (bei verweigertem Browser-Vollbild
als seitenfüllender Dialog mit Escape und Fokusführung); Strg+Scroll zoomt die Karte,
normales Scrollen bewegt die Seite.

Die Zeitansicht zeigt die Karte über einem Jahresregler. Sie berücksichtigt
Ereignisse bis zum gewählten Jahr einschließlich dieses Jahres. Jahresangaben
und Näherungen nutzen das angegebene Jahr; ihre ursprüngliche Schreibweise
bleibt erkennbar. Undatierte Einträge und Datumsbereiche werden hier ausgelassen.
Die Ortsliste erscheint nur in der Zeitansicht, neueste Einträge oben. Der Regler
zeigt alle 50 Jahre einen markierten Kalenderwert und dazwischen kleinere,
unbeschriftete Zehnjahresstriche, ohne seine Datengrenzen zu ändern.
Koordinaten müssen numerisch und innerhalb der geografischen Grenzen liegen.
Bei aktivierter Karte werden fehlende Koordinaten von Geburts- und Sterbeorten
automatisch gesucht und im bearbeitbaren Stammbaum gespeichert. Bereits gesetzte
Positionen bleiben erhalten. Die ursprüngliche Ortsangabe bleibt unverändert;
bei historischen Angaben mit `|` wird zuerst der heutige Name rechts davon gesucht.
Gleiche Orte werden gemeinsam zugeordnet. Ein eindeutiger Treffer der vollständigen
einfachen Ortsangabe wird übernommen; bei mehreren Treffern erscheint **Orte prüfen**.
Historische Angaben mit `|` suchen zuerst den heutigen Namen und danach den alten
Siedlungsnamen im heutigen Land. Bekannte Ländercodes wie `BRA` und `POL` werden für
die Suche ausgeschrieben. `UA-51` wird als Odessa/Ukraine aufgelöst (siehe die
[amtliche Zuordnung](https://assets.publishing.service.gov.uk/media/68f0de991c9076042263ef60/Ukraine_Toponymic_Factfile.pdf)).
Kürzere Varianten lassen unbekannte Verwaltungsebenen schrittweise weg. Pro Ortsangabe
entstehen höchstens zwölf unterschiedliche Suchabfragen; erste Treffer beenden die
Suchfolge. Historische oder verkürzte Treffer werden auch bei nur einem Ergebnis
zur Bestätigung angeboten. Automatische und bearbeitete Suchen verwenden dieselbe
Suchfolge, denselben Cache und dieselbe begrenzte Anfragewarteschlange. Über
**Position bearbeiten** lässt sich direkt dort ein anderer Suchbegriff verwenden
oder eine Position über Breitengrad und Längengrad eingeben. Der Suchbegriff und
der Treffername ersetzen die ursprüngliche Ortsangabe nicht. Die Zuordnung ergänzt
fehlende Koordinaten bei passenden Geburts-, Sterbe-, Wohnort- und Ereigniseinträgen
aller Personen; vorhandene gültige Positionen und Ortsmetadaten bleiben erhalten.
Reiner Lesezugriff
löst keine automatische Änderung aus.

Such- und Rückwärtssuche bevorzugen deutsche Ortsnamen, danach englische oder
vorhandene lokale Bezeichnungen. Ältere Browser-Suchcaches ohne Sprachpräferenz
werden nicht weiterverwendet. Bei mehreren Treffern steht der wahrscheinlichste
Vorschlag zuerst und ist mit Text und Rahmen markiert. Er wird anhand gemeinsamer
Ortsnamen und Regionsangaben in der ursprünglichen Ortsangabe gewichtet. Dabei
werden auch historische und anderssprachige Namensvarianten des Suchdiensts
berücksichtigt; die
übereinstimmenden Wörter werden angezeigt. Bei Gleichstand bleibt die Reihenfolge
des Suchdiensts erhalten und wird als solche erklärt. Der Vorschlag wird bei
mehreren Treffern nicht automatisch gespeichert.

OpenStreetMap-Kacheln laden nach **Karte anzeigen** oder bei einer zuvor gespeicherten
Zustimmung. Die erstmalige Auswahl erscheint als Popup mittig im Kartenbereich.
Zustimmung und Ablehnung werden für ein Jahr in einem Präferenz-Cookie gespeichert;
das Zahnrad öffnet die Auswahl erneut. Bereits vorhandene lokale Entscheidungen
werden übernommen. Ein eigener Sonne-/Mond-Schalter speichert das helle oder dunkle
Kartendesign unabhängig vom Seitentheme. Beide Präferenzen enthalten keine
Personen- oder Ortsdaten. Bei blockierten Cookies dient lokaler Speicher als Rückfall.
Der Anbieter erhält den
betrachteten Kartenausschnitt und die üblichen Verbindungsdaten, keine
Personennamen oder Ortsbezeichnungen. Die lokale Suche filtert gespeicherte Ortsnamen.
Die manuelle und automatische Ortssuche sendet ausschließlich Ortsnamen an
Nominatim, keine Personennamen, Lebensdaten oder ganzen Stammbaumdokumente.
Such- und Rückwärtssuche laufen über eine gemeinsame Serverwarteschlange mit
mindestens 1100 ms Abstand, 10 Sekunden Provider-Timeout und begrenzter Warteschlange.
Neue Provider-Abfragen sind pro IP und zusätzlich pro angemeldetem Konto auf
zwei gleichzeitig ausstehende und 30 neue Abfragen pro Minute begrenzt. Such-
und Rückwärtssuche teilen diese Limits; Cache-Treffer und bereits laufende gleiche
Abfragen erzeugen keine zusätzliche Provider-Arbeit. Ein einzelner Client kann
dadurch nicht die gemeinsame Warteschlange mit 50 Plätzen belegen. Bei Erreichen
des Minutenlimits kann die Suche nach Ablauf des Zeitfensters erneut gestartet
werden. Nutzer hinter demselben NAT teilen das IP-Limit. Die Adresse stammt aus
Express beziehungsweise der Socket-Verbindung; nur ausdrücklich konfigurierte
vertrauenswürdige Proxys dürfen die ausgewertete Weiterleitungsadresse bestimmen.
Die Zähler bleiben pro Prozess im Speicher; mehrere Serverinstanzen benötigen
zusätzlich einen gemeinsamen Edge-Limiter für ihre aggregierte Provider-Nutzung.
Suchergebnisse einschließlich erfolgloser Suchen werden serverseitig für 24 Stunden
und im Browser für 30 Tage (Treffer) beziehungsweise 7 Tage (ohne Treffer) gespeichert.
Die Anwendung fragt nicht periodisch im Hintergrund nach. Das öffentliche Angebot
eignet sich für kleine, gelegentliche Bestände auf einer einzelnen Serverinstanz;
für größere oder regelmäßige Importe und mehrere Instanzen ist ein eigener oder
entsprechend belastbarer Provider erforderlich.

`GEDFLOW_GEOCODING_URL` kann den Provider auf dem Server ohne Codeänderung ersetzen.
Ein Wert wie `https://example.org/api/search` verwendet für die Rückwärtssuche
`/api/reverse`; eine Basis mit abschließendem `/api/` verwendet `/api/search` und
`/api/reverse`. Antworten müssen das Nominatim-Format verwenden.
Siehe [Nominatim-Nutzungsregeln](https://operations.osmfoundation.org/policies/nominatim/)
und [Fullscreen API](https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API).

## Notizen und Quellen

Notizen enthalten Titel, Freitext, optionale übergeordnete Notiz, Personenbezüge
und Quellen mit Titel, HTTP(S)-Link und Zitat/Fundstelle. Hierarchische Zyklen
sind unzulässig. Wird eine Notiz entfernt, rücken ihre Unternotizen eine Ebene
nach oben. Personenlinks öffnen die betreffende Person im Editor.

## Speicherung und Datenschutz

Forschungsdaten gehören zum jeweiligen privaten Stammbaum. Eigentümer und
Bearbeiter dürfen sie lesen und ändern. Betrachter erhalten diese sensiblen
Notizen und Medien nicht. Fremde Konten können sie weder lesen noch ändern.
Die bestehenden Revisionsprüfungen verhindern das Überschreiben neuerer
Kontobearbeitungen. Gastdaten nutzen denselben temporären Browserspeicher und
dieselben Ablauf-/Löschregeln wie der Editor; sie werden nicht automatisch
einem Konto zugeordnet.

Das GedFlow-Dokument speichert sie unter `tree.research` mit `notes` und `media`.
Die normalisierten Tabellen `genealogy_research_note` und
`genealogy_research_media` sind baumbezogen und werden beim Löschen des Baums
mit entfernt. **Vor dem Start einer bestehenden Installation `bun run db:migrate`
ausführen**; Migration `0010_unusual_hobgoblin` ergänzt diese Tabellen. Bestehende
Installationen mit manuell erzeugtem Schema benötigen eine konsistente
Migrationshistorie; keine produktive Datenbank durch Zurücksetzen reparieren.

Die Exportdialoge für GedFlow JSON und GEDCOM bieten **Forschungsbereich einschließen**,
standardmäßig aktiviert. Die Option umfasst zusätzliche Fotos, Dokumente, Notizen,
Quellen und Verknüpfungen unter `tree.research`. Wird sie abgewählt, fehlen diese Daten
auch in den mitexportierten Versionsständen und verschachtelten Archiven. Gespeicherte
Forschungsdaten sowie Personendaten und direkt dort hinterlegte Bilder bleiben erhalten.
Die JSON-Größenschätzung berücksichtigt die Auswahl. GEDCOM bietet dieselbe Auswahl
vor dem Download; Layout und Versionsverlauf bleiben Optionen des JSON-Exports.
GEDCOM 5.5.1 nutzt die Header-Erweiterung `_GEDFLOW_RESEARCH` mit `CONC`-Fortsetzungen;
Personen-IDs werden beim Export angepasst. Fremdprogramme können diese Erweiterung
ignorieren. Beim ergänzenden Import werden kollidierende Notiz-/Medien-IDs sowie
Personenbezüge neu zugeordnet. Beim Löschen einer Person bleiben ihre historischen
Notizen und Archivbilder erhalten; nur die Verknüpfung zur gelöschten Person entfällt.

Mitexportierte Versionsverläufe verwenden ein kompaktes Archivformat, das gleiche
Bilder und Datensätze nur einmal speichert. Beim Ausschließen des Forschungsbereichs
werden auch die Archivverzeichnisse neu aufgebaut; entfernte Forschungsdaten bleiben
nicht als ungenutzte Einträge enthalten. Der Import unterstützt weiterhin ältere
Dateien mit vollständig gespeicherten Versionsständen.

## Prüfungen

Die fünf Forschungsansichten teilen Navigation, Suchauswahl und die GedFlow-Farbwelt.
Die Galerie stellt Fotos vollständig dar; das Notizbuch trennt Text und Quellen auf
breiten Bildschirmen. Auf schmalen Ansichten rücken Quellen unter den Text.
Die Zeitansicht behält alle 50-Jahres-Striche bei und dünnt bei langen Zeiträumen
die Beschriftungen aus. Der kompakte Zeitregler bleibt auch bei leerer oder
deaktivierter Karte am unteren Bildschirmrand. Am Inhaltsende bleibt Platz zum
Lesen der letzten Einträge. Die Kartenfreigabe erscheint über dem Regler.
Animationen beachten die Einstellung für reduzierte Bewegung.

Mobile Prüfungen unter `apps/web/domain-tests/research-mobile.browser.ts`
verwenden einen isolierten Gastbaum mit langen Titeln, Ortsnamen und verschachtelten
Notizen. Geprüft werden 320×740, 390×844, 768×1024 und 740×360 CSS-Pixel:
alle fünf Ansichten, Eingabeformulare, Fotovorschau, Touch-Flächen sowie Karten-Popups.
Der Zeitregler trennt mobil Jahr und Eintragszahl; Schaltflächen und Pins bieten
44-Pixel-Bedienflächen. Dropdowns bleiben innerhalb des Forschungsbereichs bzw.
des Vollbildrahmens und behalten beim Weitergehen mit Tab die Fokusreihenfolge.
Die Browserprüfung ersetzt keinen Test auf einem physischen iOS-/Android-Gerät.
Der mobile Designcheck `checkResearchMobileDesign()` prüft zusätzlich die kompakte
beschriftete Bereichsleiste: Alle fünf Bereiche stehen ohne seitliches Scrollen
in zwei Zeilen, mit drei Bereichen oben und zwei unten. Der allgemeine Workspace-Untertitel und die
Drag-Hinweise entfallen auf schmalen Ansichten. Im Fotoarchiv teilen sich
Personenfilter und Anzahl eine Zeile; lange Verzeichnistitel im Notizbuch
beanspruchen höchstens zwei Zeilen. Die vollständigen Namen bleiben zugänglich.

Gezielte Tests liegen unter `apps/web/domain-tests/research-*.test.*`,
`residence-location.test.tsx` und `apps/server/tests/research-storage.test.ts`.
Sie prüfen unter anderem Hierarchien, sichere Links, Orts-/Datumsgrenzen,
Export-Roundtrips, Speichererhalt, Historie und serverseitige Berechtigungen.
