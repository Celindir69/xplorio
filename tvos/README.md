# Xplorio Art auf dem Apple TV

Eine eigene tvOS-App, die die Kunstwelten von Xplorio Art direkt auf dem Apple TV zeichnet, mit Metal in bis zu 4K und 60 Bildern pro Sekunde. Der Rechner, auf dem Xplorio läuft, liefert nur die Daten (Titel, Analyse, Spektrum, Einstellungen der Seite „Art“) und trägt keine Grafiklast.

- Alle Kunstwelten der Web-Version, inklusive aller Landschafts-Szenen und der zehn Malstile von Album Art.
- Die Einstellungen der Seite „Art“ in Xplorio gelten auch hier: Kunstwelt, Szene, Auto, Dynamik, Live/Independent, Titel, Lyrics.
- Gegenüber der Browser-Version mit ihren Standardwerten: native Auflösung statt 800 Pixel Breite, 60 statt 24 fps, volle Rechengenauigkeit, Cover bis 1024 Pixel. Mit „Feine Details“ rechnet die App eine Rauschebene mehr.
- Auch Tidal- und Radio-Cover werden genutzt, denn für die App gelten die Browser-Sperren nicht.
- Auf der Seite „Art“ in Xplorio erscheint das Apple TV als verbundener Bildschirm („appletv“).
- Zusätzlich Landschaften in echtem 3D, die es nur auf dem Apple TV gibt (siehe unten).

## 3D-Landschaften (nur Apple TV)

Die Landschaften der Web-Version gibt es auf dem Apple TV zusätzlich in echtem 3D im Look eines hochwertigen Spiels. Wie im Web ziehen die Ebenen verschieden schnell vorbei, die nahen schneller als die fernen, jede Ebene ist aber mit Gelände, Licht und Schatten gerechnet.

- **Weite 3D:** eine langsame Vorbeifahrt an einem stillen Fluss, mit Feldern, Hecken, Baumgruppen am Ufer, flachen Hügeln und Morgendunst.
- **Gebirge 3D:** eine langsame Vorbeifahrt an einem Bergsee, mit verschneiten Gipfeln, Felsbergen, Wald am Ufer, Haufenwolken und Wellen, in denen sich alles spiegelt.
- **Nachtstadt 3D:** eine Vorbeifahrt auf dem Fluss an einer Stadt bei Nacht, mit Lagerhäusern an der Promenade, Wohnblocks und Hochhäusern, deren Fenster sich im Wasser spiegeln.
- **Landstraße 3D:** die Fahrt über die Landstraße wie in der 2D-Szene (dieselbe Strecke, dieselben Bäume, Leitpfosten und derselbe Gegenverkehr), aber mit Licht und Schatten: Bäume werfen Schatten auf Straße und Wiese, nachts leuchten die Scheinwerfer die Straße aus. Sonnenstand nach echter Uhrzeit, Tempo wie in 2D (höchstens 100 km/h). In Auto ersetzt sie die 2D-Landstraße, wenn „3D in Auto“ an ist.
- **Strand 3D:** ein tropischer Strand bei Sonnenuntergang, die Kamera steht still. Palmen wiegen sich mit dem Bass, die Brandung läuft auf, draußen liegen Inseln.
- **Nordlicht 3D:** Polarlicht über einem stillen See in einer Winternacht, drüben Nadelwald, links vorn Steine. Die Vorhänge des Lichts werden echt in 100 bis 300 km Höhe gerechnet: unten eine scharfe grüne Kante, nach oben Strahlen, die ins Violett ausdünnen. Der Pegel macht das Licht heller, der Bass kräuselt den See.
- **Kamerafahrt 3D:** die Kamera fährt langsam über das Cover, das Motiv (Person, Tier, Gegenstand) ist freigestellt und steht als eigene Ebene vor dem Hintergrund, so entsteht echte Parallaxe. Das Apple TV stellt das Motiv selbst frei (Vision, ab tvOS 17). Ohne erkennbares Motiv fährt die Kamera über das ganze Cover.

Die Musik wirkt nur leise und langsam: Die Sonne wandert mit dem laufenden Titel vom Morgen zum Abend, der Pegel hebt das Licht ein wenig, der Bass kräuselt das Wasser. Farben des Covers färben Himmel, Wiesen und Licht leicht ein.

Antippen der Mitte des Clickpads (ohne zu drücken) zeigt Titel, Künstler und Cover unten links noch einmal, zweimal kurz hintereinander antippen schaltet den Liedtext an und aus, langes Drücken die Messwerte, Kreisen auf dem Ring regelt die Helligkeit, in Welten mit echter Tageszeit (Weite, Gebirge, Landstraße) stattdessen die Uhrzeit. Links und rechts wechseln den Titel, beim Radio den Sender. Ein Klick öffnet die Einstellungen.

Du erreichst die 3D-Landschaften mit der Fernbedienung: Sie liegen in der Reihe der Kunstwelten hinter „Kaminfeuer“. Xplorio selbst kennt sie nicht, deshalb merkt sich das Apple TV die Wahl. Wählst du auf der Seite „Art“ eine andere Welt, folgt das Apple TV wieder der Seite.

Damit das Apple TV sie in 4K schafft, rechnet die App die Ebenen nicht für jedes Bild neu. Jede Ebene liegt als Bildstreifen im Speicher, und neue Spalten kommen dazu, wenn sie ins Bild ziehen. Das Licht auf den Ebenen bleibt so, wie es beim Zeichnen war, und wird bei jedem neuen Titel neu gerechnet. Live gerechnet werden nur Himmel, Wolken und Wasser. Beim Wechsel zur Welt dauert es deshalb etwa zwei Sekunden, bis das Bild erscheint.

## Voraussetzungen

- Ein Apple TV 4K mit aktuellem tvOS (ab tvOS 17).
- Xplorio mit MPD als Player (`PLAYER: 'mpd'` in `web/config.js`, so wie im Mac-Programm `Xplorio.app`) und eingerichtetem VU-Ausgang für das Spektrum. Mit Volumio als Player bekommt die App noch keine Titel.
- Apple TV und der Rechner mit Xplorio im selben Netz.

## Bedienung mit der Siri Remote

| Taste | Wirkung |
| --- | --- |
| Links / rechts (wischen oder drücken) | Voriger oder nächster Titel, beim Radio der vorige oder nächste eigene Sender |
| Hoch / runter (wischen oder drücken) | Vorige oder nächste Kunstwelt, zuerst „Auto“, dann die Welten wie auf der Seite „Art“, am Ende die Welten nur fürs Apple TV. Das gilt auch für Xplorio. |
| Klick | Einstellungen |
| Antippen der Mitte (ohne zu drücken) | Titel, Künstler und Cover unten links noch einmal einblenden (so lange wie beim Titelwechsel) |
| Zweimal kurz antippen | Liedtext an/aus |
| Lang drücken (Klick halten) | Messwerte an/aus |
| Kreisen auf dem Ring | Helligkeit (im Uhrzeigersinn heller); in Weite, Gebirge und Landstraße mit echter Tageszeit stattdessen die Uhrzeit, je Schritt eine halbe Stunde, bis 12 h vor oder zurück |
| Play/Pause | Wiedergabe in Xplorio anhalten oder fortsetzen |
| Menü / Zurück | App verlassen |

Solange die App läuft, springt der Bildschirmschoner des Apple TV nicht an.

## Aufspielen mit kostenlosem Apple-Konto

Du brauchst einen Mac, auf dem ein aktuelles Xcode läuft. Ältere Macs, die nur alte macOS-Versionen bekommen, reichen dafür nicht. Der Mac zum Bauen muss nicht der Rechner sein, auf dem Xplorio läuft.

1. **Xcode** aus dem Mac App Store installieren und einmal starten. Wenn Xcode nach Plattformen fragt, **tvOS** mit auswählen. Später geht das auch unter Xcode › Settings › Components.
2. **Apple-Konto eintragen:** Xcode › Settings › Accounts › „+“ › Apple ID. Es entsteht ein „Personal Team“, das kostet nichts.
3. **Projekt holen:** im Terminal `git clone https://github.com/Celindir69/xplorio.git` oder ein vorhandenes `git pull`. Dann `tvos/XplorioArt.xcodeproj` doppelklicken.
4. **Signieren:** links das Projekt „XplorioArt“ wählen, dann Target „XplorioArt“ › Signing & Capabilities › Team: „(dein Name) (Personal Team)“.
   Meldet Xcode, dass die Bundle ID vergeben ist, hängst du bei **Bundle Identifier** etwas Eigenes an, zum Beispiel `de.xplorio.art.meinname`.
5. **Apple TV koppeln:** Mac und Apple TV müssen im selben Netz sein.
   - Auf dem Apple TV: Einstellungen › Fernbedienungen und Geräte › Remote-App und Geräte. Den Bildschirm offen lassen.
   - In Xcode: Window › Devices and Simulators. Das Apple TV erscheint links. Auf „Pair“ klicken und den Code vom Fernseher eingeben.
6. **Starten:** oben in Xcode als Ziel das Apple TV wählen und ▶ drücken (⌘R). Der erste Durchlauf dauert ein paar Minuten, weil Xcode Daten vom Apple TV lädt.
   Startet die App nicht und das Apple TV verlangt, dem Entwickler zu vertrauen, findest du das unter Einstellungen › Allgemein › Geräteverwaltung.
7. **In der App:** beim ersten Start öffnen sich die Einstellungen. Dort die Adresse des Rechners eintragen, auf dem Xplorio läuft, zum Beispiel `player.local` oder seine IP-Adresse. Der Port bleibt 8766.

**Nach 7 Tagen** läuft das Profil des kostenlosen Kontos ab und die App startet nicht mehr. Dann reicht es, in Xcode noch einmal ▶ zu drücken, solange das Apple TV gekoppelt ist. Mit dem Developer Program (99 € im Jahr) hält es ein Jahr.

## Automatisch erneuern mit dem Mac

Mit einem kostenlosen Apple-Konto läuft die App nur 7 Tage. Das Skript `tvos/tools/aufspielen.sh` erledigt das Neu-Aufspielen ohne Zusatzprogramm und ohne zweites Apple-Konto: Es holt den neuesten Stand mit `git pull`, baut die App mit dem Konto, das in Xcode eingetragen ist, und spielt sie übers Netz aufs gekoppelte Apple TV. Xcode muss dafür nicht geöffnet sein.

Voraussetzung: Du hast die App einmal wie oben beschrieben mit Xcode aufgespielt, das Apple TV ist also gekoppelt und das Konto eingetragen.

- **Einmal von Hand:** im Terminal `tvos/tools/aufspielen.sh`
- **Jeden Tag automatisch:** `tvos/tools/aufspielen.sh --einrichten` (13:00 Uhr) oder mit eigener Uhrzeit, zum Beispiel `tvos/tools/aufspielen.sh --einrichten 18:30`. Schläft der Mac zu der Zeit, läuft es beim Aufwachen. Ist der Mac ausgeschaltet, fällt der Tag aus, das macht bei 7 Tagen Laufzeit nichts.
- **Wieder abschalten:** `tvos/tools/aufspielen.sh --entfernen`

Erfolg oder Fehler meldet der Mac in der Mitteilungszentrale, das Protokoll liegt in `~/Library/Logs/xplorio-aufspielen.log`. Team und Bundle ID nimmt das Skript aus dem Projekt oder aus deinem Entwicklerzertifikat; mit `XPLORIO_TEAM`, `XPLORIO_BUNDLE` und `XPLORIO_ATV` (Name des Apple TV) kannst du sie selbst vorgeben. Meldet es irgendwann, dass das Bauen nicht geht, ist meist die Anmeldung in Xcode abgelaufen: Xcode › Settings › Accounts öffnen und neu anmelden.

**Danach wieder schlafen legen:** Das Aufspielen weckt das Apple TV. Ist [pyatv](https://pyatv.dev) installiert, legt das Skript es danach wieder in den Ruhezustand, aber nur, wenn es vorher schlief. Einmalig einrichten:

1. `pip3 install --user pyatv` (ggf. `~/Library/Python/3.*/bin` in den `PATH` aufnehmen, damit `atvremote` gefunden wird)
2. `atvremote -n Wohnzimmer --protocol companion pair` und den Code vom Fernseher eingeben (Name des Apple TV anpassen)

Ohne pyatv bleibt alles wie bisher, das Apple TV schläft dann nach seinem eigenen Ruhezustands-Timer wieder ein. Mit `XPLORIO_SLEEP=0` lässt das Skript es wach.

Alternativ kann [atvloadly](https://github.com/bitxeno/atvloadly) auf einem Rechner, der immer läuft, das Erneuern übernehmen. Dafür legt GitHub bei jeder Änderung an `tvos/` die unsignierte `XplorioArt.ipa` als Release `tvos-<Nummer>` ab.

**Ohne Apple TV ausprobieren:** in Xcode als Ziel einen Simulator „Apple TV 4K“ wählen. Der Simulator erreicht Xplorio genauso übers Netz. Die Fernbedienung bedienst du dort mit den Pfeiltasten, die Eingabetaste öffnet die Einstellungen.

## Wie die Kunstwelten in die App kommen

Die App enthält keine eigenen Kopien der Kunstwelten. `tools/artkit.js` liest die Shader aus `web/js/art.js` und übersetzt sie über glslang und SPIRV-Cross nach Metal. Dazu packt es `web/js/artcore.js` unverändert mit ein, das die App in JavaScriptCore ausführt (Palette, Charakter, Wahl der Kunstwelt, Mixe, Lyrics). Das Ergebnis liegt in `XplorioArt/ArtKit.json`.

Nach jeder Änderung an Xplorio Art:

```sh
brew install glslang spirv-cross   # einmal
node tvos/tools/artkit.js
```

Danach in Xcode neu bauen. Das Skript bricht mit einer klaren Meldung ab, wenn eine Kunstwelt einen neuen Uniform-Wert braucht. Den muss man dann im Block in `artkit.js` und in `Uniforms` in `Renderer.swift` ergänzen. Was eine Welt jenseits des Shaders braucht, steckt in `Engine.swift`, zum Beispiel die Tropfen von „Tinte im Wasser“ oder der Spektrumsverlauf der Klangtopografie. Eine neue Welt mit eigenem Ablauf braucht dort ebenfalls eine Ergänzung.

## Dateien

| Datei | Inhalt |
| --- | --- |
| `XplorioArt/App.swift` | App, Einstellungen, Bedienung, Einblendungen (Titel, Lyrics, Kunstwelt, Messwerte) |
| `XplorioArt/Engine.swift` | Ablauf wie in `art.js`: Zustand, Titelwechsel, Spektrum, Überblendungen, Schritte der einzelnen Welten |
| `XplorioArt/Renderer.swift` | Metal: Programme übersetzen, Cover- und Spektrumstexturen, Auflösung an die Bildrate anpassen |
| `XplorioArt/Core.swift` | `artcore.js` in JavaScriptCore, `ArtKit.json` laden |
| `XplorioArt/Net.swift` | Anfragen an den Tag-Service, Server-Sent Events |
| `XplorioArt/ArtKit.json` | Erzeugt von `tools/artkit.js`, nicht von Hand ändern |
| `tools/artkit.js` | Übersetzer WebGL → Metal |
| `worlds/*.glsl` | Die 3D-Landschaften nur für das Apple TV (GLSL wie in `art.js`, `artkit.js` übersetzt sie mit: ein Durchgang für die Ebenen, einer für das Bild) |
