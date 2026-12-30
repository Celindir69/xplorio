# Xplorio

**Explorer for MPD**: (re)discover your own music collection. On the Mac, on Windows and on Volumio.

[Deutsche Fassung](README.md) · [What is Xplorio?](docs/xplorio_en.md)

Xplorio is a custom web interface for the music player MPD, running directly in the browser without a build step.

**Origin:** Xplorio was first developed as a plugin for Volumio, built for a Musical Fidelity MX-Stream (Volumio 2,
Raspberry Pi CM3). It has since grown into a standalone frontend for MPD that runs without Volumio on the Mac, on Windows and on Linux:
- **Xplorio4Mac:** a Mac program of its own with a settings page, installed by a script ([As a Mac program](docs/setup.md#as-a-mac-program)).
- **Xplorio4Win:** for Windows 10 and 11 ([On Windows](docs/setup.md#on-windows)).
- **Volumio plugin:** still available, tested on Volumio 2 and 4 (for differences, see [Setup](docs/setup.md#volumio-2));
  it probably runs on Volumio 3 as well, but this has not been tested.
- **Xplorio4Linux:** for Linux without Volumio (Raspberry Pi and Alpine without systemd too), one install script via `wget`
  ([On Linux](docs/setup.md#on-linux)).

In addition to the files that run on the player, the repository only contains tests (`tests/`) and the setup documentation.

<p align="center">
  <img src="docs/bilder/en/display-ipad.jpg" width="820" alt="display-layout on iPad: cover, albuminfo and synced Lyrics">
</p>

All images in this file show a fictional example library in German language setting (artists, cover art, and texts are made up). They do not always show the latest state of development, so some features have been moved or added since the screenshots were taken.

Developed using AI (Claude code https://claude.ai)

Note: Some features were designed to suite my individual setup (Rotel Amp, iPad, iPhone) and may or may not work in different settings. 

## Features

### Playback, Lyrics, and Information

Large cover art, track and album information, badges for audio quality (Hi-Res, sample rate, bit depth, format; for MP3, AAC, Ogg and Opus the bitrate from the file, “VBR” when variable), progress,
volume, and the usual controls. The background color and accent are derived from the cover art (only for covers served by the player itself; streaming services keep the default color, since the browser may not read their covers). Lyrics are synchronized
(lrclib.net); if the lyrics do not perfectly match the recording, "−" and "+" shift them in 0.5-second increments, and the
offset then applies to that track on all devices. The information page shows the album, artist, contributors, and which
releases by that artist are available in the collection. Tapping a linked contributor (person, studio, label) expands
its own information right below. If Volumio does not provide album or artist information
(Volumio 4 only provides it with a subscription), the app retrieves it from Last.fm or Wikipedia. If one of them has a text about the current track (usually for
singles), an extra "Track" tab appears.

<p>
  <img src="docs/bilder/en/wiedergabe.jpg" width="200" alt="Playback">
  <img src="docs/bilder/en/lyrics.jpg" width="200" alt="synced lyrics">
  <img src="docs/bilder/en/info.jpg" width="200" alt="Album infos">
  <img src="docs/bilder/en/warteschlange.jpg" width="200" alt="Playing queue">
</p>


### Display Layout for iPad, Desktop, and TV

On large screens, cover art, information, and controls are displayed on the left, with lyrics on the right; the information
automatically cycles through the available pages. Switch using the control at the top right or with `?layout=stage`.
At the bottom right you choose lyrics or track list and add the VU meter (two backlit needle meters, or a spectrum with 32 frequency bands; the plugin adds the fifo
output to MPD, see [VU meter](docs/setup.md#vu-meter)). In the classic layout and on the phone, a tap on the cover shows the meters.

<p>
  <img src="docs/bilder/en/display-desktop.jpg" width="49%" alt="Display-Layout on Desktop">
</p>

### Sound: quality, channels and signal path
Below the title you see what is playing: channels (2.0, 5.1, 7.1 …), sample rate, bit depth and format, plus the
LOSSLESS or HI-RES badge. A second badge checks the **signal path** from the file to the output: **BIT-PERFECT** when no
step changes the music, **ALTERED** when something converts it (sample rate, bit depth, channels mixed down,
ReplayGain, software volume below 100 %), and **SIGNAL PATH** when a step cannot be checked (such as the macOS or
Windows system output, which may mix). Tapping it shows every step with the reason ([Signal path](docs/setup.md#signal-path)).

### Listening on the phone
With a stream output in MPD (on Volumio 4 the "MPD HTTP & Icecast output" plugin), the headphones button at the top
right switches playback from the system to the device Xplorio is open on, and back. Setup:
[docs/setup.md](docs/setup.md#playback-on-the-phone-stream-output).

### Search & Discover

Search finds artists, albums, tracks, and genres (per genre the styles from the audio analysis and all albums) in the local library and on the streaming services configured in Volumio
(TIDAL, Qobuz, HIGHRESAUDIO, Spotify (not tested yet)), each in separate sections with checkboxes for showing or hiding them. As long as
nothing has been entered, the selected tab shows rows to discover: random discoveries, hidden gems (rarely played music that matches your ratings), in the Artists tab "Better together" (mixes of two or three artists that sound good together), played a year ago, not heard in a
while, never heard, and once played a lot. Below them, buttons lead on by mood, energy, style and decade. Next to "Play all" and on every Discover row, a dice starts a random mix of 25 tracks. On every artist page, the "Discover" tab leads to similar artists (with a random mix of them and the artist), the artist's moods, styles and decades; on every album page to similar albums, mood, style, year and more albums by the artist. The "Background" tab there shows the artist or album text and the credits. Tapping the current title shows similar tracks by mood, energy and tempo. Every album title shows its release year; tapping it opens that year's albums with suggestions from the decade.
Ratings: a heart for artists, one to five stars for albums, thumbs up or down for tracks (thumbs up is the Volumio favourite). For web radio, the app retrieves cover art for the currently playing
track and displays station logos in the station list.
If you keep your records in a Discogs collection, add them under Menu › "My records" (your own Discogs name, any folders with your
own labels such as "LP" or "12″"): they show up in search as the "Vinyl" source, as an "On vinyl" hint on album and artist pages and
in the album birthdays. Playing uses the version in your library or at a streaming service ([setup](docs/setup.md#record-collection-from-discogs)).

<p>
  <img src="docs/bilder/en/entdecken.jpg" width="200" alt="discover in search">
  <img src="docs/bilder/en/album.jpg" width="200" alt="album page with stars and thumbs">
  <img src="docs/bilder/en/album-entdecken.jpg" width="200" alt="album page: discover">
</p>

### Mood Mix

A dedicated first tab next to Playlists and Radio (playlist button). Select one or more moods, narrow down the energy level
from calm to high energy, limit it to genres, and under "Fine-tuning" choose styles, mix length, and discovery level: favorites, balanced, or
hidden gems, based on your listening history. "Create mix" first displays a preview with the reason for each track;
individual tracks can be removed or the mix can be reshuffled. Only "Play mix" replaces the queue.
Instead of choosing, you can also describe the mix, e.g. "calm jazz for the evening" or "80s party, one hour". A word list
on the player (German and English, no AI and no internet) turns it into mood, energy, genre, years, length and discovery
level; whatever it did not understand is shown in the preview. With a Mac with Apple chip or a strong PC you can optionally
add a local language model (Ollama) that also understands free sentences ([guide, German](docs/sprachmodell.md)).

The mix is based on Last.fm tags for each track, which the Tag Service collects while nothing is playing; the music files
remain unchanged. Optionally, Essentia on a Mac or PC can analyze each track directly (`tools/essentia/`): in that case,
energy and mood are derived from the audio, and a tempo control (BPM) is added.
The analysis also hears instruments, a female or male voice, acoustic or electronic sound and whether music suits
the background; a description can ask for them ("jazz with saxophone", "background music with piano").

<p>
  <img src="docs/bilder/en/mix-auswahl.jpg" width="200" alt="Mood-Mix: Selection">
  <img src="docs/bilder/en/mix-vorschau.jpg" width="200" alt="Mood-Mix: Preview">
</p>

### History, Statistics, and Review

The Tag Service records what is played and can scrobble to Last.fm as well as import the existing Last.fm listening history.
This data is used to provide "Recent", rankings (tracks, albums, artists, genres), statistics by day, time of day,
weekday, and genre, and an annual review with a comparison to the previous year, top genres, and newly discovered artists.
Tapping a month displays the rankings for that month.

<p>
  <img src="docs/bilder/en/begruessung.jpg" width="200" alt="Welcome screen">
  <img src="docs/bilder/en/menue.jpg" width="200" alt="Menu behind the gear">
  <img src="docs/bilder/en/verlauf.jpg" width="200" alt="Recent">
  <img src="docs/bilder/en/statistik.jpg" width="200" alt="Stats">
  <img src="docs/bilder/en/rueckblick.jpg" width="200" alt="Year in review">
</p>

### Tag Editor and “Check library”

Edit tags for individual tracks, entire albums, or all tracks by an artist (including the comment), with text functions such as upper/lowercase
conversion, Undo, and cover art options (choose a file, search online, save embedded cover art as `folder.jpg`, save and remove embedded images), compilations with the artist per track. “Check library” in the menu finds
albums without cover art, missing or inconsistent album artists, artists with multiple or unusual spellings (compared with MusicBrainz/Last.fm), inconsistent
album names and years that are inconsistent or differ from MusicBrainz (each with a suggestion to apply), duplicate albums (with quality and path, to add missing tracks and to move into a hidden folder), albums split across folders (opening the file manager on them), tracks without track numbers, album artist or date under a tag name MPD does not read (to apply), tags with broken umlauts or accents (to repair), placeholders or odd track and date values, incomplete albums, duplicate tracks in an album, DSF files whose tags MPD does not read, cover images that are too small or too large (small ones with a larger cover from the web to apply), folder names that do not fit the album, and suggests one genre per album (Discogs top categories, from
existing genre tags and the audio analysis). The next check does not read unchanged files again; each entry opens the appropriate editor directly and then stays greyed out until the next check. It also shows the
progress of the mood tags.

<p>
  <img src="docs/bilder/en/tag-editor.jpg" width="200" alt="Tag-Editor">
  <img src="docs/bilder/en/check.jpg" width="200" alt="Library-Check">
  <img src="docs/bilder/en/stimmungs-tags.jpg" width="200" alt="Mood-Tags in Library-Check">
</p>

### More

- Welcome screen on opening: album of the day, album birthdays (round ones and anniversaries highlighted), recently
  played and new albums, random mix; birthdays, recently played and new also in Discover.
- Menu behind the gear at the top right: welcome screen, history and stats, check library, trash (put moved albums and tracks back or delete them for good), file manager (copy and move files and folders, new folders, listen to music files directly, with password), playback (crossfade, volume levelling, Rotel remote), system (warnings for drive errors, full memory or drives, also as a notice; CPU load, temperature, memory, drives, services with restart, restart or shut down the player, logs), update library, and the original Volumio
  interface (home page, browse, queue, plugins, system = Volumio's /dev page) and a help page on how to use the app; at the bottom the logo, the installed version and the license.
- Edit smart playlists: with the [Smart Playlists](https://github.com/Celindir69/smart-playlist-plugin) plugin (1.1 or later), its playlists get their own symbol and a pen in the "Playlists" tab. The editor picks artists from the library, offers filters for years, genre, album, recently added and order, shows the rule for direct editing, and tells in advance how many tracks match (see [Setup](docs/setup.md#smart-playlists)).
- While the library is being read in or the album list rebuilt, a small symbol turns at the top left (right of the Rotel power button), also while a panel is open; tapping it says what is going on (the player often responds more slowly then).
- Light and dark, following the device setting or set explicitly.
- German, English, French, Spanish and Italian, following the Volumio language setting or set explicitly; further languages as a file in `web/lang/`
  (see [Setup](docs/setup.md#language)).
- Optional: control a network-connected Rotel amplifier (power, volume, input, tone, balance, speakers A/B as a remote control) via `rotel/rotel-bridge.js` (RA-1572, RA-1592, RC-1592, RSP-1582); other amplifiers via the Volumio plugin SerialAmpControl, Xplorio then controls volume and power through it; an input other than the player is shown with an icon in the player view.
- TIDAL Watchdog: reconnects TIDAL or restarts Volumio if the TIDAL plugin becomes unresponsive.
  (On my MX-Stream this happens due to a session timeout after about 4 hours without TIDAL use.)
- All settings on the plugin's settings page in Volumio, no ssh needed.

## Structure

| File / Folder | Contents | Location on the Player |
|---|---|---|
| `plugin/` | the Volumio plugin: starts web server, Tag Service and Rotel bridge as systemd services, settings page | `/data/plugins/user_interface/xplorio/` |
| `xplorio.html` + `web/` | Interface for phone, iPad, and desktop (playback, queue, local and streaming-service search, lyrics, information, Tag Editor, Mood Mix, history, display layout for large screens) | in the plugin under `app/` |
| `server/xplorio-server.js` | own web server (port 4040): serves the interface and passes everything else through to Volumio, so nothing has to live under `/volumio` | in the plugin under `app/` |
| `tags/` | Tag Service (port 8766): Tag Editor, Check library, history, mood tags, cover art; accepts commands only from the interface; Python 2.7 or 3 with the bundled mutagen library (GPLv2, see `tags/vendor/mutagen/COPYING`) | in the plugin under `app/` (data: `/data/xplorio/data/`) |
| `rotel/rotel-bridge.js` | optional: HTTP service (port 8765) for a network-connected Rotel amplifier (volume, power, input), only for the interface | in the plugin under `app/` |
| `tools/make-plugin.sh`, `tools/xplorio-deploy.sh`, `tools/plugin-install.js` | put the plugin together; install and update it without the plugin store (Volumio 2, test branches) | `xplorio-deploy` in `/usr/local/bin/` |
| `tools/tidal-watchdog.sh`, `tools/tidal-reconnect.js` | optional, not part of the plugin: restarts Volumio or reconnects TIDAL if the TIDAL plugin hangs (only tested on Volumio 2) | `/data/xplorio/tools/` |
| `tools/essentia/` | optional audio analysis on a Mac or Windows PC; results are uploaded to the Tag Service | not on the player |
| `tools/mac/` | Xplorio4Mac: install script (installs MPD, mpc, Node.js with Homebrew or MacPorts), builds Xplorio.app (window, services, audio devices, update), see [As a Mac program](docs/setup.md#as-a-mac-program) | on the Mac |
| `tools/win/` | Xplorio4Win: start script for mpd.exe, tag service and web server, desktop shortcut, see [On Windows](docs/setup.md#on-windows) | on the Windows PC |

Requirements: Volumio 2 (Node 8, Python 2.7, `mpc`) or Volumio 4 (Node and Python 3 are included). Install from Volumio's plugin
store or with `sudo xplorio-deploy`, see [docs/setup.md](docs/setup.md#installing).
Without Volumio: on the Mac MPD, mpc and Node.js from Homebrew or MacPorts (installed by the script `tools/mac/install.sh`); on Windows Node.js, Python 3 and mpd.exe
(MPD 0.23.9 from musicpd.org).

The Rotel amplifier integration and the TIDAL watchdog are optional (see setup). Settings (language, Rotel, services on/off) are on the plugin's settings page; anything not there goes in
`/data/xplorio/config.local.js` (template `web/config.local.js.example`). The Last.fm credentials (for similar artists,
mood tags, information texts, and scrobbling) live in `/data/xplorio/data/keys.json` and are read only by the Tag Service.

## Tests

`node tests/run-all.js` (Node 18 or newer, no dependencies; the Tag Service test additionally requires Python).

License: MIT (see `LICENSE`), except for the bundled library in `tags/vendor/mutagen/` (GPLv2 or later, separate `COPYING`).
Not included but used: Volumio (GPL-3.0) with socket.io (MIT) on the player, Essentia (AGPL-3.0) and its models
(CC BY-NC-SA 4.0, non-commercial only) in the analysis tool on the Mac. Data, covers, lyrics and station logos come from
Last.fm, MusicBrainz, Cover Art Archive, Deezer, iTunes, LRCLIB and radio-browser.info and are subject to their terms.
The menu shows this under "Third-party components and licenses".
