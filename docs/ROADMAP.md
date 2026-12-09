# GedFlow Roadmap

Verbindliche Produktliste nach Nutzerprioritäten. Diese Roadmap liegt im aktiven
Git-Repository. Sie ersetzt für die weitere Umsetzung die ältere Planung im
übergeordneten Dokumentationsordner. Stand: 08.12.2026.

Status: **Offen**, **Teilweise umgesetzt**, **Umgesetzt**.
Ein vorhandener Teilbereich bedeutet noch nicht, dass der gesamte Punkt fertig ist.

## Aktueller Einstieg: kleine abgeschlossene Erweiterungen

- **Punkt 11 – Umgesetzt:** optional geringere Karten-Deckkraft für verstorbene
  Personen. Standardmäßig aus; die Einstellung bleibt in diesem Browser erhalten.
  Personen mit einem Geburtsdatum vor mehr als 130 Jahren gelten für die Anzeige
  ebenfalls als verstorben, auch bei explizitem Status „lebend“. Bei reinen
  Jahresangaben wird konservativ das Jahresende verwendet. Ansonsten hat expliziter
  Lebensstatus Vorrang vor Sterbe-/Bestattungsereignissen. Personen ohne entsprechende
  Information bleiben unverändert. Auswahl und Hover machen
  die Karte wieder vollständig sichtbar; Positionen und Verbindungspfade bleiben erhalten.
- **Punkt 4 – Umgesetzt im bestätigten Umfang:** weitere Namen, Beruf, Wohnorte,
  Ereignisse, Abschlüsse und sichere HTTP(S)-Links sind bearbeitbar. Die Daten
  überstehen GedFlow-/GEDCOM-Austausch. Toggle direkt an der Death-Sektion: aus =
  lebendig/Felder verborgen, an = verstorben/Felder sichtbar. Vorhandene Sterbedaten
  bleiben beim Ausblenden erhalten. Speicherung und GedFlow-Import/Export nutzen das
  bestehende `isLiving`-Feld. Weitere zukünftige Felder werden gesondert konkretisiert.
- **Punkt 5 – Umgesetzt:** Non-binary (`NB`) und Other (`O`) zusätzlich zu
  männlich, weiblich und unbekannt. Gemeinsame Validierung für API und Editor,
  lila Karten für NB/O und verständliche Änderungsverlauf-Texte. GedFlow JSON bewahrt
  alle Werte; GEDCOM 5.5.1 verwendet für NB/O `SEX U` plus `_GEDFLOW_GENDER`.
- **Punkt 3 – Umgesetzt:** Personen über Add person unabhängig von bestehenden
  Verbindungen anlegen. New tree startet leer; die erste Person wird Root und
  bestimmt den manuellen Baumnamen. Weitere Personen öffnen direkt den Editor.
  Speicherung und Änderungsverlauf funktionieren für Gast- und Kontobäume.
- **Punkt 6 – Umgesetzt:** Personen nach Bestätigung löschen. Verbindungen,
  Familienmetadaten und zugeordnete Bilder werden im aktuellen Baum entfernt,
  andere Personen bleiben erhalten. Root-Auswahl und leerer Baum werden behandelt;
  gelöschte Personen sind über den Verlauf wiederherstellbar.
- **Punkt 7 – Umgesetzt:** weiteren GEDCOM-/GedFlow-Baum ergänzend importieren,
  getrennte Komponenten gemeinsam anzeigen und über Beziehungen verknüpfen.
- **Punkt 8 – Umgesetzt:** konfigurierbarer SMTP-/HTTP-Versand für Verifikation,
  Passwort-Reset und bestätigte E-Mail-Änderungen. Siehe [E-Mail-Einrichtung](email.md).
- **Punkt 9 – Umgesetzt:** Profil, Passwort/2FA/Passkeys, Kontoexport und bestätigte
  Kontolöschung. Siehe [Kontodaten](account-data.md).
- **Punkt 10 – Umgesetzt:** private Einladungslinks, Eigentümer/Bearbeiter/Betrachter,
  Widerruf, gemeinsame History und serverseitiger Schutz lebender Personen.
  Siehe [Freigaben](tree-sharing.md). Punkte 1, 2, 4 und 12 sind jetzt im
  bestätigten Umfang umgesetzt. Punkt 13 ist mit Galerie, Ortswechseln,
  Zeitansicht und verknüpften Forschungsnotizen umgesetzt.
  Live-Änderungen, Personensperren mit Präsenz-Avataren und Rechte-Popup sowie
  gemeinsame Layout-Ergebnisse sind für eine API-Instanz umgesetzt.

## Produktumfang

### 1. Mehr Relationstypen — Umgesetzt

Weitere Beziehungstypen anbieten und ihre Bedeutung in Speicherung, Import,
Export und Darstellung erhalten. Beziehungstyp und visuellen Pfadstil trennen.
Vorhanden: biologische, Adoptiv-, Pflege-, Stief- und Vormundschaftsbeziehungen
sowie Partnerschaft, Ehe, Trennung und Scheidung. Eigene Typen werden mit stabilen
IDs in den Graph-Einstellungen des Editors und des Kontobaums verwaltet. Auch
ungenutzte Definitionen und leere Bäume überstehen Export/Import; GEDCOM nutzt
dafür dokumentierte Erweiterungsfelder. Siehe [Beziehungen](relationships.md).

### 2. Bestehende Relationen bearbeiten — Umgesetzt

Bestehende Beziehungen auswählen und Typ, Beteiligte und weitere Daten bearbeiten.
Vorhandene Beziehungen und Datumsfelder auf eine vollständige Bearbeitung prüfen.
Der Beziehungeneditor bearbeitet einzelne Fakten anhand ihrer stabilen ID:
Typ, Beteiligte, Eltern-/Kindrollen und Anfangs-/Enddatum. Mehrere Fakten zwischen
denselben Personen bleiben erhalten; Löschen entfernt nur den gewählten Fakt.
Fehlende Personen, doppelte Rollen und Hierarchiezyklen werden abgefangen.

### 3. Neue Personen anlegen — Umgesetzt

Eigenständiger Anlegeablauf über den Plus-Button unten rechts und im leeren Stammbaum.
Der Dialog nutzt dieselben Detailfelder wie der Editor: Name, Geschlecht,
Geburts-/Sterbedaten und Orte mit Karten-Picker, Lebensstatus, Notizen und Bilder
mit Profilbildauswahl. Nur der Name ist erforderlich. War eine Person ausgewählt,
wird explizit nach Partner/Elternteil/Kind dieser Person oder keiner Beziehung
gefragt. Optionale Beziehungsdaten sowie die Person werden gemeinsam gespeichert.
Abbrechen legt nichts an. Anschließend öffnet der Personen-Editor.
Neue Personen erhalten keine impliziten Verbindungen. Die erste Person wird Root
und bestimmt den automatischen Namen eines manuellen Baums. Spätere Anlagen
behalten diesen Namen und die bisherigen Personen bei. Der View zeigt danach
alle Personen; Speicherung, History und erneuter Export bewahren neue Einträge.

### 4. Mehr Daten für Personen — Umgesetzt im bestätigten Umfang

Weitere Personenfelder ergänzen und verlustfrei speichern/exportieren.
Vorhanden sind unter anderem Name, Geburts-/Sterbedaten und -orte, Notizen,
Bilder sowie ein expliziter Lebensstatus. Ergänzt sind weitere typisierte Namen,
Beruf, Wohnorte mit Zeitangaben, Ereignisse, Bildung/Abschlüsse und beschriftete
Links. Importierte Anmerkungen und Originaldaten bleiben beim Bearbeiten erhalten.
Links sind nur als vollständige HTTP(S)-Adressen klickbar.

### 5. Weitere Geschlechtsoptionen — Umgesetzt

Non-binary und Other zusätzlich zu männlich, weiblich und unbekannt anbieten.
Die Auswahl übersteht Import, Speicherung, Export und Darstellung. Beim
GEDCOM-Austausch nutzt GedFlow ein eigenes Erweiterungsfeld; andere Programme
müssen dieses Feld unterstützen, um die zusätzlichen Werte zu erhalten.

### 6. Personen löschen — Umgesetzt

Delete person im Personen-Editor öffnet den bestehenden Bestätigungsdialog mit
dem Namen der Person. Erst nach erfolgreicher Speicherung wird die Ansicht
aktualisiert. Direkte und importierte Familienbeziehungen werden konsistent
bereinigt; andere Personen werden weder gelöscht noch automatisch verbunden.
Verbleibende Komponenten bleiben sichtbar. Beim Löschen der Root-Person wird
eine neue gültige Root gewählt; ohne Personen bleibt der Baum leer und nutzbar.
Die History speichert die Löschung und kann Personen samt Details, Beziehungen
und Bildern wiederherstellen. Das gilt für Gast- und Kontobäume.
Nach Beziehungen und Löschungen optimiert das Backend betroffene Familiengruppen
kurz lokal: kürzere Linien und weniger unnötige Abstände, ohne unbeteiligte Karten
zu verschieben. Die zusätzliche Suche hat ein Budget von 120 ms und übernimmt
nur bessere, kollisionsgeprüfte Kandidaten. Benötigte neue Generationsebenen
werden weiterhin durch die reguläre Layoutberechnung angelegt.

### 7. Mehrere unverbundene Graphen in einer Ansicht — Umgesetzt

Getrennte Komponenten gemeinsam darstellen und bearbeiten können. Beispiele:
eine Verbindungsperson wird getrennt oder gelöscht; ein zweiter Baum wird importiert,
um beide später zu verknüpfen. Import darf den bestehenden Baum dabei nicht ersetzen.
Getrennte Personen und Komponenten werden in der Gesamtansicht angezeigt, auch
nach dem Löschen einer Verbindungsperson. Beim Import in einen geöffneten Baum
fragt ein Dialog, ob die Datei den Baum wechseln oder ergänzen soll. Ergänzen
behält Personen, Root, Namen und History des aktuellen Gast-/Kontobaums bei.
Importierte Personen-, Familien- und Bild-IDs erhalten einen separaten Namensraum;
gleiche Quell-IDs oder gleiche Namen führen nicht zu automatischer Zusammenführung.
Der gemeinsame Graph wird neu angeordnet und gespeichert. Mit den bestehenden
Partner-/Eltern-/Kindbeziehungen lassen sich die Komponenten anschließend verbinden.
Der ergänzende Import lässt sich als eine Änderung im Verlauf rückgängig machen.
Positionierung und Historie der zweiten Datei werden beim Ergänzen nicht übernommen;
beim Öffnen als anderem Baum werden diese Extras weiterhin wiederhergestellt.

### 8. E-Mail-Endpunkt konfigurieren — Umgesetzt

E-Mail-Versand für Verifikation, Passwortzurücksetzung und weitere Kontoabläufe
konfigurierbar machen. Zugangsdaten über die Serverkonfiguration verwalten.
Vorhanden: optionaler SMTP-Versand (auch Plesk) mit E-Mail-Benutzername,
Postfachpasswort und STARTTLS/TLS oder HTTP-Versand mit Absender, Bearer-Key, Timeout und
konfigurierbarer Verifikationspflicht. Auth-Tokens kommen aus Better Auth;
Reset-Links sind befristet und einmalig, ein Reset widerruft vorhandene Sitzungen.
Account bietet Verifikation erneut senden und bestätigten E-Mail-Wechsel;
Forgot password führt zur Reset-Seite. Ohne Konfiguration bleibt der bisherige
Login nutzbar. Die tatsächliche Zustellung benötigt einen eingerichteten
SMTP-Server oder E-Mail-Endpunkt; lokale Tests simulieren beide Versandwege.

### 9. Vollständige Profil- und Kontoverwaltung — Umgesetzt

Profilverwaltung vervollständigen sowie Kontoexport und Kontolöschung bereitstellen.
Vorhandene Profil-/Kontoeinstellungen bleiben die Grundlage.
E-Mail-Änderungen mit Bestätigungslink sind bereits über Punkt 8 verfügbar;
Passwortänderung, Authenticator-2FA mit Wiederherstellungscodes und Passkeys sind
über Account → Security verfügbar. Account → Your data bietet einen privaten
Kontoarchiv-Download mit eigenen Bäumen und Historie sowie die dauerhafte Löschung
nach Passwortprüfung und Eingabe von DELETE. Sitzungen und MCP-Verbindungen werden
widerrufen; andere Konten und lokale Gastdaten bleiben erhalten. Das Kontoarchiv
ist kein Einzelbaum-Importformat. Siehe [Kontodaten](account-data.md).

### 10. Teilen und Zusammenarbeit — Umgesetzt

Einladungen, Rollen, Widerruf, gemeinsamen Änderungsverlauf und Schutz lebender
Personen ermöglichen. Bestehende Tree-History als Grundlage verwenden;
gleichzeitige Änderungen und Konflikte ausdrücklich berücksichtigen.
Eigentümer erstellen sieben Tage gültige, einmalige Einladungslinks für eine
verifizierte E-Mail-Adresse. Bearbeiter haben vollständigen Zugriff samt History;
Betrachter sehen nur verstorbene Personen ohne private Zusatzdaten. Rollenwechsel,
Einladungswiderruf und Zugriffsende werden serverseitig beim nächsten Aufruf geprüft.
Gleichzeitige Änderungen werden über erwartete Revisionen abgesichert. Links werden
manuell geteilt; Echtzeit-Präsenz und automatisches Zusammenführen bleiben spätere
Erweiterungen. Siehe [Freigaben](tree-sharing.md).

### 11. Verstorbene Personen dezenter anzeigen — Umgesetzt

Toggle für geringere Deckkraft verstorbener Personen; siehe aktuellen Einstieg.

### 12. Statistikseite — Umgesetzt

Personenzahl, summierte Lebensjahre, Durchschnittsalter und weitere Baumstatistiken.
Beiträge pro Nutzer auswerten, etwa wer wie viele Personen angelegt hat.
Unbekannte/ungefähre Datumsangaben und lebende/verstorbene Personen transparent behandeln.
Verfügbar als Statistik-Tab, in Kontobaum-Details und unter `/statistics`.
Alterswerte verwenden nur vollständige, exakte Daten; ausgeschlossene Personen
und Berechnungsregeln werden angezeigt. Kontobeiträge sind nur für Eigentümer
und Bearbeiter sichtbar; importierte fremde Historie wird niemandem zugeschrieben.
Gastdaten bleiben auch auf der Statistikseite temporär. Siehe [Statistik](statistics.md).

### 13. Langfristige Ansichten und Wissenssammlung — Umgesetzt

- Bildergalerie mit Geolocation und Kartenansicht für Bilder.
- Familienumzüge/Ortswechsel visualisieren: Geburts-/Sterbeorte markieren und
  mit Pfaden verbinden.
- Zeitansicht: Timeline unten, Graph oder Karte darüber; zeitlich passende Daten anzeigen.
- Allgemeiner Notizbereich mit Unternotizen und Verknüpfungen zu Quellen.

Verfügbar unter `/research`, im Forschung-Tab des Editors und über die
Kontobaum-Details. Bilder können Personen, Datum und Koordinaten erhalten.
Die Ortskarte verbindet datierte Lebensstationen; die Zeitansicht zeigt die
bis zum gewählten Jahr erfassten Ereignisse. Ortsangaben ohne Koordinaten
bleiben in der Liste sichtbar. Notizen unterstützen Hierarchie, Personenlinks
und Quellenzitate. Forschungsdaten bleiben privat, werden versioniert und
in GedFlow JSON sowie einer GEDCOM-Erweiterung mitgespeichert.
Siehe [Familienforschung](research.md).

## Bereits vorhandene Grundlage

- GedFlow-Import/Export mit optionaler Positionierung inklusive Verbindungspfaden.
- Optionaler Export und Wiederherstellung der Versionshistorie.
- Gastdaten, private Kontobäume, Baumbenennung und vorhandene Personen-/Beziehungsbearbeitung.
- Lokale Nutzerdatenbank und generierte Debugdateien werden nicht versioniert.

## Technische Begleitaufgaben

- Git-Remote einrichten und den vorhandenen Stand extern sichern.
- Bun-/Turbo-Aktualisierung und anschließende Prüfung von Build und Tests.
- Fehler des vollständigen TypeScript-Checks in den Abhängigkeiten beheben.
- Vor einer Veröffentlichung ältere Git-Commits mit enthaltenen Nutzerdaten prüfen;
  das Entfernen der aktuellen Datenbank aus Git entfernt keine historischen Kopien.
