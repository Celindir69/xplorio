# Xplorio einrichten

Xplorio wurde ursprünglich als Plugin für Volumio entwickelt und ist inzwischen ein eigenständiges Frontend für MPD.
Es gibt vier Wege:
- **Mac:** als eigenes Programm, Xplorio4Mac, eingerichtet von einem Installationsskript ([Als Mac-Programm](#als-mac-programm)).
- **Windows 10 und 11:** Xplorio4Win ([Unter Windows](#unter-windows)).
- **Linux:** Xplorio4Linux, ein Installationsskript ([Unter Linux](#unter-linux)).
- **Volumio:** als Plugin, wie im Folgenden beschrieben.

Linux ohne Volumio lässt sich auch von Hand einrichten ([Ohne Volumio: nur MPD](#ohne-volumio-nur-mpd)). Die meisten
Abschnitte unten gelten für alle Wege; was nur mit Volumio oder nur ohne gilt, steht jeweils dabei.

Als Plugin legt Xplorio nichts unter `/volumio` ab, Volumios Prüfung vor einem System-Update bleibt also
intakt. Das Plugin liefert die Oberfläche über einen eigenen Webserver auf Port 4040 aus. Webserver, Tag-Dienst und
Rotel-Bridge laufen als eigene systemd-Dienste (`xplorio-web`, `xplorio-tags`, `xplorio-rotel`), wie Volumio es für Plugins
vorgibt: `install.sh` richtet sie ein, das Plugin startet sie beim Einschalten und stoppt sie beim Ausschalten. Was unter
Volumio 2 anders ist, steht unter [Volumio 2](#volumio-2).

## Installieren
Anmerkung: Derzeit noch nicht im Plugin-Store verfügbar. 

Im Plugin-Store von Volumio: Plugins > Plugins suchen > Xplorio > Installieren, danach unter Installierte Plugins
einschalten. Xplorio ist dann unter `http://<player>:4040/` erreichbar; der Knopf „Xplorio öffnen“ auf der
Einstellungsseite führt dorthin.

**Ohne Plugin-Store** (Volumio 2 oder zum Testen eines Branches) mit `xplorio-deploy` per ssh:
```bash
curl -fsSL https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/xplorio-deploy.sh | sudo tee /usr/local/bin/xplorio-deploy >/dev/null
sudo chmod +x /usr/local/bin/xplorio-deploy
sudo xplorio-deploy                  # main installieren oder aktualisieren; mit Branch: sudo xplorio-deploy <branch>
```
| Aufruf | Wirkung |
|---|---|
| `sudo xplorio-deploy` | Plugin aus `main` installieren oder aktualisieren |
| `sudo xplorio-deploy <branch>` | einen anderen Branch, z. B. zum Testen vor dem Merge |
| `sudo xplorio-deploy -n <branch>` | nur sagen, was passieren würde |
| `sudo xplorio-deploy --password` | Passwort für die Seite „System“ neu setzen, falls es vergessen ist |

`xplorio-deploy` stellt das Plugin mit `tools/make-plugin.sh` zusammen (Plugin-Dateien aus `plugin/`, Oberfläche und
Dienste in `app/`) und installiert es über Volumios eigene Schnittstelle, wie die Plugin-Seite in Volumio. `volumio plugin
install` bleibt auf manchen Volumio-2-Geräten (z. B. MX-Stream) hängen. Beim ersten Mal das Plugin danach in Volumio
einschalten; nach einem Update startet `xplorio-deploy` Volumio neu, damit die neue Version gleich wirkt (die Wiedergabe
stoppt dabei kurz). Das Menü zeigt unten unter Logo und Namen den installierten Stand (Branch, Commit und Datum).

Xplorio liegt ganz auf dem Player: Ist er nicht erreichbar (etwa unterwegs außerhalb des Heimnetzes), zeigt der Browser
seine Fehlerseite und die Web-App auf dem Home-Bildschirm bleibt einfach schwarz. Von unterwegs geht es nur über ein VPN
ins Heimnetz. Nach einem Update lädt der Browser die neuen Dateien von selbst.

## Einstellungen
Alles Nötige steht auf der Einstellungsseite des Plugins (Plugins > Installierte Plugins > Xplorio), ssh und Konsole
braucht es dafür nicht:
- **Grundeinstellungen:** Port, Tag-Dienst ein/aus, Sprache, hell/dunkel; dazu ein Knopf, der Xplorio öffnet.
- **Funktionen:** Verlauf, Erscheinungstage, Stimmungs-Tags, Farbstimmung, m4a-Codec und m4a als verlustfrei, TIDAL, Qobuz,
  HIGHRESAUDIO und Spotify (automatisch, immer oder nie) und weitere Namen des Players (`ALLOWED_HOSTS`).
- **Rotel-Verstärker:** Rotel-Bridge ein/aus, Modell, Adresse des Verstärkers und auf Wunsch eigene Namen der Eingänge, z. B.
  `aux=Plattenspieler/phono, opt1=TV` (Symbol hinter dem Schrägstrich, optional).
- **Last.fm:** [Last.fm-Zugang](#lastfm-zugang) (API-Key und Shared Secret). Das Plugin schreibt beides nach
  `/data/xplorio/data/keys.json`; die Seite zeigt danach nur „Gespeichert“, ein leeres Feld behält den gespeicherten Wert,
  „Last.fm-Zugang löschen“ entfernt beide.
- **Passwort:** Passwort für die Seite „System“ (mindestens 4 Zeichen, leer lassen behält es; ist eines gesetzt, geht
  Ändern nur mit dem bisherigen, vergessen: `sudo xplorio-deploy --password`).

Musikordner, in die Volumio nicht schreiben darf, nennt die Seite beim Tag-Dienst; dort scheitert der Tag-Editor.

Das Plugin schreibt aus diesen Werten `app/web/config.local.js`, die Oberfläche und Dienste lesen. Wer mehr einstellen will
(z. B. `ROTEL_PROFILE` für einen anderen Verstärker), legt das in `/data/xplorio/config.local.js` ab, Vorlage
[`web/config.local.js.example`](../web/config.local.js.example): Das Plugin übernimmt die Datei vor den Werten der
Einstellungsseite, die Seite hat also Vorrang. Eine fehlerhafte Datei lässt es weg und sagt das auf der Einstellungsseite.
Nach einer Änderung das Plugin einmal aus- und wieder einschalten. Die Einstellungen der Dienste (Port, Pfade) schreibt das
Plugin nach `/tmp/xplorio/`. Daten, Verlauf, Passwort und Last.fm-Zugang bleiben in `/data/xplorio/data/`, auch wenn das
Plugin aktualisiert oder entfernt wird. Beim Deinstallieren löscht das Plugin nur Logs, Caches und Laufzeitdateien (Bilder,
Bibliothekslisten, Prüfergebnis), die es bei Bedarf neu anlegt. Wer alles entfernen will, löscht danach `/data/xplorio` von Hand.

### Hell und dunkel
Die Oberfläche folgt der Einstellung des Geräts (hell oder dunkel) und wechselt mit, wenn das Gerät umschaltet.
Fest einstellen auf der Einstellungsseite; zum Ausprobieren `?theme=light` in der Adresse.
Das gilt auch für die Bühnenansicht auf großen Bildschirmen.

### Sprache
Die Oberfläche gibt es auf Deutsch, Englisch, Französisch, Spanisch und Italienisch. Sie übernimmt die Sprache, die in Volumio unter Einstellungen eingestellt
ist; so passen auch die Künstler- und Albumtexte von Volumio dazu. Beim allerersten Aufruf kennt die App diese Sprache noch
nicht, zeigt kurz die Sprache des Geräts (Browser) und lädt einmal neu. Ist die Volumio-Sprache nicht vorhanden, gilt die
Gerätesprache, sonst Englisch. Fest einstellen auf der Einstellungsseite. Zum Ausprobieren geht
auch `http://<player>:4040/?lang=en`.

Weitere Sprache: `web/lang/en.js` kopieren, z. B. als `web/lang/nl.js`, in der letzten Zeile Code, Namen und Locale
anpassen (`langRegister('nl', 'Nederlands', {…}, 'nl-NL')`) und die Texte übersetzen; `{name}` sind Platzhalter und bleiben
stehen, `{one: …, other: …}` sind Einzahl und Mehrzahl. Die Sprache dann in `web/config.js` unter `LANGUAGES` eintragen.
Weil ein Update den Plugin-Ordner ersetzt, gehört eine neue Sprache ins Repo (Pull Request), nicht nur auf den Player.
Fehlt in der Datei ein Text, erscheint er englisch. Datum, Zahlen, Monats- und Wochentagsnamen kommen vom Browser in der
gewählten Sprache.

Nicht übersetzt werden Texte, die Volumio selbst liefert (z. B. Menünamen beim Durchsuchen), und Fehlermeldungen des
Tag-Dienstes; die bleiben deutsch.

### Hinweise zum Ausgabegerät
Kann Volumio das Ausgabegerät nicht öffnen (z. B. Verstärker oder DAC aus), zeigt die App kurz „Audioziel nicht
erreichbar“ bzw. „Audioziel ist belegt“; der Fortschrittsbalken bleibt dann am Anfang. Meldet Volumio ein getrenntes
Gerät, erscheint „Audioziel getrennt“ statt Volumios Fenster mit Bestätigung; „Audioziel verbunden“ gibt es nur, wenn
Volumio die Rückkehr meldet (USB-DAC). Erkannt werden Volumios Meldungen auf Deutsch, Englisch, Französisch, Spanisch und Italienisch.

## Tag-Dienst (für den Tag-Editor)
Der Tag-Dienst (`xplorio-tags`, Port 8766) schreibt Tags und Cover, prüft die Bibliothek, führt den Verlauf und liefert
Entdecken, Mix und die Seite „System“. Er läuft als Benutzer `volumio`, wie Volumio selbst, und schreibt damit nur in
Musikordner, die `volumio` beschreiben darf; die Einstellungsseite nennt die übrigen. Ein- und ausschalten auf der
Einstellungsseite. Log: `journalctl -u xplorio-tags -e`.

**Über die Netzwerkfreigabe kopierte Musik:** Volumios Freigabe („Internal Storage“, vom Mac oder PC aus)
speichert neue Dateien als Gast (`nobody:nogroup`). `volumio` darf sie dann nicht ändern, und der Tag-Editor meldet
fehlende Schreibrechte. Nach dem Kopieren einmal per ssh:
```bash
sudo chown -R volumio:volumio /mnt/INTERNAL
```
Die Einstellungsseite prüft nur die Musikordner selbst, nicht jede Datei darin. Bei einem NAS die Freigabe mit
Schreibrechten verbinden.

Der Dienst startet mit `--max-old-space-size=384`, also mit mehr Speicher als Nodes Standard (auf 32-Bit-ARM etwa 256 MB).
Große Sammlungen mit Audio-Analyse brauchen das, sonst bricht er mit `JavaScript heap out of memory` ab.

**Zugriffsschutz:** Tag-Dienst und Rotel-Bridge nehmen Aufträge nur von der Oberfläche auf demselben Gerät an.
Eine andere Webseite, die gerade im Browser offen ist, kann dort weder Tags schreiben noch den Verstärker schalten
oder den Verlauf lesen. Die Dienste antworten nur, wenn der Player über seine IP-Adresse, einen Namen ohne Punkt
(`volumio`) oder einen Namen auf `.local`, `.lan`, `.home`, `.internal`, `.home.arpa` oder `.fritz.box` aufgerufen wird.
Weitere Namen auf der Einstellungsseite unter „Funktionen“ eintragen.
Eigene Skripte, die ohne Browser schreiben (etwa mit `curl`), schicken den Kopf `X-Xplorio: 1` mit;
`curl -s localhost:8766/health` und andere Abfragen gehen wie bisher.

**Datenordner:** Alles, was der Dienst anlegt (Verlauf, Last.fm-Sitzung, Check-Ergebnis, Cover, Analyse …), liegt in
`/data/xplorio/data/`. Der Ordner ist nur für `volumio` lesbar und liegt weder im Plugin-Ordner noch in `/data/INTERNAL`,
das Volumio im Netzwerk freigeben kann. Vor einer Neuinstallation von Volumio genügt es, `/data/xplorio` zu sichern.

### Last.fm-Zugang
API-Key und „Shared secret“ von https://www.last.fm/api/accounts auf der Einstellungsseite unter „Last.fm“ eintragen. Das
Plugin legt sie in `/data/xplorio/data/keys.json` ab; nur der Tag-Dienst liest sie, die App fragt Last.fm über den Dienst.
Der Key reicht für ähnliche Künstler, Texte, Cover-Suche und Stimmungs-Tags; das Secret braucht nur das Scrobbeln.

**Ohne Last.fm:** Seit dem 1. Dezember 2026 funktioniert ein Last.fm-API-Key nur noch mit einem Last.fm-Pro-Abo. Der Zugang
ist deshalb optional. Ohne Key, oder wenn Last.fm ihn ablehnt (dann wird es nach 6 Stunden erneut versucht), nimmt Xplorio
freie Quellen:
- ähnliche Künstler (Info-Seite, „Mehr“, AutoDJ, Mixe des Tages): Deezer, sonst ListenBrainz,
- Künstler-, Album- und Titeltexte: Wikipedia,
- Stimmungs-Tags: MusicBrainz (Tags und Genres der Aufnahme, sonst des Künstlers),
- Cover-Suche: iTunes und Cover Art Archive,
- Scrobbeln: [ListenBrainz](#listenbrainz).

Alle Anfragen an MusicBrainz (Erscheinungsdaten, Schreibweisen, Stimmungs-Tags, ähnliche Künstler) laufen über eine gemeinsame
Warteschlange mit höchstens einer Anfrage je Sekunde. Meldet MusicBrainz „überlastet“ (503), pausiert sie (5 s, dann länger)
und versucht dieselbe Anfrage erneut; die Bibliotheksprüfung zeigt unter „Jahr“, wie weit die Suche ist.
`tags.py` läuft mit Python 2.7 und 3 und bringt mutagen selbst mit; gibt es kein `python`, nimmt der Dienst `python3`.

Hinweise: Erlaubt sind nur Dateien unter `/mnt/INTERNAL`, `/mnt/USB`, `/mnt/NAS`. Alte Werte für „Rückgängig“ stehen in
`/data/xplorio/data/changes.jsonl` (die letzten 200 Änderungen; ältere Einträge und ihre Cover-Sicherungen räumt der Dienst selbst auf). Werden die Musikdateien von einem anderen Rechner gespiegelt, überschreibt die nächste
Spiegelung die Änderungen am Player. Nach Änderungen liest MPD die betroffenen Ordner neu ein, gesammelt 15 Sekunden
nach der letzten Änderung und nie, solange MPD noch einliest; bei mehr als drei Ordnern ein Scan des gemeinsamen
Elternordners. Solange „Bibliothek prüfen“ offen ist, wird nur gesammelt und beim Schließen einmal eingelesen
(spätestens 10 Minuten nach der letzten Änderung). Das wirkt nur, wenn MPD nicht selbst mitliest: Steht in
`/etc/mpd.conf` `auto_update "yes"`, scannt MPD jede geänderte Datei sofort, und Volumio baut danach jedes Mal seine
Albumliste neu auf (rund eine Minute Last je Album, bei vielen Alben hintereinander bis zum Hänger). Empfehlung:
`auto_update "no"` (auch in der Vorlage unter `/volumio/app/plugins/music_service/mpd/`, falls dort vorhanden) und
`sudo systemctl restart mpd`; neue Musik dann wie gewohnt mit „Bibliothek aktualisieren“ einlesen (im Volumio-Menü „Aktualisieren“, nicht „Neu
einlesen“, oder mit dem Knopf oben in „Bibliothek prüfen“ bzw. dem Eintrag „Bibliothek aktualisieren“ im Zahnradmenü; dabei gehen auch noch gesammelte Änderungen mit auf). Der Dienst ist ohne Anmeldung im lokalen Netz erreichbar.

### Cover online suchen
Im Album-Editor sucht „Online suchen“ bei iTunes, Last.fm (mit dem Last.fm-Key aus `keys.json`) und im
Cover Art Archive (MusicBrainz) nach Album-Künstler (sonst Künstler) und Album, wie sie gerade in den Feldern stehen
(zum Suchen kurz ändern, ohne zu speichern). Die Vorschläge erscheinen
nebeneinander; ein Tipp übernimmt das Bild wie ein gewähltes (einbetten und/oder folder.jpg, mit Rückgängig).
Die Abfragen macht der Tag-Dienst; der Player braucht dafür Internetzugang.
Gibt es kein passendes Cover, zeichnet „Cover erzeugen“ ein Ersatzbild: ruhige Zufallsfarbe, Albumtitel groß,
Interpret darunter (1000 × 1000, aus denselben Feldern). Jeder Tipp ergibt eine neue Farbe; gespeichert wird es wie ein
gewähltes Bild, „als folder.jpg“ ist dabei schon angehakt. Es braucht kein Internet und nichts Zusätzliches auf dem Player.

### Eingebettete Bilder entfernen
„Bilder entfernen“ im Cover-Bereich des Album-Editors nimmt alle eingebetteten Bilder aus den angezeigten Dateien. Vorher
landet jedes Bild als Datei im Ordner: das Cover als `folder.jpg` (gibt es die schon mit anderem Inhalt, als `cover.jpg`),
dazu `back.jpg`, `booklet.jpg`, `cd.jpg` oder `image.jpg`. Ein Bild, das schon genauso im Ordner liegt, wird nicht noch
einmal gespeichert; eine vorhandene Datei wird nie überschrieben (dann mit „ (2)“). Rückgängig setzt die Bilder wieder ein
und löscht die dabei gespeicherten Dateien. Wichtig bei **DSF**: Das MPD von Volumio 2 (0.20) liest bei DSF gar keine
Tags, wenn der Tag-Block größer als 1 MB ist. Ein großes eingebettetes Cover reicht dafür; solche Alben erscheinen dann
ohne Künstler, Album und Genre. Nach dem Entfernen liest MPD die Tags beim Neueinlesen.

### Compilations
Zeigt der Album-Editor mehrere Titel, gibt es unter den gemeinsamen Feldern den Haken **„Compilation“**. Er ist gesetzt,
wenn ein Titel schon das Compilation-Tag hat (m4a `cpil`, MP3/DSF `TCMP`, FLAC `COMPILATION`) oder die Titel verschiedene
Künstler haben. Mit Haken zeigt die Titelliste pro Titel **Nr. · Titel · Künstler** mit eigenem Aa-Menü für die
Künstlerspalte; das gemeinsame Feld „Künstler“ entfällt. Wird der Haken gesetzt und ist „Album-Künstler“ leer, steht dort
„Various Artists“. Speichern schreibt das Compilation-Tag so, wie der Haken steht, in alle Titel (mit Rückgängig).
MPD 0.20 wertet das Tag nicht aus; andere Player wie die Musik-App oder Roon schon.

### Album erkennen
Zeigt der Album-Editor mehrere Titel aus einem Ordner (bis 99), sucht **„Album erkennen (MusicBrainz)“** das Album allein
aus Titelanzahl und Titellängen, wie Mp3tag mit der CD-Kennung: Aus den Längen entsteht das Inhaltsverzeichnis einer CD
und daraus die MusicBrainz-Disc-ID. Passt sie genau, ist es diese CD (Wahrscheinlichkeit ab 95 %). Sonst nennt
MusicBrainz CDs mit ähnlichen Längen, und Xplorio sucht zusätzlich nach Album und Künstler aus dem Ordnernamen
(`Künstler - Jahr - Album`, `Künstler/Album`, `CD2` als zweite CD) und vergleicht die Titel mit den Dateinamen; daraus
ergibt sich die Reihenfolge und die angezeigte Wahrscheinlichkeit (höchstens 90 %). Die Reihenfolge der Dateien: nach
Tracknummer, wenn alle verschieden sind, sonst nach Dateiname. „Übernehmen“ trägt Album, Album-Künstler, Jahr, CD-Nummer,
Titel, Titelnummern und Künstler ein (Compilations mit „Various Artists“ und Künstler pro Titel); geschrieben wird erst mit
„Speichern“, wie immer mit Rückgängig. Das Album muss vollständig sein und die Dateien so lang wie auf der CD; bei
Vinyl- oder Streaming-Fassungen trifft es seltener. MusicBrainz wird höchstens einmal pro Sekunde gefragt.

Findet das nichts (etwa bei ganz neuen Alben oder Deluxe-Fassungen), gibt es darunter **„Selbst suchen“**: Künstler und
Album (vorbelegt aus den Tags oder dem Ordnernamen), dazu der Dienst: MusicBrainz, Discogs, Apple Music oder Deezer.
Die Treffer zeigen Jahr, Land, Medium (CD, Vinyl, Datei), Titelanzahl und Zusätze wie „Deluxe Edition“; ✓ heißt, die
Titelanzahl passt zu den Dateien. Ein Tipp auf einen Treffer zeigt die Vorschau: jede Datei mit Länge neben dem Titel, den
sie bekommt (Längen, die mehr als 5 s abweichen, farbig). Hat das Album mehr Titel als Dateien da sind, bekommen nur die
ersten Tags, mit Hinweis. „Übernehmen und speichern“ trägt alles ein und speichert gleich (mit Rückgängig). Auch Alben in
CD1/CD2-Ordnern lassen sich so zusammen taggen, wenn beide im Editor offen sind (CD-Nummer pro Datei). Discogs braucht
einen persönlichen Token aus dem Discogs-Konto (Settings > Developers > „Generate new token“): auf dem Mac unter
Einstellungen > Discogs, auf Volumio in den Plugin-Einstellungen von Xplorio (Abschnitt „Discogs“; landet als
`DISCOGS_TOKEN` in `/data/xplorio/data/keys.json`).

Auf dem Mac zeigt der Tag-Editor **„Audioanalyse für dieses Album“**, solange Titel mit Künstler und Titel noch keine
Audioanalyse haben (Stimmung, Tempo, Tonart). Der Knopf startet sie nur für den Ordner der geöffneten Titel; den
Fortschritt zeigt Einstellungen > Audioanalyse. Titel ohne Künstler oder Titel überspringt die Analyse, sie zählen hier
nicht mit.

Haben Titel des Albums schon eine Audioanalyse, schlägt der Tag-Editor unter dem Feld „Genre“ ein Hauptgenre vor
(Discogs-Oberkategorie wie in der Bibliotheksprüfung, mit den stärksten Unterstilen und dem Anteil in der Analyse; passt ein
vorhandenes Genre-Tag, zählt es mit). „Übernehmen“ trägt es ein, geschrieben wird beim Speichern.

### Bibliothek prüfen
Im Menü (Zahnrad oben rechts, nur wenn der Tag-Dienst läuft): findet Alben ohne Cover, Compilations ohne
einheitlichen Album-Künstler, Künstler in mehreren (Vorschlag: die häufigste Schreibweise,
bereinigt um doppelte oder geschützte Leerzeichen und unsichtbare Zeichen; eine andere lässt sich stattdessen wählen) oder nicht üblicher Schreibweise, uneinheitliche Albumnamen (Vorschlag: Schreibweise
bei MusicBrainz, sonst der häufigste Name ohne CD-Zusatz; „Übernehmen“ trägt bei „Album (Disc 2)“ auch die fehlende CD-Nummer ein),
uneinheitliche oder von MusicBrainz abweichende Jahre (Vorschlag: erstes Erscheinen laut MusicBrainz, sonst das häufigste Jahr;
nachgeschlagen im Hintergrund wie für die Geburtstage, Vorschläge können sich also noch ändern; „Übernehmen“ schreibt das Datum in alle
Titel, mit Rückgängig, „Behalten“ legt den Eintrag zugeklappt ans Ende), Titel ohne Tracknummer, Titel ohne Titel-, Künstler- oder Album-Tag, Werte unter falschem Tag-Namen (Album-Künstler oder Datum stehen in der Datei, aber unter einem Namen, den MPD nicht liest, etwa „ALBUM ARTIST“ mit Leerzeichen, ein TXXX-Feld, YEAR oder ORIGINALDATE; gelesen werden nur Titel ohne Datum und Alben, bei denen der Album-Künstler fehlt, höchstens 5.000 Dateien je Prüfung, danach aus dem Zwischenspeicher; „Übernehmen“ schreibt den Wert unter den üblichen Namen, mit Rückgängig), Tags mit seltsamen Werten (kaputte Umlaute wie „KÃ¼nstler“, Platzhalter wie „Unknown Artist“ oder „Track 01“, Tracknummern, die keine Zahl sind, Datumsangaben, die nicht mit dem Jahr beginnen; „Übernehmen“ repariert Umlaute und Datumsangaben der Form TT.MM.JJJJ, mit Rückgängig, „Behalten“ blendet das Album aus, solange die Werte gleich bleiben), unvollständige Alben (Lücken in den Tracknummern, je CD), doppelte Titel im Album, Alben mit gemischter Qualität (verlustfreie und verlustbehaftete Titel, etwa FLAC und MP3; die schlechteren stehen einzeln darunter mit ▶ und „Verschieben“ nach „Xplorio Trash“, „Behalten“ blendet das Album aus, solange die Formate gleich bleiben); der Stift öffnet den passenden Editor. Die Prüfung liest die MPD-Datenbank (`MPD_HOST`, `MPD_PORT`, Standard
`localhost:6600`) und die Ordner, ändert nichts an den Dateien und läuft nur auf Knopfdruck (Ausnahme: „Verschieben“ bei den doppelten Alben, siehe unten). Ergebnis:
`/data/xplorio/data/check.json`, bis neu geprüft wird. Einträge, deren Stift benutzt wurde, bleiben dort vermerkt und
ausgegraut, auch nach dem Schließen, bis zur nächsten Prüfung.

**Dateien und Ordner:** Drei Kategorien lesen zusätzlich die Dateien selbst. „DSF-Tags werden nicht gelesen“: DSF-Dateien
mit einem Tag-Block über 1 MB (siehe „Eingebettete Bilder entfernen“). „Cover zu klein oder zu groß“: das Bild im Ordner
(`folder`, `cover`, `front`, `albumart`, sonst das erste JPG/PNG) ist kürzer als 500 Pixel oder größer als 2 MB. Bei zu
kleinen Bildern sucht Xplorio für die Einträge, die gerade zu sehen sind, online nach einem größeren Cover (iTunes, Last.fm,
Cover Art Archive; ein Album nach dem anderen, etwa alle 4 Sekunden) und zeigt es als Miniatur neben dem jetzigen, mit Größe
und Quelle. „Übernehmen“ speichert es in alle Dateien des Ordners und als `folder.jpg` (ein vorhandenes wird ersetzt);
„Rückgängig“ stellt den alten Stand wieder her. Mehrmals „Übernehmen“ wird der Reihe nach erledigt, ein Album nach dem anderen. Passt das größere Bild nicht in den Platz für Tags, muss jede Datei komplett neu geschrieben werden; damit die USB-Platte dabei nicht überläuft und der Player nicht hängt, schreibt der Tag-Dienst Datei für Datei, wartet, bis sie auf der Platte ist, und gönnt ihr danach eine Pause (im Schnitt höchstens etwa 5 MB/s; auf dem Mac ohne Pause). Ein Album mit großen FLACs braucht so ein bis zwei Minuten. Die Funde merkt sich der Player (`/data/xplorio/data/cover-best.json`, nur
Adresse und Größe); wurde nichts Größeres gefunden, sucht er nach 30 Tagen erneut.
„Ordnername passt nicht zum Album“: Ordner wie „Unknown Album“/„Unbekanntes Album“ oder ein Ordnername, der deutlich vom
Album-Tag abweicht (Jahr und Künstler vorne im Namen sowie Zusätze in Klammern zählen nicht; Ordner mit mehreren Alben wie
„Singles“ werden nicht gemeldet, CD-Ordner zählen mit dem Namen darüber). Dort öffnet „Dateimanager“ den Ordner zum
Umbenennen. Beide letzten lassen sich mit „Behalten“ ausblenden.

**Beschädigte Dateien:** Nach jedem Prüflauf dekodiert der Tag-Dienst im Hintergrund jede Musikdatei einmal ganz, eine nach
der anderen und mit niedriger Priorität (Mac: `taskpolicy`, Linux/Volumio: `nice` und `ionice`, Windows: „niedriger als
normal“). FLAC prüft `flac -t` (jeder Rahmen mit seiner CRC und die MD5-Prüfsumme aus STREAMINFO), alle anderen Formate
`ffmpeg -v error -i <datei> -map 0:a -f null -`; jede Fehlermeldung des Decoders zählt. Gemeldet werden die betroffenen
Titel je Album mit der Meldung des Decoders. Das Ergebnis steht je Datei mit Größe und Änderungszeit in
`integrity.json` im Datenordner; beim nächsten Lauf werden nur neue und geänderte Dateien dekodiert. Ein Neustart
unterbricht den Lauf, er geht drei Minuten nach dem Start weiter. FLAC-Dateien ohne MD5 in STREAMINFO (lauter Nullen)
werden nur Rahmen für Rahmen geprüft und gezählt. Fehlt `flac`, prüft ffmpeg auch FLAC (ohne MD5); fehlt ffmpeg, bleiben
die anderen Formate ungeprüft. Die Kategorie zeigt dann den Befehl zum Nachrüsten: Mac `brew install flac ffmpeg`,
Windows `winget install Xiph.FLAC` und `winget install Gyan.FFmpeg` (danach Xplorio neu starten), Linux und Volumio
(per SSH) `sudo apt-get install flac ffmpeg`. Von Hand geht dasselbe mit `flac -t datei.flac` bzw.
`ffmpeg -v error -i datei -f null -`.
Ist **mp3val** installiert (`brew install mp3val`, `sudo apt-get install mp3val`), steht bei Alben mit beschädigten
MP3-Dateien neben dem Stift ein Schraubenschlüssel. Er fragt „Mit Backup“ / „Ohne Backup“ / „Abbrechen“ und schickt die
MP3-Dateien des Albums durch `mp3val -f` (mit Backup bleibt das Original als `<datei>.bak` daneben). mp3val baut die
Frame-Struktur neu auf, das hilft bei „Header missing“; Tags bleiben. Danach wird jede Datei gleich noch einmal dekodiert,
und MPD liest den Ordner neu ein. Was in einem kaputten Frame verloren ist, kommt nicht zurück.

**Schnellere Prüfung:** Was die Prüfung aus den Dateien liest (eingebettetes Cover, DSF-Tag-Block, Bildgröße), merkt sie
sich in `/data/xplorio/data/check-files.json`. Beim nächsten Mal liest sie nur Dateien neu, deren Änderungsdatum in MPD sich
geändert hat, und Bilder mit anderer Größe oder anderem Datum. Die MPD-Datenbank selbst wird weiterhin ganz gelesen; das
geht schnell. Die Datei darf gelöscht werden, dann liest die nächste Prüfung wieder alles.

**Genres:** Zwei weitere Kategorien schlagen je Album genau ein Genre aus den 15 Discogs-Oberkategorien vor (Electronic,
Rock, Jazz, Classical, Pop, Hip Hop, Funk / Soul, Folk, World, & Country, Latin, Reggae, Blues, Stage & Screen,
Non-Music, Children's, Brass & Military).
- *Alben ohne Genre:* Vorschlag aus der Audio-Analyse ([Essentia](#audio-analyse-mit-essentia-optional-auf-mac-oder-windows-pc)), gemittelt über alle Titel
  des Albums. Ohne Audio-Analyse gibt es keinen Vorschlag.
- *Genres zusammenfassen:* Vorhandene Genre-Tags (z. B. „Trip-Hop“, „TripHop“, „Klassik“, „Hörspiel“) ordnet eine Tabelle
  in `tags/genres.js` einer Oberkategorie zu, ebenso die Discogs-Unterstile aus der Audio-Analyse. Bei mehrdeutigen Namen
  („Indie“: Rock oder Pop) entscheidet die Audio-Analyse. Gleiche Änderungen stehen in einer Zeile.
- *Genre widerspricht der Audio-Analyse:* Alben mit eindeutigem Genre-Tag (z. B. „Hard Rock“), bei denen mindestens drei
  Titel analysiert sind und die Analyse der Kategorie des Tags höchstens 20 %, einer anderen mindestens 60 % zuordnet
  (z. B. „Tag: Hard Rock → Electronic (80 % laut Audio, Rock 10 %)“). Eine Zeile je Album; solche Alben stehen nicht
  zusätzlich unter „Genres zusammenfassen“.

In allen drei Genre-Listen stehen unter jeder Zeile zwei Knöpfe (bei „Genre fehlt“ „Übernehmen“ nur mit Vorschlag;
„Behalten“ heißt dort: bleibt ohne Genre): „Übernehmen“ schreibt den Vorschlag sofort in die Dateien
(danach „Rückgängig“; gescannt wird beim Schließen der Prüfung), „Behalten“ lässt das bisherige Tag und schlägt die
Änderung nicht mehr vor (`genre-ok.json` im Datenordner; bei Widersprüchen je Album, solange es dieses Tag hat, beim
Zusammenfassen je Änderung, z. B. „Hard Rock → Rock“). Behaltene stehen zugeklappt am Ende der Liste und lassen sich dort
mit „Wieder vorschlagen“ zurückholen.

Zeilen mit mehreren Alben haben einen Aufklapper „▸ n Alben“ mit allen betroffenen Alben (Album · Künstler, Zahl der Titel).
In der Vorschau der Mehrfachbearbeitung lässt sich jede Änderung ebenso aufklappen: jedes Album hat dort ein Häkchen
(abgewählte bleiben unverändert), ein Tipp auf den Albumnamen zeigt seine Titel.
Aus dem Album-Editor geöffnet, bietet die Mehrfachbearbeitung zusätzlich das Feld „Tracknummer“ mit der Aktion „Durchnummerieren“:
alle Titel bekommen in der Reihenfolge des Album-Editors fortlaufende Nummern 01, 02 … (ohne Gesamtzahl).
„Durchnummerieren zufällig“ vergibt dieselben Nummern 01 bis zur Anzahl der Titel in zufälliger Reihenfolge, z. B. für
einen Ordner mit gesammelten Einzeltiteln, der sonst immer alphabetisch spielt. Jede Vorschau würfelt neu.
„Aufteilen nach Muster“ zerlegt außer einem Tag auch den **Dateinamen** oder **Pfad und Dateinamen** (jeweils ohne
Endung), z. B. `%TRACK% - %ARTIST% - %TITLE%`. Beim Pfad zählen nur so viele Ordner von hinten, wie das Muster „/“
enthält: `%ARTIST%/%ALBUM%/%TRACK% %TITLE%` nimmt Künstler- und Albumordner, davor liegende Ordner brauchen kein %DUMMY%.
%TRACK%, %DISC% und %YEAR% nehmen nur Zahlen (Tracknummer auch „3/12“ oder „B2“, Jahr auch „1999-05-01“); so
zerlegt `%TRACK% %TITLE%` „01 A Day In the Life“ eindeutig, obwohl das Leerzeichen auch im Titel vorkommt.
Muster, mit denen gespeichert wurde, merkt sich Xplorio (`patterns.json` im Datenordner, die letzten 20); die Auswahl
„Gespeichert“ neben dem Musterfeld setzt eines davon ein. Eigene Muster lassen sich immer eintippen. Unter den Textfunktionen
(Aa) machen „_ zu Leerzeichen“ und „- zu Leerzeichen“ aus `Tears_For_Fears` oder `Tears-For-Fears` wieder „Tears For
Fears“, etwa nach dem Aufteilen eines Dateinamens; doppelte Leerzeichen werden dabei bereinigt.

Der Stift öffnet die Mehrfachbearbeitung mit dem Vorschlag; geschrieben wird erst mit Speichern, Rückgängig geht wie
gewohnt. Neben jedem Genre-Feld im Tag-Editor steht eine Auswahl „Hauptgenre“ mit den 15 Oberkategorien; eigene Werte
lassen sich weiter eintippen. Die Unterstile („Trip Hop“, „Downtempo“) kommen nicht in die Dateien, sondern bleiben im Tag-Dienst:
`GET /genres?dir=<Ordner>` liefert Oberkategorie und Unterstile eines Albums (Stand des letzten Checks), ohne `dir` alle.
Klassik, Soundtracks und Hörspiele erkennt das Modell schwächer.

**Doppelte Alben:** Ordner mit gleichem Album-Künstler und gleichem Albumnamen. Groß-/Kleinschreibung, Akzente, „The“
und Satzzeichen zählen nicht, Zusätze wie „(Remastered)“, „[Deluxe Edition]“, „- 2009 Remaster“, „[HD]“, „(SACD)“ oder „[24-96]“ auch nicht;
Zusammenstellungen werden nur nach dem Albumnamen verglichen. Ordner eines Albums, die nach CDs getrennt nebeneinander
liegen (CD1, CD2 oder verschiedene Disc-Nummern), zählen als eine Fassung. Je Fassung stehen Format, Auflösung, Zahl der
Titel, Spielzeit und Pfad da; die beste ist markiert (verlustfrei vor verlustbehaftet, dann mehr Bit, höhere
Abtastrate, mehr Titel; bei verlustbehafteten Fassungen zuerst die höhere Datenrate, aus Dateigröße und Spielzeit
berechnet und als „MP3 320 kbps“ angezeigt, wobei AAC bei gleicher Datenrate leicht vorne liegt). ▶ spielt eine Fassung ab (ersetzt die Warteschlange), die Liste bleibt dabei offen. Tippen
auf eine Fassung öffnet sie im Album-Editor, um vorher hineinzuschauen; dort lässt sie sich ebenfalls verschieben.
„Behalten“ neben dem Albumnamen lässt alle Fassungen, wie sie sind: Die Gruppe steht dann eingeklappt am Ende der
Kategorie („Wieder vorschlagen“ holt sie zurück); kommt eine weitere Fassung dazu, erscheint sie wieder.

„Verschieben“ legt die Ordner einer Fassung in den Ordner `Xplorio Trash` auf demselben Laufwerk, mit dem
übrigen Pfad (aus `/mnt/INTERNAL/mp3/Nena/Nena` wird `/mnt/INTERNAL/Xplorio Trash/mp3/Nena/Nena`). Das geht auch bei
großen Alben sofort, und der Ordner ist über die Netzwerkfreigabe sichtbar. Damit MPD ihn nicht mit einliest, trägt
Xplorio ihn in die Datei `.mpdignore` des Laufwerks ein (z. B. `/mnt/INTERNAL/.mpdignore`); das Album verschwindet beim
nächsten Einlesen aus der Bibliothek. Xplorios eigene Albenliste (Begrüßung, Zufallsalbum, Bibliothek prüfen) lässt den
Ordner immer aus. Frühere Versionen nannten ihn `.duplicates` bzw. `Xplorio Duplicates`; der Tag-Dienst benennt ihn beim Start einmal um. Waren
verschobene Alben schon in der Bibliothek, einmal „Bibliothek aktualisieren“ in Volumio („Aktualisieren“, nicht „Neu
einlesen“), dann sind sie weg. Ist ein Passwort für die Dienste gesetzt, muss das Gerät einmal unter System bei den
Diensten angemeldet sein. Der Tag-Dienst braucht dafür Schreibrecht auf die Musikordner, wie beim Tag-Editor.

**Papierkorb** (Menü → Papierkorb, vor „Hilfe“): zeigt je Laufwerk alles in `Xplorio Trash`, mit dem
Ordner, aus dem es kam, wann und warum es verschoben wurde (doppeltes Album, doppelter Titel, schlechtere Qualität, aus
dem Album-Editor) und der Größe; der Menüeintrag zeigt Anzahl und Platz. Das Filterfeld über der Liste grenzt sie ein: jedes Wort muss im Namen, im alten Ort, im Grund oder im
Datum vorkommen; das x leert es. „Zurücklegen“ bringt ein Album oder einen Titel
an den alten Ort, und MPD liest genau diesen Ordner neu ein. Liegt dort inzwischen etwas mit gleichem Namen, wird nichts
überschrieben; ein Album, dessen Ordner wieder da ist, bekommt seine Dateien dazu. Ein Tipp auf einen
Ordner klappt seine einzelnen Dateien auf, jede lässt sich für sich zurücklegen oder löschen. Der Mülleimer löscht einen Eintrag
endgültig, „Leeren“ den ganzen Papierkorb eines Laufwerks, jeweils nach Rückfrage. Gelöscht wird nur innerhalb von
`Xplorio Trash`, das Passwort gilt wie beim Verschieben. Grund und Zeit merkt sich der Tag-Dienst ab dieser Version
(`trash.json` im Datenordner); was schon vorher im Papierkorb lag, erscheint ohne Grund, je Ordner ein Eintrag, mit dem
Pfad ohne `Xplorio Trash` als altem Ort. Unter „Doppelte Alben“ führt „Papierkorb öffnen“ direkt hierher. Per ssh geht es auch von Hand, z. B.
`sudo rm -rf '/mnt/INTERNAL/Xplorio Trash'`.

**Fehlende Titel ergänzen:** Hat eine andere Fassung Titel, die in der besten nicht vorkommen (gleicher Künstler und
Titel, verglichen wie bei den doppelten Titeln; ein abgeschnittener Titel wie „The More You Live, The More Yo“ zählt als
derselbe, ein Zusatz wie „(Remix)“ nicht), steht unter der besten Fassung „n Titel fehlen“ mit einer Liste zum Anhaken:
Titel, Format und Herkunft, schlechtere Qualität (z. B. MP3 für ein FLAC-Album) ist markiert. Vorab angehakt sind nur
Titel, deren Track- und CD-Nummer in der besten Fassung frei ist; ist sie belegt, steht der dortige Titel dabei
(„Nr. 3 vorhanden: …“), denn oft ist es derselbe Titel in anderer Schreibweise. „Ausgewählte ergänzen“ kopiert die
angehakten in den Ordner der besten Fassung, bei CD-Ordnern in den mit derselben CD-Nummer (fehlt eine ganze CD, in einen
neuen Ordner wie `CD3`). Album, Albumkünstler, Jahr und Genre der Kopien kommen von der besten Fassung, Titel, Künstler,
Track- und CD-Nummer bleiben. Die Originale bleiben, wo sie sind, und vorhandene Dateien werden nie überschrieben.
„Rückgängig“ löscht die Kopien wieder, solange sie seitdem nicht geändert wurden. Danach lässt sich die andere Fassung wie
oben in `Xplorio Trash` verschieben.

**Album verschieben im Album-Editor:** Zeigt der Album-Editor ein ganzes Album (Stift auf der Albumseite, in Albumlisten,
in der Suche oder in der Bibliotheksprüfung), steht unter den Titeln „Album verschieben“. Das legt den ganzen Albumordner
(mit CD-Unterordnern) genauso in `Xplorio Trash`, auch wenn es keine Dublette ist. Verschieben lassen sich nur
Albumordner, die der Tag-Dienst aus der Bibliothek kennt.

**Album auf mehrere Ordner verteilt:** Gleicher Album-Künstler und Albumname in mehreren Ordnern, die aber keine Kopien
sind, sondern Teile eines Albums: Jeder Ordner enthält nur Titel dieses Albums (Sammelordner mit anderen Alben zählen nicht),
alle haben dasselbe Format, und kein Titel und keine Titelnummer kommt in zwei Ordnern vor. Solche Fälle stehen hier und
nicht mehr unter „Doppelte Alben“. Der Ordner mit den meisten Titeln ist das Ziel. „Dateimanager“ neben einem anderen
Ordner öffnet den Dateimanager (Passwort der Dienste) mit diesem Ordner links und dem Ziel rechts; dort die Dateien
anhaken und „Verschieben“. Der Pfeil zurück führt wieder in die Bibliotheksprüfung, beim nächsten Prüflauf ist der Eintrag weg.
„Behalten“ lässt gewollt getrennte Ordner in Ruhe.

**Doppelte Titel im Album:** Titel, die in einem Album (mit CD-Unterordnern) mehrfach vorkommen. Sicher doppelt: Kopie-Namen
wie `01 Song (1).flac` oder `01 Song Kopie.flac` neben `01 Song.flac`, derselbe Titel in zwei Formaten (`01.flac` und
`01.mp3`) und gleicher Künstler und Titel mit gleicher Spielzeit (±2 s). Gedämpft als Hinweis: gleicher Titel mit anderer
Spielzeit und gleiche CD- und Tracknummer mit anderem Titel. Groß-/Kleinschreibung, Satzzeichen, führende Nummern und
Remaster-Zusätze zählen nicht, andere Zusätze wie „(Live)“ schon; gleiche Titel verschiedener Künstler (Compilations)
werden nicht gemeldet. Je Gruppe steht die beste Datei oben (verlustfrei vor verlustbehaftet, bei verlustbehafteten
die höhere Datenrate, dann ohne Kopie-Namen, dann die ältere). ▶ spielt eine Datei, „Verschieben“ legt sie mit dem übrigen Pfad in `Xplorio Trash`, „Behalten“ blendet
die Gruppe dauerhaft aus.

**Künstler nicht in üblicher Schreibweise:** Der Tag-Dienst gleicht im Hintergrund jeden Künstler und Albumkünstler einmal
mit MusicBrainz ab (höchstens eine Anfrage alle 1,5 s, langsamer solange die Erscheinungsdaten geholt werden); findet
MusicBrainz nichts Passendes, fragt er Last.fm (nur mit Last.fm-Schlüssel). Vorgeschlagen wird nur eine andere
Schreibweise desselben Namens (Groß-/Kleinschreibung, Akzente, Umlaute, „The“, Satzzeichen, & / und) oder ein bei
MusicBrainz bekannter anderer Name dieses Künstlers, nie ein anderer Name. Kombinationen wie „A feat. B“ oder „A vs. B“
werden erst als Ganzes gesucht, ohne Treffer jeder Name einzeln, und der Vorschlag setzt sie wieder zusammen. Je Vorschlag
stehen die vorhandenen Schreibweisen mit Anzahl Titel; „Übernehmen“ schreibt die übliche Schreibweise in Künstler und
Albumkünstler aller betroffenen Titel (mit Rückgängig), „Ignorieren“ behält die vorhandene Schreibweise. Was hier steht,
erscheint nicht noch einmal unter „Künstler in mehreren Schreibweisen“. Ergebnisse liegen in `artistnames.jsonl`; Namen
ohne Treffer werden nach 90 Tagen erneut gesucht. Abschalten mit `ARTISTNAMES: false` in `config.local.js`.

### Dateimanager

Menü → Dateimanager: zwei Spalten mit den Ordnern unter INTERNAL, USB und NAS, um zur Not in die Ablage einzugreifen,
z. B. einzelne Titel aus verschiedenen Alben in eigene Ordner zu sortieren. Er ist mit dem Passwort für die Dienste
geschützt (siehe System → Dienste); ohne gesetztes Passwort öffnet er sich nicht, und der Tag-Dienst lehnt jeden Zugriff ab.
Ein Gerät, das schon unter System angemeldet ist, kommt direkt hinein, sonst fragt der Dateimanager einmal nach dem Passwort.

- **Auswählen:** Häkchen vor Dateien und Ordnern; ein Tipp auf eine Datei hakt sie an, ein Tipp auf einen Ordner öffnet ihn.
  Ausgewählt wird immer nur in einer Spalte, die andere ist das Ziel. Das Kästchen oben links in der Spalte hakt alles
  im offenen Ordner an oder ab. Ist der Pfad zu lang, werden die vorderen Abschnitte auf drei Zeichen gekürzt
  (der volle Name erscheint beim Darüberfahren).
- **Kopieren, Verschieben:** Die Knöpfe unten wirken auf den Ordner, der in der anderen Spalte offen ist. Vor dem Ausführen
  kommt immer eine Rückfrage.
- **Neuer Ordner:** das Ordnersymbol mit Plus oben in jeder Spalte.
- **Aus dem Tag-Editor:** Oben im Editor für Alben und Titel steht der Pfad des Ordners (zu lang: vorne gekürzt), daneben
  „Dateimanager“. Er öffnet links genau diesen Ordner und rechts den übergeordneten, etwa um Titel eine Ebene höher zu
  schieben. Der Pfeil zurück öffnet den Editor wieder; nicht gespeicherte Änderungen im Editor gehen dabei verloren.
- **Umbenennen:** erscheint unten, wenn genau ein Eintrag angehakt ist. Ein Name, den es im Ordner schon gibt, wird
  abgelehnt; nur Groß- und Kleinschreibung zu ändern geht auch auf USB-Platten und NAS. Bewertungen, NoMix und der
  Verlauf ziehen mit.
- **Tags:** Der Stift neben einer Audiodatei öffnet den Tag-Editor für sie, der Dateimanager bleibt dahinter offen
  und liest beide Spalten neu ein, wenn der Editor schließt. Sind nur Audiodateien angehakt, bearbeitet „Tags bearbeiten“
  unten alle zusammen.
- **Album und Album-Künstler** stehen klein unter dem Namen einer Audiodatei. Sie kommen aus der Datenbank von MPD,
  es wird also keine Datei geöffnet; Dateien, die MPD noch nicht eingelesen hat, haben die Zeile nicht.
- **Bilder:** JPG, PNG, GIF, WebP und BMP (z. B. `folder.jpg`) zeigen statt des Symbols eine kleine Vorschau; ein Tipp
  darauf zeigt das Bild groß mit Größe in Pixeln, ein Tipp daneben oder Esc schließt es.
- **Lange Listen:** Passt eine Liste nicht in die Spalte, erscheint am äußeren Rand (links in der linken, rechts in der
  rechten Spalte) eine Leiste #, 0–9, A–Z. Ein Tipp springt zum ersten Eintrag mit diesem Anfang (Umlaute wie der
  Grundbuchstabe, # für Sonderzeichen); Wischen über die Leiste geht auch.
- **Papierkorb, leere Ordner:** Der Mülleimer legt die Auswahl in `Xplorio Trash` ihres Laufwerks (zurücklegen über den
  Papierkorb). „Leere Ordner löschen“ erscheint, wenn nur Ordner ausgewählt sind. Gelöscht wird ein Ordner samt Unterordnern
  nur, wenn darin auf keiner Ebene eine Datei liegt; Reste von Mac und Windows (`.DS_Store`, `._`-Dateien, `Icon`,
  `.localized`, `Thumbs.db`, `ehthumbs.db`, `desktop.ini` sowie die Ordner `.Trashes`, `.Spotlight-V100`, `.fseventsd`,
  `.TemporaryItems`, `.AppleDouble` mit Inhalt) zählen nicht und gehen mit; das gilt auch, wenn der Papierkorb leere Ordner
  aufräumt. `$RECYCLE.BIN` und `System Volume Information` bleiben unangetastet. Jede andere Datei, auch eine versteckte wie `.mpdignore`, verhindert das
  Löschen, und die Meldung nennt sie.
- **Mac, ein Musikordner als Laufwerk:** Zeigt der Platz USB oder NAS in den Mac-Einstellungen direkt auf einen Ordner
  (etwa `/Volumes/MX-Media`), ist er ein einziges Laufwerk: Der Dateimanager zeigt „USB“ mit den Ordnern darin, und es
  gibt dort nur einen `Xplorio Trash`. Dasselbe gilt für einen echten Ordner USB oder NAS ohne Verknüpfungen darin.
  Papierkörbe aus früheren Versionen in den Ordnern darunter holt der Tag-Dienst beim Start dort hinein. Die Pfade der
  Titel (Bewertungen, NoMix, Verlauf, Playlisten) bleiben gleich.
- **In der Bibliothek ausblenden:** Für angehakte Ordner oder Dateien trägt „In der Bibliothek ausblenden“ den Namen in
  die Datei `.mpdignore` ihres Ordners ein (Zeichen wie `*`, `?`, `[` als `?`); danach liest die Bibliothek diesen Ordner neu
  ein, bei einem Eintrag direkt auf dem Laufwerk also das ganze Laufwerk. Die Dateien bleiben, wo sie sind. Ausgeblendetes
  erscheint grau mit „In der Bibliothek ausgeblendet“, „In der Bibliothek einblenden“ nimmt die Zeile wieder heraus (eine
  sonst leere `.mpdignore` verschwindet). Wie bei MPD gilt eine Zeile auch in allen Unterordnern: Was in einem
  ausgeblendeten Ordner liegt, ist mit ausgeblendet; Muster, die nicht von Xplorio stammen (z. B. `*.wav`), stehen dabei
  („Ausgeblendet durch …“). Eine Übersicht „Ausgeblendet“ mit allen `.mpdignore` und ihren Zeilen steht unter System →
  Laufwerke, auf dem Mac unter Einstellungen → Musikordner; dort lässt sich jede Zeile einzeln entfernen, nur die des
  Papierkorbs nicht.
- **Mac-Begleitdateien („._*“):** Der Mac legt auf exFAT-, FAT- und Netzlaufwerken neben jeder Datei eine versteckte
  „._Name“ an, bei Musik mit derselben Endung (z. B. `._01 Titel.flac`). Der Tag Service trägt beim Start `._*` in die
  `.mpdignore` jedes Laufwerks ein; kennt die Bibliothek schon solche Dateien, liest sie das Laufwerk einmal neu ein. Die
  Zeile erscheint nicht in der Übersicht „Ausgeblendet“, der Tageditor übergeht solche Dateien ohnehin.

Regeln: Es wird nichts überschrieben; gibt es einen Namen im Ziel schon, bekommt die Kopie „(2)“, „(3)“ usw. Verschieben
innerhalb eines Laufwerks ist ein Umbenennen und sofort fertig. Zwischen Laufwerken (z. B. USB → NAS) wird zuerst kopiert,
jede Datei auf ihre Größe geprüft, und erst danach kommt das Original in den Papierkorb seines Laufwerks; bricht die
Verbindung ab, fehlt also nichts. Kopiert wird im Hintergrund mit niedriger Festplatten-Priorität (`ionice`), immer nur ein
Auftrag zugleich, mit Fortschritt und „Abbrechen“ (hält nach der aktuellen Datei an). `Xplorio Trash` und versteckte Dateien
zeigt der Dateimanager nicht, Verknüpfungen, die aus dem Laufwerk herausführen, auch nicht.

Danach liest MPD genau die betroffenen Ordner neu ein. Beim Verschieben ziehen Bewertungen, NoMix-Markierungen, die
„Behalten“-Markierungen der Bibliotheksprüfung und der Verlauf mit an den neuen Ort. Volumio-Playlisten und
Favoriten merken sich dagegen den alten Pfad: Verschobene Titel fehlen dort und müssen neu hinzugefügt werden.

### Webradio: Cover und Senderlogos
Sendet ein Webradio „Künstler - Titel“, sucht der Tag-Dienst das Cover dazu bei iTunes (sonst Deezer) und zeigt es in der
App; ohne Titel oder ohne Treffer bleibt das Senderlogo. Die Radio-Liste zeigt die Senderlogos
(Adresse aus Volumio, sonst über den Sendernamen von radio-browser.info). Beides speichert der Tag-Dienst unter
`/data/xplorio/data/radio-covers/` und `/data/xplorio/data/stations/`.

### Begrüßung
Beim Öffnen der Seite (nur mit Tag-Dienst) erscheint in der Mitte eine Karte mit Gruß nach Tageszeit (im Querformat mit
breitem Rand): das **Album des Tages**
(zufällig, bevorzugt lange nicht oder nie gehört; bleibt den ganzen Tag dasselbe) mit „Abspielen“ und Albumtext (wie im
Info-Overlay, scrollbar), **Passt zusammen** (siehe unten), **Zuletzt gehört**
(Alben, von denen zuletzt mindestens zwei Titel liefen), **Um diese Zeit vor X Jahren** (Alben, die vor einem
Jahr oder länger um dieses Datum herum liefen, ± 3 Tage), **Neu in der Sammlung** (Alben, deren Dateien in den letzten
180 Tagen dazukamen oder sich änderten, nach dem Änderungsdatum aus MPD) und ein Zufallsmix. Tippen daneben schließt es.
Es kommt höchstens alle 30 Minuten von selbst und nicht in der Bühnenansicht; „Beim Öffnen zeigen“ unten schaltet es
für dieses Gerät ab, im Menü unter „Begrüßungsschirm“ ist es jederzeit erreichbar. Mit `?welcome=0` in der Adresse bleibt es beim Öffnen aus (z. B. für ein Lesezeichen). Nach dem Update liest der Tag-Dienst die
Albenliste einmal neu, bis dahin fehlt „Neu in der Sammlung“.

**Geburtstage:** Alben, die heute, in dieser Woche (Montag bis Sonntag) oder in diesem Monat Erscheinungstag haben. Die
Begrüßung zeigt heute und diese Woche (sonst den Monat), Suchen & Entdecken im Reiter Alben alle drei, dazu „Zuletzt
gehört“ und „Neu in der Sammlung“. Runde Geburtstage (10, 20, 30 … Jahre) tragen die Jahre als Abzeichen, Jubiläen
(25, 50, 75 Jahre) zusätzlich einen goldenen Rand; sie stehen vorn. Das Datum kommt aus einem vollständigen Date-Tag
(JJJJ-MM-TT, passend zum Jahr des Albums); fehlt es, schlägt der Tag-Dienst es einmal bei MusicBrainz nach (erstes
Erscheinen der Release-Group, eine Anfrage je 1,5 Sekunden, Sampler ausgenommen) und merkt es sich in
`/data/xplorio/data/releasedates.jsonl`; nicht Gefundenes fragt er nach 90 Tagen erneut. Bei einer großen Sammlung dauert
das beim ersten Mal einige Stunden; solange kaum Daten da sind und noch kein Geburtstag gefunden ist, zeigt Entdecken den Stand. Ausschalten auf der
Einstellungsseite unter „Funktionen“ (Erscheinungstage).

### System
Im Menü unter „System“: die aktuelle Prozessorlast (alle 2 Sekunden neu, mit den letzten 3 Minuten und je Kern), ein Verlauf
der letzten 24 Stunden (Last, Temperatur oder Arbeitsspeicher, je Minute gemittelt), Temperatur, Arbeitsspeicher, die Belegung
jedes Laufwerks (internes Laufwerk mit seiner Bezeichnung, z. B. „Intern · SC64G“, USB und jede Verbindung unter `/mnt/NAS/` einzeln; eine nicht erreichbare Verbindung steht als
„nicht erreichbar“ da), Volumio-Version, Kernel, Laufzeit und die gerade gespielte Datei. Die Werte liest der Tag-Dienst aus
`/proc`, `/sys` und `df`; er misst alle 10 Sekunden und nur bei offener Seite alle 2 Sekunden (eine kleine Datei, ohne spürbare Last) und sichert den Verlauf alle
10 Minuten in `/data/xplorio/data/sysinfo.json`.
Auf dem Mac liest ein kleines Hilfsprogramm (`tools/mac/smctemp.swift`, beim Bauen der App mit übersetzt) Prozessor- und
Grafiktemperatur sowie die Lüfterdrehzahl aus dem SMC des Macs, nur lesend und ohne Administratorrechte. Gewarnt wird dort ab
85 °C, ab 95 °C gilt der Mac als heiß (beim Raspberry Pi ab 70 bzw. 80 °C).

#### Warnungen
Ganz oben auf der Seite steht die Karte „Warnungen“, sobald es etwas zu melden gibt. Der Tag-Dienst prüft dafür jede Minute:
- **Laufwerksfehler** aus dem Kernel-Protokoll (`dmesg`, sonst `journalctl -k`): Lese- und Schreibfehler, keine Antwort vom
  Laufwerk (z. B. `uas_eh_abort_handler`, `Unit Not Ready`, `I/O error`), Fehler im Dateisystem, mehrfach neu aufgebaute
  USB-Verbindungen (ab dem dritten Mal; einmal ist normal) und Unterspannung am Player. Zusammengefasst je Laufwerk, mit der
  letzten Zeile aus dem Protokoll.
- **Laufwerk weg:** Ein USB-Laufwerk, das eingehängt war, fehlt. Absichtlich abgezogen: „Gelesen“, dann ist es vergessen.
- **Arbeitsspeicher** 5 Minuten lang über 80 % belegt (vorbei unter 75 %).
- **Speicherplatz:** USB- und Netzwerk-Laufwerke ab 90 %, das interne Laufwerk schon ab 80 % oder unter 500 MB frei (es trägt
  die MPD-Datenbank, die Einstellungen von Volumio, die Daten von Xplorio und „Interne Musik“); geprüft alle 10 Minuten.

Neue Warnungen blendet die App einmal oben rot ein (ein Tipp öffnet „System“), und das Zahnrad bekommt einen roten Punkt,
bis sie mit „Gelesen“ bzw. „Alle gelesen“ bestätigt sind. Gelesene Warnungen stehen darunter unter „Gelesen“, klein und grau, ohne Hinweistext. Ein Zustand wie ein volles Laufwerk bleibt dort mit „besteht noch“ stehen, solange er anhält (USB/Netzwerk: bis unter 88 % belegt). Vergangene Ereignisse und behobene Zustände bleiben 24 Stunden in der Liste, auch über
einen Neustart des Players hinweg (`/data/xplorio/data/syswarn.json`; das Journal liegt auf Volumio im RAM). Kann der
Dienst das Kernel-Protokoll nicht lesen, sagt die Karte das; Abhilfe wie bei den Protokollen (Gruppe `systemd-journal`,
siehe unten). Mit `SYSWARN=0` in der Umgebung des Tag-Dienstes ist die Prüfung aus.

#### Dienste
Darunter die Karte „Dienste“: Volumio, MPD, Xplorio-Webserver, Tag-Dienst und Verstärker-Steuerung (Rotel oder Marantz) mit Zustand (läuft seit …,
gestoppt, Fehler) und einem Knopf „Neustart“. Vor einem Neustart fragt die Seite nach. Dienste, die auf dem Player nicht
laufen, fehlen in der Liste. Der Tag-Dienst startet die Dienste über `sudo systemctl` neu, das Volumio dem Benutzer
`volumio` erlaubt; eine eigene sudo-Regel legt das Plugin nicht an. Lässt der Player das nicht zu, zeigt die Karte den
Zustand und einen Hinweis.

Unter den Diensten stehen „Neustart“ und „Ausschalten“ für den ganzen Player, jeweils mit Rückfrage. Ist ein Passwort
festgelegt (siehe unten), fragen auch sie danach; sonst nicht, denn Volumio selbst bietet beides ohne Passwort an. Sie nutzen
`/sbin/reboot` und `/sbin/poweroff` wie Volumio.

Die Knöpfe der Dienste sind außerdem durch ein Passwort geschützt und bleiben gesperrt, bis eines auf der
Einstellungsseite des Plugins festgelegt ist. Gespeichert wird nur ein Hash (PBKDF2 mit Salt) in
`/data/xplorio/data/admin.json`; ein neues Passwort meldet alle Geräte ab. Beim ersten Tipp auf einen Knopf fragt die Seite nach dem Passwort, danach bleibt das Gerät (der Browser)
30 Tage angemeldet. Nach 5 falschen Versuchen wartet der Dienst, bei jedem weiteren doppelt so lange (höchstens 15 Minuten).
Die Verbindung ist unverschlüsselt (http): Das Passwort hält Gäste fern, schützt aber nicht vor Mitlesen im eigenen Netz,
also keines nehmen, das anderswo verwendet wird. Hinweis: Volumio selbst lässt sich im Heimnetz ohne Passwort neu starten
und ausschalten.

#### Protokolle
Unter den Diensten die Karte „Protokolle“: die letzten 50, 100 oder 300 Zeilen von Volumio, MPD und dem Tag-Dienst (aus dem
Journal, wie `journalctl -u volumio`), dazu die Protokolle der Plugins AutoDJ (`/data/volumio_autodj_data/autodj.debug.log`)
und Smart Playlists (`/data/smart_playlists_data/smart_playlists.debug.log`), sobald es sie gibt. Stürzt der Tag-Dienst einmal ab, steht der Fehler mit Uhrzeit zusätzlich unter „Abstürze Tag-Dienst“ (`/data/xplorio/data/crash.log`, nur die letzten 32 KB); das Journal ist nach einem Neustart des Players leer, diese Datei nicht. Die Karte zeigt zuerst nur die Quellen; ein Tipp lädt das Protokoll, ein zweiter klappt es wieder zu. Das Suchfeld darüber zeigt nur Zeilen mit dem eingegebenen Text (z. B. `error`, Groß-/Kleinschreibung egal), auch bei „Live“. „Live“ holt alle 3 Sekunden
nach (wie `-f`), solange die Seite offen ist. Ist ein Passwort festgelegt (siehe oben), sind auch die Protokolle damit
geschützt, denn sie enthalten Pfade, Titel und Adressen im Netz.

Das Journal darf der Benutzer `volumio` nur lesen, wenn er in der Gruppe `systemd-journal` ist; ohne sie zeigt die Karte
für Volumio, MPD und den Tag-Dienst einen Hinweis, die Plugin-Protokolle gehen trotzdem. Auf vielen Playern ist das schon
so: `id volumio` zeigt die Gruppen, steht dort `systemd-journal` oder `adm`, ist nichts zu tun. Sonst einmalig:

```
sudo usermod -a -G systemd-journal volumio
sudo systemctl restart xplorio-tags
```

Die Gruppe erlaubt nur das Lesen des Journals.

### Wiedergabe
Im Menü unter „Wiedergabe“: **Crossfade** an, aus oder automatisch, mit einer Dauer von 1 bis 60 Sekunden, und **Lautstärke angleichen**
(ReplayGain) mit Aus, Titel, Album oder Automatisch. Beides stellt der Tag-Dienst direkt in MPD um, ohne Neustart;
ReplayGain wirkt nur bei Dateien mit ReplayGain-Tags. **Crossfade automatisch** blendet innerhalb eines Albums nicht über, beim Wechsel zu einem anderen Album und in Mixen schon
(auch bei Zufallswiedergabe, maßgeblich ist der tatsächlich nächste Titel). **ReplayGain automatisch** entscheidet bei jedem Titel neu: Stammt der Titel davor
oder danach in der Warteschlange vom selben Album, gilt der Album-Wert, sonst (Mixe, einzelne Titel, Zufallswiedergabe) der
Titel-Wert. MPDs eigenes „auto“ schaut nur auf den Zufallsschalter und spielt Mixe in normaler Reihenfolge mit Album-Wert.
Steht Volumio auf „auto“, übernimmt Xplorio das ebenfalls; stellt jemand anderes (etwa AutoDJ) einen festen Modus ein,
endet die Automatik. Volumios eigene
Normalisierung (`volume_normalization`, gleicht auch ohne Tags an, verändert aber die Dynamik) zeigt die Seite nur an;
umgestellt wird sie in Volumio unter Einstellungen → Wiedergabe-Optionen. Ist das AutoDJ-Plugin installiert, zeigt die Seite,
ob dessen Automatik für Crossfade und Angleichen an ist: Wer beides hier einstellt, sollte sie im Plugin ausschalten, sonst
stellt AutoDJ die Werte beim nächsten neuen Mix um. Ob Volumio Crossfade und ReplayGain-Modus nach einem Neustart
zurücksetzt, ist noch nicht geprüft.

Ist ReplayGain an, zeigt Xplorio neben dem Dateiformat den Wert, den MPD gerade auf den Titel anwendet (etwa „−6.5 dB“);
der Tooltip sagt, ob es der Titel- oder der Album-Wert ist. Ohne ReplayGain-Tags in der Datei bleibt die Anzeige leer.

**Radio, Streaming und Dateien ohne Tags:** Titel mit ReplayGain-Tags landen bei etwa −18 LUFS, Radio und Streams sind
meist deutlich lauter. Unter ReplayGain lässt sich deshalb ein Wert (unverändert, −3, −6, −9 oder −12 dB) wählen, um den
alles ohne Tags leiser spielt, solange ReplayGain an ist; −6 dB passt meist. MPD kennt dafür `replaygain_missing_preamp`
und startet zum Übernehmen einmal neu, die Wiedergabe stoppt dabei kurz. Im Mac-Programm schreibt Xplorio den Wert in die
eigene `mpd.conf`. Mit Volumio übernimmt das Plugin (dieselbe Wahl auch auf seiner Einstellungsseite): Es meldet die Zeile
wie den VU-Ausgang über Volumios Schnittstelle für Plugins an, Volumio baut `mpd.conf` damit neu, unter `/volumio` ändert
sich nichts. Steht `replaygain_missing_preamp` schon von Hand in Volumios Vorlage, gilt dieser Wert. Bei MPD allein, von
Hand eingerichtet, die Zeile selbst in `mpd.conf` eintragen, etwa `replaygain_missing_preamp "-6"`.

**ReplayGain-Tags mit rsgain (optional):** Fehlen die Tags, schreibt sie [rsgain](https://github.com/complexlogic/rsgain)
nachträglich in die Dateien; der Ton selbst bleibt unverändert. Wie die Audio-Analyse läuft es auf dem Mac oder PC, nicht
auf dem Player. Liegt die Musik auf dem Player, die Freigabe mit Schreibrechten verbinden.
```bash
brew install rsgain                                        # Mac; Ubuntu/WSL: sudo apt install rsgain
rsgain easy -m MAX /Volumes/<Freigabe>/<Musikordner>      # alles, mit allen Prozessorkernen
rsgain easy -S -m MAX /Volumes/<Freigabe>/<Musikordner>   # später: nur Alben ohne Tags (z. B. neu dazugekommene)
```
Unter Windows die ZIP-Datei von der [Release-Seite](https://github.com/complexlogic/rsgain/releases) entpacken und z. B.
`rsgain.exe easy -m MAX "Z:\Musik"` aufrufen.
- `easy` geht davon aus, dass jedes Album in einem eigenen Ordner liegt, und berechnet daraus die Album-Werte. Ist die
  Sammlung anders sortiert, mit `-p no_album` nur Titel-Werte schreiben und unter „Wiedergabe“ „Titel“ wählen.
- rsgain ändert die Dateien. Wer auch die [Audio-Analyse](#audio-analyse-mit-essentia-optional-auf-mac-oder-windows-pc)
  nutzt, lässt rsgain am besten vorher laufen; sonst analysiert `analyse.py` die geänderten Dateien beim nächsten Lauf neu.

### Signalweg
Neben dem Qualitäts-Abzeichen in der Wiedergabe steht ein zweites: **Bit-perfect**, **Verändert** oder **Signalweg**.
Ein Tipp darauf zeigt jeden Schritt von der Datei bis zum Ausgang, mit ✓ (unverändert), ✕ (verändert) oder ? (lässt sich
nicht prüfen). Der Tag-Dienst liest dafür MPDs Status, `mpd.conf` und die Ausgänge (`GET /signalpath`):
- **Datei:** Format, Abtastrate, Bittiefe und Kanäle (bei mehr oder weniger als 2 Kanälen mit Layout, z. B. 5.1).
- **ReplayGain und Normalisierung:** ändern die Lautstärke, also die Samples.
- **Format des Ausgangs:** ein festes `format` rechnet um (Abtastrate, Bittiefe) oder mischt Kanäle ab (z. B. 5.1 auf
  2.0); nur aufgefüllte Bittiefe (16 → 24 bit) gilt als verlustfrei. DSD geht als DoP unverändert raus oder wird in PCM
  umgerechnet.
- **Lautstärke:** per Software nur bei 100 % unverändert; Hardware oder feste Lautstärke (`mixer_type "none"`) sind
  bitgenau.
- **Ausgang:** ALSA direkt auf `hw:` ✓, über `plughw` oder Sound-Server ?. Am Mac „Exklusiv“ (`hog_device`) ✓,
  Systemausgabe oder nicht exklusiv ?. Unter Windows WASAPI mit `-Exclusive` ✓, sonst ? (Windows mischt und rechnet auf
  die in den Soundeinstellungen gewählte Rate um).
- **Crossfade** mischt an Titelgrenzen und steht als Hinweis da.

Bit-perfect heißt: Xplorio sieht keinen Schritt, der die Musik verändert. Was DAC oder Verstärker danach tun, sieht es
nicht.

### Verlauf und Statistik
Im Menü (Zahnrad oben rechts) unter „Verlauf und Statistik“: **Zuletzt** gespielt (nach Tagen), **Meistgespielt** (Titel, Alben, Künstler oder Genres;
30 Tage, 12 Monate oder gesamt), **Statistik** (Wiedergaben, Hörzeit, Verlauf, Tageszeit, Wochentag, Top-8-Genres; ein Genre antippen öffnet seine Alben) und **Rückblick**
(ein Jahr: Summen mit Vergleich zum Vorjahr, Monate und zum Aufklappen Top-Titel, -Alben, -Künstler, -Genres (antippbar) und neu entdeckte Künstler; Tipp auf einen Monatsbalken zeigt die Ranglisten für diesen Monat; Genres aus der Albenliste unten). Antippen spielt
den Titel ab bzw. öffnet Album oder Künstler.

**Meintest du …?** Findet die Suche in der eigenen Sammlung nichts (Volumio sucht dort nur exakte Teilstücke), schlägt
der Tag-Dienst bis zu drei ähnliche Künstler- oder Albumnamen vor, z. B. „Motörhead“ für „Motorhead“ oder „Metallica“
für „Metalica“. Akzente, Groß- und Kleinschreibung, ein „The“ am Anfang, „&“/„and“ und Satzzeichen spielen dabei keine
Rolle, kleine Tippfehler werden verziehen. Ein Tipp auf den Vorschlag sucht danach. Titelnamen werden nicht verglichen;
die Streamingdienste haben ihre eigene, fehlertolerante Suche.

**Beste Treffer (MyVolumio Premium).** Ist MyVolumio Premium aktiv (Volumio 4), zeigt die Suche oben bis zu acht Titel
aus Volumios SuperSearch: eine nach Relevanz sortierte Auswahl aus allen Quellen, mit der Quelle neben dem Interpreten.
Darunter folgen die Ergebnisse wie bisher. Die Häkchen für Lokal und die Streamingdienste gelten auch hier.

**Entdecken:** Solange in „Suchen & Entdecken“ nichts eingegeben ist, zeigt die Seite passend zum Reiter Künstler, Alben
oder Titel mehrere Reihen zum Wischen: **Zufällige Entdeckungen** (bevorzugt, was lange nicht oder nie lief; ↻ zieht
neu), **Vor einem Jahr gehört** (um dieses Datum vor einem Jahr, sonst vor 2, 3 … Jahren), **Lange nicht gehört**
(über ein halbes Jahr her), **Noch nie gehört** und **Früher oft gehört** (oft gehört, aber seit einem halben Jahr nicht
mehr). Leere Reihen fallen weg. Künstler und Album tippen öffnet, Titel tippen spielt ab. Grundlage ist der Verlauf
(siehe oben). Der Würfel rechts an jeder Reihe spielt 25 Titel aus der ganzen Reihe (nicht nur den sichtbaren
Kacheln), passend zum Reiter: im Reiter Titel die Titel der Reihe, im Reiter Künstler Titel der Künstler dieser Reihe,
im Reiter Alben Titel der Alben dieser Reihe (bei „Noch nie gehört“ im Reiter Künstler also nur Künstler, von denen nie
etwas lief). „Zufällige Entdeckungen“ und „Vor X Jahren gehört“ mischen in jedem Reiter Titel. Es
gelten die Würfel-Regeln (siehe Zufallsmix), ohne „mag ich nicht“.

**Nach Stimmung, Energie, Stil und Jahrzehnt:** Unter den Reihen stehen Auswahlknöpfe. Stimmung (Entspannt, Verträumt,
Melancholisch, Düster, Fröhlich, Intensiv, Episch; dieselben Namen wie im Mood Mix), Energie (Ruhig, Mittlere Energie, Energiegeladen) und Stil (Acoustic, Ambient,
Electronic, Funky, Soulful, Experimental) öffnen wie ein Genre die passenden Alben mit „Alle abspielen“ und Würfel; der Würfel nimmt dort nur Titel, die selbst
diese Stimmung, diesen Stil bzw. diese Energie tragen.
Ein Album passt, wenn mindestens die Hälfte seiner eingeordneten Titel diese Stimmung bzw. diesen Stil trägt (ein
Stil-Knopf fasst verwandte Stile zusammen, z. B. Electronic auch Downtempo, House und Trip-Hop) oder wenn die mittlere
Energie im Bereich liegt (Ruhig 1–2, Mittlere Energie 3, Energiegeladen 4–5); es braucht mindestens zwei eingeordnete
Titel. Wie viele Alben passen, hängt von den Stimmungs-Tags ab. Der Mood Mix bleibt davon getrennt.
Ein Jahrzehnt öffnet seine Alben, nach Jahr sortiert, mit „Alle abspielen“ und Würfel. Das Jahr ist das häufigste
Date-Tag im Albumordner (aus MPD, also der Wert im Tag-Editor); Alben ohne Jahr fehlen dort. Nach dem Update liest
der Tag-Dienst die Albenliste einmal neu, bis dahin fehlen die Jahrzehnte.

**Erscheinungsjahr:** Hinter dem Albumtitel steht das Jahr in Klammern, in der Player-Ansicht, im Albumkopf, in den
Albenlisten der Künstlerseite, bei Genre, Jahrzehnt und Stimmung und bei Alben in der Suche. Ein Tipp auf das Jahr
öffnet die Alben dieses Jahres. Jahres- und Jahrzehntseite haben zwei Reiter: „Alben“ und „Entdecken“. „Entdecken“ zeigt
Künstler mit Alben aus dem Jahrzehnt, die dort häufigsten Stimmungen und Stile und die angrenzenden Jahrzehnte.
Stimmung und Stil zeigen dort nur Alben dieses Jahrzehnts (z. B. „Melancholisch · 1980er“); „Alle Jahrzehnte“ hebt das auf.

**Bewertungen** (nur mit Tag-Dienst): Auf der Künstlerseite markiert ein Herz Lieblingskünstler, im Albumkopf gibt es
ein bis fünf Sterne (den gleichen Stern noch einmal tippen nimmt die Bewertung zurück). Titel haben einen Daumen, in der
Warteschlange, in der Titelliste eines Albums und in den Mix-Listen (Mood-Mix, „Mehr wie dieser Titel“, „Passt zusammen“;
dort außerdem Stift, ✕ zum Herausnehmen, und ein Tipp spielt ab diesem Titel); ein Tipp schaltet weiter von neutral (Umriss) über
„mag ich“ (Daumen hoch) zu „mag ich nicht“ (Daumen runter) und zurück. „Mag ich“ ist dasselbe wie ein Favorit in Volumio:
Der Daumen legt den Titel in die Volumio-Favoriten, und vorhandene Favoriten zeigen den Daumen hoch. Herzen, Sterne und
„mag ich nicht“ speichert der Tag-Dienst in `/data/xplorio/data/ratings.json`. Titel mit „mag ich nicht“ lassen
Würfel, Mood Mix und die Titel-Reihen beim Entdecken aus.

**NoMix** (nur mit Tag-Dienst): Steht `NoMix` irgendwo im Kommentar eines Titels (Groß-/Kleinschreibung egal), kommt er in
keinen Mix (Würfel, Mood Mix, ähnliche Titel, „Passt zusammen“), und AutoDJ (∞) wählt ihn nie aus (mit Volumio ab AutoDJ-Plugin 1.4.0, das die
Liste beim Tag-Dienst abfragt; dasselbe gilt für „Mag ich nicht“), unabhängig von der Bewertung; beim Entdecken und in
Alben bleibt er. Am einfachsten setzt es der Knopf „NoMix“ rechts neben dem Kommentarfeld im Tag-Editor: Er hängt „--NoMix“ an
(nach einem Leerzeichen, falls schon ein Kommentar dasteht), noch einmal getippt nimmt er es wieder heraus. Für ein
ganzes Album mit unterschiedlichen Kommentaren hängt er es beim Speichern an jeden einzelnen an, die Kommentare bleiben
erhalten. In der Massenbearbeitung (Feld „Kommentar“) ersetzt „Setzen“ dagegen den bisherigen Kommentar. MPD liefert den Kommentar nicht mit, deshalb erfährt der
Tag-Dienst davon auf zwei Wegen: Was über Xplorio geschrieben wird, merkt er sich sofort (`nomix.json`); Kommentare aus
anderen Programmen liest die [Audio-Analyse](#audio-analyse-mit-essentia-optional-auf-mac-oder-windows-pc) beim nächsten
Lauf mit (die geänderte Datei wird dabei neu analysiert).

**Versteckte Perlen** (nur mit Tag-Dienst): Beim Entdecken zeigt die Reihe unter den Zufälligen Entdeckungen Künstler,
Alben oder Titel aus der Mediathek, die nie oder kaum gelaufen sind (Künstler und Alben höchstens zweimal, Titel
höchstens einmal) und zum eigenen Geschmack passen. Den Geschmack bilden Künstler mit Herz, Alben mit 4 oder 5 Sternen,
die Volumio-Favoriten (der Tag-Dienst fragt sie höchstens einmal je Minute bei Volumio ab) und, schwächer, der Verlauf.
Verglichen werden Genre, Stimmung, Stil und Energie aus den Stimmungs-Tags; Titel ohne Stimmungs-Tags kommen in der
Titel-Reihe nicht vor. Ungehörte Alben und Titel von Lieblingskünstlern sind immer dabei. Unter jeder Kachel steht der
Grund: „♥ Ungehört“ (Lieblingskünstler), „Wie …“ (klingt wie ein Lieblingskünstler) oder Stimmung · Genre. Nicht
dabei: Titel mit „mag ich nicht“, Alben, deren Titel überwiegend „mag ich nicht“ tragen, schon bewertete Alben,
Künstler mit Herz und Favoriten. ↻ zieht neu. Ohne Bewertungen zählt nur der Verlauf; gibt es auch keinen,
fehlt die Reihe.

**Passt zusammen** (nur mit Tag-Dienst): Im Reiter „Künstler“ beim Entdecken und auf der Begrüßung stehen Mixe aus zwei
oder drei Künstlern der eigenen Sammlung, die musikalisch zusammenpassen. Ausgangspunkt ist ein Künstler, den man oft
hört oder mit Herz markiert hat; dazu kommen Künstler mit ähnlichem Klang (Genre, Stimmung, Stil und Energie aus den
Stimmungs-Tags, verglichen mit den übrigen Künstlern der Sammlung). Dasselbe Obergenre allein genügt nicht: Die Künstler
müssen einen Stil gemeinsam haben (etwa „Trip Hop“, nicht nur „Electronic“), oder sie gelten als ähnlich (Last.fm mit Key, sonst Deezer bzw. ListenBrainz). Die Ähnlichkeit
wird in Teilen bewertet: Stile 45 %, Stimmungen 25 %, Tempo und Energie 20 %, Genre 10 %. Mittleres Tempo (halbes oder
doppeltes zählt als gleich) darf höchstens rund 15 % auseinanderliegen, die mittlere Energie höchstens eine Stufe. Gilt einer davon als ähnlicher Künstler,
zählt das mit, seltener Gehörte bekommen einen kleinen Vorsprung. Jede Kachel zeigt die Fotos der
Künstler und was sie verbindet. Ein Tipp öffnet die Vorschau: etwa 25 Titel, rund 40 % Lieblingstitel (oft gehört,
Favorit oder Album mit 4–5 Sternen) und der Rest selten oder nie gehört (nie Gehörtes ist mit „neu“ markiert); die Künstler wechseln sich ab,
Energie und Tempo gehen sanft ineinander über. „Mix abspielen“ ersetzt die Warteschlange, der Würfel zieht einen neuen
Mix, + hängt ihn an. Die Mixe bleiben den ganzen Tag gleich, ↻ würfelt neue. Der Tag-Dienst merkt sich die gezeigten
Paarungen sieben Tage in `/data/xplorio/data/together.json`, damit sie sich nicht gleich wiederholen; reichen die neuen
Paarungen nicht für sechs Kacheln, füllt er mit Paarungen der letzten Tage auf. Nicht dabei:
„Verschiedene“, Künstler mit weniger als sechs Titeln, Titel mit „mag ich nicht“ und Alben mit 1–2 Sternen.

**Entdecken auf der Künstlerseite:** Die Künstlerseite hat drei Reiter: „Alben & Titel“, „Entdecken“ und „Hintergrund“
(der zuletzt gewählte bleibt beim Zurück offen). „Hintergrund“ zeigt den Künstlertext wie die Info-Seite im Player. Im Reiter „Entdecken“ führen Knöpfe weiter: ähnliche Künstler aus der
Sammlung (Last.fm mit Key, sonst Deezer bzw. ListenBrainz), die Stimmungen und Stile, die mindestens ein Fünftel seiner eingeordneten Titel tragen, seine mittlere
Energie und die Jahrzehnte seiner Alben. Jeder Knopf öffnet wie beim Entdecken den Künstler bzw. die passenden Alben; der
bisherige Weg zählt dabei nicht als Filter. Der Würfel vor den ähnlichen Künstlern startet einen Zufallsmix aus dem
Künstler selbst und den ähnlichen Künstlern, jeder etwa gleich oft, egal wie viel von ihm in der Sammlung liegt.

**Wie oft gehört** (Tag-Dienst): In der Abspielzeile der Albumseite steht mittig, wie oft das Album gehört wurde und
wann zuletzt (aus dem Verlauf; Titel ohne Pause über drei Stunden zählen als ein Hören).

**Entdecken auf der Albumseite** (Tag-Dienst): Die Albumseite hat die Reiter „Titel“, „Entdecken“ und „Hintergrund“.
„Entdecken“ zeigt ähnliche Alben aus der Sammlung (Stimmungen, Stile und Energie der eingeordneten Titel im Vergleich, je
Künstler höchstens eins, mit Würfel für einen Zufallsmix daraus und aus dem Album selbst), Stimmung, Energie und Stile des Albums, Jahr, Jahrzehnt
und Genre sowie weitere Alben des Künstlers. „Hintergrund“ zeigt den Albumtext und darunter die Mitwirkenden.

**Albumversionen** (Tag-Dienst): Liegt ein Album in mehreren Ordnern (z. B. FLAC 24/96, CD-Rip und MP3), öffnet die
Albumseite zuerst eine Zwischenebene: statt „Abspielen“ steht dort „Beste abspielen“ (die Version in bester Qualität),
statt „Titel“ der Reiter „Versionen“; „Entdecken“ und „Hintergrund“ bleiben. Jede Version zeigt ihren Albumnamen, das
Qualitätsabzeichen wie im Player (Hi-Res, Lossless, DSD, Lossy) mit Abtastrate, Bittiefe und Dateiart, Zahl der Titel,
Spielzeit und Pfad; die beste ist markiert. Antippen öffnet die Version mit ihren Titeln, der Pfeil zurück führt wieder zur
Auswahl. Zusammengefasst wird wie bei den [doppelten Alben](#bibliothek-prüfen) (gleicher Album-Künstler und Albumname,
Zusätze wie „(Deluxe Edition)“ zählen nicht). Bewertungen und Verlauf gelten weiter je Version. In Albenlisten (Künstlerseite,
Suche, Genre, Jahr, Jahrzehnt) steht ein solches Album nur einmal, unter dem Namen ohne Zusätze (aus „Abbey Road [HD]“ wird
„Abbey Road“), mit einem Stapel-Symbol und der Zahl der Versionen hinter dem Titel; gezeigt wird die beste Version, die in der Liste vorkommt. In Mixen (Würfel, Ähnliche, Stimmungsmix,
„Zusammen“) spielt je Album nur eine Version: die mit den meisten Sternen, ohne Sterne die in bester Qualität. Titel, die
es nur in einer anderen Version gibt (Bonustitel), bleiben im Mix.

Bei Künstlern und Alben vom Streamingdienst heißt der Reiter „Lokal entdecken“ und sucht in der eigenen Sammlung: ähnliche
Künstler (Last.fm mit Key, sonst Deezer bzw. ListenBrainz), beim Album das gleichnamige Album in der Sammlung oder, falls es dort fehlt, das Profil des Künstlers.

**Mehr wie dieser Titel:** Ein Tipp auf den Titel in der Wiedergabe (eigene Datei) öffnet bis zu 25 Titel der Sammlung
mit ähnlicher Stimmung und Energie und, mit Audio-Analyse, ähnlichem Tempo (halbes oder doppeltes Tempo zählt als gleich);
Stil und Genre zählen etwas mit. Mindestens eine Stimmung muss übereinstimmen, je Künstler höchstens zwei Titel,
„mag ich nicht“ fällt weg. Jeder Titel zeigt die gemeinsamen Stimmungen, sein Tempo und seine Energie. „Alle abspielen“
spielt die Liste. Der Würfel lässt den laufenden Titel zu Ende spielen und ersetzt alles, was danach in der Warteschlange
stand, durch 25 andere ähnliche Titel. Ohne Stimmungsdaten zum Titel erscheint ein Hinweis.

**Zufallsmix:** Neben „Alle abspielen“ (Künstlerseite, Genre-Listen) startet der Würfel 25 zufällige Titel daraus.
Würfel-Regeln: höchstens drei Titel je Künstler und zwei je Album (auf der Künstlerseite keine Künstlergrenze, drei je
Album), was in den letzten 14 Tagen lief, nur, wenn sonst zu wenig da ist; reicht die Auswahl nicht, wird über die
Grenzen hinaus aufgefüllt. Nie derselbe Künstler direkt hintereinander; „mag ich nicht“ nie. Die Albenliste liest der Tag-Dienst aus MPD und speichert sie in
`/data/xplorio/data/albums.json`; sie wird neu gelesen, wenn sich MPDs Datenbank ändert
(Prüfung höchstens einmal pro Minute; nach Tag-Änderungen gut eine Minute nach dem Scan von selbst).

**Genres:** Der vierte Suchreiter (nur mit Tag-Dienst) zeigt ohne Eingabe Kacheln aller Genres, mit Eingabe die passenden.
Passen nicht alle Genres auf den Bildschirm (und sind es mehr als zwölf), steht darüber die Reihe „Zufällige Genres“;
↻ zieht sie neu.
Ein Tipp öffnet die Genre-Seite: Gibt es [Audio-Analysen](#audio-analyse-mit-essentia-optional-auf-mac-oder-windows-pc), zuerst Kacheln
der Stilrichtungen (Discogs-Unterstile, z. B. „Trip Hop“ unter Electronic) mit „Alle“ davor, sonst gleich alle Alben des
Genres, nach Künstler sortiert. Je Album zählen bis zu drei Unterstile seines Genres, gemittelt über die analysierten Titel (der stärkste immer,
weitere ab 15 %); die Albenliste zeigt sie mit ihrem Anteil, z. B. „Hard Rock 78 % · Heavy Metal 22 %“.
Alben ohne Analyse stehen nur unter „Alle“. Die Suche findet auch Unterstile. Als Genre eines Albums gilt sein
häufigstes Genre-Tag (aus der Albenliste). Auf der Albumseite stehen Künstler, Album und Genre untereinander; Künstler und
Genre öffnen ihre Seite. Stammen die Titel von verschiedenen Künstlern (Compilation) oder weicht ein Titel-Künstler vom
Album-Künstler ab (z. B. „feat.“), steht der Künstler klein unter jedem Titel. Nennt Volumio
eine solche Compilation nach einem ihrer Künstler (meist fehlt der Album-Künstler), steht oben „Various Artists“. In Albumlisten steht das Genre klein vor dem Stift, in der Player-Ansicht klein unter der
Qualitätsangabe, mit dem stärksten Stil des Albums in Klammern, z. B. „Rock (Hard Rock)“ (ein Tipp öffnet die
Genre-Seite, auf den Stil die Alben dieses Stils). Genre-Tags vereinheitlichen und ergänzen hilft
[Bibliothek prüfen](#bibliothek-prüfen).
Künstlerfotos holt der Tag-Dienst einmal von Deezer und speichert sie unter `/data/xplorio/data/artists/`
(Last.fm liefert keine mehr); ohne Foto erscheint Volumios Künstler-Symbol.

Der Tag-Dienst fragt Volumio alle 5 s (bei Pause/Stopp alle 15 s) nach dem Wiedergabestand (`VOLUMIO_URL`, Standard
`http://localhost:3000`). Ein Titel zählt, wenn er länger als 30 s ist und zur Hälfte oder 4 Minuten lief; Webradio zählt
nicht. Jede Wiedergabe ist eine Zeile in `/data/xplorio/data/plays.jsonl`. Ausschalten auf der
Einstellungsseite unter „Funktionen“ (Verlauf).

**Last.fm:** Zum Scrobbeln braucht der Dienst neben `LASTFM_KEY` auch `LASTFM_SECRET` in `/data/xplorio/data/keys.json`
(siehe [Last.fm-Zugang](#lastfm-zugang)). Dann unter Statistik „Mit Last.fm verbinden“, bei Last.fm
„Zulassen“ und zurück in der App „Fertig“. Danach:
- neue Wiedergaben werden gescrobbelt („läuft gerade“ inklusive); ohne Internet warten sie in einer Warteschlange
  (Last.fm nimmt sie bis zu 14 Tage später noch an),
- der bisherige Last.fm-Verlauf wird einmal eingelesen; „Mit Last.fm abgleichen“ holt später nur Neues. Was schon im
  Verlauf steht (gleicher Titel innerhalb von 5 Minuten), wird nicht doppelt eingetragen.

Der Sitzungsschlüssel liegt in `/data/xplorio/data/lastfm.json` und bleibt auf dem Player. Falls ein anderes
Last.fm-Plugin in Volumio scrobbelt, eines davon abschalten, sonst kommt jeder Titel doppelt bei Last.fm an.

### ListenBrainz
Kostenlos scrobbeln ohne Last.fm: bei https://listenbrainz.org anmelden (MusicBrainz-Konto), den Token unter
https://listenbrainz.org/settings/ kopieren und auf Volumio in den Plugin-Einstellungen unter „ListenBrainz“, am Mac unter
Einstellungen › ListenBrainz eintragen (`LISTENBRAINZ_TOKEN` in `/data/xplorio/data/keys.json`). Danach:
- neue Wiedergaben gehen zu ListenBrainz („läuft gerade“ inklusive); ohne Internet warten sie in einer Warteschlange
  (`listenbrainz.json`), auch ältere werden noch angenommen,
- unter Statistik steht, als wer Xplorio verbunden ist und wie viele Wiedergaben warten.

Den bisherigen Last.fm-Verlauf übernimmt ListenBrainz selbst: auf listenbrainz.org unter „Connect services“ › Last.fm.
Last.fm und ListenBrainz können gleichzeitig aktiv sein.

### Plattensammlung von Discogs
Wer seine Schallplatten bei [Discogs](https://www.discogs.com) verwaltet, kann sie zur Information in Xplorio einbinden
(abspielen lassen sie sich natürlich nicht). Menü › „Meine Platten“ › Einrichten: den eigenen Discogs-Namen eintragen
(leer lassen nimmt den Besitzer des Discogs-Tokens), „Ordner laden“, die Ordner mit den Platten ankreuzen und jedem eine kurze
Bezeichnung geben, z. B. „LP“ und „12″“. Ohne eigene Ordner geht auch „Ganze Sammlung“. Private Sammlungen liest Xplorio nur mit
dem eigenen [Discogs-Token](#album-erkennen); öffentliche auch ohne. Danach:
- der Tag-Dienst liest die gewählten Ordner sofort und dann einmal am Tag und holt die Titellisten der Platten nach und nach im
  Hintergrund (Discogs erlaubt 60 Anfragen pro Minute; bei 500 Platten dauert das rund zehn Minuten). Alles liegt in
  `/data/xplorio/data/vinyl.json`, „Aktualisieren“ liest sofort neu,
- die Suche hat die Quelle „Vinyl“ (Künstler, Alben und Titel der Platten), „Meine Platten“ zeigt die Sammlung nach Ordnern,
- Album- und Künstlerseiten zeigen „Auf Vinyl · LP“ bzw. „Meine Platten“, wenn das Album auch im Regal steht,
- die Seite einer Platte bietet „Lokal abspielen“ (gleiches Album in der Bibliothek) und „Bei TIDAL abspielen“ (bzw. Qobuz …),
  wenn der Dienst es findet,
- Platten, die es nur auf Vinyl gibt, bekommen ihr Erscheinungsdatum von MusicBrainz und erscheinen bei den Album-Geburtstagen.

Zugeordnet wird über Künstler und Albumtitel (Groß-/Kleinschreibung, Akzente, „The“ und Zusätze wie „Remastered“ oder
„Deluxe Edition“ zählen nicht; „Live“ bleibt ein eigenes Album). Bei stark abweichenden Titeln greift die Zuordnung nicht.
Ausschalten: „Plattensammlung ausschalten“ in der Einrichtung; die Sammlung bei Discogs bleibt unverändert.

### Stimmungs-Tags
Mit `LASTFM_KEY` holt der Tag-Dienst für jeden Titel der Bibliothek die Last.fm-Tags (`track.getTopTags`, ohne
brauchbare Titel-Tags ersatzweise die Tags des Künstlers); ohne (funktionierenden) Key die Tags und Genres der Aufnahme
bei MusicBrainz, sonst die des Künstlers; Alben eines Künstlers fragt er dabei als Ganzes ab (zwei Anfragen statt einer je Titel) (eine Anfrage alle 1,5 s, langsamer, solange die Erscheinungsdaten gesucht werden). Er rechnet sie nach `tags/mood/lastfm_mapping.json` und
`tags/mood/classification_rules.json` in Stimmung, Energie (1–5) und Stil um. Abgefragt wird nur, solange nichts spielt
(Stopp oder Pause; geprüft alle 5 s), mit etwa 4 Anfragen je Sekunde. Die Musikdateien bleiben unverändert; die Rohtags
liegen in `/data/xplorio/data/moodtags/`, die Titelliste dazu in `/data/xplorio/data/library-tracks.json` (entsteht
zusammen mit der Albenliste). Fortschritt und Verteilung zeigt „Bibliothek prüfen“ unter „Stimmungs-Tags“ (in Klammern die gerade genutzte Quelle: Last.fm oder MusicBrainz).
Ausschalten auf der Einstellungsseite unter „Funktionen“ (Stimmungs-Tags).

**Mood Mix:** Playlisten-Taste, Reiter „Mood Mix“ (erscheint, sobald der Tag-Dienst läuft). Dort lassen sich
mehrere Stimmungen, ein Energie-Bereich, ein oder mehrere Genres (Genre-Tag des Albums, nie gelockert) und unter „Feinabstimmung“ Stile, Tempo (mit Audio-Analyse), Jahre (Erscheinungsjahr des Albums aus dem Date-Tag; mit Grenze fallen Alben ohne Jahr weg, nie gelockert), Länge, Höchstlänge je Titel (Vorgabe 20 min, hält DJ-Mixe draußen) und Entdeckungsgrad (nach dem Verlauf:
Favoriten, ausgewogen, versteckte Perlen) wählen. „Mix erstellen“ zeigt nur eine Vorschau; erst „Mix abspielen“ ersetzt
die Warteschlange (das Listensymbol daneben hängt den Mix an). Gibt es weniger als 20 genaue Treffer, nimmt der Mix
Ähnliches dazu (Energie ±1, dann ohne Stil) und sagt das. Derselbe Künstler kommt nie direkt hintereinander.

### Audio-Analyse mit Essentia (optional, auf Mac oder Windows-PC)
[Essentia](https://essentia.upf.edu) hört jeden Titel selbst an und liefert je Titel Tempo (BPM), Tonart, Stimmung
(fröhlich, traurig, entspannt, aggressiv, Party), Tanzbarkeit, Gesang/instrumental, Valenz und Erregung sowie
Discogs-Stile. Für den Player ist das zu viel Rechenarbeit, deshalb läuft `tools/essentia/analyse.py` auf dem Mac (oder einem Windows-PC, siehe unten) und
lädt eine Ergebnisdatei hoch. Der Tag-Dienst nimmt dann Energie, Tempo und Stimmung dieser Titel aus dem Audio,
Last.fm ergänzt weitere Stimmungen und Stile; der Mood Mix bekommt unter „Feinabstimmung“ einen Tempo-Regler.

Einmalig (macOS 15 oder neuer; Python 3.14 von python.org oder `brew install python@3.14`):
```bash
python3.14 -m venv ~/mx-essentia && source ~/mx-essentia/bin/activate
python -m pip install essentia-tensorflow mutagen
```
Meldet pip „from versions: none“, gibt es für diesen Mac kein aktuelles Paket. Intel-Mac mit macOS 14: die letzte
Fassung dafür braucht Python 3.13 (`brew install python@3.13`):
```bash
python3.13 -m venv ~/mx-essentia && source ~/mx-essentia/bin/activate
python -m pip install "essentia-tensorflow==2.1b6.dev1389" mutagen
```
Die vortrainierten Modelle (rund 100 MB, Lizenz CC BY-NC-SA 4.0, nur nicht-kommerziell) gehören nicht zum pip-Paket;
das Skript lädt sie beim ersten Lauf nach `~/.cache/mx-essentia`.

**Unter Windows:** Für Windows gibt es kein Essentia-Paket, wohl aber für Linux, und das läuft unter Windows 10 und 11
im Linux-Teilsystem WSL. Einmalig in der Eingabeaufforderung als Administrator `wsl --install` (richtet Ubuntu ein; danach
neu starten und Benutzername und Passwort für Ubuntu festlegen). Dann im Fenster „Ubuntu“:
```bash
sudo apt update && sudo apt install -y python3-venv ffmpeg
python3 -m venv ~/mx-essentia && source ~/mx-essentia/bin/activate
python -m pip install "essentia-tensorflow==2.1b6.dev1389" mutagen
curl -fsSLO https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/essentia/analyse.py
```
Meldet pip „from versions: none“, hat Ubuntu ein neueres Python; dann ohne `==…` installieren.

**Mit Xplorio4Win** geht es danach ohne Befehle: Zahnrad → Einstellungen → „Auf diesem PC analysieren (über WSL)“. Der
Tag-Dienst findet `~/mx-essentia/bin/python` in WSL (anderer Ort: Umgebungsvariable `XPLORIO_WSL_PYTHON`), startet
`analyse.py` dort über `wsl.exe` mit den Musikordnern als `/mnt/c/…` und schreibt direkt in Xplorios Ergebnisdatei; Anhalten,
Fortschritt, „Jede Nacht“ und „Analyse bereinigen“ wie auf dem Mac. Die Musik muss dafür auf einem Laufwerk mit Buchstaben liegen; ein verbundenes Netzlaufwerk (z. B. `Z:`) hängt Xplorio vor dem Lauf selbst in WSL ein (`mount -t drvfs` als root über `wsl -u root`), Freigaben ohne Buchstaben (`\\Server\…`) gehen nicht.
Ohne Xplorio4Win (Musik auf einem Player) wie unten, nur mit anderen Pfaden und ohne `caffeinate`:
- Windows-Laufwerke liegen unter `/mnt/c/`, `/mnt/d/` usw., also z. B. `python3 analyse.py /mnt/d/Musik`.
- Liegt die Musik auf dem Player, die Freigabe im Explorer als Netzlaufwerk verbinden (z. B. `Z:` für
  `\\<IP des Players>\<Freigabe>`) und in Ubuntu einhängen: `sudo mkdir -p /mnt/z && sudo mount -t drvfs Z: /mnt/z`
  (nach jedem Neustart von Windows wieder). Dann `python3 analyse.py --player http://<IP des Players> /mnt/z/<Musikordner>`.
- Für den Player die IP-Adresse nehmen: Namen mit `.local` findet Ubuntu unter WSL oft nicht.
- Meldet Windows immer wieder „Das ActiveX-Steuerelement für Remotedesktopdienste konnte nicht geladen werden
  (rdclientax.dll)“, liegt das an WSLg, dem Teil von WSL für Linux-Programme mit Fenster; die Analyse braucht ihn nicht.
  Abschalten: in `%USERPROFILE%\.wslconfig` die Zeilen `[wsl2]` und `guiApplications=false` eintragen (Datei bei Bedarf
  anlegen), dann einmal `wsl --shutdown`. Alternativ repariert oft `wsl --update` den Fehler.
- Das Ubuntu-Fenster muss offen bleiben, und Windows darf nicht in den Ruhezustand gehen (Einstellungen > System >
  Energie, für die Dauer der Analyse auf „Nie“).

Analysieren (erst ein kurzer Probelauf, dann alles; `caffeinate -i` hält den Mac wach):
```bash
source ~/mx-essentia/bin/activate
python3 analyse.py --limit 20 /Volumes/<Platte>/<Musikordner>
caffeinate -i python3 analyse.py /Volumes/<Platte>/<Ordner 1> /Volumes/<Platte>/<Ordner 2>
python3 analyse.py --upload http://<player>:8766
```
- Zugeordnet wird über Künstler und Titel (wie bei den Last.fm-Tags), nicht über den Pfad: Ordnerstruktur und Laufwerk
  auf dem Mac sind egal. Titel, die es auf dem Player nicht gibt, werden dort einfach nicht verwendet.
- Mehrere Ordner lassen sich angeben, Symlinks werden verfolgt; `--exclude "*/Hörbücher/*"` lässt Pfade aus.
- Einträge unter Pfaden, die nicht mehr angegeben sind (anderer Laufwerksname, alte Ordner), bleiben in `essentia.jsonl`
  stehen, damit ein gerade nicht verbundenes Laufwerk seine Ergebnisse behält. Xplorio lädt sie trotzdem in den
  Speicher. `--prune` entfernt beim Lauf alles außerhalb der angegebenen Ordner; vorher legt es `essentia.jsonl.bak` an.
  Dafür alle Musikordner angeben, sonst fallen die Ergebnisse der fehlenden weg.
- In Xplorio auf dem Mac geht das ohne Befehl: Einstellungen, Abschnitt „Auf diesem Mac analysieren“, Knopf „Analyse bereinigen“. Es zählt zuerst und
  fragt dann; entfernt werden ältere Zeilen derselben Datei, Dateien, die es nicht mehr gibt (nur auf angeschlossenen
  Laufwerken), und alte Pfade außerhalb der Musikordner, deren Titel dort ebenfalls analysiert ist. Vorher entsteht
  `essentia.jsonl.bak`. Andere Einträge außerhalb der Musikordner bleiben. Für Volumio (Analyse auf Mac oder PC mit
  `--upload` bzw. `--player`) macht `--clean` dasselbe beim nächsten Lauf, etwa
  `python3 analyse.py --clean --player http://<IP des Players> <Musikordner>`; die bereinigte Datei ersetzt danach die auf dem Player.
- Neue Musik vorab auf dem Mac analysieren: in einem Import-Ordner ablegen, mit
  `python3 analyse.py --keep-missing --upload http://<player>:8766 ~/Music/<Import-Ordner>` analysieren und danach auf
  den Player kopieren (z. B. `rsync -av ~/Music/<Import-Ordner>/ volumio@<player>:/mnt/USB/<Ordner>/`). Ohne
  `--keep-missing` hält der nächste Lauf die inzwischen weggeräumten Dateien für gelöscht und entfernt ihre Ergebnisse.
  Ein späterer Lauf über die ganze Bibliothek erkennt sie an Dateiname und Größe wieder und analysiert sie nicht erneut.
- Ist in den Xplorio-Einstellungen ein Passwort für die Dienste gesetzt, nimmt Xplorio das Ergebnis nur damit an:
  Das Skript fragt beim Start einmal danach (oder nimmt es aus der Umgebungsvariable `XPLORIO_PASSWORD`).
- Unveränderte Dateien werden beim nächsten Lauf übersprungen; Ctrl-C bricht ab, der nächste Aufruf macht weiter.
  Mit `--upload` oder `--player` lädt es beim Abbrechen den bisherigen Stand hoch (ein zweites Ctrl-C bricht auch das ab;
  läuft gerade Musik, holt das der nächste Lauf nach).
  Liegt die Sammlung inzwischen woanders (anderes Laufwerk, Freigabe, andere Ordnerstruktur), erkennt das Skript bereits
  analysierte Dateien an Dateiname und Größe wieder und analysiert sie nicht noch einmal.
- **Musik auf dem Player selbst:** Liegen die Dateien auf dem Player (USB-Platte oder interner Speicher), die Freigabe im
  Finder verbinden (⌘K, `smb://<player>`, nur Lesen genügt) und mit `--player` analysieren:
  `caffeinate -i python3 analyse.py --player http://<player> /Volumes/<Freigabe>/<Musikordner>`.
  Das Skript fängt dann nur eine neue Datei an, solange der Player erreichbar ist und gerade keine Musik läuft; startet die
  Wiedergabe, wird Laufendes noch fertig, danach fragt es alle 10 Minuten nach (`--player-wait 20` für 20 Minuten).
  Am Ende lädt es das Ergebnis selbst zum Tag-Dienst hoch (`--upload` ist dann nicht nötig), zwischendurch alle 2 Stunden
  den bisherigen Stand, wenn gerade keine Musik läuft (`--upload-every 60` für jede Stunde, `0` nur am Ende). Ist die Freigabe beim
  Start nicht verbunden, bricht es ab, statt die bisherigen Ergebnisse dieses Ordners zu verwerfen.
- `--seconds 120` (Standard) hört nur die mittleren zwei Minuten an (Valenz/Erregung davon die mittleren 45 s), `--jobs` legt die Zahl paralleler Prozesse fest.
- Dauer: auf einem älteren Intel-Mac rund 9 s je Datei, also etwa 5 Tage für 50.000 Titel (auf Apple-Silicon-Macs
  noch nicht getestet). `--profile` zeigt die Zeit je Analyseschritt. Mehr Prozesse als Kerne bringen nichts.
- Ein Hochladen zwischendurch geht jederzeit; der Tag-Dienst nimmt dann den bisherigen Stand.
- Stürzt die Analyse bei einer Datei ab (macOS meldet dann „Python wurde unerwartet beendet“), läuft das Skript weiter
  und trägt die Datei als Fehler ein; `--retry-errors` versucht solche Dateien später erneut. Dateien über 30 Minuten
  (Mitschnitte, DJ-Mixe) lässt es aus, weil sie ganz in den Speicher geladen werden (`--max-minutes`, 0 = alle); sie zählen in der Ausgabe als „skipped“, nicht als Fehler.
- Mit ffmpeg (`brew install ffmpeg`) liest das Skript Dateien, an denen Essentia scheitert: bei einem Lesefehler, bei
  fast leerem Ergebnis und nach einem Absturz (dann die Datei noch einmal einzeln, gleich mit ffmpeg). Es sucht ffmpeg
  selbst (PATH, `/opt/homebrew/bin`, `/usr/local/bin`) und zeigt beim Start, welches es nimmt; `--ffmpeg <pfad>` wählt
  ein anderes, `--ffmpeg aus` schaltet es ab. Bisher fehlgeschlagene Dateien holt `--retry-errors` nach. Mit ffmpeg
  gelesene Titel tragen `"dec":"ffmpeg"` in `essentia.jsonl`.
- Die Ergebnisdatei `essentia.jsonl` liegt auf dem Player unter `/data/xplorio/data/` (ersetzt bei jedem Hochladen die
  vorige; alternativ per `scp` dorthin kopieren). „Bibliothek prüfen“ zeigt unter „Stimmungs-Tags“, wie viele Titel
  zugeordnet sind.

### Künstler- und Albumtexte
Die Info-Seite fragt zuerst Volumio. Kommt dort nichts (Volumio 4 gibt die Texte nur mit Abo heraus, oder Volumio antwortet
nicht binnen 6 s), holt die App den Text selbst: Album bei Last.fm (nur mit funktionierendem `LASTFM_KEY`) und Wikipedia (der Artikel zum Album,
der den Künstler nennt), Künstler bei Last.fm und Wikipedia, erst beide in der Sprache der Oberfläche, dann beide englisch (bei Wikipedia nur Artikel, die nach Musik aussehen). Die Quelle
steht unter dem Text. Für die Mitwirkenden gibt es keinen Ersatz.

Mitwirkende, die Volumio mit einer MusicBrainz-Kennung liefert, lassen sich antippen (ohne eigene Markierung). Das klappt darunter ihren Text
auf; nochmal Antippen des Namens oder ein Tipp auf den Text klappt ihn zu. Bei Personen gilt dieselbe Reihenfolge wie bei Künstlern (Volumio, dann Last.fm und
Wikipedia), Studios und Labels kommen nur von Volumio.

Zum laufenden Titel sucht die App in derselben Reihenfolge einen eigenen Text (Last.fm `track.getInfo`, dann ein
Wikipedia-Artikel, dessen Name der Liedname ist, der sich als Lied, Single oder Song beschreibt und den Interpreten nennt).
Zusätze wie „(Remastered 2011)“ werden dafür weggelassen. Nur wenn etwas gefunden wird, erscheint der Reiter „Titel“
hinter „Album“, beim Webradio als erster Reiter. Das Ergebnis, auch „nichts gefunden“, merkt sich der Browser je Titel (die letzten 400).
Ist die App über `LANGUAGE` oder `?lang=` auf eine andere Sprache gestellt als Volumio, holt sie die Texte zuerst selbst und fragt Volumio
nur, wenn dabei nichts herauskommt (Volumio liefert seine Texte in der eigenen Sprache).

**Gleiche Namen:** Texte, Fotos, Cover, Lyrics und Mitwirkende werden über den Namen gesucht. Gibt es einen anderen
Künstler, ein anderes Album oder einen anderen Titel mit demselben Namen, kann deshalb auch einmal die Information zum
falschen erscheinen. Ein eindeutiges MusicBrainz-Tag in den Dateien hilft Volumio; bei den eigenen Quellen (Last.fm,
Wikipedia, Deezer, LRCLIB) bleibt es beim Namen.

In der Bühnenansicht werden lange Lyrics ohne Zeitmarken etwas kleiner gesetzt; passen sie dann nicht ganz, scrollt man
selbst (sie blättern nicht von allein weiter).

### Lyrics-Versatz
Laufen synchrone Lyrics konstant zu früh oder zu spät (andere Fassung des Titels), verschieben „−“ und „+“ neben der
Überschrift „Lyrics“ (Bühnenansicht: runde Knöpfe oben rechts) den Text um je 0,5 s. Der Wert gilt für diesen Titel auf
allen Geräten (`/data/xplorio/data/lyrics-offsets.json`); Tippen auf den Wert setzt ihn auf 0 zurück.

Passt das Timing gar nicht (Live- oder Maxiversion), schaltet „no sync“ neben „+“ (Bühnenansicht: dritter runder Knopf)
die Zeitmarken für diese Datei ab: Die Lyrics stehen dann als normaler Text da und folgen dem Lied nicht, Art zeigt für
diese Datei keine Zeilen. Die Einstellung gilt je Datei, nicht je Titel, auf allen Geräten
(`/data/xplorio/data/lyrics-nosync.json`); erneutes Tippen schaltet den Sync wieder ein.

## Rotel-Bridge (optional)
Steuert einen Rotel-Verstärker im Netz: Ein/Aus, Lautstärke und die Fernbedienung (siehe unten). Die Bridge ist ein
kleiner Dienst auf dem Player (`xplorio-rotel`, Port 8765), der die Verbindung zum Verstärker hält (TCP, Port 9590); die
Oberfläche spricht nur mit der Bridge.

**Vorbereitung am Verstärker:** Netzwerkkabel anschließen, im Menü des Verstärkers die IP-Adresse ablesen (am besten
im Router fest vergeben) und den Power Mode auf „Quick“ stellen, damit er sich aus dem Standby per Netz einschalten lässt.

**Einschalten:** Auf der Einstellungsseite des Plugins unter „Rotel-Verstärker“ die Rotel-Bridge einschalten und die
Adresse des Verstärkers eintragen, z. B. `192.168.1.50`. Das Plugin startet die Bridge beim Speichern neu. Ohne
Rotel-Bridge regelt die Oberfläche die Lautstärke von Volumio (falls dort eingeschaltet).

**Modelle:** RA-1572 / RA-1572MKII (Standard), RA-1592 (ab Software 1.52), RC-1592 (ab 1.53) und RSP-1582 (Software 5,
Port 9596). Auswahl unter „Modell“. Die Befehle der drei neueren Einträge stammen aus der Befehlsliste des Plugins
SerialAmpControl und sind in Xplorio nur gegen einen simulierten Verstärker getestet. RC-1592 und RSP-1582 bieten
Ein/Aus, Lautstärke, Stumm und Eingang, aber keine Klang-, Balance- oder Lautsprecherregler.

**Andere Verstärker (SerialAmpControl):** Für Verstärker mit RS232-Anschluss (Rotel A11/A12/A14, Anthem, Meridian,
Cambridge CXA61 u. a.) gibt es das Volumio-Plugin SerialAmpControl (ab Volumio 3). Ist es eingeschaltet, übernimmt es
Volumios Lautstärke. Xplorio regelt dann über Volumio und zeigt oben links einen Ein/Aus-Knopf, der über das Plugin
schaltet (ohne Anzeige, ob der Verstärker an ist, weil das Plugin das nicht meldet). Die Rotel-Bridge startet in dieser
Zeit nicht, damit nicht beide gleichzeitig mit dem Verstärker sprechen.

**Prüfen** (per ssh):
```bash
curl -s localhost:8765/state
```
Steht dort `"connected":true`, hat die Bridge den Verstärker erreicht; `"power"` und `"volume"` zeigen seinen Stand.
Bei `"connected":false` zeigt das Log den Grund (falsche Adresse, Verstärker ohne Netz):
```bash
journalctl -u xplorio-rotel -n 30 --no-pager
```
Die Oberfläche einmal neu laden; das Fernbedienungs-Symbol erscheint oben rechts in der Player-Ansicht.

**Auf einzelnen Geräten aus:** `xplorio.html?rotel=false` schaltet die Verstärker-Steuerung nur auf diesem Gerät ab.
Die Lautstärke geht dann an Volumio, Ein/Aus und Fernbedienung fehlen. Das Gerät merkt sich das, `?rotel=true` hebt es
wieder auf. Die Bridge selbst läuft weiter.

### Fernbedienung
Mit `ROTEL: true` erscheint in der Player-Ansicht oben rechts ein Fernbedienungs-Symbol. Es öffnet die Seite
„Wiedergabe“ (Zahnrad-Menü) an der Karte „Verstärker“: Ein/Standby, Lautstärke und Stumm, Eingang, Klang umgehen
(Bypass), Bass, Höhen, Balance sowie Lautsprecher A und B. Die Werte kommen vom Verstärker und folgen auch der echten
Fernbedienung.

Die Befehle kommen vom gewählten Modell (Standard: RA-1572 / RA-1572MKII, ASCII-Protokoll V2, Port 9590). Andere Modelle
in `/data/xplorio/config.local.js` (siehe [Einstellungen](#einstellungen)); was fehlt, bleibt beim Standard:
```js
window.APP_CONFIG.ROTEL_PROFILE = {
  model: 'Mein Verstärker',
  sources: [{cmd: 'pcusb', name: 'Player'}, {cmd: 'opt1', name: 'Fernseher'}, {cmd: 'phono', name: 'Plattenspieler'}],
  speakerB: false,             // false blendet ein Element aus (bypass, bass, treble, balance, speakerA, speakerB)
  powerOnSource: 'pcusb'       // Eingang nach dem Einschalten, '' = nicht umschalten
};
```
Weitere Felder: `bypass: ['bypass_on', 'bypass_off']`, `speakerA`/`speakerB` je `[an, aus]`, `bass`/`treble`
je `[höher, tiefer, Mitte]`, `balance: [rechts, links, Mitte]`, `toneMax` (Standard 10) und `balanceMax` (15).
Dasselbe ASCII-Protokoll nutzen auch andere Rotel-Geräte und die Michi-Serie von Rotel (X3, X5, P5, S5, M8); Befehle und Port (`ROTEL_AMP_PORT`) stehen im Protokoll-PDF des Geräts auf rotel.com (der P5 etwa nutzt Port 9596 statt 9590). Befehle ohne das abschließende `!`; die Bridge nimmt nur Befehle aus dem Profil an. Nach einer Änderung das Plugin
einmal aus- und wieder einschalten.

**Aktiver Eingang in der Player-Ansicht:** Ist am Verstärker ein anderer Eingang gewählt als die Xplorio-Eingänge
(Einstellung „Xplorio-Eingänge“, `ROTEL_XPLORIO_INPUTS`, ohne Angabe `powerOnSource` bzw. `pcusb`; z. B. Opt 1 für Xplorio auf dem Mac am optischen Eingang, mehrere möglich), steht unter dem Titel statt Format und Qualität der Name des Eingangs, und statt
des Stifts ein Icon (Tippen öffnet die Fernbedienung). An Stelle des Covers steht groß das Icon des Eingangs und als Titel sein Name; Zeitleiste und Tasten sind gesperrt (die Lautstärke nicht). Wählt man in dieser Zeit in Xplorio ein Album oder einen Titel zum Abspielen, legt Xplorio es nur in die Warteschlange, ohne zu starten (ein Start ins Leere ließe Volumio ungehört durch das Album springen), und zeigt die Player-Ansicht das Album mit Cover, Künstler und Albumtitel (Titel, Titelinfo und Liedtext erst am Eingang des Players, denn am anderen Eingang läuft gerade etwas anderes), auch bei Streamingdiensten. In der Bühnenansicht steht an Stelle der Lyrics die Titelliste des Albums. Nach dem Umschalten auf den Eingang des Players startet ein Tipp auf Abspielen den ersten Titel. Ein Tipp auf einen Titel der Warteschlange spielt in dieser Zeit nicht, sondern nennt nur den Eingang. Die Icons folgen dem Eingang: `phono`, `cd`, `tuner`,
`bluetooth`, `usb`, `digital` (Opt/Coax), `aux` (auch XLR), `pc` (PC-USB) und `tv`. Name und Icon einzelner Eingänge
ändern, ohne die ganze Liste neu zu schreiben (gilt auch für die Fernbedienung): auf der Einstellungsseite unter
„Rotel-Verstärker“, z. B. `aux=Plattenspieler/phono, opt1=Fernseher/tv`.

**Plattenspieler:** Bei deinen Platten aus Discogs zeigt „Läuft auf dem Plattenspieler“ die Platte im Player aller
Geräte (Cover, Künstler, Album, Jahr, Format, Titelliste mit Seiten) und schaltet den Verstärker, wenn er an ist, auf
den Eingang des Plattenspielers. Standard ist Phono; hängt der Plattenspieler an einem anderen Eingang, z. B. Aux mit
einem externen Phono-Vorverstärker, wählst du ihn auf der Einstellungsseite unter „Rotel-Verstärker“ bei
„Plattenspieler“ (`ROTEL_TURNTABLE_INPUTS`, z. B. `['aux']`); er bekommt dann das Plattensymbol. Die Anzeige endet,
wenn der Verstärker vom Plattenspieler auf einen anderen Eingang oder in Standby geht, wenn Xplorio etwas abspielt,
mit einem Tipp auf dieselbe Zeile, und spätestens nach 3 Stunden. Ist das Album verlustfrei in der Bibliothek, bietet
die Seite der Platte keinen Streamingdienst mehr an.

**Platte scrobbeln:** Solange der Player eine Platte mit Titelliste zeigt, steht an Stelle der Laufzeit der Knopf
„Scrobbeln“. Er fragt nach, welche Titel du gehört hast (alle sind angehakt, „Seite A“, „Seite B“ … haken eine Seite
an oder ab), und trägt die gewählten Titel nach dem Bestätigen als eben gehört in den Verlauf ein und schickt sie an
Last.fm und ListenBrainz, soweit verbunden. Der letzte Titel endet jetzt, die anderen liegen mit ihrer Länge von
Discogs davor. Dieselben Titel ein zweites Mal innerhalb von 5 Minuten werden nicht doppelt eingetragen.

## Streamingdienste (TIDAL, Qobuz, HIGHRESAUDIO, Spotify)
Die Teile für Streamingdienste (Kästchen in der Suche, ähnliche Künstler beim Dienst in den Infos, Künstler- und
Albumseiten des Dienstes) erscheinen nur, wenn das jeweilige Plugin in Volumio aktiv ist. Fest ein- oder ausschalten
auf der Einstellungsseite unter „Funktionen“ (automatisch, immer oder nie). Sind
mehrere Dienste aktiv, zeigt die Suche ihre Treffer in eigenen Abschnitten. Spotify braucht Volumios Spotify-Plugin
mit Suche (Premium-Konto); Spotify Connect allein bringt keine Suche mit. Der TIDAL-Wächter unten gilt nur für TIDAL.

In der Albumansicht eines eigenen Albums sucht Xplorio kurz nach dem Öffnen bei den aktiven Diensten nach demselben
Album. Hat ein Dienst es mit mehr Titeln (etwa weil hier Titel fehlen), erscheint unter „Abspielen“ eine zweite Zeile
„Vollständig bei Qobuz“, die das Album beim Dienst spielt. Gesucht wird einmal je Album und Sitzung; auch eine
Deluxe-Ausgabe mit Bonustiteln kann so erscheinen, wenn der Dienst nur sie anbietet.

## TIDAL-Wächter (optional)
Gehört nicht zum Plugin, sondern wird bei Bedarf per ssh eingerichtet (aus dem Ordner des Repos):
```bash
sudo mkdir -p /data/xplorio/tools && sudo cp tools/tidal-watchdog.sh /data/xplorio/tools/
sudo chmod +x /data/xplorio/tools/tidal-watchdog.sh
sudo /data/xplorio/tools/tidal-watchdog.sh --check      # nur prüfen
echo '*/10 * * * * root /data/xplorio/tools/tidal-watchdog.sh' | sudo tee /etc/cron.d/tidal-watchdog
```
Prüft alle 10 Minuten, ob TIDAL antwortet, und startet Volumio sonst neu (höchstens einmal je Stunde). Protokoll:
`/var/log/tidal-watchdog.log`. Ist TIDAL nicht angemeldet, den Wächter nicht einrichten.

## Endlos-Wiedergabe (AutoDJ oder Continuous Play)
Mit dem Plugin [autodj-plugin](https://github.com/Celindir69/autodj-plugin) (ab Version 1.1) bekommt der
Wiederholen-Knopf einen vierten Zustand: aus → alle → einer → ∞. Bei ∞ ist Wiederholen aus und AutoDJ an; es hängt
ähnliche Titel an, sobald die Warteschlange zur Neige geht. Der nächste Tipp schaltet AutoDJ wieder aus. Auch in
Volumio umgeschaltet zeigt der Knopf den Zustand (spätestens nach 30 s). Ohne Plugin bleibt es bei drei Zuständen
(ab Version 1.3 braucht AutoDJ keinen Last.fm-Key mehr, ähnliche Künstler kommen dann von Deezer). AutoDJ ist bewusst ein eigenes Plugin und nicht in Xplorio
eingebaut; Xplorio spricht es nur über dessen REST-Schnittstelle an. Fehlt es, weist die Einstellungsseite von Xplorio
unter „Funktionen“ darauf hin. Die Anzeige der AutoDJ-Automatik auf der Seite „Wiedergabe“ braucht eine
AutoDJ-Version, die sie über die Schnittstelle meldet.

Ohne AutoDJ schaltet ∞ das Continuous Play von MyVolumio Premium (Volumio 4), falls vorhanden. Sind beide da, hat
AutoDJ Vorrang, und beim Einschalten von ∞ schaltet Xplorio Continuous Play aus, damit nicht beide Titel anhängen.
Wer stattdessen Continuous Play über ∞ nutzen will, deaktiviert das AutoDJ-Plugin in Volumio unter „Installierte
Plugins“.

## Smart-Playlisten
Mit dem Plugin [Smart Playlists](https://github.com/Celindir69/smart-playlist-plugin) (ab Version 1.1) lassen sich
dessen Regeln in Xplorio bearbeiten. Im Reiter „Playlisten“ tragen die vom Plugin erstellten Playlisten ein eigenes
Symbol vor dem Namen und rechts einen Stift; oben rechts öffnet ein Plus mit Sternen eine neue Smart-Playlist. Ohne Plugin erscheint nichts davon.

Im Editor:
- **Name**: Pflicht. Xplorio schlägt ihn aus den gewählten Künstlern vor (bei „Alle Künstler“ aus Genre und Jahren),
  bis er von Hand geändert wird.
- **Künstler**: Suche in der eigenen Bibliothek; ein Tipp auf einen Treffer nimmt ihn in die Liste, der Mülleimer
  nimmt ihn wieder heraus. „Alle Künstler“ für Listen wie „70er Rock“ oder „Neu hinzugefügt“.
- **Filter**: Jahre von–bis (wahlweise das ursprüngliche Erscheinungsjahr), Genre (mehrere mit `;`, eines genügt),
  „Albumtitel enthält nicht“ (z. B. Live), hinzugefügt in den letzten Tagen, Titel auf Compilations, doppelte Titel
  entfernen, Reihenfolge und Höchstzahl der Titel. „Gemischt“ (ab Plugin-Version 1.3) ist Zufall mit Regeln wie beim
  Würfel: jeder Künstler etwa gleich oft, auch wenn die Höchstzahl kürzt, nie zweimal derselbe hintereinander, seine
  Alben im Wechsel. „Zufällig“ mischt rein zufällig.
- **Regel**: zeigt die erzeugte Zeile und lässt sich direkt bearbeiten, mit der Syntax des Plugins darunter. Nutzt
  eine Regel Filter, die die Felder nicht darstellen können (z. B. `title~Love`), bleiben die Felder grau und nur die
  Zeile ist bearbeitbar.
- **Vorschau**: lässt das Plugin nur diese Regel probeweise durchrechnen und zeigt, wie viele Titel passen. Die
  echten Playlisten bleiben dabei unberührt.

„Speichern“ schreibt die Regel ins Plugin und startet einen Lauf, erst der erstellt die Playlist. „Löschen“ entfernt
Regel und Playlist. Die Regeln bleiben im Plugin; dessen Einstellungsseite in Volumio zeigt dieselben Zeilen. Von Hand
geänderte Inhalte einer Smart-Playlist überschreibt der nächste Lauf.

## Wiedergabe auf dem Handy (Stream-Ausgang)
Hat MPD einen Stream-Ausgang (`httpd`), erscheint oben rechts ein Kopfhörer-Knopf. Ein Tipp schaltet zwischen
**Anlage** und **nur dieses Gerät** um: Der Verstärker-Ausgang geht aus, und die Musik kommt aus dem Handy, Tablet oder
Rechner, auf dem Xplorio gerade offen ist. Der nächste Tipp schaltet zurück auf die Anlage. Bedient wird wie gewohnt:
Warteschlange, Abspielen, Pause und Lautstärke am Gerät. Die Einstellung gilt für Xplorio als Ganzes; jedes offene Xplorio zeigt
sie an (spätestens nach 10 s). Ton gibt es aber nur auf Geräten, die es selbst gewählt haben; auf den anderen ist der
Knopf gedimmt, und ein Tipp dort hört mit, ohne etwas umzuschalten. Auf iPhone und iPad startet der Ton erst nach einem
Tipp irgendwo in Xplorio. Reißt die Verbindung ab (Funkloch, Wechsel zwischen WLAN und Mobilfunk) oder bleibt der Ton
stehen, verbindet sich das Gerät von selbst neu, erst nach einer Sekunde, dann in wachsenden Abständen bis 15 s, bis wieder
Ton kommt; die Wiedergabe läuft dabei weiter. Hört drei Minuten lang niemand zu, schaltet Xplorio von selbst zurück auf die
Anlage, damit er nie stumm bleibt. Startet Volumio MPD neu (etwa beim Speichern im Plugin), sind danach Anlage und Stream
beide an; auch dann schaltet Xplorio den Stream nach drei Minuten ohne Zuhörer wieder ab. Solange ein Gerät mithört, zeigt die Qualitätsanzeige dort
„Stream“ und das Format des Streams (z. B. MP3 · 192 kbps) statt der Werte der Datei. Steht der Rotel dabei auf einem
anderen Eingang (jemand daheim hört etwa Phono), sind Lautstärke und Ein/Aus im Player gesperrt; ein Tipp sagt nur, warum.

**Xplorio4Mac:** `make-app.sh` legt den Stream-Ausgang selbst an (MP3, nur für diesen Mac, aus, bis jemand mithört),
wenn das installierte MPD den httpd-Ausgang und den Encoder lame kennt; sonst meldet es das beim Bauen. „Nur dieses
Gerät“ schaltet die gerade gewählte Ausgabe des Macs aus, „Anlage“ schaltet genau diese wieder ein. Das Format des Streams
lässt sich in den Mac-Einstellungen unter Audioausgabe → „Format fürs Handy“ wählen: MP3 192 (Vorgabe), MP3 hoch
(VBR um 245 kbit/s), Opus (160 kbit/s) oder FLAC (verlustfrei, rund 900 kbit/s), je nachdem, welche Encoder das MPD
kennt. MP3 spielt überall; Opus und FLAC als Live-Stream nicht in jedem Safari auf iOS.

**Einrichten unter Volumio 4:** das Plugin „MPD HTTP & Icecast output“ ([mpd-output](https://github.com/foonerd/mpd-output))
aus dem Plugin-Store installieren und in seinen Einstellungen den HTTP-Stream einschalten, am besten mit Encoder MP3
(spielt auf allen Geräten, auch in Safari). Xplorio findet den Stream in `/etc/mpd.conf` von selbst; den internen
Zubringer, den das Plugin für Icecast anlegt, lässt es aus. Derselbe Stream ist auch ohne Xplorio unter
`http://<Player>:<Port>/` zu hören, etwa in VLC, solange er eingeschaltet ist; dauerhaft an bleibt er mit „Anlage und
dieses Gerät“ (Aufruf mit `?player=both`).

**Unter Volumio 2** (MX-Stream) gibt es das Plugin nicht im Store. `tools/mpdoutput-volumio2.sh` lädt es von GitHub,
passt zwei Stellen für Node 8 an und installiert es über Volumio (braucht ein installiertes Xplorio):
```
curl -fsSLO https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/mpdoutput-volumio2.sh
sudo bash mpdoutput-volumio2.sh
```
Danach weiter wie unter Volumio 4. Ohne Plugin den Ausgang von Hand in Volumios Vorlage
`/volumio/app/plugins/music_service/mpd/mpd.conf.tmpl` eintragen (nicht in `/etc/mpd.conf`, die Volumio neu schreibt)
und Volumio neu starten:
```
audio_output {
  type      "httpd"
  name      "Mobile"
  encoder   "lame"
  port      "8000"
  bitrate   "192"
  format    "44100:16:2"
  always_on "yes"
  tags      "yes"
}
```
Ein Volumio-Update überschreibt die Vorlage; dann den Block erneut eintragen.

Gut zu wissen:
- Der Ton kommt einige Sekunden später als auf der Anlage (Puffer im Browser).
- Im Stream ist alles, was über MPD läuft: Bibliothek, Webradio, Qobuz und TIDAL über Volumio. Spotify Connect,
  AirPlay und Bluetooth laufen an MPD vorbei und fehlen.
- Der Knopf schaltet MPDs Ausgänge, nicht das Plugin; dessen Einstellungen bleiben unverändert.

### Unterwegs: ganze Titel statt Live-Strom
Der Live-Strom hält nur wenige Sekunden vor; ein Funkloch oder ein Netzwechsel ist deshalb schnell zu hören. Unter
**Wiedergabe** (Zahnrad) → „Kopfhörer-Knopf unterwegs“ lässt sich pro Gerät **Ganze Titel** wählen: Original oder
umgerechnet auf 320, 192 oder 128 kbit/s (MP3, braucht ffmpeg auf dem Player; spart mobile Daten). Bei „nur dieses
Gerät“ holt das Gerät dann jeden Titel der Sammlung beim Tag-Dienst (`GET /track`) und lädt ihn ganz in den Speicher,
den nächsten in der Warteschlange schon vorab. Ein Funkloch von ein, zwei Minuten überbrückt es so ohne Pause.

- Bedient wird wie gewohnt in Xplorio: Suche, Warteschlange, Mixe, Abspielen, Pause, Weiter und Zurück. MPD läuft
  dabei still weiter (nur der Stream-Ausgang ist an); das Gerät folgt dessen Titel, Pause und Zeit. Startet das Gerät
  einen Titel später (Laden, Funkloch), stellt es MPDs Zeit auf seine eigene, damit Anzeige und Liedtext passen. Ist
  ein Titel zu Ende, spielt es den nächsten aus dem Speicher und meldet das an Xplorio.
- Sperrbildschirm: Titel, Interpret, Cover, die echte Länge und Zeit des Titels sowie Abspielen, Pause, Weiter,
  Zurück und Spulen. Weiter, Zurück und Spulen gelten für Gerät und Xplorio zugleich.
- Titel von Streaming-Diensten und Webradio sind keine Dateien; für sie bleibt es beim Live-Strom.
- Formate, die der Browser nicht selbst spielt (DSD, Ogg, APE, WavPack), rechnet Xplorio auch bei „Original“ in MP3
  320 kbit/s um. Höchstens drei Umrechnungen laufen gleichzeitig.
- Zwischen zwei Titeln bleibt eine kurze Pause (kein lückenloses Abspielen im Browser). Alben vorab ganz aufs Handy
  laden geht im Browser nicht zuverlässig.
- Solange ein Gerät so spielt, meldet es sich alle 30 s beim Tag-Dienst; der Schutz „drei Minuten ohne Zuhörer → zurück
  auf die Anlage“ wartet dann bis zu zehn Minuten.
- Fehlersuche: Xplorio auf dem Gerät einmal mit `?triplog=1` öffnen (z. B. `http://<Rechner>:4040/?triplog=1`). Dann
  meldet es Laden, Titelende, Fehler und die Knöpfe des Sperrbildschirms an den Tag-Dienst; `http://<Rechner>:8766/trip/log`
  zeigt die letzten 400 Zeilen. `?triplog=0` schaltet es wieder aus.

## VU-Meter
Zwei hinterleuchtete Zeigerinstrumente zeigen den Pegel links und rechts an.

- **Bühnenansicht:** Unten rechts wählt man **Liedtext** oder **Titelliste** und schaltet mit **VU** die Instrumente
  ein und aus. Sie stehen dann unter dem Liedtext oder der Titelliste. Mit **Liedtext** bleibt es wie bisher (Liedtext,
  bei einem anderen Verstärker-Eingang die Titelliste). **Titelliste** zeigt die Titel des laufenden Albums aus der
  Warteschlange, der laufende ist fett. Ein Tipp auf einen Titel spielt ihn, außer der Verstärker steht auf einem
  anderen Eingang (dann kommt nur ein Hinweis, wie in der Warteschlange).
- **Klassische Ansicht und Handy:** Ein Tipp aufs Cover schaltet die Instrumente ein und aus. Im Querformat stehen sie
  rechts unter der Bedienung, die Aufteilung bleibt wie ohne
  Instrumente. Auf dem Handy stehen sie nebeneinander unter einem kleineren Cover.
- Jedes Gerät merkt sich, ob die Instrumente an sind.
- **Farbe:** Ein Tipp auf die Instrumente schaltet die Farbe weiter: Akzent (die Farbe des Covers), Bernstein mit
  Akzent, Bernstein, Weiß, Blau, dann **Digital**: LED-Balken für links und rechts wie an einem Studiogerät, mit
  Spitzenwert-Halten für eine Sekunde, und zuletzt **Spektrum**: 32 Balken vom Bass (40 Hz) bis in die Höhen (16 kHz)
  in der Akzentfarbe, mit kurz gehaltenen Spitzen. Jedes Gerät merkt sich die Variante, `?vustyle=accent`, `amberAccent`, `amber`,
  `white`, `blue`, `digital` oder `spectrum` stellt sie fest ein. Standard ist Bernstein.

Die Nadel folgt dem Pegel flink (einstellbar: klassisch träge mit etwa 300 ms bis zum Wert und leichtem Überschwingen). Die Lampe in der Mitte
leuchtet, sobald die Nadel über 0 VU steht, und bleibt eine Sekunde an. Bei Pause sinken die Nadeln langsam ab.

**Einrichten:** Das VU-Meter braucht in MPD einen zusätzlichen Ausgang vom Typ `fifo`. Mit dem Plugin genügt der Schalter
**VU-Meter** in den Plugin-Einstellungen (Standard: an). Xplorio schreibt `mpd.conf` dabei nicht selbst. Es meldet den
Ausgang über Volumios Schnittstelle für Plugins (`registerConfigCallback`), und Volumio hängt ihn bei jedem Neuschreiben
von `mpd.conf` an. So übersteht er das Speichern der Wiedergabe-Einstellungen und Volumio-Updates. Beim Ein- oder
Ausschalten startet MPD einmal neu. Wird das Plugin entfernt, verschwindet der Ausgang beim nächsten Neuschreiben.

**Von Hand** (ohne Plugin, oder wenn die Plugin-Seite meldet, dass Volumio die Schnittstelle nicht bietet): Der Block
gehört in Volumios Vorlage `/volumio/app/plugins/music_service/mpd/mpd.conf.tmpl` (nicht in `/etc/mpd.conf`, die
Volumio neu schreibt), danach in Volumio unter Wiedergabe-Optionen speichern. Steht ein VU-Ausgang schon in der
Vorlage, fügt das Plugin keinen zweiten hinzu.
```
audio_output {
  type    "fifo"
  name    "VU"
  path    "/tmp/mpd-vu.fifo"
  format  "44100:16:2"
  enabled "no"
}
```
- **`name`** muss „VU“ enthalten. Andere FIFO-Ausgänge, etwa der von Snapcast, liest Xplorio nie.
- **`format`** muss fest sein: 16, 24 oder 32 bit, 1 oder 2 Kanäle. 44,1 kHz/16 bit reicht für die Anzeige völlig.
- **`enabled "no"`:** Der Tag-Dienst schaltet den Ausgang nur ein, solange jemand die Instrumente ansieht, und
  5 Sekunden danach wieder aus. Ist er an, ohne dass jemand zusieht (etwa nach einem Neustart von MPD), schaltet ihn der
  Tag-Dienst nach spätestens einer Minute ab.
- Von Hand: Ein Volumio-Update überschreibt die Vorlage. Dann den Block erneut eintragen oder den Schalter im Plugin nutzen.

Ohne diesen Ausgang fehlen der Knopf „VU“ und das Einblenden per Tipp aufs Cover. Die Hauptausgabe zum DAC bleibt
unverändert und bitgenau.

**Aufruf-Option `vu=`** (wird je Gerät gemerkt, wie `layout=`):
- `xplorio.html?vu=true`: VU-Meter an (Standard, sobald der Ausgang da ist)
- `xplorio.html?vu=false`: VU-Meter aus
- `xplorio.html?vu=nodsd`: aus, solange eine DSD-Datei läuft. MPD müsste für den FIFO sonst DSD in PCM umrechnen,
  was einen schwachen Player (MX-Stream) an die Grenze bringen kann. Auf den Instrumenten steht dann „bei DSD aus“.
- `xplorio.html?vu=demo`: Nadeln mit einem simulierten Signal, ohne FIFO, zum Ansehen
- `xplorio.html?vustyle=blue`: Farbe der Instrumente (`accent`, `amberAccent`, `amber`, `white`, `blue`, `digital`, `spectrum`), ebenfalls je Gerät gemerkt

**Feineinstellung** in `web/config.local.js`:
- `VU_REF_DBFS` (Standard `-8`, mit dem Plugin unter **VU-Meter: 0 VU entspricht** in den Einstellungen): welcher Pegel (dBFS RMS) als 0 VU gilt.
  Gemessen wird wie an Studiogeräten (AES17): Ein Sinuston zeigt denselben Wert wie seine Spitze, ein Sinus mit Spitze
  bei -18 dBFS steht bei `-18` also genau auf 0 VU. Der FIFO bekommt den Ton **nach** ReplayGain: Ist ReplayGain an, liegen
  alle Titel bei etwa -18 LUFS, dann passt `-18`. Ohne ReplayGain liegen heutige Aufnahmen meist bei -5 bis -9 dBFS,
  dann passt der Standard `-8`. Stehen die Nadeln oft am Anschlag, Wert erhöhen. Bewegen sich leise Aufnahmen (Klassik,
  ältere CDs) kaum, Wert senken.
- `VU_RG_OFF_DB` (Standard `0`, mit dem Plugin unter **VU-Meter: ohne ReplayGain**): Ist `VU_REF_DBFS` für ReplayGain
  eingestellt (etwa `-18`), schlagen die Nadeln ohne ReplayGain viel weiter aus. Solange MPDs ReplayGain-Modus aus ist
  (auch bei „Nur Mixe“, wenn ein Album der Reihe nach läuft), wird dieser Wert addiert, etwa `-6`. Mit `'auto'` (**Automatisch**) ist es der ReplayGain-Wert des Titels
  (Album der Reihe nach, Titel bei Zufall), die Nadeln stehen dann wie mit ReplayGain. Gilt für Titel aus
  der eigenen Bibliothek.
- `VU_NEEDLE` (Standard `'fast'`, mit dem Plugin unter **VU-Meter: Nadel**): `'fast'` folgt dem Pegel fast sofort,
  `'classic'` ist träge wie ein echtes VU-Meter (etwa 300 ms bis zum Wert, leichtes Überschwingen).
- `VU_DELAY_MS` (Standard `400`, mit dem Plugin unter **VU-Meter: Verzögerung**): MPD füllt den FIFO, bevor der Ton durch den Puffer zum DAC läuft. Die Nadeln
  warten so lange, damit sie zum Ton passen. Laufen sie dem Ton voraus, Wert erhöhen, hinken sie hinterher, senken. Spielt das
  Gerät selbst den Stream (Wiedergabe auf dem Handy, `player=remote`), misst Xplorio dessen Verzögerung und wartet so
  lange wie beim synchronen Liedtext; der Wert gilt dann nicht.

Gut zu wissen: Die Pegel kommen als Server-Sent Events (`GET /vu`) vom Tag-Dienst, 40 Werte pro Sekunde, nur solange
die Instrumente sichtbar sind. Spotify Connect, AirPlay und Bluetooth laufen an MPD vorbei, dabei bleiben die
Nadeln unten.

## Xplorio Art (Prototyp)

Ein großes, langsam bewegtes Bild für den Fernseher in fünf Stilen: „Fluid“ (fließende Farbflächen), „Geometric“
(abstrakte Formen), „Particles“ (drei Ebenen von Lichtpunkten, die nach oben schweben; Windböen mit den Mitten lenken sie zeitweise nach rechts ab), „Landscape“ (gemalte Landschaften mit Tiefe: eine weite
Ebene am Wasser, Gebirge mit Tannenwipfeln im Vordergrund, die sich im Bass wiegen, eine Stadt bei Nacht mit Spiegelung ein Strand bei Sonnenuntergang mit Palmen, die sich im Bass wiegen, Wellen, die heranrollen, und dem Glitzerpfad der Sonne auf dem Wasser (für Lounge, Chillout, Bossa und Ähnliches; die Sonne geht mit dem Titel unter und ist kurz vor seinem Ende verschwunden, danach Dämmerung mit ersten Sternen) oder ein Lagerfeuer in einer Feuerschale am Strand in der Dämmerung, nah im Bild, mit Meer und Hügeln dahinter, die Funken steigen mit den Höhen (für Folk, Country und Akustisches) oder eine Autofahrt über eine Landstraße aus Sicht des Fahrers, in leichten Kurven, mit Bäumen und Leitpfosten am Rand und ab und zu Gegenverkehr; das Licht folgt der echten Tageszeit (nachts mit Sternen und Scheinwerfern), die Geschwindigkeit der Energie der Musik (bei Energie 1 etwa 45 km/h, bei 3 etwa 70, bei 4 etwa 80, bei 5 etwa 90 km/h, das BPM verschiebt das leicht, nie über 100 km/h), die Mitten ändern das Tempo nur sanft (nur von Hand wählbar); Weite, Gebirge und Stadt ziehen langsam vorbei, das Nahe schneller als das Ferne, im Tempo der Musik) und „Album“ (das Cover selbst, bildfüllend und ganz langsam wandernd; nach einer Weile verwandelt es sich schrittweise in ein Gemälde und wechselt dann den Stil: Impressionismus, Expressionismus, Kubismus, Pointillismus, Op-Art, Pop-Art, Aquarell, Warhol-Raster (vier Kopien in wechselnden Farben), Comic (Konturen und Rasterpunkte) oder Mosaik, nach drei Stilen kehrt es zum Cover zurück, und die nächsten Durchgänge zeigen die übrigen, so kommen nach vier Durchgängen alle zehn dran; bei lebhafter Musik kommen Pop-Art, Op-Art, Expressionismus, Warhol und Comic eher zuerst; springt die Lautheit innerhalb eines Titels deutlich nach oben, wechselt der Stil sofort statt nach Plan, höchstens alle 25 Sekunden; beim Titelwechsel zerfällt das alte Cover in Kacheln, aus denen sich das neue aufbaut; ein neues Album beginnt wieder mit dem Cover). Mit lesbarem Cover gibt es außerdem „Kamerafahrt“: Das Cover wird als Relief gelesen (Helles liegt vorn, Dunkles hinten), die Kamera gleitet langsam darüber und zoomt, Nahes verschiebt sich stärker als Fernes; die Mitten lassen sie leicht schwanken, die Höhen lassen Staub im Licht glitzern. Ebenfalls mit lesbarem Cover „Zerlegen“: Das Cover zerfällt in Runden, jede Runde auf eine andere Art, die Teile verlassen das Bild, und sobald sie fort sind, kommt das ganze Cover wieder ins Bild, jede Runde auf eine andere Art (wächst aus einem Punkt, dreht sich herein, wendet sich wie eine Karte, klappt von der oberen Kante auf, fliegt von der Seite herein oder baut sich aus Kacheln auf, die jede aus einem Punkt wachsen): als Puzzle, dessen Teile sich lösen und nach unten fallen, als Sand, den der Wind aus dem Bild trägt, als Fallblattkacheln, die umklappen und herunterfallen, als Polaroids, die zu den Seiten vom Tisch rutschen, als Glas, das von einem Punkt aus zerspringt und dessen Scherben herunterfallen, als Explosion kleiner Quadrate, als Schredder, dessen Streifen nach unten gleiten, als Papier, das in der Mitte reißt und dessen Hälften zur Seite kippen, als Waben, die herausfallen, als Glitch, dessen Bänder seitlich aus dem Bild springen, als Farbe, die nach unten wegschmilzt, oder als Jalousie, deren Lamellen sich drehen und abwechselnd nach links und rechts hinausgleiten; ruhige Musik bekommt eher Puzzle, Sand, Polaroid, Waben, Schmelzen und Jalousie, lebhafte eher Glas, Explosion, Fallblatt, Schredder, Zerreißen und Glitch; das Tempo der Musik bestimmt, wie schnell eine Runde abläuft (eine Runde teilt sich in drei gleiche Teile: ganzes Cover, Zerfallen, Hereinkommen, bei 110 BPM je 11 Sekunden; bei langsamen Titeln bis 1,6-mal so lang, bei schnellen bis etwa ein Drittel kürzer); ein neues Cover startet eine Runde sofort (die Teile zeigen das alte, dahinter erscheint das neue), ebenso ein deutlicher Lautheitssprung. Außerdem „Kaminfeuer“: ein Gaskamin in einer hellen Steinwand eines Wohnraums bei Nacht, ein großer Über-Eck-Kamin, dessen Glas rechts um die Ecke geht, mit einer Reihe Flammen über Glasperlen (blau am Brenner, oben orange), daneben ein Fenster auf die Lichter der Stadt und von links ragen die schmalen Blätter einer Zimmerpflanze ins Bild, vom Feuer gestreift; die Lautheit lässt die Flammen langsam wachsen (ohne im Takt aufzublitzen), die Höhen lassen die Glasperlen glitzern. Und „Fraktal“: eine Julia-Menge, die sich ständig verwandelt. Ihre Form wandert langsam am Rand der Mandelbrot-Menge entlang, pro Album an einer anderen Stelle und im Lauf des Titels weiter, sodass ein Titel in einer anderen Form endet, als er begann; Energie und lautere Passagen lassen sie in feinere Äste zerfallen. Der Bass lässt die Figur atmen und ihr Inneres leuchten, die Höhen lassen die feinen Ränder aufleuchten, die Lautheit den Schein um die Figur, die Farben kommen vom Cover. Pro Album eine Anordnung wie bei „Geometric“: die ganze Figur, nah an ihrer Spirale oder als Kaleidoskop aus sechs gespiegelten Segmenten. Kein endloser Zoom, nur ein sanftes Hinein und Hinaus; „Fraktal“ rechnet etwa so viel wie „Fluid“.

Läuft eine Platte (in Xplorio auf der Seite der Platte gewählt) und spielt der Player selbst nicht, zeigt Art die Platte: das Discogs-Cover (über den Tag-Service, `/vinyl/cover`), Künstler und Album. Weil die Platte nicht über den Rechner läuft, gibt es kein Spektrum: Art läuft dann automatisch ohne Musik, mit den Farben des Plattencovers. Sobald der Player wieder etwas spielt, gilt wieder die normale Wiedergabe.

Dazu fünf weitere Welten: „Tinte im Wasser“ (Farbwolken sinken durch dunkles Wasser, jeder Bassschlag bringt einen
neuen Tropfen), „Nordlicht“ (breite Lichtbänder über einem See mit Bucht rechts und steinigem Ufer links vorn, gespiegelt im Wasser, das sich im Bass kräuselt; die Höhen lassen die Sterne funkeln, die Lautheit die Helligkeit; pro Album eine von vier natürlichen Farbstimmungen: grün, grün mit rot bei kraftvoller Musik, türkis und blau bei ruhiger, violett und rosa bei verträumter),
„Klangtopografie“ (das Spektrum der letzten Sekunden als Reihen von Linien, Bass in der Mitte, Höhen außen: die Musik
zieht als Gebirge vorbei), „Licht durch Glas“ (farbige Scheiben, mit lesbarem Cover aus dem Cover, und wanderndes
Licht wie auf dem Grund eines Pools; die Scheiben wandern langsam und wechseln nach und nach ihre Farbe) und „Pinselstriche“ (das Bild malt sich Strich für Strich; bei ruhiger, weicher
Musik als Tuschmalerei auf hellem Grund). „Pinselstriche“ und „Klangtopografie“ rechnen am meisten; auf dem Mac mini
macht die automatische Auflösung das Bild dann etwas kleiner.

Bei „Geometric“ entsteht die Formensprache aus mehreren Eigenschaften zusammen, nicht aus dem Genre allein: kantig oder
rund, streng wiederholt oder frei, filigrane Linien, transparente Flächen. Der Stil der Analyse gibt eine Richtung
(Rock eher kantig, elektronische Musik eher regelmäßig, Jazz eher frei und organisch, Klassik eher filigran, Ambient
eher weich), Energy, Stimmung, Tanzbarkeit und ein instrumentaler Klang verschieben sie weiter. Ein langsames,
melancholisches Jazzstück sieht dadurch ganz anders aus als schneller, energiegeladener Fusion. Pro Album wählt Geometric
außerdem eine Anordnung: Raster, Spirale (Ringe von Formen, die langsam zur Mitte fließen) oder Kaleidoskop (sechs
gespiegelte, sich drehende Segmente). Strenge Musik bekommt eher Raster und Kaleidoskop, freie eher die Spirale. Mit
jedem Bassschlag läuft ein Ring von der Mitte nach außen und lässt die Formen kurz anschwellen.

**Auto:** Xplorio wählt die Kunstwelt selbst, einmal pro Album (Schalter „Neu pro Titel“: mit jedem Titel), aus der Analyse: ruhig und weich ergibt eher „Fluid“,
regelmäßig, kantig oder elektronisch eher „Geometric“, viel Energie und Tanzbarkeit eher „Particles“, instrumental,
melancholisch oder filmisch eher „Landscape“, Gesang mit eigenem Cover eher „Album“ (nur mit lesbarem Cover), elektronisch und energiereich auch „Klangtopografie“,
Ambient und Drone „Nordlicht“, Klassik und Chor „Licht durch Glas“, Jazz, Blues und Folk „Pinselstriche“, Piano und
Neoklassik „Tinte im Wasser“, ruhige akustische Musik, Singer-Songwriter, Folk und Country „Kaminfeuer“, psychedelische, progressive und experimentelle Musik, Trance, IDM, Space und Fusion „Fraktal“, ruhige, verträumte oder filmische Musik mit lesbarem Cover auch „Kamerafahrt“; Rock und Pop eher „Abstract“ und „Tinte im Wasser“. Die Welten
der letzten drei Alben werden leicht gemieden, die letzte am stärksten. Ohne Analyse wird nach dem Album gestreut. Unter „Auto“ kannst du einzelne Welten abwählen; mindestens eine bleibt.

**Wischen:** In „Hier ansehen“ schaltet ein Wischen nach links zur nächsten Kunstwelt, nach rechts zur vorigen (Landschaft einmal je Szene), am Mac die Pfeiltasten. Das wird wie eine Wahl auf der Art-Seite gespeichert, der Fernseher schaltet also mit um; aus „Auto“ wird dabei eine feste Welt.

**Mixe:** Wechselt das Album bei zwei Titeln hintereinander, gilt das als Mix (Mood Mix, AutoDJ, Smart Playlists,
gemischte Warteschlange). Dann bleiben Ort, Kunstwelt und Landschaft stehen, statt mit jedem Titel zu wechseln. Neu
gewählt wird erst nach 20 Minuten oder wenn sich die Energy um 2 oder mehr ändert. Farben, Tempo und Formen folgen
weiter jedem Titel, aber fließend. Drei Titel in Folge aus einem Album beenden den Mix. Mit „Neu pro Titel“ gilt
diese Regel nicht, die Welt wechselt dann mit jedem Titel.

**Mood Mix:** „Mix abspielen“ teilt Art die Vorgaben des Mixes mit (Stimmungen, Energie, Stile). Solange ein Titel aus
dem Mix läuft, wählt Auto die Kunstwelt aus diesen Vorgaben, für den ganzen Mix dieselbe; nach 20 Minuten die
nächstbeste. Der Tag-Dienst merkt sich die letzten drei Mixe bis zum Neustart.

**Lyrics (optional):** Auf der Art-Seite unter „Lyrics einblenden“. Gezeigt wird nur die aktuelle Zeile der synchronen
Lyrics von LRCLIB, weich eingeblendet, in Schrift und Farbe passend zur Kunstwelt. Jede neue Zeile erscheint an einer
anderen Stelle, während die alte ausblendet; „Pro Strophe“ ist ruhiger. Unten links bleibt frei für den Titel. Die
Verschiebung, die du in Xplorio bei den Lyrics pro Titel einstellst, gilt auch hier. Ohne synchrone Lyrics, bei
Webradio und in instrumentalen Teilen bleibt das Bild frei.

Die Farben kommen aus dem Cover, das Tempo und die
Dichte aus der Essentia-Analyse (Energy, BPM, Stimmung), die Bewegung im Moment aus dem Spektrum des VU-Meters. Bei
„Fluid“ verformt der Bass die großen Flächen, die Mitten treiben die Strömung, die Höhen geben ein feines Flirren. Ohne Musik (Pause, Stopp)
läuft das Bild langsam allein weiter, mit ruhigen Farben, die alle drei Minuten wechseln.

**Bedienung aus Xplorio:** Im Menü (Zahnrad) unter „Art“ oder über den Paletten-Knopf oben rechts. Dort schaltest du
Art auf dem Fernseher ein und aus und wählst Kunstwelt, Szene, Dynamik, „Live“ oder „Ohne Musik“ und die
Titel-Einblendung. Jede Änderung wirkt sofort auf allen offenen Bildern, die Musik läuft ungestört weiter. Der Knopf
leuchtet, solange Art an ist.

**Auf dem Fernseher (Mac):** Das Mac-Programm Xplorio öffnet bei „Ein“ ein randloses Vollbildfenster mit dem Bild auf dem
angeschlossenen Bildschirm (bei einem MacBook auf dem externen) und schließt es bei „Aus“ wieder; der Fernseher selbst
bleibt an. Solange das Fenster offen ist, geht der Bildschirm nicht in den Ruhezustand. Esc im Fenster oder
„Darstellung > Art ausschalten“ (⇧⌘A) schaltet Art aus. Unter „Art“ zeigt Xplorio, ob das Bild läuft, ob kein Bildschirm
da ist oder das Programm nicht verbunden ist. Dafür muss das Programm nach dem Update einmal neu gebaut werden
(`bash tools/mac/make-app.sh`). Xplorio setzt dabei nur einen Zustand (`GET/POST /art`, `GET /art/events` des
Tag-Dienstes, gespeichert in `art.json`); es werden keine Befehle ausgeführt.

**Auf einem anderen Gerät** (iPad, iPhone): „Hier ansehen“ auf der Seite „Art“, oder die Adresse direkt im Browser: `http://<player>:4040/web/art.html`, auf dem Mac selbst
`http://localhost:4040/web/art.html`. Doppelklick oder Taste F: Vollbild. Taste S: Messwerte oben links.

Optionen in der Adresse (mit `?` anhängen, mehrere mit `&`; ohne Option folgt das Bild den Einstellungen der Seite „Art“):

| Option | Bedeutung |
|---|---|
| `style=geometric`, `style=particles`, `style=landscape`, `style=album`, `style=ink`, `style=aurora`, `style=topo`, `style=glass`, `style=brush`, `style=depth` (Kamerafahrt), `style=pieces` (Zerlegen), `style=fire` (Kaminfeuer), `style=fractal` (Fraktal), `style=auto` | anderer Stil (Standard `fluid`) |
| `paint=0` … `paint=9` | nur bei `album`: einen Malstil fest zeigen (0 Impressionismus, 1 Expressionismus, 2 Kubismus, 3 Pointillismus, 4 Op-Art, 5 Pop-Art, 6 Aquarell, 7 Warhol-Raster, 8 Comic, 9 Mosaik), zum Ausprobieren |
| `layout=0` … `layout=2` | nur bei `geometric` und `fractal`: Anordnung fest wählen (0 Raster bzw. ganze Figur, 1 Spirale, 2 Kaleidoskop), zum Ausprobieren |
| `lyrics=1`, `lyrics=verse` | synchrone Lyrics einblenden, jede Zeile bzw. jede Strophe an neuer Stelle |
| `scene=plain`, `scene=mountains`, `scene=city`, `scene=beach`, `scene=camp`, `scene=road` | nur bei `landscape`: Weite, Gebirge, Stadt, Strand, Lagerfeuer oder Landstraße (die Landstraße nur so, nicht über `auto`). Standard `auto`: einmal pro Album nach Energie, Stimmung und Stil der Analyse (viel Energie: Gebirge, melancholisch oder dunkel: Stadt, Lounge, Chillout, Bossa und Ähnliches oder entspannt und fröhlich: Strand, Folk, Country und Akustisches: Lagerfeuer, sonst Weite) |
| `mode=independent` | nur das Bild ohne Musikbezug (Standard `live`) |
| `dyn=balanced`, `dyn=intense` | wie stark die Musik das Bild bewegt (Standard `calm`, ruhig) |
| `title=0` | beim Titelwechsel kein Cover, keinen Künstler und Titel unten links einblenden (Standard: alle drei für 7 Sekunden) |
| `stats=1` | Messwerte gleich zeigen (Bildgröße, Bilder pro Sekunde, VU-Daten) |
| `width=…` | größte Breite, in der gerechnet wird (Standard 800 Pixel, hochskaliert auf den Bildschirm; sonst gilt die Auflösung von der Art-Seite, Karte „Leistung“: 360p, 450p, 540p oder 720p) |
| `fps=…` | höchstens so viele Bilder pro Sekunde (Standard 24; sonst gilt die Einstellung von der Art-Seite, Karte „Leistung“: 20, 24 oder 30) |

Damit die Wiedergabe nicht leidet, rechnet das Bild klein und wird hochskaliert; kommen die Bilder zu langsam, wird es
von selbst kleiner. Das Spektrum fragt die Seite nur ab, solange Musik läuft; es kommt aus demselben VU-Ausgang wie
die Anzeigen (ohne VU-Ausgang in MPD bewegt sich das Bild nur nach Cover und Analyse). Covers von Streamingdiensten
kann der Browser nicht auslesen, dann bleiben ruhige Standardfarben.

## Volumio 2
Der Plugin-Store für Volumio 4 nimmt nur Plugins für Debian bookworm an. Auf Volumio 2 (z. B. MX-Stream) läuft das Plugin
ebenfalls; installiert und aktualisiert wird es dort mit [`xplorio-deploy`](#installieren). Unterschiede:

- **Python:** Volumio 2 hat Python 2.7, Volumio 4 Python 3; `tags.py` läuft mit beiden, mutagen bringt der Tag-Dienst mit.
- **Infotexte:** Volumio 4 liefert Künstler- und Albumtexte nur mit Abo; die App holt sie dann bei Wikipedia, mit
  Last.fm-Key auch bei Last.fm (siehe [Künstler- und Albumtexte](#künstler--und-albumtexte)).
- **ReplayGain bei m4a (ALAC, AAC):** libav 11 von Volumio 2 liest ReplayGain in m4a nur unter der Kennung
  `org.hydrogenaudio.replaygain`, nicht unter der üblichen `com.apple.iTunes`. MPD spielt solche Dateien dann ohne
  ReplayGain. `sudo bash tools/libav-m4a-replaygain.sh apply` ändert in der Bibliothek diese eine Kennung auf
  `com.apple.iTunes` (Sicherung in `/data/xplorio/libav-backup`, danach Neustart von MPD). Ohne Argument zeigt das Skript
  nur den Zustand, `rollback` holt das Original zurück. Ein Paket-Update von libav würde den Patch überschreiben.
  Volumio 4 liest beide Kennungen.
- **Nicht erprobt unter Volumio 4:** Rotel-Bridge und TIDAL-Wächter.

## Ohne Volumio: nur MPD
Xplorio kann statt Volumio auch einen MPD allein steuern. Für den Mac gibt es dafür ein fertiges Programm
([Als Mac-Programm](#als-mac-programm), der empfohlene Weg): es startet alles selbst und bringt eine Einstellungsseite mit.
Für Windows gibt es ein fertiges Startskript ([Unter Windows](#unter-windows)).
Dieser Abschnitt beschreibt den Betriebsmodus darunter, für eigene Systeme, die man von Hand einrichtet, etwa einen
Linux-Rechner oder Raspberry Pi mit MPD ohne Volumio, oder zum Entwickeln.

**Einrichten von Hand:** MPD, Node.js (18 oder neuer) und Python 3 mit `mutagen` installieren. In `web/config.local.js`
`window.APP_CONFIG.PLAYER = 'mpd';` setzen. Dann zwei Dienste starten (beide aus dem Xplorio-Ordner, am besten als
Systemdienst, z. B. systemd):
- Tag-Dienst: `cd tags && XPLORIO_PLAYER=mpd MPD_HOST=127.0.0.1 MPD_PORT=6600 MPD_CONF=/etc/mpd.conf MUSIC_ROOT=<Musikordner> TAGS_DATA=<Datenordner> node tag-service.js`
  (Port 8766; `MUSIC_ROOT` ist MPDs `music_directory`, Xplorio braucht dort Schreibrechte für Tags und Cover).
- Webserver: `HTTP_PORT=4040 node server/xplorio-server.js`, dann `http://<Rechner>:4040/` im Browser öffnen.

Wiedergabe, Warteschlange, Lautstärke, Zufall und Wiederholen laufen dann über den Tag-Dienst (`/mpd/state`,
`/mpd/queue`, `/mpd/cmd`, Änderungen live über `/mpd/events`), die Cover kommen von MPD selbst (Bild im Ordner oder in
der Datei), der Verlauf zählt mit. Suche, Künstler-, Album-, Genre- und Ordneransichten sowie MPD-Playlisten liefert der
Tag-Dienst aus MPD (`/mpd/browse`, `/mpd/search`, in der Form von Volumios Antworten). Eigene Listen (Lieblingstitel,
„Meine Sender“, Smart Playlists) liegen im Datenordner, TIDAL, Qobuz und HIGHRESAUDIO melden sich selbst an.

Nur mit dem Mac-Programm, unter Windows und mit Xplorio4Linux: die Einstellungsseite (Musikordner, Streaming, Scrobbling, Analyse, Verstärker, Sicherung und Update) und auf der Seite
„Wiedergabe“ Audio-Ausgabe und AutoDJ; von
Hand eingerichtet stellt man diese Dinge direkt in `mpd.conf` und `config.local.js` ein. Nicht dabei sind
Streamingdienste außer TIDAL, Qobuz und HIGHRESAUDIO (also Spotify). Mit Volumio (Voreinstellung) ändert sich nichts.

### Als Mac-Programm
**Installieren:** einmal im Terminal, als normaler Benutzer (nicht mit `sudo`):

```
curl -fsSL -o xplorio-mac.sh https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/mac/install.sh
bash xplorio-mac.sh
```

(macOS bringt `curl` mit, aber kein `wget`; wer `wget` aus Homebrew oder MacPorts hat, nimmt `wget -O xplorio-mac.sh …`
mit derselben Adresse.) Das Skript
1. prüft Apples Befehlszeilenwerkzeuge (swiftc, zum Bauen des Programms) und startet bei Bedarf ihre Installation
   (Fenster „Installieren“, das Skript wartet),
2. prüft MPD, mpc und Node.js (18 oder neuer) und installiert, was fehlt: mit Homebrew oder MacPorts, je nachdem, was da
   ist. Sind beide da, fragt es, womit (Enter nimmt das passendere). Ist keins da, bietet es das passende an und
   installiert es nach Rückfrage: **Homebrew** auf Macs mit Apple-Chip und macOS 15 oder neuer, **MacPorts** auf
   Intel-Macs und älterem macOS (Homebrew unterstützt beides nicht mehr richtig). Mit MacPorts nimmt es die neueste
   Node.js-Version, die sich installieren lässt (`nodejs22`, sonst `nodejs20`, `nodejs18`),
3. lädt Xplorio von GitHub und führt `tools/mac/make-app.sh` aus (siehe unten): beim ersten Mal fragt ein Fenster
   nach dem Musikordner, dann entsteht **Xplorio.app** in Programme. Zum Schluss öffnet es Xplorio.

Optionen: `--music <ordner>` (kein Ordner-Fenster), `--brew` oder `--port` (damit installieren, ohne Frage),
`--yes` (keine Fragen), `--branch <zweig>` (anderer Zweig auf GitHub), `--no-open`. Fehlt ffmpeg, weist das Skript darauf
hin (TIDAL spielt dann nur AAC; nachrüsten mit `brew install ffmpeg` bzw. `sudo port install ffmpeg`). Läuft das
Skript noch einmal, aktualisiert es Xplorio; die Einstellungen bleiben. Später geht das Aktualisieren auch auf der
Einstellungsseite (Karte „Xplorio aktualisieren“).

**Von Hand:** `bash tools/mac/make-app.sh` (im heruntergeladenen Xplorio-Ordner, nach `brew install mpd mpc node`; auf Macs, die Homebrew nicht mehr unterstützt, mit MacPorts: `sudo port install mpd mpc nodejs22`) baut
**Xplorio.app** in Programme: ein eigenes Fenster mit Xplorio und eigenem Symbol. Öffnen startet MPD, Tag-Dienst und
Webserver, Schließen des Fensters (oder ⌘ Q) beendet alle drei. Beim ersten Mal fragt das Skript nach dem Musikordner;
eine Test-Einrichtung in `~/xplorio-mpd` wird samt Bibliothek und Verlauf übernommen. Einstellungen liegen in
`~/Library/Application Support/Xplorio` (`xplorio.conf`, `config.local.js`, `mpd/`), Protokolle in
`~/Library/Logs/Xplorio`. Für eine neuere Version das Skript aus dem neuen Ordner noch einmal ausführen; die
Einstellungen bleiben. Das Programm wird auf dem Mac selbst übersetzt (swiftc aus Apples Befehlszeilenwerkzeugen).

**Leeres Fenster mit fremder Adresse** (z. B. `mxstream.local:4040`), node läuft nicht: Da hat der Mac ein anderes Programm
namens „Xplorio“ geöffnet, meist eine Safari-Web-App für Xplorio auf Volumio („Zum Dock hinzufügen“). Das Skript weist
darauf hin; diese Web-App löschen oder umbenennen und Xplorio aus Programme öffnen.

**Einstellungen** (Zahnrad → Einstellungen, nur ohne Volumio) ersetzen die Einstellungsseite des Plugins:
- **Musikordner:** Ordner als Verknüpfung unter INTERNAL, USB oder NAS eintragen oder entfernen (entfernt wird nur die
  Verknüpfung, nie Musik). Danach liest MPD die Bibliothek neu ein.
- **Audioanalyse:** `essentia.jsonl` verknüpfen (am besten die Datei, die `analyse.py` schreibt: jede neue Analyse zählt
  dann sofort) oder als Kopie hochladen. Eine vorhandene Kopie bleibt als `essentia.jsonl.bak`.
  **Auf diesem Mac analysieren** startet `analyse.py` (liegt in der App) über alle Musikordner, mit niedriger Priorität
  (`nice`), und schreibt in diese Datei (bei einer Verknüpfung in die verknüpfte). Nur neue und geänderte Titel; anhalten
  oder Xplorio beenden geht jederzeit, der nächste Lauf macht dort weiter. Wahlweise jede Nacht um 3 Uhr. Braucht Python
  mit Essentia ([siehe unten](#audio-analyse-mit-essentia-optional-auf-mac-oder-windows-pc)); die App nimmt das erste
  `python3.11`, `python3.12` … aus Homebrew oder MacPorts, das `essentia` laden kann (`XPLORIO_PYTHON` in
  `xplorio.conf` wählt ein bestimmtes). Auf alten Intel-Macs ohne AVX2 mit MacPorts:
  `sudo port install python311 py311-pip libsdl2`, dann
  `python3.11 -m pip install --user "essentia-tensorflow==2.1b6.dev1110" "numpy<2" mutagen`.
- **Musik importieren:** „Musikdaten importieren …“ wählt einen Ordner, dann Ziel (einer der Musikordner) und
  Kopieren oder Verschieben. Er landet unter `<Musikordner>/import/<Ordnername>`; MPD liest ihn ein, Xplorio prüft die Tags
  (fehlende Künstler, Album, Titel, Titelnummer, Genre, Jahr; Alben ohne `cover.jpg`/`folder.jpg`). Ordner ohne Titel,
  Künstler oder Album erkennt es wie unter [Album erkennen](#album-erkennen): Trifft die Disc-ID genau, schreibt es die
  Tags gleich (mit „Rückgängig“ im Ergebnis), sonst steht der beste Treffer mit Wahrscheinlichkeit und „Übernehmen“ da;
  „Im Tag-Editor prüfen“ zeigt alle Treffer. Fehlen danach noch Tags, hält der Import vor ReplayGain und Audioanalyse an
  (die Analyse würde diese Titel sonst überspringen) und öffnet den Tag-Editor mit dem Ordner; „Weiter mit ReplayGain und
  Analyse“ im Ergebnis setzt fort. Sonst führt es, wenn
  eingeschaltet und installiert, rsgain und die Audioanalyse nur für diesen Ordner aus. Verschieben auf ein anderes
  Laufwerk löscht die Quelle erst, wenn alles angekommen ist.
- **ReplayGain (rsgain):** „ReplayGain-Tags ergänzen“ ruft `rsgain easy -S` über alle Musikordner auf (nur Alben ohne
  Tags), mit niedriger Priorität, wahlweise jede Nacht um 2 Uhr (die Audioanalyse startet dann ab 3 Uhr, sobald rsgain
  fertig ist). Braucht rsgain (`brew install rsgain`) und Schreibzugriff auf die Musik. Die Dateien, die rsgain ändert,
  übernimmt die Audioanalyse mit neuer Größe und Zeit, ohne sie neu zu analysieren; danach liest MPD die Bibliothek ein.
- **Datensicherung:** kopiert Xplorios eigene Daten (Datenordner mit Analyse, Verlauf, Bewertungen, Smart Playlists,
  Prüfergebnissen) und die Einstellungen (`xplorio.conf`, `config.local.js`, `mpd.conf`, MPDs Playlists) nach
  `<Zielordner>/Xplorio-Sicherung/<Datum>`, per Knopf oder jede Nacht um 1 Uhr. Unveränderte Dateien sind harte Links
  auf die vorige Sicherung, jede ist trotzdem vollständig; die letzten 7 bleiben. Nicht gesichert werden Zwischenspeicher
  (Künstlerfotos, Radio-Cover, TIDAL-Cache, Titellisten) und die Anmeldungen (`tidal.json`, `qobuz.json`, `hra.json`,
  `lastfm.json`, `keys.json`, `admin.json`). Wiederherstellen: Xplorio beenden, `daten/` einer Sicherung in den Datenordner (`TAGS_DATA` in
  `xplorio.conf`) kopieren, Xplorio starten und bei TIDAL, Qobuz, HIGHRESAUDIO und Last.fm neu anmelden.
- **Xplorio aktualisieren:** zeigt die installierte Fassung (Commit, aus `update.json` im Einstellungsordner) und den
  neuesten Commit des Zweigs auf GitHub. „Jetzt aktualisieren“ startet `xplorio-update.sh` (liegt in der App): lädt das
  Zip, beendet Xplorio, baut die App neu und startet sie wieder. Das Protokoll steht in
  `~/Library/Logs/Xplorio/update.log`; schlägt etwas fehl, startet die bisherige Fassung wieder. Anderer Zweig:
  auf der Karte eintragen (leer = Vorgabe).
- **Last.fm:** API-Schlüssel und Secret (landen in `keys.json` im Datenordner).
- **Passwort:** für die Dienste auf der Seite „System“ und den Dateimanager (der geht nur mit Passwort). Ändern braucht
  das aktuelle; ein neues meldet alle anderen Geräte ab.
- **Audio-Ausgabe** (Zahnrad → Wiedergabe, ganz oben): „Geräte suchen“ trägt jedes Audiogerät des Macs als MPD-Ausgang in `mpd.conf` ein (MPD startet
  dabei kurz neu), dazu „Systemausgabe“, die der Tonausgabe des Macs folgt (so auch AirPlay). Es spielt immer ein
  Ausgang. „Exklusiv“ (`hog_device`) reserviert USB-DACs und Co. für Xplorio, die Abtastrate folgt dann der Musik.
  „Software-Lautstärkeregler“ aus (`mixer_type "none"`): MPD spielt mit 100 % und lässt die Samples unverändert
  (bitgenau); die Lautstärke regelt dann der Verstärker oder DAC. „DSD als DoP“ (`dop`) schickt DSD-Dateien unverändert an USB-DACs, nur für DACs mit DoP
  (andere spielen Rauschen). Systemausgabe, AirPlay und Bluetooth behalten die Lautstärke in MPD.
  Mit Rotel-Steuerung regelt der Lautstärkeregler den Verstärker nur, solange ein Ausgang spielt, der zum Verstärker
  führt (z. B. der USB-DAC am Verstärker); über jeden anderen (Systemausgabe, AirPlay, Bluetooth, Mac-Lautsprecher,
  HDMI zum Fernseher oder Surround-Receiver) regelt er die Lautstärke von MPD, und Ein/Aus, Fernbedienung und
  Eingangsanzeige des Verstärkers verschwinden. Welche Ausgänge zum Verstärker führen, steht in der Rotel-Karte unter
  „Rotel hängt an“; „Automatisch“ nimmt alle Geräte-Ausgänge außer HDMI, AirPlay, Bluetooth und Mac-Lautsprecher.
  Ein Marantz-Receiver (bisher NR1506) lässt sich genauso steuern: Karte „Marantz-Receiver“ in den Mac-Einstellungen,
  Adresse eintragen, am Receiver unter Netzwerk die „Netzwerk-Steuerung“ auf „Immer an“ stellen. Xplorio steuert dann
  den Marantz, solange über HDMI gespielt wird (oder über die unter „Marantz hängt an“ gewählten Ausgänge), und den
  Rotel bei den anderen. Der Tag-Dienst startet dafür eine zweite Bridge (Port 8767).
  „DSD über ffmpeg“ schaltet MPDs eigene DSD-Decoder (`dsf`, `dsdiff`) in `mpd.conf` ab, ffmpeg wandelt DSD dann in
  PCM um. Nötig mit MPD 0.24.0 aus MacPorts, dessen DSD-Decoder auf dem Mac nur Rauschen liefert; braucht ein MPD mit
  ffmpeg (`sudo port upgrade --enforce-variants mpd +mad +ffmpeg`), sonst erscheint der Schalter nicht. Ab MPD 0.24.19 (in MacPorts noch nicht, Skript `mpd-neu.sh` in den Anleitungen) ist der Fehler behoben.
  „HDCD dekodieren“ (Automatisch/Aus): Xplorio prüft im Hintergrund je Album im CD-Format den ersten Titel mit
  ffmpegs Filter `hdcd` (bis 5 Minuten, niedrige Priorität, Ergebnis in `hdcd.json`). Alben mit HDCD-Codes zeigen das
  Kennzeichen „HDCD“ in Versionen und Player, auf jedem System mit ffmpeg, auch unter Volumio. Nutzt ein Album HDCD
  hörbar (Peak Extend oder Pegelanpassung), schaltet Xplorio für dieses Album auf einen zweiten Ausgang zum selben Gerät
  („<Name> · HDCD“, mit `filters "HDCD"` und ohne ReplayGain) und danach zurück; alles andere bleibt bitgenau. Braucht
  ein MPD mit libavfilter (MacPorts mit `+ffmpeg`, Homebrew; nicht mpd.exe von musicpd.org), sonst erscheint der
  Schalter nicht. Er schaltet sich von selbst ein, sobald das erste Album mit HDCD-Wirkung gefunden ist (MPD startet
  dafür einmal neu, nur wenn nichts spielt). Aus, wenn der DAC HDCD selbst dekodiert.
  Diese Schalter und der „Puffer“ (`audio_buffer_size`: Standard 4 MB, 16, 32, 64 oder 128 MB, gegen Aussetzer bei hohen Raten
  und langsamen Platten) liegen unter „Experteneinstellungen“ zum Ausklappen.
  Bluetooth-Geräte kann MPD nicht selbst öffnen (OSStatus -10851): Sie spielen über „Systemausgabe“, „Verwenden“ macht
  sie zur Tonausgabe des Macs.
- **Rotel-Verstärker:** an/aus, Adresse und Modell (`ROTEL`, `ROTEL_HOST`, `ROTEL_MODEL` in `config.local.js`). Der
  Tag-Dienst startet dann die Rotel-Bridge (`rotel/rotel-bridge.js`, Port 8765) selbst und nach jeder Änderung neu;
  Eingangsnamen (`ROTEL_INPUTS`) und eigene Profile wie unter Volumio als eigene Zeilen in `config.local.js`.
- **Oberfläche:** Effekte „Sparsam“ (`EFFECTS: 'lite'`: kein unscharfes Cover im Hintergrund, kein Milchglas, VU-Meter
  mit 30 statt 60 Bildern pro Sekunde; spart auf älteren Macs viel Rechenleistung), Sprache, Darstellung, Verlauf, Erscheinungsdaten, Künstlernamen, Stimmungen, Farbe, M4A-Prüfung,
  weitere Adressen, VU-Meter (0 VU entspricht, Nadel, Verzögerung). Gespeichert in `config.local.js`; eigene Zeilen unter `/* ---- own additions (kept) ---- */` bleiben.

Ohne Volumio übernimmt Xplorio außerdem selbst:
- **Radio:** Sender über radio-browser.info suchen, antippen spielt, **+** speichert unter „Meine Sender“
  (`radio-favourites.json` im Datenordner). TuneIn-Adressen aus Volumio (`opml.radiotime.com/Tune.ashx?id=…`) sowie
  `.pls`- und `.m3u`-Adressen löst Xplorio beim Abspielen selbst in die eigentliche Stream-Adresse auf.
- **Favoriten** (Daumen hoch): als MPD-Playlist „Xplorio Favoriten“ (in der Playlist-Liste ausgeblendet).
- **Smart Playlists:** dieselben Regeln und derselbe Editor wie mit dem Plugin; der Tag-Dienst wertet sie aus und
  schreibt MPD-Playlists (nach dem Speichern, wenn sich die Bibliothek ändert, und einmal am Tag). Regeln in
  `smart-playlists/smart_playlists.txt` im Datenordner (eine kopierte Datei wird nach etwa 2 Minuten ausgewertet).
  MPD braucht dafür `playlist_directory` (trägt `make-app.sh` ein).
- **Endlos-Wiedergabe (AutoDJ):** ∞ an der Wiederholen-Taste oder die Karte unter Zahnrad → Wiedergabe. Sind nach dem
  laufenden Titel nur noch 3 oder weniger übrig, hängt der Tag-Dienst einen Titel eines ähnlichen Künstlers (Last.fm,
  braucht den API-Schlüssel) aus der eigenen Bibliothek an. Wie im Plugin: die letzten Künstler und Titel werden nicht
  gleich wiederholt, Ausschluss-Wörter (Titel oder Album) und eine Höchstlänge. Bei Wiederholen pausiert er.
- **VU-Meter:** `make-app.sh` trägt den Fifo-Ausgang „VU“ (`44100:16:2`, aus) in `mpd.conf` ein; der Tag-Dienst schaltet
  ihn nur ein, solange jemand die Zeiger sieht. Danach startet MPD einmal neu.
- **System-Seite:** MPD, Tag-Dienst, Webserver und (wenn eingeschaltet) die Rotel-Bridge mit „Neu starten“; Passwort
  nur, wenn eines gesetzt ist. Kein Neustart oder Ausschalten des Macs.
- **TIDAL:** mit dem eigenen TIDAL-Konto (Karte „TIDAL“ in den Einstellungen: **Bei TIDAL anmelden** zeigt einen Code,
  den man unter link.tidal.com bestätigt; kein Passwort in Xplorio). Danach liefert die Suche TIDAL-Treffer, Künstler-
  und Albumseiten, und Abspielen legt die Titel in MPDs Warteschlange. Die Bausteine stammen aus Michal Tamas'
  Volumio-TIDAL-Plugin (MIT, `tags/tidal/`). MPD bekommt Adressen eines kleinen Proxys auf dem Mac
  (`127.0.0.1:7780`, `TIDAL_PORT`): er holt den Stream erst beim Abspielen, ffmpeg macht aus TIDALs Segmenten eine
  FLAC-Datei und legt sie im Zwischenspeicher ab (`tidal-cache` im Datenordner, 1 GB, `TIDAL_CACHE_MB`). Spulen geht,
  sobald ein Titel ganz geladen ist. Qualität (Max/Hi-Res, HiFi, AAC 320) und Zahl der Suchtreffer (10/20/50) auf der
  Karte. Braucht Node 18 oder neuer und ffmpeg (`brew install ffmpeg` bzw. `sudo port install ffmpeg`), ohne ffmpeg
  nur AAC. Von der Anmeldung speichert Xplorio nur den Refresh-Token, in `tidal.json` im Datenordner (nur für den Benutzer lesbar); Access-Token, Konto-ID und Land bleiben nur im Speicher.
- **Qobuz:** mit dem eigenen Qobuz-Abo (Karte „Qobuz“: **Bei Qobuz anmelden**, dann die Anmeldeseite von Qobuz öffnen
  und dort anmelden; Qobuz schickt den Browser zurück an den Tag-Dienst (`/mpd/qobuz/oauth`), damit ist die Anmeldung
  fertig. Lädt diese Seite nicht, ihre Adresse aus der Adresszeile in das Feld auf der Karte kopieren). Kein Passwort in
  Xplorio. Suche, Künstler- (Alben, EPs und Singles, Mitwirkung, ähnliche Künstler), Album- und Playlistseiten, die
  eigene Sammlung und Neuerscheinungen. Qobuz vergibt keine eigenen Schlüssel mehr: wie upmpdcli, qobuz-dl und streamrip
  holt Xplorio App-ID, Signatur-Schlüssel und OAuth-Schlüssel aus Qobuz' Web-Player (play.qobuz.com) und merkt sie sich.
  Abspielen: MPD bekommt Adressen eines kleinen Umleiters auf dem Rechner (`127.0.0.1:7781`, `STREAMS_PORT`), der erst
  beim Abspielen bei Qobuz die (signierte, kurzlebige) Adresse der FLAC-Datei holt und MPD dorthin schickt. Kein ffmpeg,
  kein Zwischenspeicher, Spulen geht sofort. Qualität (Hi-Res bis 192 kHz, bis 96 kHz, CD, MP3 320) und Suchtreffer auf
  der Karte. Gespeichert wird der Token von Qobuz in `qobuz.json` im Datenordner (nur für den Benutzer lesbar). MPDs
  eigenes Qobuz-Plugin wird nicht gebraucht (es kann nur abspielen, nicht suchen, und fehlt den meisten Builds).
- **HIGHRESAUDIO:** mit dem eigenen HIGHRESAUDIO-Abo (Karte „HIGHRESAUDIO“: E-Mail und Passwort, **Anmelden**). Über
  dieselbe Schnittstelle wie die HIGHRESAUDIO-Apps, Volumio und upmpdcli. Suche (findet Alben; Künstlerseiten gibt es
  bei HIGHRESAUDIO nicht), Albumseiten, Kategorien, Playlists von HIGHRESAUDIO und die eigene Sammlung (Alben, Titel,
  Playlists). Abspielen über denselben Umleiter (`127.0.0.1:7781`) in Originalqualität. HIGHRESAUDIO beendet eine Sitzung
  nach 30 Minuten ohne Nutzung; Xplorio hält sie am Leben und meldet sich sonst neu an. Dafür bleiben E-Mail und Passwort
  in `hra.json` im Datenordner (nur für den Benutzer lesbar, nicht in der Datensicherung).

### Unter Windows
Xplorio4Win startet unter Windows 10 und 11 dasselbe wie das Mac-Programm: MPD (`mpd.exe`), Tag-Dienst und Webserver,
und öffnet Xplorio im Browser. Getestet in Windows 10 und 11 x86 auf Macbook Air (BootCamp) und Windows 11 (ARM) in einer virtuellen Maschine.

**Einmal einrichten:**
1. **Node.js** (LTS) von [nodejs.org](https://nodejs.org) installieren.
2. **Python 3** von [python.org](https://www.python.org/downloads/windows/) installieren, mit Haken bei „Add python.exe
   to PATH“ (für Tag-Editor und Cover aus den Dateien; mutagen bringt Xplorio mit).
3. **MPD:** die `mpd.exe` -Datei von [musicpd.org/download/win32/0.23.9](https://www.musicpd.org/download/win32/0.23.9/) laden
   und nach `%LOCALAPPDATA%\Xplorio\mpd\mpd.exe` kopieren. Nicht 0.25: Dem Windows-Build fehlt FLAC, und M4A
   mit eingebettetem Cover bringt ihn zum Absturz.
4. **Xplorio** als ZIP von GitHub laden und entpacken, z. B. nach `%LOCALAPPDATA%\Xplorio\xplorio-main`.
5. Im Ordner `tools\win` einmal `xplorio-start.bat` doppelklicken. Auf dem Desktop erscheint die Verknüpfung
   „Xplorio“ mit Symbol; danach genügt ein Doppelklick darauf. Fragt Windows nach der Firewall für Node.js: Zulassen.
6. In Xplorio unter Zahnrad → Einstellungen → Musikordner den Musikordner eintragen (z. B. `C:\Users\<Name>\Music`).

**Optionen** von `xplorio-start.bat`: `-Music <Ordner>` (Musikordner gleich unter USB verknüpfen, nur nötig ohne
Einstellungsseite), `-Update` (Musik neu einlesen), `-Exclusive` (WASAPI exklusiv,
bit-perfect am USB-DAC), `-Device <Name>` (Ausgabegerät; die Namen stehen nach dem ersten Abspielen in `mpd.log`),
`-Mpd <Pfad>` (andere mpd.exe), `-Desktop` (Verknüpfung neu anlegen). Enter im Fenster beendet alles.

**Wo was liegt:** alles unter `%LOCALAPPDATA%\Xplorio`: `daten\` (MPD-Datenbank, Playlists), `xplorio-daten\`
(Verlauf, Bewertungen, Analyse), `musik\USB` (Verknüpfung zum Musikordner), `mpd.conf` (bei jedem Start neu
geschrieben), `logs\` (`mpd.log`, `mpd-version.txt`, `tags-fehler.log`, `web-fehler.log`).

**Audio-Ausgabe:** Zahnrad → Wiedergabe → „Audio-Ausgabe“ → „Geräte suchen“ trägt jedes aktive Wiedergabegerät von
Windows (aus der Registry, mit dem Namen, den WASAPI kennt) als MPD-Ausgang ein, dazu „Systemausgabe“ (Windows-
Standardgerät, geteilt). Exklusiv, Lautstärke am Verstärker und DoP pro Gerät wie auf dem Mac. Ab dann gehört die
Ausgabe der Einstellungsseite: `mpd.conf` bleibt beim Start, wie sie ist, `-Device` und `-Exclusive` gelten nicht mehr.

**Bit-perfect:** einen USB-DAC wählen und „Exklusiv“ einschalten (vorher: `-Exclusive`), dazu in den Windows-
Soundeinstellungen beim DAC unter „Erweitert“ der Haken bei „Anwendungen haben alleinige Kontrolle über dieses Gerät“.
WASAPI ist in Windows eingebaut, nichts zu installieren. In einer virtuellen Maschine geht exklusiv meist nicht.

**VU-Meter und Spektrum:** Windows kennt keinen fifo-Ausgang. Das Startskript legt stattdessen einen httpd-Ausgang
„VU“ mit dem wave-Encoder nur auf `127.0.0.1:8001` an; der Tag-Dienst liest dort dieselben PCM-Daten und schaltet ihn
nur ein, solange jemand die Anzeige sieht. Er taucht nicht als Stream fürs Handy auf.

**ReplayGain (rsgain), Import und Datensicherung** gehen wie auf dem Mac. rsgain: die Windows-ZIP von der
[Release-Seite](https://github.com/complexlogic/rsgain/releases) nach `%LOCALAPPDATA%\Xplorio\rsgain\` entpacken (oder
`rsgain.exe` im PATH).

**Rotel und Marantz:** wie auf dem Mac unter Zahnrad → Einstellungen eintragen; der Tag-Dienst startet die Bridge
(`rotel/rotel-bridge.js`) selbst und beendet sie mit Xplorio. Beim ersten Start fragt die Windows-Firewall eventuell nach
Node.js (Port 8765 bzw. 8767), damit iPad und Handy die Bridge erreichen.

**Kein Ruhezustand beim Hören:** Solange Musik läuft, hält Xplorio den PC wach (wie `caffeinate` auf dem Mac); der
Bildschirm darf trotzdem ausgehen.

**Aktualisieren:** Zahnrad → Einstellungen → „Xplorio aktualisieren“ zeigt die installierte und die neueste Fassung auf
GitHub (Zweig `main`). „Jetzt aktualisieren“ lädt das Zip, beendet Xplorio, ersetzt die Dateien im Xplorio-Ordner
(`config.local.js`, Musik und Daten bleiben) und startet Xplorio in einem neuen Fenster wieder. Protokoll:
`logs\update.log`. Von Hand: `powershell -ExecutionPolicy Bypass -File tools\win\xplorio-update.ps1 -Branch main`.
Die **Musikordner** lassen sich dort ebenfalls eintragen (Pfad wie `C:\Users\<Name>\Music` oder „Auswählen …“);
unter Windows ein Ordner pro Ort (INTERNAL, USB, NAS). Ein Netzlaufwerk (z. B. `Z:\Musik`) verknüpft Windows nur mit
eingeschaltetem Entwicklermodus (Einstellungen → System → Für Entwickler); ohne ihn meldet Xplorio das beim Eintragen.
(Die Einbindung von Netzlaufwerken ist aktuell noch fehlerhaft. Stand: 03.12.2026)

**Hinweise:** Windows sperrt Dateien, die gerade spielen: Tags eines laufenden Titels lassen sich erst nach dem Anhalten
speichern. Die Audio-Analyse läuft über WSL (siehe
[Audio-Analyse](#audio-analyse-mit-essentia-optional-auf-mac-oder-windows-pc)). Auf der Seite System lassen sich MPD, Tag-Dienst, Webserver und die
Verstärker-Bridge neu starten wie auf dem Mac. Wird ein USB-DAC aus- und wieder eingeschaltet, öffnet Xplorio seinen
Ausgang von selbst wieder (Abfrage der Windows-Audiogeräte alle 5 s mit `reg query`).

### Unter Linux
Xplorio4Linux läuft auf einem Linux-Rechner ohne Volumio (Debian, Ubuntu, Raspberry Pi OS, Fedora, Arch, openSUSE, Alpine),
auch auf einem Raspberry Pi ohne Bildschirm. Es bringt dieselbe Einstellungsseite und dieselbe Aktualisierung mit wie
das Mac-Programm und Xplorio4Win. Getestet unter Ubuntu 24.04 (in einer virtuellen Maschine).

**Installieren:** einmal im Terminal, als normaler Benutzer (nicht mit `sudo`):

```
wget -O xplorio-linux.sh https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/linux/install.sh
bash xplorio-linux.sh
```

Das Skript lädt Xplorio von GitHub, bietet an, fehlende Programme zu installieren (MPD, mpc, Node.js 18 oder neuer,
Python 3, ffmpeg; es fragt vorher und nimmt dafür `sudo`), fragt nach dem Musikordner (leer lassen geht, dann in den
Einstellungen eintragen) und richtet MPD, Tag-Dienst und Webserver als systemd-Dienste des Benutzers ein
(`xplorio-mpd`, `xplorio-tags`, `xplorio-web`, zusammen `xplorio.target`). Sie starten ab dann mit dem Rechner, auch
ohne Anmeldung (`loginctl enable-linger`). Läuft schon das MPD des Systems (Paket `mpd`), bietet das Skript an, es
abzuschalten, weil es Port 6600 und die Soundkarte belegt; sonst nimmt Xplorios MPD den nächsten freien Port. Danach
`http://localhost:4040/` öffnen, vom Handy oder Tablet `http://<Rechner>:4040/`. Alles Weitere geht über Zahnrad →
Einstellungen.

**Starten und beenden:** Das Symbol „Xplorio“ auf dem Schreibtisch und im Menü startet Xplorio, falls es nicht läuft, und
öffnet es im Browser (Ubuntu fragt beim ersten Mal eventuell: Rechtsklick → „Starten erlauben“). Beenden: Rechtsklick
auf das Symbol → „Xplorio beenden“, auf der Seite System „Beenden“ oder im Terminal `xplorio stop`. Der Befehl `xplorio`
kennt außerdem `start`, `restart`, `status`, `open`, `update` und `uninstall` (er liegt in `~/.local/bin` und geht nach
dem nächsten Anmelden).

**Rechner ausschalten:** Zahnrad → „Xplorio beenden“ und die Seite System bieten auch „Rechner ausschalten“ und
„Rechner neu starten“, praktisch ohne Bildschirm. Dafür fragt das Installationsskript einmal nach einer Regel für sudo
(`/etc/sudoers.d/xplorio-power`) oder doas (`/etc/doas.d/xplorio-power.conf`), die genau `poweroff` und `reboot`
erlaubt; nachholen mit `bash ~/.local/share/xplorio/app/tools/linux/install.sh --power`.

**USB-Sticks ohne Desktop (Alpine u. a. ohne systemd):** Nichts hängt sie von selbst ein. Das Installationsskript
bietet an, es wie Volumio zu tun: Jeder eingesteckte Stick erscheint unter USB mit seinem Namen (eigenes Laufwerk mit
Papierkorb), MPD liest ihn ein, beim Abziehen verschwindet er wieder (Regel für mdev oder udev,
`/usr/local/sbin/xplorio-usbmount`). Der Platz USB darf dafür kein Musikordner sein; nachholen mit
`bash ~/.local/share/xplorio/app/tools/linux/install.sh --automount`.

Optionen: `--music <Ordner>`, `--branch <Zweig>` (anderer Zweig auf GitHub), `--yes` (keine Fragen),
`--uninstall` (entfernt Dienste und Programm; Einstellungen, Bibliothek und Verlauf bleiben).

**Wo was liegt:** alles unter `~/.local/share/xplorio`: `app/` (das Programm), `mpd/` (`mpd.conf`, Datenbank,
Playlists), `daten/` (Verlauf, Bewertungen, Analyse), `musik/` (Verknüpfungen zu den Musikordnern unter INTERNAL, USB,
NAS), `logs/` (`tags.log`, `web.log`, `mpd.log`, `update.log`), `config.local.js`, `xplorio.conf`. Die Dienste stehen in
`~/.config/systemd/user`; von Hand: `systemctl --user restart xplorio.target`.

**Audio-Ausgabe:** „Geräte suchen“ trägt jede Soundkarte, die ALSA kennt, als MPD-Ausgang ein (Gerät `hw:…`, direkt an
die Karte, ohne Umrechnung), dazu „Systemausgabe“: mit Desktop die Tonausgabe von PulseAudio oder PipeWire (auch
Bluetooth), ohne Desktop das Standardgerät von ALSA. Ein Geräte-Ausgang hat die Karte für sich allein, einen Schalter
„Exklusiv“ gibt es deshalb nicht; bit-perfect mit „Lautstärke am Verstärker“. DoP und Puffer wie auf dem Mac. Läuft
PipeWire, gibt es eine Karte erst frei, wenn dort einige Sekunden nichts spielt.

**Aktualisieren:** Zahnrad → Einstellungen → „Xplorio aktualisieren“ (Zweig `main`): lädt das Zip, beendet Xplorio,
setzt die neue Fassung ein und startet sie; startet sie nicht, läuft die bisherige weiter. Protokoll `logs/update.log`.
Von Hand: `bash ~/.local/share/xplorio/app/tools/linux/xplorio-update.sh`.

**Audioanalyse:** wie auf dem Mac, mit einer eigenen Python-Umgebung für Essentia (Essentia gibt es für 64-Bit-Intel/AMD,
nicht für den Raspberry Pi):

```
python3 -m venv ~/.local/share/xplorio/essentia
~/.local/share/xplorio/essentia/bin/pip install essentia-tensorflow mutagen
```

**Ohne systemd (Alpine Linux mit OpenRC, Void, Devuan …):** dasselbe Skript. Statt systemd startet dann
`tools/linux/xplorio-svc.sh` MPD, Tag-Dienst und Webserver (jeweils in einer eigenen Prozessgruppe, nach einem Absturz
wieder), die Dienstdateien liegen in `~/.local/share/xplorio/dienste`. Mit dem Rechner starten sie über OpenRC
(`/etc/local.d/xplorio.start`, Dienst `local`; das Skript fragt). Auf Alpine vorher als root:

```
apk add bash sudo                      # oder doas statt sudo
# in /etc/apk/repositories die Zeile …/community freischalten (# entfernen), dann:
apk update
addgroup <benutzer> audio              # Zugriff auf die Soundkarte
echo '<benutzer> ALL=(ALL) ALL' > /etc/sudoers.d/<benutzer>
```

Dann als Benutzer neu anmelden und wie oben installieren (`wget` von BusyBox kann https). Den Rest (MPD, mpc,
Node.js, Python 3, ffmpeg) installiert das Skript mit `apk add`. Auch auf 32-Bit-Rechnern (Atom-Netbooks, `x86`):
Alpine baut Node.js weiter dafür. Ohne Desktop im Browser eines anderen Geräts `http://<Rechner>:4040/` öffnen.
Kein Ruhezustand-Sperren (`systemd-inhibit` fehlt), keine Audioanalyse (Essentia gibt es nur mit glibc).

**Im Linux von Windows 11 (WSL):** geht zum Ausprobieren, auch mit Audioanalyse (Intel/AMD). systemd muss an sein
(`/etc/wsl.conf`: `[boot]` und `systemd=true`, dann `wsl --shutdown`), Xplorio4Win vorher beenden (gleiche Ports).
Im Windows-Browser `http://localhost:4040/` oder die Adresse von WSL öffnen; beides zählt als „dieser Rechner“. Ein
schon eingerichtetes Essentia aus Xplorio4Win nimmt Xplorio mit `ln -s ~/mx-essentia ~/.local/share/xplorio/essentia`.
Musik unter `/mnt/c/…` liest WSL langsam.

**ReplayGain (rsgain):** aus der Paketverwaltung (Ubuntu, Debian und WSL: `sudo apt install rsgain`; Arch, Fedora),
bei älteren Versionen als .deb von der [Release-Seite](https://github.com/complexlogic/rsgain/releases).

**Weiteres:** Musikordner, Import, Datensicherung, Passwort, Rotel und Marantz, TIDAL, Radio, AutoDJ, VU-Meter und
Stream fürs Handy wie auf dem Mac. Der Knopf „Auswählen …“ für Ordner erscheint nur auf einem Desktop mit `zenity` oder
`kdialog`; sonst den Pfad eintippen. Solange Musik läuft, verhindert Xplorio den Ruhezustand (`systemd-inhibit`). Die
Seite System startet MPD, Tag-Dienst, Webserver und Verstärker-Bridge über `systemctl --user` neu.
