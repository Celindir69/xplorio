# Mood Mix mit lokalem Sprachmodell (Ollama)

Der Mood Mix versteht Beschreibungen wie „ruhiger Jazz für abends“ schon ohne Zusatz, über eine Wortliste auf dem Player.
Mit einem Sprachmodell auf einem Rechner im Heimnetz versteht er auch freie Sätze wie „verregneter Sonntag in Paris“,
„was für einen Abend am Kamin“ oder Beschreibungen in anderen Sprachen.

- Alles bleibt im Heimnetz. Zum Modell gehen nur dein Satz und die Listen der Stimmungen, Genres und Stile deiner
  Sammlung, keine Album- oder Titelliste.
- Ist der Rechner aus, schläft er oder antwortet das Modell nicht innerhalb von 30 Sekunden, nimmt Xplorio die Wortliste.
- In der Vorschau steht, wer den Satz verstanden hat („Verstanden vom Sprachmodell …“ oder warum die Wortliste einsprang).

Geeignet ist ein Mac mit Apple-Chip (M1 oder neuer) oder ein PC mit guter Grafikkarte. Ältere Intel-Macs sind zu langsam.

## Ollama auf einem MacBook Pro mit M2 einrichten

Voraussetzung: macOS Sonoma (14) oder neuer, etwa 3 GB freier Speicher.

1. **Ollama laden.** Auf <https://ollama.com/download> „Download for macOS“ wählen, die Datei `Ollama.dmg` öffnen und
   Ollama in den Ordner „Programme“ ziehen.
2. **Ollama starten.** Ollama aus „Programme“ öffnen. Beim ersten Start fragt Ollama, ob es den Befehl `ollama` einrichten
   darf: zustimmen. Danach sitzt ein kleines Lama-Symbol oben in der Menüleiste.
3. **Modell laden.** Das Programm „Terminal“ öffnen und eingeben:

   ```
   ollama pull qwen2.5:3b
   ```

   Das lädt etwa 2 GB. Kurz ausprobieren mit `ollama run qwen2.5:3b "Hallo"`; mit `/bye` geht es wieder hinaus.
4. **Fürs Heimnetz freigeben.** Läuft Xplorio auf einem anderen Gerät (Volumio, Mac mini), muss Ollama Anfragen aus dem
   Netz annehmen. Ohne diesen Schritt antwortet es nur dem MacBook selbst.
   - Neuere Ollama-Fassungen: Lama-Symbol in der Menüleiste → „Settings…“ → „Expose Ollama to the network“ einschalten.
   - Gibt es diesen Schalter nicht, im Terminal eingeben und Ollama danach über das Lama-Symbol beenden und neu öffnen:

     ```
     launchctl setenv OLLAMA_HOST "0.0.0.0:11434"
     ```

     Dieser Befehl gilt nur bis zum nächsten Neustart des MacBooks und muss danach wiederholt werden.
   - Fragt macOS, ob Ollama eingehende Verbindungen annehmen darf: „Erlauben“.
5. **Namen des MacBooks nachsehen.** Systemeinstellungen → Allgemein → Teilen → unten „Lokaler Hostname“, z. B.
   `MacBook-Pro.local`.
6. **In Xplorio eintragen.**
   - Volumio: Plugins → Xplorio → Einstellungen, Abschnitt „Funktionen“: „Mood Mix: Rechner mit Sprachmodell“
     = `MacBook-Pro.local`, „Mood Mix: Sprachmodell“ leer lassen (dann `qwen2.5:3b`). Speichern.
   - Xplorio auf dem Mac: Einstellungen → Oberfläche → „Mood Mix: Sprachmodell“. Läuft Ollama auf demselben Mac, als
     Rechner `localhost` eintragen, Schritt 4 ist dann nicht nötig.
7. **Testen.** Im Mood Mix „verregneter Sonntag in Paris“ eingeben und „Los“ tippen. Die erste Anfrage dauert etwas
   länger, weil Ollama das Modell erst lädt; danach bleibt es 30 Minuten im Speicher. In der Vorschau steht dann
   „Verstanden vom Sprachmodell qwen2.5:3b“.

## Wenn es nicht klappt

- „Sprachmodell nicht erreichbar“: Läuft Ollama (Lama-Symbol in der Menüleiste)? Ist das MacBook wach und im selben
  Netz? Ist Schritt 4 erledigt? Prüfen lässt sich das von einem anderen Rechner mit
  `curl http://MacBook-Pro.local:11434/api/tags`: Kommt eine Liste mit `qwen2.5:3b`, ist alles bereit.
- „Modell … fehlt in Ollama“: Schritt 3 wiederholen oder den Namen in Xplorio so schreiben, wie ihn `ollama list` zeigt.
- „Sprachmodell zu langsam“: Ein kleineres Modell nehmen, z. B. `qwen2.5:1.5b` (in Ollama laden und in Xplorio eintragen).

## Andere Modelle

Jedes Ollama-Modell mit JSON-Ausgabe geht. Gute Kandidaten: `qwen2.5:3b` (Standard, schnell, kann gut Deutsch),
`llama3.2:3b`, `gemma3:4b` (genauer, etwas langsamer). Auf einem M2 mit 16 GB gehen auch `qwen2.5:7b` oder größere,
die Antwort dauert dann länger.
