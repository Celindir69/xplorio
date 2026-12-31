# Setting Up Xplorio

Xplorio was first developed as a plugin for Volumio and has since become a standalone frontend for MPD. There are four
ways to run it:
- **Mac:** as a program of its own, Xplorio4Mac, set up by an install script ([As a Mac program](#as-a-mac-program)).
- **Windows 10 and 11:** Xplorio4Win ([On Windows](#on-windows)).
- **Linux:** Xplorio4Linux, an install script ([On Linux](#on-linux)).
- **Volumio:** as a plugin, described below.

Linux without Volumio can also be set up by hand ([Without Volumio: MPD only](#without-volumio-mpd-only)). Most sections
below apply to all of them; what only applies with or without Volumio is noted there.

As a plugin, Xplorio puts nothing under `/volumio`, so Volumio's check before a system update stays intact.
The plugin serves the interface from its own web server on port 4040. The web server, Tag Service and Rotel bridge run as
systemd services of their own (`xplorio-web`, `xplorio-tags`, `xplorio-rotel`), as Volumio asks of plugins: `install.sh`
sets them up, the plugin starts them when it is switched on and stops them when it is switched off. What differs on
Volumio 2 is under [Volumio 2](#volumio-2).

## Installing

Notice: Not yet available in the Store - stay tuned.

From Volumio's plugin store: Plugins > Search plugins > Xplorio > Install, then switch it on under Installed plugins.
Xplorio then runs at `http://<player>:4040/`; the "Open Xplorio" button on the settings page leads there.

**Without the plugin store** (Volumio 2, or to try a branch) with `xplorio-deploy` over ssh:

```bash
curl -fsSL https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/xplorio-deploy.sh | sudo tee /usr/local/bin/xplorio-deploy >/dev/null
sudo chmod +x /usr/local/bin/xplorio-deploy
sudo xplorio-deploy                  # install or update main; with a branch: sudo xplorio-deploy <branch>
```

| Command | Effect |
|---|---|
| `sudo xplorio-deploy` | install or update the plugin from `main` |
| `sudo xplorio-deploy <branch>` | another branch, e.g. to test before merging |
| `sudo xplorio-deploy -n <branch>` | only say what would happen |
| `sudo xplorio-deploy --password` | set the password for the "System" page again if it is forgotten |

`xplorio-deploy` puts the plugin together with `tools/make-plugin.sh` (plugin files from `plugin/`, interface and services in
`app/`) and installs it through Volumio's own interface, the same way as Volumio's plugin page. `volumio plugin install`
hangs on some Volumio 2 devices (e.g. MX-Stream). The first time, switch the plugin on in Volumio afterwards;
after an update `xplorio-deploy` restarts Volumio so the new version takes effect at once (playback stops briefly). The menu shows
the installed version (branch, commit and date) at the bottom below the logo and name.

Xplorio is served entirely by the player: when it can't be reached (for example away from the home network), the browser shows its error page and the home-screen web app simply stays black. From outside, it only works through a VPN into the home network. After an update the browser loads the new files by itself.

## Settings

Everything needed is on the plugin's settings page (Plugins > Installed plugins > Xplorio); no ssh or console is needed:
- **Basics:** port, Tag Service on/off, language, light/dark; plus a button that opens Xplorio.
- **Features:** history, release days, mood tags, color mood, m4a codec and m4a as lossless, TIDAL, Qobuz, HIGHRESAUDIO and
  Spotify (automatic, always or never) and further names of the player (`ALLOWED_HOSTS`).
- **Rotel amplifier:** Rotel bridge on/off, model, the amplifier's address and, if you like, your own names for the inputs, e.g.
  `aux=Turntable/phono, opt1=TV` (icon after the slash, optional).
- **Last.fm:** [Last.fm credentials](#lastfm-credentials) (API key and shared secret). The plugin writes both to
  `/data/xplorio/data/keys.json`; afterwards the page only shows "Saved", an empty field keeps the stored value, and
  "Delete Last.fm access" removes both.
- **Password:** password for the "System" page (at least 4 characters, leave empty to keep it; once one is set, it can
  only be changed with the current one; forgotten: `sudo xplorio-deploy --password`).

Music folders Volumio may not write to are listed by the page next to the Tag Service; the tag editor fails there.

From these values the plugin writes `app/web/config.local.js`, which the interface and the services read. To set more
(e.g. `ROTEL_PROFILE` for another amplifier), put it in `/data/xplorio/config.local.js`, template
[`web/config.local.js.example`](../web/config.local.js.example): the plugin takes the file before the values of the settings
page, so the page wins. A broken file is left out, and the settings page says so. After a change, switch the plugin off and
on once. The plugin writes the services' settings (port, paths) to `/tmp/xplorio/`. Data, history, password and Last.fm
credentials stay in `/data/xplorio/data/`, also when the plugin is updated or removed. Uninstalling deletes only logs, caches
and runtime files (images, library lists, check result), which the plugin rebuilds when needed. To remove everything, delete
`/data/xplorio` by hand afterwards.

### Light and Dark

The interface follows the device setting (light or dark) and switches along when the device does. To fix it, use the
settings page; for a quick test, add `?theme=light` to the address.
This also applies to the stage layout for large screens.

### Language

The interface is available in German, English, French, Spanish and Italian. It uses the language set in Volumio's settings, so the artist and
album information from Volumio matches it. On the very first visit the app does not know that language yet; it briefly
shows the device (browser) language and reloads once. If the Volumio language is not available, the device language
applies, otherwise English. To fix the language, use the settings page. For a quick test,
`http://<player>:4040/?lang=en` also works.

Adding a language: copy `web/lang/en.js`, e.g. to `web/lang/nl.js`, adjust code, name and locale in the last line
(`langRegister('nl', 'Nederlands', {…}, 'nl-NL')`) and translate the texts; `{name}` are placeholders and stay as they are,
`{one: …, other: …}` are singular and plural. Then add it to `LANGUAGES` in `web/config.js`. Because an update replaces
the plugin folder, a new language belongs in the repository (pull request), not only on the player.
Texts missing from the file are shown in English.
Dates, numbers, month and weekday names come from the browser in the selected language.

Not translated: texts that Volumio itself delivers (e.g. menu names when browsing) and error messages from the tag
service; these stay German.

### Output device notices

If Volumio cannot open the output device (e.g. amplifier or DAC switched off), the app briefly shows "Audio output not
reachable" or "Audio output is busy"; the progress bar then stays at the start. When Volumio reports a disconnected
device, "Audio output disconnected" appears instead of Volumio's confirmation window; "Audio output connected" only
appears when Volumio reports the device coming back (USB DAC). Volumio's messages are recognised in German, English, French, Spanish and Italian.

## Tag Service (for the Tag Editor)

The Tag Service (`xplorio-tags`, port 8766) writes tags and covers, checks the library, keeps the history and provides
Discover, Mix and the "System" page. It runs as user `volumio`, like Volumio itself, so it only writes to music folders
`volumio` may write to; the settings page lists the others. Switch it on and off on the settings page.
Log: `journalctl -u xplorio-tags -e`.

**Music copied over the network share:** Volumio's share ("Internal Storage", from a Mac or PC) stores new
files as the guest user (`nobody:nogroup`). `volumio` may then not change them, and the Tag Editor reports missing write
permission. After copying, once over ssh:
```bash
sudo chown -R volumio:volumio /mnt/INTERNAL
```
The settings page only checks the music folders themselves, not every file in them. For a NAS, connect the share with
write access.

The service starts with `--max-old-space-size=384`, i.e. with more memory than Node's default (about 256 MB on 32-bit ARM).
Large collections with audio analysis need this, otherwise it aborts with `JavaScript heap out of memory`.

**Access protection:** The Tag Service and the Rotel bridge only accept commands from the interface on the same device.
Another website open in the browser can neither write tags, switch the amplifier, nor read the history.
The services only answer when the player is addressed by its IP address, a name without a dot (`volumio`),
or a name ending in `.local`, `.lan`, `.home`, `.internal`, `.home.arpa`, or `.fritz.box`.
Add other names on the settings page under "Features".
Your own scripts that write without a browser (for example with `curl`) send the header `X-Xplorio: 1`;
`curl -s localhost:8766/health` and other queries work as before.

**Data folder:** Everything the service creates (history, Last.fm session, check result, covers, analysis …) lives in `/data/xplorio/data/`. That folder is readable only by `volumio` and is neither inside the plugin folder nor inside `/data/INTERNAL`, which Volumio may share on the network. Before reinstalling Volumio, backing up `/data/xplorio` is enough.

### Last.fm credentials

Enter the API key and "Shared secret" from https://www.last.fm/api/accounts on the settings page under "Last.fm". The plugin stores them in `/data/xplorio/data/keys.json`; only the Tag Service reads them, and the app queries Last.fm through the service.

The key is enough for similar artists, information texts, cover search, and mood tags; the secret is only needed for scrobbling.

**Without Last.fm:** Since 1 December 2026 a Last.fm API key only works with a Last.fm Pro subscription, so the credentials are optional. Without a key, or when Last.fm refuses it (tried again after 6 hours), Xplorio uses free sources:

- similar artists (info page, "More", AutoDJ, mixes of the day): Deezer, otherwise ListenBrainz,
- artist, album and track texts: Wikipedia,
- mood tags: MusicBrainz (tags and genres of the recording, otherwise of the artist),
- cover search: iTunes and Cover Art Archive,
- scrobbling: [ListenBrainz](#listenbrainz).

All MusicBrainz requests (release dates, spellings, mood tags, similar artists) go through one shared queue with at most one request per second. When MusicBrainz reports "overloaded" (503), the queue pauses (5 s, then longer) and tries the same request again; the library check shows under "Year" how far the lookup has got.

`tags.py` runs with Python 2.7 and 3 and includes mutagen itself; if there is no `python` command, the service uses `python3`.

Notes: Only files under `/mnt/INTERNAL`, `/mnt/USB`, and `/mnt/NAS` are allowed. Previous values for "Undo" are stored in `/data/xplorio/data/changes.jsonl`. If the music files are mirrored from another computer, the next synchronization will overwrite the changes made on the player. After changes MPD re-reads the affected folders, collected 15 seconds after the last change and never while MPD is still updating; with more than three folders, one scan of their common parent folder. While “Check library” is open, changes are only collected and read in once when it is closed (at the latest 10 minutes after the last change). This only works if MPD does not watch the files itself: with `auto_update "yes"` in `/etc/mpd.conf`, MPD scans every changed file immediately, and Volumio then rebuilds its album list each time (about a minute of load per album, up to a hang when editing many albums in a row). Recommendation: `auto_update "no"` (also in the template under `/volumio/app/plugins/music_service/mpd/`, if present) and `sudo systemctl restart mpd`; read in new music as usual with "Update library" (in the Volumio menu "Update", not "Rescan", or with the button at the top of “Check library”, which also covers changes still being collected, or with "Update library" in the gear menu). The service is accessible on the local network without authentication.

### Search for Cover Art Online

In the Album Editor, "Search online" searches iTunes, Last.fm (using the Last.fm key from `keys.json`), and the Cover Art Archive (MusicBrainz) for the album artist (otherwise the artist) and album currently entered in the fields. You can temporarily change the fields for searching without saving them. Without a suitable cover, "Create cover" draws a replacement image: a calm random colour, the album title large and the artist below (1000 × 1000, from the same fields). Each tap gives a new colour; it is saved like a chosen image, with "as folder.jpg" already ticked. It needs no internet and nothing extra on the player.

Suggestions appear side by side; tapping one applies the image just like a manually selected image (embed and/or `folder.jpg`, with Undo support).

**New covers in the player:** players show an image file in the folder before the embedded cover (Volumio: `coverart.jpg`, `albumart.jpg`, `cover.jpg`, `folder.jpg`, …, then any JPG/PNG; MPD alone on Mac, Windows and Linux: only `cover.png`, `cover.jpg`, `cover.jxl`, `cover.webp`; a `folder.jpg` does not hide the embedded cover there). The "Image in folder" field shows the folder's image. When a new cover is chosen and the folder has a file that hides the embedded cover, "as image in the folder" is ticked and the new cover replaces exactly that file (`cover.jpg` stays `cover.jpg`, otherwise `folder.jpg`; other images such as `back.jpg` are left alone). On Volumio it is also ticked when Volumio's own setting for embedded covers is off, because Volumio then reads only image files. After every cover change (embed, folder image, remove images, Undo) the tag service deletes Volumio's stored copies of that folder's cover (`/data/albumart/folder/…` and `/data/albumart/metadata/…`) and notes the time in `cover-stamps.json`; the interface adds it to the cover address, so browsers load the new image instead of their old copy. Other open devices pick it up within 5 minutes or when they come back to the foreground.

The Tag Service performs the queries; the player therefore needs internet access.

### Remove Embedded Images

"Remove images" in the cover area of the album editor takes all embedded images out of the files shown. Before that, each image is saved as a file in the folder: the cover as `folder.jpg` (if one with other content exists, as `cover.jpg`), plus `back.jpg`, `booklet.jpg`, `cd.jpg` or `image.jpg`. An image that is already in the folder exactly like this is not saved again; an existing file is never overwritten (then with " (2)"). Undo puts the images back and deletes the files saved along the way. Important for **DSF**: Volumio 2's MPD (0.20) reads no tags at all from a DSF file whose tag block is larger than 1 MB. A large embedded cover is enough for that; such albums then show up without artist, album and genre. After removing the images, MPD reads the tags on the next scan.

### Compilations
When the album editor shows several tracks, there is a **"Compilation"** checkbox below the common fields. It is ticked when a track already has the compilation tag (m4a `cpil`, MP3/DSF `TCMP`, FLAC `COMPILATION`) or the tracks have different artists. Ticked, the track list shows **No. · Title · Artist** per track, with its own Aa menu for the artist column; the common "Artist" field goes away. Ticking it with an empty "Album artist" fills in "Various Artists". Saving writes the compilation tag into all tracks as the checkbox shows (with Undo). MPD 0.20 ignores the tag; other players such as the Music app or Roon use it.

### Recognise album
When the album editor shows several tracks from one folder (up to 99), **"Recognise album (MusicBrainz)"** looks the album up from the track count and lengths alone, like Mp3tag with the CD identifier: the lengths give the table of contents of a CD and from it the MusicBrainz disc ID. If it matches exactly, it is this CD (probability 95 % or more). Otherwise MusicBrainz names CDs with similar lengths, and Xplorio also searches for album and artist from the folder name (`Artist - Year - Album`, `Artist/Album`, `CD2` as the second disc) and compares the titles with the file names; that gives the order and the probability shown (at most 90 %). The order of the files: by track number when all differ, otherwise by file name. "Use" fills in album, album artist, year, disc number, titles, track numbers and artists (compilations with "Various Artists" and an artist per track); nothing is written until "Save", with Undo as always. The album has to be complete and the files as long as on the CD; vinyl or streaming versions match less often. MusicBrainz is asked at most once per second.

If that finds nothing (very new albums or deluxe editions, for example), **"Search yourself"** below it takes artist and album (filled in from the tags or the folder name) and the service: MusicBrainz, Discogs, Apple Music or Deezer. The results show year, country, medium (CD, vinyl, file), track count and additions such as "Deluxe Edition"; ✓ means the track count fits the files. Tapping a result shows the preview: each file with its length next to the track it gets (lengths more than 5 s apart in colour). If the album has more tracks than there are files, only the first ones get tags, with a note. "Use and save" fills everything in and saves at once (with Undo). Albums in CD1/CD2 folders can be tagged together this way when both are open in the editor (disc number per file). Discogs needs a personal token from the Discogs account (Settings > Developers > "Generate new token"): on the Mac under Settings > Discogs, on Volumio as `"DISCOGS_TOKEN": "…"` in `/data/xplorio/data/keys.json`.

On the Mac the tag editor shows **"Audio analysis for this album"** as long as tracks with artist and title have no audio analysis yet (mood, tempo, key). The button starts it for the folder of the open tracks only; Settings > Audio analysis shows the progress. Tracks without artist or title are skipped by the analysis and do not count here.

When tracks of the album already have an audio analysis, the tag editor suggests a main genre below the "Genre" field (Discogs top category as in the library check, with the strongest substyles and the share in the analysis; an existing genre tag that fits counts too). "Use" fills it in; it is written on Save.

### Check Library

In the menu (gear at the top right, only available while the Tag Service is running): finds albums without cover art, compilations without a consistent album artist, artists with multiple spellings (suggestion: the most common one, cleaned of double or protected spaces and invisible characters; another one can be chosen instead) or unusual spellings, inconsistent album names (suggestion: the MusicBrainz spelling, else the most common name without a disc addition; “Apply” also sets the missing disc number from “Album (Disc 2)”), years that are inconsistent or differ from MusicBrainz (suggestion: the first release according to MusicBrainz, else the most common year; looked up in the background like the birthdays, so suggestions may still change; “Apply” writes the date into all tracks, with Undo, “Keep” moves the entry folded to the end), tracks without track numbers, tracks without a title, artist or album tag, values under the wrong tag name (album artist or date are in the file, but under a name MPD does not read, such as “ALBUM ARTIST” with a space, a TXXX field, YEAR or ORIGINALDATE; only tracks without a date and albums missing the album artist are read, at most 5,000 files per check, after that from the cache; “Apply” writes the value under the usual name, with Undo), tags with odd values (broken umlauts and accents such as “CafÃ©”, placeholders such as “Unknown Artist” or “Track 01”, track numbers that are not a number, dates that do not start with the year; “Apply” repairs the characters and dates written as DD.MM.YYYY, with Undo, “Keep” hides the album as long as the values stay the same), incomplete albums (gaps in the track numbers, per disc), duplicate tracks in an album, albums of mixed quality (lossless and lossy tracks, such as FLAC and MP3; the worse ones are listed below it with ▶ and “Move” into “Xplorio Trash”, “Keep” hides the album as long as the formats stay the same); the pencil icon opens the appropriate editor.

The check reads the MPD database (`MPD_HOST`, `MPD_PORT`, default `localhost:6600`) and the folders, does not modify any files, and only runs when triggered manually (exception: “Move” for duplicate albums, see below). Result: `/data/xplorio/data/check.json`, retained until the next check. Entries whose pencil was used are recorded there and stay greyed out, also after closing, until the next check.

**Files and folders:** Three categories also read the files themselves. “DSF tags are not read”: DSF files with a tag block over 1 MB (see “Remove Embedded Images”). “Cover too small or too large”: the image in the folder (`folder`, `cover`, `front`, `albumart`, else the first JPG/PNG) has a shorter side below 500 pixels or is larger than 2 MB. For images that are too small, Xplorio searches online for a larger cover for the entries currently on screen (iTunes, Last.fm, Cover Art Archive; one album after another, about every 4 seconds) and shows it as a thumbnail next to the current one, with its size and source. “Apply” saves it into all files of the folder and as `folder.jpg` (an existing one is replaced); “Undo” restores the previous state. Several “Apply” are done in turn, one album after another. When the larger image does not fit into the room for tags, every file has to be rewritten completely; so that the USB drive is not flooded and the player does not hang, the tag service writes file by file, waits until each is on the drive and then gives it a pause (about 5 MB/s at most on average; no pause on the Mac). An album of large FLACs takes one to two minutes that way. The player remembers what it found (`/data/xplorio/data/cover-best.json`, only address and size); if nothing larger was found it searches again after 30 days. “Folder name does not fit the album”: folders such as “Unknown Album” or a folder name that clearly differs from the album tag (a year or the artist at the front and additions in brackets do not count; folders holding several albums such as “Singles” are not reported, disc folders count with the name above them). There, “File manager” opens the folder for renaming. The last two can be hidden with “Keep”.

**Damaged files:** After every check the tag service decodes each music file once from start to end in the background, one after another and with low priority (Mac: `taskpolicy`, Linux/Volumio: `nice` and `ionice`, Windows: “below normal”). FLAC is checked by `flac -t` (every frame with its CRC and the MD5 checksum from STREAMINFO), all other formats by `ffmpeg -v error -i <file> -map 0:a -f null -`; every error the decoder reports counts. The affected tracks are listed per album with the decoder's message. The result is kept per file with its size and modification time in `integrity.json` in the data folder; the next round only decodes new and changed files. A restart interrupts the round, it goes on three minutes after the start. FLAC files without an MD5 in STREAMINFO (all zeros) are only checked frame by frame and counted. Without `flac`, ffmpeg checks FLAC too (no MD5); without ffmpeg, the other formats stay unchecked. The category then shows the command to add it: Mac `brew install flac ffmpeg`, Windows `winget install Xiph.FLAC` and `winget install Gyan.FFmpeg` (then restart Xplorio), Linux and Volumio (over SSH) `sudo apt-get install flac ffmpeg`. By hand the same is `flac -t file.flac` or `ffmpeg -v error -i file -f null -`. With **mp3val** installed (`brew install mp3val`, `sudo apt-get install mp3val`), albums with damaged MP3 files get a wrench next to the pen. It asks “With backup” / “Without backup” / “Cancel” and runs the album's MP3 files through `mp3val -f` (with backup the original stays next to it as `<file>.bak`). mp3val rebuilds the frame structure, which helps with “Header missing”; tags are kept. Each file is decoded again right after, and MPD reads the folder again. What is lost in a broken frame does not come back.

**Faster check:** What the check reads from the files (embedded cover, DSF tag block, image size) is remembered in `/data/xplorio/data/check-files.json`. Next time only files whose modification date in MPD changed are read again, and images with a different size or date. The MPD database itself is still read in full; that is quick. The file may be deleted; the next check then reads everything again.

**Genres:** Two further categories suggest exactly one genre per album from the 15 Discogs top categories (Electronic,
Rock, Jazz, Classical, Pop, Hip Hop, Funk / Soul, Folk, World, & Country, Latin, Reggae, Blues, Stage & Screen,
Non-Music, Children's, Brass & Military).
- *Albums without genre:* suggestion from the audio analysis ([Essentia](#audio-analysis-with-essentia-optional-on-a-mac-or-windows-pc)), averaged over all
  tracks of the album. Without audio analysis there is no suggestion.
- *Merge genres:* a table in `tags/genres.js` maps existing genre tags (e.g. "Trip-Hop", "TripHop", "Klassik", "Hörspiel")
  to a top category, as well as the Discogs sub-styles from the audio analysis. For ambiguous names ("Indie": Rock or Pop)
  the audio analysis decides. Identical changes are shown in one row.
- *Genre contradicts the audio analysis:* albums with a clear genre tag (e.g. "Hard Rock") with at least three analysed
  tracks, where the analysis gives the tag's category at most 20 % and another one at least 60 % (e.g. "Tag: Hard Rock →
  Electronic (80% by audio, Rock 10%)"). One row per album; such albums are not listed under "Merge genres" as well.

In all three genre lists each row has two buttons (under "Genre missing" "Apply" only with a suggestion; "Keep" there means: stays without a genre): "Apply" writes the suggestion into the files right away (then "Undo"; the
scan follows when the check is closed), "Keep" leaves the current tag and no longer suggests the change (`genre-ok.json` in
the data folder; for contradictions per album as long as it keeps this tag, for merging per change, e.g. "Hard Rock →
Rock"). Kept entries are listed folded at the end and can be brought back there with "Suggest again".

Rows covering several albums have a fold-out "▸ n albums" listing all affected albums (album · artist, number of tracks). In the batch editor's preview every change can be folded out the same way: each album has a checkbox there (unticked ones stay unchanged), tapping the album name shows its tracks. Opened from the album editor, the batch editor also offers the field "Track number" with the action "Renumber": all tracks get consecutive numbers 01, 02 … in the order of the album editor (without the total). "Renumber randomly" gives the same numbers 01 up to the number of tracks in a random order, e.g. for a folder of collected single tracks that would otherwise always play alphabetically. Every preview shuffles anew. Besides a tag, "Split by pattern" also takes the **file name** or the **path and file name** (both without extension), e.g. `%TRACK% - %ARTIST% - %TITLE%`. For the path, only as many folders from the end count as the pattern has "/": `%ARTIST%/%ALBUM%/%TRACK% %TITLE%` takes the artist and album folders; folders before them need no %DUMMY%. %TRACK%, %DISC% and %YEAR% only take numbers (track also “3/12” or “B2”, year also “1999-05-01”), so `%TRACK% %TITLE%` splits “01 A Day In the Life” unambiguously although the space also occurs in the title. Patterns that were saved with are remembered on the player (`patterns.json` in the data folder, the last 20); the "Saved" menu next to the pattern field puts one in. Your own patterns can always be typed. Among the text functions (Aa), "_ to space" and "- to space" turn `Tears_For_Fears` or `Tears-For-Fears` back into "Tears For Fears", e.g. after splitting a file name; double spaces are cleaned up as well.

The pencil opens the batch editor with the suggestion; nothing is written until you save, and Undo works as usual. Next to every genre field in the Tag Editor a "Main genre" menu offers the 15 top categories; custom values can still be typed. The
sub-styles ("Trip Hop", "Downtempo") are not written to the files but stay in the Tag Service: `GET /genres?dir=<folder>`
returns the top category and sub-styles of an album (as of the last check), without `dir` all albums.
The model is weaker at recognising classical music, soundtracks and radio plays.

**Duplicate albums:** folders with the same album artist and album name. Case, accents, “The” and punctuation do not
count, nor do additions such as “(Remastered)”, “[Deluxe Edition]”, “- 2009 Remaster”, “[HD]”, “(SACD)” or “[24-96]”; compilations are compared by
album name only. Folders of one album split by disc next to each other (CD1, CD2 or different disc numbers) count as one
version. Each version shows format, resolution, number of tracks, playing time and path; the best one is marked
(lossless before lossy, then more bits, higher sample rate, more tracks; for lossy versions first the higher data rate,
computed from file size and playing time and shown as “MP3 320 kbps”, with AAC slightly ahead at the same rate). ▶ plays a version (replacing the queue) while the list stays open.
Tapping a version opens it in the album editor to look inside first; it can be moved from there too.
“Keep” next to the album name leaves all versions as they are: the group is then listed folded at the end of the
category (“Suggest again” brings it back); if another version is added, it shows up again.

“Move” puts the folders of a version into the folder `Xplorio Trash` on the same drive, keeping the rest of the
path (`/mnt/INTERNAL/mp3/Nena/Nena` becomes `/mnt/INTERNAL/Xplorio Trash/mp3/Nena/Nena`). This is instant even for
large albums, and the folder is visible over the network share. So that MPD does not read it, Xplorio adds it to the
drive's `.mpdignore` file (e.g. `/mnt/INTERNAL/.mpdignore`); the album disappears from the library with the next scan.
Xplorio's own album list (welcome screen, random album, library check) always leaves the folder out. Earlier versions
called it `.duplicates` or `Xplorio Duplicates`; the Tag Service renames it once at the start. If moved albums were already in the library, run
"Update library" in Volumio once ("Update", not "Rescan") and they are gone. If a password for the services is set, the
device must be logged in once under System at the services. The Tag Service needs write access to the music folders for
this, as for the Tag Editor.

**Trash** (menu → Trash, just above "Help"): shows everything in `Xplorio Trash` per drive, with the folder it came from, when and why it was moved (duplicate album, duplicate track, lower quality, from the album editor) and its size; the menu entry shows the count and space. The filter field above the list narrows it down: every word must appear in the name, the old place, the reason or the date; the x clears it. "Put back" returns an album or track to its old place, and MPD reads exactly that folder again. If something with the same name is there by now, nothing is overwritten; an album whose folder is there again gets its files added. Tapping a folder entry shows its single files, each can be put back or deleted on its own. The bin deletes one entry for good, "Empty" the whole trash of a drive, each after asking. Only things inside `Xplorio Trash` are deleted, and the password applies as for moving. The Tag Service records reason and time from this version on (`trash.json` in the data folder); what was in the trash before shows without a reason, one entry per folder, with the path without `Xplorio Trash` as its old place. Under "Duplicate albums", "Open trash" leads straight here. Via ssh it also works by hand, e.g. `sudo rm -rf '/mnt/INTERNAL/Xplorio Trash'`.

**Add missing tracks:** if another version has tracks that do not occur in the best one (same artist and title, compared
as for duplicate tracks; a title cut short such as “The More You Live, The More Yo” counts as the same, an addition such
as “(Remix)” does not), “n tracks missing” appears below the best version with a list to tick: title, format and origin,
lower quality (e.g. MP3 for a FLAC album) is marked. Ticked in advance are only tracks whose track and disc number is free
in the best version; if it is taken, the title there is shown (“No. 3 there: …”), as it is often the same track spelled
otherwise. “Add selected” copies the ticked ones into the folder of the best version, with disc folders into the one with
the same disc number (for a whole missing disc into a new folder such as `CD3`). Album, album artist, year and genre of
the copies come from the best version; title, artist, track and disc number stay. The originals stay where they are, and
existing files are never overwritten. “Undo” deletes the copies again as long as they have not been changed since.
Afterwards the other version can be moved into `Xplorio Trash` as above.

**Move album in the album editor:** when the album editor shows a whole album (pen on the album page, in album lists, in
search or in the library check), “Move album” sits below the tracks. It puts the whole album folder (with disc
subfolders) into `Xplorio Trash` the same way, even if it is no duplicate. Only album folders the Tag Service knows from
the library can be moved.

**Album split across folders:** the same album artist and album name in several folders that are not copies but parts
of one album: each folder holds only tracks of this album (collection folders with other albums do not count), all have
the same format, and no title and no track number is in two folders. Such cases are listed here and no longer under
"Duplicate albums". The folder with the most tracks is the target. "File manager" next to another folder opens the file
manager (services password) with that folder on the left and the target on the right; tick the files there and "Move". The
back arrow leads to the library check again; after the next check the entry is gone. "Keep" leaves folders that are
meant to be apart alone.

**Duplicate tracks in an album:** tracks that occur more than once in an album (with disc subfolders). Certain: copy names
such as `01 Song (1).flac` or `01 Song Kopie.flac` next to `01 Song.flac`, the same track in two formats (`01.flac` and
`01.mp3`), and the same artist and title with the same length (±2 s). Dimmed as a hint: the same title with another
length, and the same disc and track number with another title. Case, punctuation, leading numbers and remaster additions
do not count, other additions such as “(Live)” do; the same title by different artists (compilations) is not reported.
In each group the best file is on top (lossless before lossy, for lossy ones the higher data rate, then without a copy
name, then the older one). ▶ plays a
file, “Move” puts it into `Xplorio Trash` with the rest of its path, “Keep” hides the group for good.

**Artists not in their usual spelling:** in the background the Tag Service looks up each artist and album artist once at
MusicBrainz (at most one request every 1.5 s, slower while the release dates are fetched); if MusicBrainz has nothing
fitting, it asks Last.fm (only with a Last.fm key). Only another spelling of the same name is suggested (case, accents,
umlauts, “The”, punctuation, & / and) or another name of this artist known to MusicBrainz, never a different name.
Combinations such as “A feat. B” or “A vs. B” are first looked up as a whole, without a hit each name on its own, and the
suggestion puts them back together. Each suggestion lists the existing spellings with their number of tracks; “Apply”
writes the usual spelling into artist and album artist of all affected tracks (with undo), “Ignore” keeps the existing
spelling. Names listed here do not appear again under “Artists with several spellings”. Results are kept in
`artistnames.jsonl`; names without a hit are looked up again after 90 days. Turn off with `ARTISTNAMES: false` in
`config.local.js`.

### File Manager

Menu → File manager: two columns with the folders below INTERNAL, USB and NAS, for stepping into the file layout when
needed, e.g. sorting single tracks from different albums into folders of their own. It is protected by the password for
the services (see System → Services); without a password set it does not open, and the Tag Service refuses every request.
A device already logged in under System goes straight in, otherwise the file manager asks for the password once.

- **Select:** tick files and folders; tapping a file ticks it, tapping a folder opens it. Only one column holds a
  selection at a time, the other one is the target. The box at the top left of a column ticks everything in the open
  folder, or nothing. A path too long for the head has its front parts cut to three characters (the full name shows
  on hover).
- **Copy, move:** the buttons at the bottom act on the folder open in the other column. There is always a question before
  anything happens.
- **New folder:** the folder icon with a plus at the top of each column.
- **From the tag editor:** the editor for albums and tracks shows the folder's path at the top (shortened at the front if
  too long), with "File manager" next to it. It opens exactly this folder on the left and its parent on the right, e.g. to
  move tracks one level up. The back arrow reopens the editor; unsaved changes in the editor are lost.
- **Rename:** shows at the bottom when exactly one entry is ticked. A name that already exists in the folder is refused;
  changing only upper and lower case works on USB drives and NAS too. Ratings, NoMix and the history follow.
- **Tags:** the pencil next to an audio file opens the tag editor for it; the file manager stays open behind it and
  rereads both columns when the editor closes. If only audio files are ticked, "Edit tags" at the bottom edits them
  all together.
- **Album and album artist** show in small type under the name of an audio file. They come from MPD's database, so no
  file is opened; files MPD has not read yet have no such line.
- **Images:** JPG, PNG, GIF, WebP and BMP (e.g. `folder.jpg`) show a small preview instead of the icon; tapping it shows
  the image large with its size in pixels, tapping beside it or Esc closes it.
- **Long lists:** if a list does not fit the column, a bar #, 0–9, A–Z appears at the outer edge (left in the left
  column, right in the right one). Tapping jumps to the first entry with that start (accented letters count as their
  base letter, # for other characters); sliding along the bar works too.
- **Trash, empty folders:** the bin puts the selection into `Xplorio Trash` of its drive (put it back from the Trash page).
  "Delete empty folders" shows when only folders are selected. A folder and its subfolders are deleted only if no file
  lies anywhere inside; leftovers of Mac and Windows (`.DS_Store`, `._` files, `Icon`, `.localized`, `Thumbs.db`,
  `ehthumbs.db`, `desktop.ini`, and the folders `.Trashes`, `.Spotlight-V100`, `.fseventsd`, `.TemporaryItems`, `.AppleDouble`
  with their content) do not count and go along; the same applies when the trash tidies up empty folders. `$RECYCLE.BIN` and
  `System Volume Information` are left alone. Any other file, a hidden one such as `.mpdignore` too, prevents it, and the message names it.
- **Mac, one music folder as one drive:** when the place USB or NAS in the Mac settings points straight at a folder
  (e.g. `/Volumes/MX-Media`), it is a single drive: the file manager shows "USB" with the folders inside it, and there is
  only one `Xplorio Trash` there. The same holds for a real folder USB or NAS without links inside. Trash folders of earlier
  versions in the folders below are gathered into it by the Tag Service at start. Track paths (ratings, NoMix, history,
  playlists) stay the same.
- **Hide from library:** for ticked folders or files, "Hide from library" writes the name into the `.mpdignore` file of
  their folder (characters such as `*`, `?`, `[` as `?`); then the library reads that folder again, for an entry directly on
  the drive that is the whole drive. The files stay where they are. Hidden entries show grey with "Hidden from the
  library"; "Show in library" removes the line again (an otherwise empty `.mpdignore` goes). As in MPD a line also applies
  to all subfolders: whatever lies in a hidden folder is hidden too; patterns not written by Xplorio (e.g. `*.wav`) are
  named ("Hidden by …"). An overview "Hidden" with every `.mpdignore` and its lines is under System → Drives, on the Mac
  under Settings → Music folders; each line can be removed there, except the trash's.
- **Mac companion files ("._*"):** on exFAT, FAT and network drives the Mac puts a hidden "._name" next to every file, for
  music with the same ending (e.g. `._01 Title.flac`). At start the Tag Service adds `._*` to the `.mpdignore` of every
  drive; if the library already knows such files, it reads that drive once again. The line is not shown in the "Hidden"
  overview, and the tag editor skips such files anyway.

Rules: nothing is overwritten; if a name already exists in the target, the copy gets "(2)", "(3)" and so on. Moving within
a drive is a rename and done at once. Between drives (e.g. USB → NAS) everything is copied first, each file checked for its
size, and only then does the original go into the trash of its drive; if the connection drops, nothing is missing. Copies
run in the background at low disk priority (`ionice`), one job at a time, with progress and "Cancel" (stops after the
current file). The file manager does not show `Xplorio Trash`, hidden files, or links that lead off the drive.

Afterwards MPD rereads exactly the affected folders. When moving, ratings, NoMix marks, the "keep" marks of the library
check and the history follow to the new place. Volumio playlists and favorites keep the old path, though: moved tracks
are missing there and have to be added again.

### Web Radio: Cover Art and Station Logos

If a web radio station broadcasts "Artist - Title", the Tag Service searches iTunes for the corresponding cover art (falling back to Deezer) and displays it in the app; if no title is available or no match is found, the station logo remains.

The radio list displays the station logos using the address provided by Volumio, otherwise by looking up the station name via radio-browser.info. The Tag Service stores both under `/data/xplorio/data/radio-covers/` and `/data/xplorio/data/stations/`.

### Welcome screen

When the page opens (only with the Tag Service), a card in the middle of the window (with a wide margin in landscape) greets you by time of day: the **album of the day** (random, preferring albums not played for a long time or never; it stays the same all day) with "Play" and the album text (as in the info overlay, scrollable), **Better together** (see below), **Recently played** (albums with at least two tracks played recently), **Around this time X years ago** (albums played around this date a year or more ago, ± 3 days), **New in the collection** (albums whose files were added or changed in the last 180 days, by MPD's modification date) and a random mix. Tapping beside it closes it. It appears on its own at most every 30 minutes and not in the stage layout; "Show on opening" at the bottom turns it off for this device, and the menu entry "Welcome screen" opens it any time. With `?welcome=0` in the address it stays closed on opening (e.g. for a bookmark). After the update the Tag Service re-reads the album list once; until then "New in the collection" is missing.

**Birthdays:** albums whose release day is today, this week (Monday to Sunday) or this month. The welcome screen shows today and this week (otherwise the month); Search & Discover shows all three in the Albums tab, plus "Recently played" and "New in the collection". Round birthdays (10, 20, 30 … years) carry the years as a badge, anniversaries (25, 50, 75 years) also a gold frame; they come first. The date comes from a complete Date tag (YYYY-MM-DD, matching the album's year); without one, the Tag Service looks it up once at MusicBrainz (first release of the release group, one request every 1.5 seconds, compilations excluded) and keeps it in `/data/xplorio/data/releasedates.jsonl`; albums not found are tried again after 90 days. For a large collection the first pass takes a few hours; while there is hardly any data and no birthday has been found yet, Discover shows the progress. To disable it: settings page under "Features" (release days).

### System

In the menu under "System": the current CPU load (refreshed every 2 seconds, with the last 3 minutes and per core), a history of the last 24 hours (load, temperature or memory, averaged per minute), temperature, memory, the usage of each drive (the internal drive with its name, e.g. "Internal · SC64G", USB and each connection under `/mnt/NAS/` separately; an unreachable connection is shown as "not reachable"), Volumio version, kernel, uptime and the file currently playing. The Tag Service reads the values from `/proc`, `/sys` and `df`; it samples every 10 seconds, and every 2 seconds only while the page is open (one small file, no noticeable load) and saves the history every 10 minutes to `/data/xplorio/data/sysinfo.json`.

#### Warnings
At the very top of the page is the "Warnings" card, as soon as there is something to report. The Tag Service checks once a minute for:
- **Drive errors** from the kernel log (`dmesg`, else `journalctl -k`): read and write errors, no response from the drive
  (e.g. `uas_eh_abort_handler`, `Unit Not Ready`, `I/O error`), file system errors, USB connections reset several times (from
  the third time; once is normal) and under-voltage on the player. Grouped per drive, with the last line from the log.
- **Drive gone:** a USB drive that was mounted is missing. Unplugged on purpose: "Read", and it is forgotten.
- **Memory** over 80 % used for 5 minutes (over below 75 %).
- **Drive space:** USB and network drives from 90 %, the internal drive already from 80 % or under 500 MB free (it holds the
  MPD database, Volumio's settings, Xplorio's data and "Internal music"); checked every 10 minutes.

The app shows new warnings once as a red notice at the top (a tap opens "System"), and the gear gets a red dot until they
are confirmed with "Read" or "All read". Read warnings move below under "Read", small and grey, without the hint text. Past events stay in the list for 24 hours, also across a restart of the player
(`/data/xplorio/data/syswarn.json`; on Volumio the journal lives in RAM). If the service cannot read the kernel log, the card
says so; the fix is the same as for the logs (group `systemd-journal`, see below). With `SYSWARN=0` in the Tag Service's
environment the check is off.

#### Services
Below that, the "Services" card: Volumio, MPD, Xplorio web server, Tag Service and amplifier control (Rotel or Marantz) with their state (running
for …, stopped, error) and a "Restart" button. The page asks before restarting. Services that are not running on the player
are not listed. The Tag Service restarts the services with `sudo systemctl`, which Volumio allows the user `volumio`; the
plugin adds no sudo rule of its own. If the player does not allow it, the card shows the state and a hint.

Below the services are "Restart" and "Shut down" for the whole player, each with a confirmation. If a password is set (see
below), they ask for it too; otherwise not, since Volumio itself offers both without a password. They use `/sbin/reboot`
and `/sbin/poweroff` like Volumio.

The service buttons are also protected by a password and stay locked until one is set on the plugin's settings page. Only
a hash (PBKDF2 with salt) is stored, in `/data/xplorio/data/admin.json`; a new password signs out all devices. On the first tap on a button the page asks for the password; the device (the browser) then stays signed in for
30 days. After 5 wrong attempts the service waits, twice as long after each further one (at most 15 minutes). The
connection is unencrypted (http): the password keeps guests out but does not protect against eavesdropping on your own
network, so don't use one you use elsewhere. Note: Volumio itself can be restarted and shut down on the home network
without a password.

#### Logs
Below the services, the "Logs" card: the last 50, 100 or 300 lines from Volumio, MPD and the Tag Service (from the journal, like
`journalctl -u volumio`), plus the logs of the AutoDJ (`/data/volumio_autodj_data/autodj.debug.log`) and Smart Playlists
(`/data/smart_playlists_data/smart_playlists.debug.log`) plugins once they exist. If the Tag Service ever crashes, the error and time also appear under "Tag Service crashes" (`/data/xplorio/data/crash.log`, only the last 32 KB); the journal is empty after the player restarts, this file is not. The card first shows only the sources; a tap loads that log, a second tap collapses it. The search field above it shows only lines containing the text you type (e.g. `error`, case-insensitive), also while "Live" is on. "Live" fetches new lines every 3 seconds
(like `-f`) while the page is open. If a password is set (see above), the logs are protected by it as well, since they
contain paths, track titles and network addresses.

The user `volumio` can only read the journal as a member of the `systemd-journal` group; without it, the card shows a hint
for Volumio, MPD and the Tag Service, and the plugin logs still work. On many players this is already the case:
`id volumio` lists the groups; if it shows `systemd-journal` or `adm`, there is nothing to do. Otherwise, once:

```
sudo usermod -a -G systemd-journal volumio
sudo systemctl restart xplorio-tags
```

The group only allows reading the journal.

### Playback
In the menu under "Playback": **crossfade** on, off or automatic, with a duration of 1 to 60 seconds, and **volume levelling**
(ReplayGain) with Off, Track, Album or Automatic. The Tag Service switches both directly in MPD, without a restart;
ReplayGain only affects files with ReplayGain tags. **Automatic crossfade** does not fade within an album, but does when moving to another album and in mixes (shuffle too,
what counts is the actual next track). **Automatic ReplayGain** decides again for each track: if the track before or after
it in the queue is from the same album, album gain applies, otherwise (mixes, single tracks, shuffle) track gain. MPD's own
"auto" only looks at the shuffle switch and plays mixes in order with album gain. If Volumio is set to "auto", Xplorio takes
that over as well; if something else (such as AutoDJ) sets a fixed mode, the automatic ends. Volumio's own normalization
(`volume_normalization`, levels even without tags but changes the dynamics) is only shown; change it in Volumio under
Settings → Playback options. If the AutoDJ plugin is installed, the page shows whether its automation for crossfade and
levelling is on: if you set both here, switch it off in the plugin, otherwise AutoDJ changes the values at the next fresh
mix. Whether Volumio resets crossfade and the ReplayGain mode after a restart has not been checked yet.

With ReplayGain on, the player shows the gain MPD applies to the current track next to the file format (e.g. "−6.5 dB");
the tooltip says whether it is the track or the album value. Files without ReplayGain tags show nothing.

**Radio, streaming and files without tags:** Tracks with ReplayGain tags end up at about −18 LUFS, radio and streams are
usually much louder. Under ReplayGain you can therefore pick a value (unchanged, −3, −6, −9 or −12 dB) by which everything
without tags plays quieter while ReplayGain is on; −6 dB usually fits. MPD's option for it is `replaygain_missing_preamp`;
MPD restarts once to apply it, playback stops briefly. In the Mac app Xplorio writes the value to its own `mpd.conf`. With
Volumio the plugin does it (the same choice is also on its settings page): it hands the line to Volumio through the
interface for plugins, like the VU output, and Volumio rebuilds `mpd.conf`; nothing below `/volumio` changes. If
`replaygain_missing_preamp` is already in Volumio's template by hand, that value applies. With MPD alone, set up by hand,
add the line to `mpd.conf` yourself, e.g. `replaygain_missing_preamp "-6"`.

**ReplayGain tags with rsgain (optional):** If the tags are missing, [rsgain](https://github.com/complexlogic/rsgain)
adds them to the files afterwards; the audio itself stays unchanged. Like the audio analysis, it runs on a Mac or PC, not
on the player. If the music is on the player, connect its share with write access.

```bash
brew install rsgain                                        # Mac; Ubuntu/WSL: sudo apt install rsgain
rsgain easy -m MAX /Volumes/<share>/<music folder>        # everything, using all CPU cores
rsgain easy -S -m MAX /Volumes/<share>/<music folder>     # later: only albums without tags (e.g. newly added ones)
```

On Windows, unpack the ZIP file from the [release page](https://github.com/complexlogic/rsgain/releases) and run e.g.
`rsgain.exe easy -m MAX "Z:\Music"`.

- `easy` assumes that every album is in its own folder and calculates the album values from that. If the collection is
  organised differently, write only track values with `-p no_album` and choose "Track" under "Playback".
- rsgain changes the files. If you also use the [audio analysis](#audio-analysis-with-essentia-optional-on-a-mac-or-windows-pc),
  run rsgain first; otherwise `analyse.py` analyses the changed files again on its next run.

### Signal path
Next to the quality badge in the player there is a second one: **Bit-perfect**, **Altered** or **Signal path**. Tapping it
shows every step from the file to the output, with ✓ (unchanged), ✕ (changed) or ? (cannot be checked). The tag service
reads MPD's status, `mpd.conf` and the outputs for this (`GET /signalpath`):
- **File:** format, sample rate, bit depth and channels (with the layout, e.g. 5.1, when not 2 channels).
- **ReplayGain and normalisation:** change the volume, i.e. the samples.
- **Output format:** a fixed `format` converts (sample rate, bit depth) or mixes channels down (e.g. 5.1 to 2.0); only
  padded bit depth (16 → 24 bit) counts as lossless. DSD goes out unchanged as DoP or is converted to PCM.
- **Volume:** software volume is unchanged only at 100 %; hardware or fixed volume (`mixer_type "none"`) is bit-exact.
- **Output:** ALSA straight to `hw:` ✓, via `plughw` or a sound server ?. On the Mac “Exclusive” (`hog_device`) ✓, system
  output or not exclusive ?. On Windows WASAPI with `-Exclusive` ✓, otherwise ? (Windows mixes and converts to the rate
  chosen in its sound settings).
- **Crossfade** mixes at track boundaries and is shown as a note.

Bit-perfect means: Xplorio sees no step that changes the music. What the DAC or amplifier does afterwards it cannot see.

### History and Statistics

In the menu (gear at the top right) under "History and stats": **Recent** (by day), **Most played** (tracks, albums, artists, or genres; 30 days, 12 months, or all time), **Stats** (plays, listening time, history, time of day, weekday, top 8 genres; tapping a genre opens its albums), and **Year in review** (one year: totals compared with the previous year, months, plus expandable top tracks, albums, artists, genres, and newly discovered artists; tapping a monthly bar displays the rankings for that month; genres are taken from the album list below).

Tapping plays the track or opens the album or artist.

**Did you mean …?** If the search finds nothing in your own collection (Volumio only matches exact parts of names there), the Tag Service suggests up to three similar artist or album names, e.g. "Motörhead" for "Motorhead" or "Metallica" for "Metalica". Accents, upper and lower case, a leading "The", "&"/"and" and punctuation do not matter, and small typos are forgiven. Tapping a suggestion searches for it. Track titles are not compared; the streaming services have their own typo-tolerant search.

**Best matches (MyVolumio Premium).** With MyVolumio Premium (Volumio 4), the search shows up to eight tracks from Volumio's SuperSearch at the top: a selection from all sources ranked by relevance, with the source next to the artist. The usual results follow below. The checkboxes for Local and the streaming services apply here too.

**Discover:** As long as nothing has been entered in "Search & Discover", the page shows several swipeable rows of artists, albums, or tracks matching the selected tab: **Random Discoveries** (preferring music not played for a long time or never; ↻ draws again), **Played a Year Ago** (around this date one year ago, otherwise 2, 3, etc. years ago), **Not Heard in a While** (more than six months ago), **Never Heard**, and **Once Played a Lot** (played often, but not in the last six months). Empty rows are hidden. Tap an artist or album to open it, tap a track to play it. All of this is based on the playback history (see above). The dice at the right of each row plays 25 tracks from the whole row (not just the visible tiles), matching the tab: in the Tracks tab the row's tracks, in the Artists tab tracks by the row's artists, in the Albums tab tracks from the row's albums (so "Never Heard" in the Artists tab only uses artists never played). "Random Discoveries" and "Played X Years Ago" mix tracks in every tab. The dice rules apply (see Random mix), without "dislike" tracks.

**By mood, energy, style and decade:** Below the rows there are selection buttons. Mood (Relaxed, Dreamy, Melancholic, Dark, Happy, Intense, Epic; the same names as in the mood mix), energy (Calm, Medium energy, High energy) and style (Acoustic, Ambient, Electronic, Funky, Soulful, Experimental) open the matching albums with "Play all" and the dice, just like a genre; there the dice only takes tracks that themselves carry this mood, style or energy. An album matches when at least half of its classified tracks carry that mood or style (a style button groups related styles, e.g. Electronic also covers downtempo, house and trip-hop), or when its average energy lies in the range (Calm 1–2, Medium energy 3, High energy 4–5); it needs at least two classified tracks. How many albums match depends on the mood tags. The mood mix stays separate. A decade opens its albums, sorted by year, with "Play all" and the dice. The year is the most frequent Date tag in the album folder (from MPD, i.e. the value shown in the tag editor); albums without a year are left out. After the update the Tag Service re-reads the album list once; until then the decades are missing.

**Release year:** The album title is followed by its year in parentheses: in the player view, the album header, the album lists of the artist page, genre, decade and mood pages, and album results in search. Tapping the year opens the albums of that year. Year and decade pages have two tabs, "Albums" and "Discover". "Discover" shows artists with albums from the decade, the decade's most frequent moods and styles, and the neighbouring decades. Mood and style there show only albums of that decade (e.g. "Melancholic · 1980s"); "All decades" lifts that filter.

**Ratings** (Tag Service only): on the artist page a heart marks favourite artists; the album header has one to five stars (tap the same star again to clear the rating). Tracks have a thumb, in the queue, in an album's track list and in the mix lists (mood mix, "More like this track", "Better together"; there also a pencil, ✕ to take a track out, and a tap plays from that track); each tap moves on from neutral (outline) to "like" (thumb up) to "dislike" (thumb down) and back. "Like" is the same as a Volumio favourite: the thumb adds the track to the Volumio favourites, and existing favourites show the thumb up. Hearts, stars and dislikes are stored by the Tag Service in `/data/xplorio/data/ratings.json`. Disliked tracks are left out of the dice, the mood mix and the track rows in Discover.

**NoMix** (Tag Service only): a track with `NoMix` anywhere in its comment (any case) never goes into a mix (dice, mood mix, "More like this track", "Better together"), and AutoDJ (∞) never picks it (with Volumio from AutoDJ plugin 1.4.0 on, which asks the Tag Service for the list; the same goes for "don't like"), regardless of its rating; it stays in Discover and in albums. The easiest way is the "NoMix" button to the right of the comment field in the tag editor: it appends "--NoMix" (after a space if there is already a comment), and a second tap takes it out again. For a whole album with different comments it appends it to each one on saving, so the comments are kept. In the bulk editor (field "Comment"), "Set" replaces the existing comment instead. MPD does not pass the comment on, so the Tag Service learns about it in two ways: whatever is written through Xplorio it remembers right away (`nomix.json`); comments set with other programs are read by the [audio analysis](#audio-analysis-with-essentia-optional-on-a-mac-or-windows-pc) on its next run (the changed file is analysed again).

**Hidden Gems** (Tag Service only): in Discover, the row below Random Discoveries shows artists, albums or tracks from the library that have never or hardly been played (artists and albums at most twice, tracks at most once) and match your taste. Your taste is built from hearted artists, albums with 4 or 5 stars, the Volumio favourites (the Tag Service asks Volumio for them at most once a minute) and, with less weight, the playback history. Genre, mood, style and energy from the mood tags are compared; tracks without mood tags do not appear in the track row. Unheard albums and tracks by favourite artists are always included. Each tile shows the reason: "♥ Unheard" (favourite artist), "Like …" (sounds like a favourite artist) or mood · genre. Left out: disliked tracks, albums whose tracks are mostly disliked, albums you have already rated, hearted artists and favourites. ↻ draws again. Without ratings only the history counts; without history the row is hidden.

**Better together** (Tag Service only): the "Artists" tab in Discover and the welcome screen show mixes of two or three artists from your collection that fit together musically. Each starts from an artist you play often or have hearted, joined by artists with a similar sound (genre, mood, style and energy from the mood tags, compared with the other artists in your collection). The same top genre alone is not enough: the artists must share a style (such as "trip hop", not just "electronic"), or they count as similar (Last.fm with a key, otherwise Deezer or ListenBrainz). Similarity is scored in parts: styles 45 %, moods 25 %, tempo and energy 20 %, genre 10 %. The average tempo (half or double counts as the same) may be at most about 15 % apart, the average energy at most one step. If one of them counts as a similar artist, that counts too, and artists you play less get a small head start. Each tile shows the artists' photos and what they have in common. Tapping it opens the preview: about 25 tracks, roughly 40 % favourites (played often, a favourite or on an album with 4–5 stars) and the rest rarely or never played (never played ones are marked "new"); the artists take turns and energy and tempo change gently. "Play mix" replaces the queue, the dice draws a new mix, + appends it. The mixes stay the same all day; ↻ draws new ones. The Tag Service remembers the pairings shown for seven days in `/data/xplorio/data/together.json`, so they do not come back right away; if the new pairings are not enough for six tiles, it fills up with pairings from the last days. Left out: "Various", artists with fewer than six tracks, disliked tracks and albums with 1–2 stars.

**Discover on the artist page:** The artist page has three tabs: "Albums & tracks", "Discover" and "Background" (the last chosen one stays open when going back). "Background" shows the artist text like the information page in the player. In the "Discover" tab, buttons lead on: similar artists from the collection (Last.fm with a key, otherwise Deezer or ListenBrainz), the moods and styles carried by at least a fifth of the artist's classified tracks, their average energy and the decades of their albums. Each button opens the artist or the matching albums, just like in Discover; the path so far does not act as a filter. The dice in front of the similar artists starts a random mix of the artist and the similar artists, each appearing about equally often, however much of them is in the collection.

**Play count** (Tag Service): The album page's play row shows in the middle how often the album was played and when last (from the history; tracks without a break of more than three hours count as one listen).

**Discover on the album page** (Tag Service): The album page has the tabs "Tracks", "Discover" and "Background". "Discover" shows similar albums from the collection (comparing moods, styles and energy of the classified tracks, at most one per artist, with a dice for a random mix from them and the album itself), the album's mood, energy and styles, year, decade and genre, and more albums by the artist. "Background" shows the album text with the credits below.

**Album versions** (Tag Service): If an album exists in several folders (e.g. FLAC 24/96, CD rip and MP3), the album page first opens an in-between page: instead of "Play" it offers "Play best" (the version in the best quality), instead of "Tracks" the tab "Versions"; "Discover" and "Background" stay. Each version shows its album name, the quality badge as in the player (Hi-Res, Lossless, DSD, Lossy) with sample rate, bit depth and file type, number of tracks, playing time and path; the best one is marked. Tapping opens the version with its tracks, the back arrow leads back to the selection. Versions are grouped like [duplicate albums](#check-library) (same album artist and album name, additions such as "(Deluxe Edition)" do not count). Ratings and history stay per version. In album lists (artist page, search, genre, year, decade) such an album appears only once, under its name without additions ("Abbey Road [HD]" becomes "Abbey Road"), with a stack symbol and the number of versions after the title; the best version in the list is shown. In mixes (dice, similar, mood mix, "together") only one version per album plays: the one with the most stars, without stars the one in the best quality. Tracks that exist only in another version (bonus tracks) stay in the mix.

For artists and albums from a streaming service the tab is called "Discover locally" and searches your own collection: similar artists (Last.fm with a key, otherwise Deezer or ListenBrainz), for an album the album of the same name in the collection or, if it is missing there, the artist's profile.

**More like this track:** Tapping the title in the player (own file) opens up to 25 tracks from the collection with a similar mood and energy and, with audio analysis, a similar tempo (half or double tempo counts as the same); style and genre count a little. At least one mood must match, at most two tracks per artist, and "dislike" tracks are left out. Each track shows the shared moods, its tempo and its energy. "Play all" plays the list, the dice lets the current track finish and replaces everything after it in the queue with 25 other similar tracks. Without mood data for the track, a note is shown.

**Random mix:** Next to "Play all" (artist page, genre lists), the dice starts 25 random tracks from that selection. Dice rules: at most three tracks per artist and two per album (on the artist page no artist limit, three per album); tracks played in the last 14 days only when there is not enough else; if the selection is too small, it is filled up beyond the limits. Never the same artist twice in a row; "dislike" tracks never.

The Tag Service reads the album list from MPD and stores it in `/data/xplorio/data/albums.json`; it is re-read when the MPD database changes (checked at most once a minute; after tag changes automatically about a minute after the scan).

**Genres:** The fourth search tab (only with the Tag Service) shows tiles of all genres when nothing is entered, and the matching genres otherwise. If the genres do not all fit on the screen (and there are more than twelve), a "Random genres" row sits above them; ↻ draws it again. Tapping one opens the genre page: if there are [audio analyses](#audio-analysis-with-essentia-optional-on-a-mac-or-windows-pc), it first shows tiles of the styles (Discogs sub-styles, e.g. "Trip Hop" under Electronic) with "All" in front, otherwise all albums of the genre right away, sorted by artist. Each album counts up to three sub-styles of its genre, averaged over the analysed tracks (the strongest always, others from 15 %); the album list shows them with their share, e.g. "Hard Rock 78% · Heavy Metal 22%"; albums without an analysis appear only under "All". Search also finds sub-styles. An album's genre is its most frequent genre tag (from the album list). The album page shows artist, album and genre one below the other; artist and genre open their pages. If the tracks are by different artists (a compilation) or a track artist differs from the album artist (e.g. "feat."), the artist is shown small below each title. If Volumio names such a compilation after one of its artists (usually the album artist is missing), the header shows "Various Artists". In album lists the genre is shown small before the pencil, in the player view small below the quality line, with the album's strongest style in brackets, e.g. "Rock (Hard Rock)" (tapping it opens the genre page, tapping the style the albums of that style). [Check library](#check-library) helps to unify and fill in genre tags.

The Tag Service fetches artist images once from Deezer and stores them under `/data/xplorio/data/artists/` (Last.fm no longer provides them); if no image is available, Volumio's artist icon is shown.

The Tag Service checks Volumio every 5 seconds (every 15 seconds while paused/stopped) for playback status (`VOLUMIO_URL`, default `http://localhost:3000`). A track counts if it is longer than 30 seconds and has been played either halfway through or for 4 minutes; web radio does not count.

Each play is stored as one line in `/data/xplorio/data/plays.jsonl`. To disable it: settings page under "Features" (history).

**Last.fm:** For scrobbling, the service needs not only `LASTFM_KEY` but also `LASTFM_SECRET` in `/data/xplorio/data/keys.json` (see [Last.fm credentials](#lastfm-credentials)). Then, under Statistics, select "Connect to Last.fm", choose "Allow" on Last.fm, and then return to the app and select "Done". After that:

- new plays are scrobbled (including "now playing"); without an internet connection, they wait in a queue (Last.fm still accepts them up to 14 days later),
- the existing Last.fm history is imported once; "Sync with Last.fm" only fetches new entries later. Anything already in the history (same track within 5 minutes) is not added twice.

The session key is stored in `/data/xplorio/data/lastfm.json` and remains on the player. If another Last.fm plugin in Volumio is also scrobbling, disable one of them, otherwise every track will be submitted to Last.fm twice.

### ListenBrainz

Scrobble for free without Last.fm: sign in at https://listenbrainz.org (MusicBrainz account), copy the token from https://listenbrainz.org/settings/ and enter it in the plugin settings under "ListenBrainz" on Volumio, or under Settings › ListenBrainz on the Mac (`LISTENBRAINZ_TOKEN` in `/data/xplorio/data/keys.json`). After that, new plays go to ListenBrainz (including "now playing"); without an internet connection they wait in a queue (`listenbrainz.json`), and older plays are still accepted. Statistics shows the connected user and how many plays are waiting.

ListenBrainz imports your existing Last.fm history itself: on listenbrainz.org under "Connect services" › Last.fm. Last.fm and ListenBrainz can be active at the same time.

### Record collection from Discogs

If you keep your records in a [Discogs](https://www.discogs.com) collection, Xplorio can show them for information (they can't be
played, of course). Menu › "My records" › Set up: enter your Discogs name (empty takes the owner of the Discogs token), "Load
folders", tick the folders with your records and give each a short label, e.g. "LP" and "12″". Without folders of your own,
"Whole collection" works too. Private collections need your own Discogs token (see album recognition above); public ones work
without. After that:
- the Tag Service reads the chosen folders at once and then once a day, and fetches the tracklists one record at a time in the
  background (Discogs allows 60 requests a minute; 500 records take about ten minutes). Everything is kept in
  `/data/xplorio/data/vinyl.json`; "Update" reads again at once,
- search has the "Vinyl" source (artists, albums and tracks of the records), "My records" shows the collection by folder,
- album and artist pages show "On vinyl · LP" or "My records" when the album is on your shelf too,
- a record's page offers "Play local" (same album in the library) and "Play on TIDAL" (or Qobuz …) when the service has it,
- records that exist only on vinyl get their release date from MusicBrainz and appear in the album birthdays.

Matching uses artist and album title (case, accents, "The" and additions like "Remastered" or "Deluxe Edition" don't count;
"Live" stays a separate album). Titles that differ a lot are not matched. To turn it off: "Turn off the record collection" in the
setup; your collection at Discogs stays as it is.

### Mood Tags

With `LASTFM_KEY`, the Tag Service retrieves the Last.fm tags for every track in the library (`track.getTopTags`, falling back to the artist's tags if no useful track tags are available); without a (working) key the tags and genres of the recording at MusicBrainz, otherwise those of the artist; albums by one artist are fetched as a whole (two requests instead of one per track) (one request every 1.5 s, slower while release dates are looked up). It maps them to mood, energy (1–5), and style according to `tags/mood/lastfm_mapping.json` and `tags/mood/classification_rules.json`.

Queries are only made while nothing is playing (stopped or paused; checked every 5 seconds), at around 4 requests per second. The music files remain unchanged; the raw tags are stored in `/data/xplorio/data/moodtags/`, and the associated track list is stored in `/data/xplorio/data/library-tracks.json` (generated together with the album list).

Progress and distribution are shown in “Check library” under "Mood tags" (the source in use in brackets: Last.fm or MusicBrainz).

To disable it: settings page under "Features" (mood tags).

**Mood Mix:** Playlist button, "Mood Mix" tab (appears as soon as the Tag Service is running). Here you can select multiple moods, an energy range, one or more genres (the album's genre tag, never relaxed), and, under "Fine-tuning", styles, tempo (with audio analysis), years (the album's release year from the Date tag; with a limit, albums without a year are left out, never relaxed), length, maximum track length (default 20 min, keeps DJ mixes out), and discovery level (based on playback history: favorites, balanced, hidden gems).

"Create mix" only shows a preview; only "Play mix" replaces the queue (the list icon next to it appends the mix instead). If there are fewer than 20 exact matches, the mix also includes similar tracks (energy ±1, then without style) and indicates this. The same artist is never played twice in a row.

### Audio Analysis with Essentia (Optional, on a Mac or Windows PC)

[Essentia](https://essentia.upf.edu) analyzes each track's audio directly and provides tempo (BPM), key, mood (happy, sad, relaxed, aggressive, party), danceability, vocal/instrumental classification, valence and arousal, as well as Discogs styles.

This requires too much processing power for the player, so `tools/essentia/analyse.py` runs on the Mac (or a Windows PC, see below) and uploads a results file. The Tag Service then uses the audio-derived energy, tempo, and mood values for those tracks, while Last.fm adds additional moods and styles; the Mood Mix then gets a tempo control under "Fine-tuning".

One-time setup (macOS 15 or later; Python 3.14 from python.org or `brew install python@3.14`):

```bash
python3.14 -m venv ~/mx-essentia && source ~/mx-essentia/bin/activate
python -m pip install essentia-tensorflow mutagen
```

If pip reports "from versions: none", there is no current package for that Mac. On an Intel Mac running macOS 14, the latest compatible version requires Python 3.13 (`brew install python@3.13`):

```bash
python3.13 -m venv ~/mx-essentia && source ~/mx-essentia/bin/activate
python -m pip install "essentia-tensorflow==2.1b6.dev1389" mutagen
```

The pretrained models (around 100 MB, licensed under CC BY-NC-SA 4.0, non-commercial use only) are not included in the pip package; the script downloads them to `~/.cache/mx-essentia` on the first run.

**On Windows:** There is no Essentia package for Windows, but there is one for Linux, and it runs on Windows 10 and 11 in the Windows Subsystem for Linux (WSL). Once, in a Command Prompt opened as administrator, run `wsl --install` (this sets up Ubuntu; then restart and choose a user name and password for Ubuntu). Then, in the "Ubuntu" window:

```bash
sudo apt update && sudo apt install -y python3-venv ffmpeg
python3 -m venv ~/mx-essentia && source ~/mx-essentia/bin/activate
python -m pip install "essentia-tensorflow==2.1b6.dev1389" mutagen
curl -fsSLO https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/essentia/analyse.py
```

If pip reports "from versions: none", Ubuntu has a newer Python; then install without `==…`. After that, proceed as below, only with different paths and without `caffeinate`:

- Windows drives are under `/mnt/c/`, `/mnt/d/` and so on, e.g. `python3 analyse.py /mnt/d/Music`.
- If the music is on the player, map its share as a network drive in Explorer (e.g. `Z:` for `\\<player IP>\<share>`) and mount it in Ubuntu: `sudo mkdir -p /mnt/z && sudo mount -t drvfs Z: /mnt/z` (again after every Windows restart). Then `python3 analyse.py --player http://<player IP> /mnt/z/<music folder>`.
- Use the player's IP address: Ubuntu under WSL often cannot resolve names ending in `.local`.
- If Windows keeps reporting that the Remote Desktop Services ActiveX control could not be loaded (rdclientax.dll), that
  is WSLg, the part of WSL for Linux programs with windows; the analysis does not need it. Turn it off: put the lines
  `[wsl2]` and `guiApplications=false` into `%USERPROFILE%\.wslconfig` (create the file if needed), then run
  `wsl --shutdown` once. Alternatively, `wsl --update` often repairs the error.
- Keep the Ubuntu window open, and do not let Windows go to sleep (Settings > System > Power, set to "Never" while the analysis runs).

Run the analysis (first a short test run, then everything; `caffeinate -i` keeps the Mac awake):

```bash
source ~/mx-essentia/bin/activate
python3 analyse.py --limit 20 /Volumes/<Drive>/<MusicFolder>
caffeinate -i python3 analyse.py /Volumes/<Drive>/<Folder 1> /Volumes/<Drive>/<Folder 2>
python3 analyse.py --upload http://<player>:8766
```

- Matching is based on artist and title (as with the Last.fm tags), not on the path: the folder structure and drive used on the Mac do not matter. Tracks that do not exist on the player are simply ignored there.
- Multiple folders can be specified, symlinks are followed; `--exclude "*/Audiobooks/*"` excludes matching paths.
- Entries under paths no longer given (another drive name, old folders) stay in `essentia.jsonl`, so a drive that is not
  connected right now keeps its results. The player still loads them into memory. `--prune` removes everything outside
  the given folders during the run, after making a backup `essentia.jsonl.bak`. Give all music folders then, otherwise
  the results of the missing ones are dropped.
- In Xplorio on the Mac no command is needed: Settings, section "Analyse on this Mac", button "Clean up analysis". It counts first and then
  asks; it removes older lines of the same file, files that no longer exist (only on connected drives) and old paths
  outside the music folders whose track is analysed there as well. A backup `essentia.jsonl.bak` is made first. Other
  entries outside the music folders stay. For Volumio (analysis on a Mac or PC with `--upload` or `--player`) `--clean`
  does the same during the next run, e.g. `python3 analyse.py --clean --player http://<player IP> <music folder>`; the
  cleaned file then replaces the one on the player.
- To analyse new music on the Mac before copying it: put it in an import folder, analyse it with
  `python3 analyse.py --keep-missing --upload http://<player>:8766 ~/Music/<import folder>` and then copy it to the
  player (e.g. `rsync -av ~/Music/<import folder>/ volumio@<player>:/mnt/USB/<folder>/`). Without `--keep-missing` the
  next run treats the files cleared out in the meantime as deleted and removes their results. A later run over the whole
  library recognises them by file name and size and does not analyse them again.
- If a password for the services is set in the Xplorio settings, the player only accepts the result with it:
  the script asks for it once at the start (or takes it from the environment variable `XPLORIO_PASSWORD`).
- Unchanged files are skipped on subsequent runs; Ctrl-C aborts the process, and the next invocation continues where it left off.
  With `--upload` or `--player` it uploads the results so far when aborted (a second Ctrl-C cancels that too; if the
  player is playing, the next run catches up).
  If the collection has moved (another drive, a network share, a different folder structure), the script recognises
  files it has already analysed by file name and size and does not analyse them again.
- **Music stored on the player itself:** if the files live on the player (USB drive or internal storage), connect its
  share in Finder (⌘K, `smb://<player>`, read-only is enough) and analyse with `--player`:
  `caffeinate -i python3 analyse.py --player http://<player> /Volumes/<share>/<music folder>`.
  The script then only starts a new file while the player is reachable and not playing; when playback starts, files
  already in progress finish, then it checks again every 10 minutes (`--player-wait 20` for 20 minutes). At the end
  it uploads the result to the tag service by itself (no `--upload` needed), and the results so far every 2 hours
  in between while the player isn't playing (`--upload-every 60` for every hour, `0` only at the end). If the share is not connected at
  start, it stops instead of discarding the existing results for that folder.
- `--seconds 120` (default) analyzes only the middle two minutes (for valence/arousal, the middle 45 seconds of that section); `--jobs` specifies the number of parallel processes.
- Duration: on an older Intel Mac, around 9 seconds per file, or about 5 days for 50,000 tracks (not yet tested on Apple Silicon Macs). `--profile` displays the time spent on each analysis step. Using more processes than CPU cores provides no benefit.
- An intermediate upload can be performed at any time; the Tag Service then uses the results available so far.
- If the analysis crashes on a file (macOS then reports "Python quit unexpectedly"), the script continues and records the file as an error; `--retry-errors` retries such files later. Files longer than 30 minutes (recordings, DJ mixes) are skipped because they are loaded entirely into memory (`--max-minutes`, 0 = all); they are counted as "skipped", not as errors.
- With ffmpeg (`brew install ffmpeg`) the script reads files that Essentia fails on: after a read error, an almost empty result, or a crash (the file is then retried on its own, directly with ffmpeg). The script looks for ffmpeg itself (PATH, `/opt/homebrew/bin`, `/usr/local/bin`) and shows at startup which one it uses; `--ffmpeg <path>` selects another, `--ffmpeg aus` turns it off. `--retry-errors` catches up on files that failed before. Tracks read with ffmpeg carry `"dec":"ffmpeg"` in `essentia.jsonl`.
- The result file `essentia.jsonl` is located on the player under `/data/xplorio/data/` (replaced with each upload; alternatively copy it there using `scp`). “Check library” shows under "Mood tags" how many tracks have been matched.

### Artist and Album Information

The information page queries Volumio first. If nothing is returned (Volumio 4 only provides the information with a subscription, or Volumio does not respond within 6 seconds), the app retrieves the information itself: album information from Last.fm (only with a working `LASTFM_KEY`) and Wikipedia (the article on the album that names the artist), and artist information from Last.fm and Wikipedia, first both in the interface language, then both in English (Wikipedia: only articles that appear to be music-related).
If the app is set to a different language than Volumio via `LANGUAGE` or `?lang=`, it retrieves the texts itself first and asks Volumio only if that returns nothing (Volumio returns its texts in its own language).

The source is shown below the text. There is no fallback for contributors.

Contributors that Volumio delivers with a MusicBrainz ID can be tapped (without a visual marker). This expands its text below; tapping the name again or tapping the text
collapses it. For people the same order as for artists applies (Volumio, then Last.fm and Wikipedia); studios and labels
come from Volumio only.

For the current track the app looks for a text of its own in the same order (Last.fm `track.getInfo`, then a Wikipedia article whose name is the song name, which describes itself as a song or single and names the artist). Additions such as "(Remastered 2011)" are ignored for this. Only if something is found does a "Track" tab appear after "Album", or as the first tab for web radio. The browser remembers the result per track, including "nothing found" (the last 400).

**Same names:** texts, photos, covers, lyrics and contributors are looked up by name. If another artist, album or track has the same name, the information shown can occasionally belong to the wrong one. A unique MusicBrainz tag in the files helps Volumio; the app's own sources (Last.fm, Wikipedia, Deezer, LRCLIB) still go by name.

In the stage view, long lyrics without timestamps are set slightly smaller; if they still don't fit, you scroll yourself (they don't page on by themselves).

### Lyrics Offset

If synchronized lyrics consistently appear too early or too late (for example, because a different version of the track is being played), the "−" and "+" controls next to the "Lyrics" heading (stage view: round buttons at the top right) shift the lyrics by 0.5 seconds at a time.

The value applies to that track on all devices (`/data/xplorio/data/lyrics-offsets.json`); tapping the value resets it to 0.

If the timing doesn't fit at all (a live or extended version), "no sync" next to "+" (stage view: the third round button) turns the timestamps off for this file: the lyrics are shown as plain text and don't follow the song, and Art shows no lines for this file. The setting is remembered per file, not per track, on all devices (`/data/xplorio/data/lyrics-nosync.json`); tapping it again turns sync back on.

## Rotel Bridge (Optional)

Controls a Rotel amplifier on the network: power, volume and the remote control (see below). The bridge is a small service on
the player (`xplorio-rotel`, port 8765) that keeps the connection to the amplifier (TCP, port 9590); the interface only talks
to the bridge.

**Preparing the amplifier:** connect the network cable, read the IP address from the amplifier's menu (ideally reserve it
in the router) and set the power mode to "Quick" so it can be switched on from standby over the network.

**Switching it on:** on the plugin's settings page under "Rotel amplifier", switch the Rotel bridge on and enter the
amplifier's address, e.g. `192.168.1.50`. The plugin restarts the bridge when you save. Without the Rotel bridge, the
interface controls Volumio's volume (if enabled there).

**Models:** RA-1572 / RA-1572MKII (default), RA-1592 (software 1.52 or later), RC-1592 (1.53 or later) and RSP-1582
(software 5, port 9596), chosen under "Model". The commands of the three newer entries come from the command list of the
SerialAmpControl plugin and are tested in Xplorio only against a simulated amplifier. RC-1592 and RSP-1582 offer power,
volume, mute and input, but no tone, balance or speaker controls.

**Other amplifiers (SerialAmpControl):** for amplifiers with an RS232 port (Rotel A11/A12/A14, Anthem, Meridian,
Cambridge CXA61 and others) there is the Volumio plugin SerialAmpControl (Volumio 3 or later). When it is switched on, it
takes over Volumio's volume. Xplorio then controls the volume through Volumio and shows an on/off button at the top left
that switches through the plugin (without showing whether the amplifier is on, since the plugin does not report it). The
Rotel bridge does not start meanwhile, so the two never talk to the amplifier at the same time.

**Checking** (over ssh):

```bash
curl -s localhost:8765/state
```

`"connected":true` means the bridge has reached the amplifier; `"power"` and `"volume"` show its state. With
`"connected":false` the log shows why (wrong address, amplifier without network):

```bash
journalctl -u xplorio-rotel -n 30 --no-pager
```

Reload the interface once; the remote control icon appears at the top right of the player view.

**Off on single devices:** `xplorio.html?rotel=false` switches the amplifier control off on this device only. Volume
then goes to Volumio, and the on/off button and remote control are missing. The device remembers it; `?rotel=true`
undoes it. The bridge itself keeps running.

### Remote control

With `ROTEL: true`, a remote control icon appears at the top right of the player view. It opens the "Playback" page (gear menu) at the "Amplifier" card: power/standby, volume and mute, input, tone bypass, bass, treble, balance, and speakers A and B. The values come from the amplifier and also follow the physical remote.

The commands come from the chosen model (default: RA-1572 / RA-1572MKII, ASCII protocol V2, port 9590). For other models, use `/data/xplorio/config.local.js` (see [Settings](#settings)); anything left out keeps the default:

```js
window.APP_CONFIG.ROTEL_PROFILE = {
  model: 'My amplifier',
  sources: [{cmd: 'pcusb', name: 'Player'}, {cmd: 'opt1', name: 'TV'}, {cmd: 'phono', name: 'Turntable'}],
  speakerB: false,             // false hides a control (bypass, bass, treble, balance, speakerA, speakerB)
  powerOnSource: 'pcusb'       // input selected after power-on, '' = don't switch
};
```

Other fields: `bypass: ['bypass_on', 'bypass_off']`, `speakerA`/`speakerB` each `[on, off]`, `bass`/`treble` each `[up, down, center]`, `balance: [right, left, center]`, `toneMax` (default 10) and `balanceMax` (15). Other Rotel devices and Rotel's Michi series (X3, X5, P5, S5, M8) use the same ASCII protocol; the commands and the port (`ROTEL_AMP_PORT`) are in the device's protocol PDF on rotel.com (the P5, for example, uses port 9596 instead of 9590). Commands are written without the trailing `!`; the bridge only accepts commands from the profile. After a change, switch the plugin off and on once.

**Active input in the player view:** when the amplifier is set to an input other than Xplorio's (setting "Xplorio inputs", `ROTEL_XPLORIO_INPUTS`; if not set `powerOnSource`, i.e. `pcusb`; e.g. Opt 1 for Xplorio on a Mac at the optical input, several possible), the line below the title shows the input's name instead of format and quality, and an icon replaces the pencil (tapping it opens the remote control). The input's icon is shown large in place of the cover, with its name as the title; the seek bar and playback buttons are disabled (volume is not). If you pick an album or track to play in Xplorio meanwhile, Xplorio only puts it in the queue without starting it (a start into nowhere would make Volumio skip through the album unheard), and the player view shows its album with cover, artist and album title (track title, track info and lyrics only on the player's input, since something else is playing on the other one), streaming services included. In the stage view, the album's track list takes the place of the lyrics. After switching the amplifier back to the player's input, tapping play starts the first track. Tapping a track in the queue does not play it meanwhile but only names the input. The icons follow the input: `phono`, `cd`, `tuner`, `bluetooth`, `usb`, `digital` (Opt/Coax), `aux` (also XLR), `pc` (PC-USB) and `tv`. To change the name and icon of single inputs without rewriting the whole list (also used by the remote control): on the settings page under "Rotel amplifier", e.g. `aux=Turntable/phono, opt1=TV/tv`.

**Turntable:** on your records from Discogs, "Playing on the turntable" shows the record in the player of every device (cover, artist, album, year, format, track list with sides) and, if the amplifier is on, switches it to the turntable's input. The default is Phono; if the turntable is on another input, e.g. Aux with an external phono preamp, pick it on the settings page under "Rotel amplifier" at "Turntable" (`ROTEL_TURNTABLE_INPUTS`, e.g. `['aux']`); it then gets the record icon. The display ends when the amplifier goes from the turntable to another input or to standby, when Xplorio plays something, with a tap on the same row, and after 3 hours at the latest. If the album is in the library without loss, the record's page no longer offers a streaming service.

## Streaming Services (TIDAL, Qobuz, HIGHRESAUDIO, Spotify)

The elements for streaming services (tiles in search, similar artists from the service in the information view, and the service's artist and album pages) only appear if the corresponding plugin is active in Volumio.

To permanently enable or disable them, use the settings page under "Features" (automatic, always or never).

If multiple services are active, search displays their results in separate sections. Spotify requires Volumio's Spotify plugin with search support (Premium account); Spotify Connect alone does not provide search.

The TIDAL watchdog described below applies only to TIDAL.

In the album view of an album of your own, Xplorio looks for the same album at the active services shortly after opening it. If a service has it with more tracks (for example because tracks are missing here), a second row "Complete on Qobuz" appears below "Play" and plays the album at the service. It searches once per album and session; a deluxe edition with bonus tracks can show up this way if the service only offers that one.

## TIDAL Watchdog (Optional)

Not part of the plugin; set it up over ssh if you need it (from the repository folder):

```bash
sudo mkdir -p /data/xplorio/tools && sudo cp tools/tidal-watchdog.sh /data/xplorio/tools/
sudo chmod +x /data/xplorio/tools/tidal-watchdog.sh
sudo /data/xplorio/tools/tidal-watchdog.sh --check      # check only
echo '*/10 * * * * root /data/xplorio/tools/tidal-watchdog.sh' | sudo tee /etc/cron.d/tidal-watchdog
```

Checks every 10 minutes whether TIDAL responds and restarts Volumio if it does not (at most once per hour). Log: `/var/log/tidal-watchdog.log`.

If TIDAL is not logged in, do not set up the watchdog.

## Endless play (AutoDJ or Continuous Play)

With the [autodj-plugin](https://github.com/Celindir69/autodj-plugin) (version 1.1 or later), the repeat button gets a fourth state: off → all → one → ∞. With ∞, repeat is off and AutoDJ is on; it appends similar tracks whenever the queue is about to run out. The next tap turns AutoDJ off again. If it is switched in Volumio, the button shows that too (within 30 seconds). Without the plugin the button keeps its three states (since version 1.3 AutoDJ no longer needs a Last.fm key; similar artists then come from Deezer). AutoDJ is deliberately a separate plugin and not built into Xplorio; Xplorio only talks to it through its REST endpoint. If it is missing, Xplorio's settings page points to it under "Features". Showing AutoDJ's automatic mode on the "Playback" page needs an AutoDJ version that reports it through the endpoint.

Without AutoDJ, ∞ switches MyVolumio Premium's Continuous Play (Volumio 4) if it is available. If both are there, AutoDJ takes precedence, and turning ∞ on switches Continuous Play off so that they do not both append tracks. To use Continuous Play with ∞ instead, disable the AutoDJ plugin in Volumio under "Installed Plugins".

## Smart playlists

With the [Smart Playlists](https://github.com/Celindir69/smart-playlist-plugin) plugin (version 1.1 or later), its rules can be edited in Xplorio. In the "Playlists" tab, the playlists the plugin created carry their own symbol before the name and a pen on the right; a plus with stars at the top right opens a new smart playlist. Without the plugin none of this appears.

In the editor:
- **Name**: required. Xplorio proposes one from the chosen artists (with "All artists", from genre and years) until you change it by hand.
- **Artists**: search in your own library; tapping a result adds it to the list, the bin removes it again. "All artists" for lists such as "70s rock" or "Recently added".
- **Filters**: years from–to (optionally the original release year), genre (several with `;`, any of them), "Album title does not contain" (e.g. Live), added in the last days, tracks on compilations, remove duplicate titles, order, and the maximum number of tracks. "Mixed" (plugin version 1.3 or later) is random with rules as for the dice: every artist about equally often, also when the maximum cuts the list, never the same one twice in a row, their albums taking turns. "Random" is a pure shuffle.
- **Rule**: shows the generated line and can be edited directly, with the plugin's syntax below. If a rule uses filters the fields cannot show (e.g. `title~Love`), the fields stay grey and only the line can be edited.
- **Preview**: has the plugin try out just this rule and shows how many tracks match. The real playlists stay untouched.

"Save" writes the rule to the plugin and starts a run, which is what creates the playlist. "Delete" removes the rule and the playlist. The rules stay in the plugin; its settings page in Volumio shows the same lines. A run overwrites changes made by hand to a smart playlist's tracks.

## Playback on the phone (stream output)

If MPD has a stream output (`httpd`), a headphones button appears top right. A tap switches between **system** and **this device only**: the amplifier output goes off and the music comes from the phone, tablet or computer Xplorio is open on. The next tap switches back to the system. Everything else works as usual: queue, play, pause, and volume on the device. The setting belongs to the player; every open Xplorio shows it (within 10 seconds). Sound only comes from devices that chose it themselves; on the others the button is dimmed, and a tap there joins in without switching anything. On iPhone and iPad, sound starts only after a tap anywhere in Xplorio. If nobody listens for a minute, the player switches back to the system by itself, so it is never left silent. When Volumio restarts MPD (for example when the plugin's settings are saved), the system and the stream are both on afterwards; then, too, Xplorio switches the stream off after a minute without listeners. While a device listens, its quality display shows "Stream" and the stream's format (e.g. MP3 · 192 kbps) instead of the file's values. If the Rotel is on another input meanwhile (someone at home listens to phono, say), volume and power are locked in the player; a tap only says why.

**Setting it up on Volumio 4:** install the "MPD HTTP & Icecast output" plugin ([mpd-output](https://github.com/foonerd/mpd-output)) from the plugin store and turn on the HTTP stream in its settings, preferably with the MP3 encoder (plays on every device, Safari included). Xplorio finds the stream in `/etc/mpd.conf` by itself and skips the internal feed the plugin adds for Icecast. The same stream can also be played without Xplorio at `http://<player>:<port>/`, for example in VLC, while it is on; it stays on with "system and this device" (open with `?player=both`).

**On Volumio 2** (MX-Stream) the plugin is not in the store. `tools/mpdoutput-volumio2.sh` downloads it from GitHub, adjusts two places for Node 8 and installs it through Volumio (needs Xplorio installed):
```
curl -fsSLO https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/mpdoutput-volumio2.sh
sudo bash mpdoutput-volumio2.sh
```
Then continue as on Volumio 4. Without the plugin, add the output by hand to Volumio's template `/volumio/app/plugins/music_service/mpd/mpd.conf.tmpl` (not to `/etc/mpd.conf`, which Volumio rewrites) and restart Volumio:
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
A Volumio update overwrites the template; add the block again afterwards.

Good to know:
- Sound arrives a few seconds later than on the system (browser buffer).
- The stream carries everything MPD plays: library, web radio, Qobuz and TIDAL through Volumio. Spotify Connect, AirPlay and Bluetooth bypass MPD and are missing.
- The button switches MPD's outputs, not the plugin; its settings stay as they are.

### On the go: whole tracks instead of the live stream
The live stream only holds a few seconds, so a dead spot or a network change is soon heard. Under **Playback** (gear) → "Headphones button on the go" each device can choose **whole tracks**: original, or converted to 320, 192 or 128 kbit/s (MP3, needs ffmpeg on the player; saves mobile data). With "this device only" the device then fetches each track of the library from the tag service (`GET /track`) and loads it whole into memory, the next one in the queue ahead of time. A dead spot of a minute or two passes without a pause.

- Everything is operated in Xplorio as usual: search, queue, mixes, play, pause, next and previous. MPD keeps running silently (only the stream output is on); the device follows its track, pause and time. If the device starts a track later (loading, dead spot), it sets MPD's time to its own, so the display and lyrics match. When a track ends, it plays the next from memory and tells the player.
- Lock screen: title, artist, cover, and play, pause, next and previous.
- Tracks from streaming services and web radio are not files; they stay on the live stream.
- Formats the browser does not play itself (DSD, Ogg, APE, WavPack) are converted to MP3 320 kbit/s even with "original". At most three conversions run at once.
- A short pause remains between tracks (no gapless playback in the browser). Loading whole albums onto the phone in advance is not reliable in the browser.
- While a device plays like this, it checks in with the tag service every 30 s; the "three minutes without listeners → back to the system" safety then waits up to ten minutes.

## VU meter
Two backlit needle meters show the level of the left and right channel.

- **Stage view:** At the bottom right you choose **Lyrics** or **Tracks**, and **VU** switches the meters on and off.
  They then sit below the lyrics or track list. **Lyrics** behaves as before (lyrics, or the track list when the
  amplifier is on another input). **Tracks** shows the tracks of the playing album from the queue, with the current
  one in bold. A tap on a track plays it, unless the amplifier is on another input (then only a hint
  appears, as in the queue).
- **Classic layout and phone:** A tap on the cover switches the meters on and off. In landscape they sit on the
  right below the controls, and the layout stays as without
  them. On the phone they sit side by side below a smaller cover.
- Each device remembers whether the meters are on.
- **Color:** A tap on the meters switches to the next color: accent (the cover's color), amber with accent, amber,
  white, blue, then **digital**: LED bars for left and right as on studio gear, holding the peak for a second, and last
  **spectrum**: 32 bars from bass (40 Hz) to treble (16 kHz) in the accent color, with briefly held peaks. Each
  device remembers the choice; `?vustyle=accent`, `amberAccent`, `amber`, `white`, `blue`, `digital` or `spectrum` sets it. Amber is
  the default.

The needle follows the level quickly (adjustable: classic and slow, about 300 ms to the value with slight overshoot). The lamp in the
middle lights once the needle is past 0 VU and stays on for a second. On pause the needles sink slowly.

**Setup:** The VU meter needs an extra MPD output of type `fifo`. With the plugin, the **VU meter** switch on the plugin's
settings page is all it takes (default: on). Xplorio does not write `mpd.conf` itself. It hands the output to Volumio
through its interface for plugins (`registerConfigCallback`), and Volumio appends it every time it rewrites `mpd.conf`,
so it survives saving the playback settings and Volumio updates. Switching it on or off restarts MPD once. When the
plugin is removed, the output goes with the next rewrite.

**By hand** (without the plugin, or when the plugin page says Volumio lacks that interface): the block goes into
Volumio's template `/volumio/app/plugins/music_service/mpd/mpd.conf.tmpl` (not `/etc/mpd.conf`, which Volumio
rewrites); then save the playback options in Volumio. If a VU output is already in the template, the plugin adds no
second one.
```
audio_output {
  type    "fifo"
  name    "VU"
  path    "/tmp/mpd-vu.fifo"
  format  "44100:16:2"
  enabled "no"
}
```
- **`name`** must contain "VU". Xplorio never reads other fifo outputs, such as Snapcast's.
- **`format`** must be fixed: 16, 24 or 32 bit, 1 or 2 channels. 44.1 kHz/16 bit is plenty for the meter.
- **`enabled "no"`:** The tag service switches the output on only while someone is looking at the meters, and off
  again 5 seconds later. If it is on with nobody watching (for example after MPD restarts), the tag service switches it
  off within a minute.
- By hand: a Volumio update overwrites the template; add the block again afterwards, or use the plugin's switch.

Without this output the "VU" button and the tap on the cover are missing. The main output to the DAC stays unchanged and
bit-perfect.

**URL option `vu=`** (remembered per device, like `layout=`):
- `xplorio.html?vu=true`: VU meter on (default once the output exists)
- `xplorio.html?vu=false`: VU meter off
- `xplorio.html?vu=nodsd`: off while a DSD file plays. Otherwise MPD has to convert DSD to PCM for the fifo, which can
  push a weak player (MX-Stream) to its limit. The meters then read "off for DSD".
- `xplorio.html?vu=demo`: needles driven by a simulated signal, without a fifo, for a look
- `xplorio.html?vustyle=blue`: color of the meters (`accent`, `amberAccent`, `amber`, `white`, `blue`, `digital`, `spectrum`), also remembered per device

**Fine-tuning** in `web/config.local.js`:
- `VU_REF_DBFS` (default `-8`; with the plugin, **VU meter: 0 VU equals** on its settings page): the level (dBFS RMS) shown as 0 VU.
  Measured as studio meters do (AES17): a sine reads the same as its peak, so with `-18` a sine peaking at -18 dBFS sits
  exactly at 0 VU. The fifo gets the sound **after** ReplayGain: with ReplayGain on, every track sits at about -18 LUFS
  and `-18` fits. Without ReplayGain most current recordings sit at -5 to -9 dBFS and the default `-8` fits. If the
  needles often hit the stop, raise it; if quiet recordings (classical, older CDs) barely move them, lower it.
- `VU_RG_OFF_DB` (default `0`; with the plugin, **VU meter: without ReplayGain**): if `VU_REF_DBFS` is set for
  ReplayGain (about `-18`), the needles swing much further without it. While MPD's ReplayGain mode is off (also with
  "Mixes only" while an album plays in order), this value is added, e.g. `-6`. With `'auto'` (**Automatic**) it is the track's ReplayGain value
  (album in order, track in shuffle), so the needles stand as with ReplayGain. Applies to tracks from the own library.
- `VU_NEEDLE` (default `'fast'`; with the plugin, **VU meter: needle**): `'fast'` follows the level almost at once,
  `'classic'` is slow like a real VU meter (about 300 ms to the value, slight overshoot).
- `VU_DELAY_MS` (default `400`; with the plugin, **VU meter: delay**): MPD fills the fifo before the sound goes through the buffer to the DAC. The needles
  wait this long so they match the sound. If they run ahead of the sound, raise it; if they lag, lower it. When the
  device plays the stream itself (playback on the phone, `player=remote`), Xplorio measures that stream's lag and waits
  as long, as for synced lyrics; the value does not apply then.

Good to know: The levels come from the tag service as Server-Sent Events (`GET /vu`), 40 values per second, only
while the meters are visible. Spotify Connect, AirPlay and Bluetooth bypass MPD; the needles stay down then.

## Volumio 2

The plugin store for Volumio 4 only takes plugins for Debian bookworm. The plugin also runs on Volumio 2 (e.g. MX-Stream);
there it is installed and updated with [`xplorio-deploy`](#installing). Differences:

- **Python:** Volumio 2 has Python 2.7, Volumio 4 Python 3; `tags.py` runs with both, and the Tag Service includes mutagen.
- **Information texts:** Volumio 4 only provides artist and album information with a subscription; the app therefore retrieves it from Wikipedia, with a Last.fm key also from Last.fm (see [Artist and Album Information](#artist-and-album-information)).
- **ReplayGain in m4a (ALAC, AAC):** Volumio 2's libav 11 only reads ReplayGain in m4a under the domain
  `org.hydrogenaudio.replaygain`, not under the usual `com.apple.iTunes`, so MPD plays such files without ReplayGain.
  `sudo bash tools/libav-m4a-replaygain.sh apply` changes that one domain in the library to `com.apple.iTunes` (backup
  in `/data/xplorio/libav-backup`, then MPD restarts). Without an argument the script only shows the state; `rollback`
  brings the original back. A package update of libav would overwrite the patch. Volumio 4 reads both domains.
- **Not tested under Volumio 4:** Rotel Bridge and TIDAL Watchdog.

## Without Volumio: MPD only
Xplorio can drive MPD on its own instead of Volumio. For the Mac there is a ready-made program
([As a Mac program](#as-a-mac-program), the recommended way): it starts everything itself and has a settings page.
For Windows there is a ready-made start script ([On Windows](#on-windows)).
This section describes the mode underneath, for your own systems set up by hand, such as a Linux computer or Raspberry Pi
with MPD and without Volumio, or for development.

**Setting up by hand:** install MPD, Node.js (18 or newer) and Python 3 with `mutagen`. Set
`window.APP_CONFIG.PLAYER = 'mpd';` in `web/config.local.js`. Then start two services (both from the Xplorio folder,
ideally as system services, e.g. systemd):
- Tag service: `cd tags && XPLORIO_PLAYER=mpd MPD_HOST=127.0.0.1 MPD_PORT=6600 MPD_CONF=/etc/mpd.conf MUSIC_ROOT=<music folder> TAGS_DATA=<data folder> node tag-service.js`
  (port 8766; `MUSIC_ROOT` is MPD's `music_directory`, Xplorio needs write access there for tags and covers).
- Web server: `HTTP_PORT=4040 node server/xplorio-server.js`, then open `http://<computer>:4040/` in the browser.

Playback, queue, volume, shuffle and repeat then go through the tag service (`/mpd/state`, `/mpd/queue`, `/mpd/cmd`,
live changes via `/mpd/events`), covers come from MPD itself (image in the folder or in the file), and the history keeps
counting. Search, artist, album, genre and folder views and MPD playlists come from MPD through the tag service
(`/mpd/browse`, `/mpd/search`, shaped like Volumio's answers). Own lists (favourite tracks, "My stations", smart
playlists) live in the data folder, TIDAL signs in on its own.

Only with the Mac program, on Windows and with Xplorio4Linux: the settings page (music folders, streaming, scrobbling, analysis, amplifier, backup and update) and, on the
"Playback" page, audio output and AutoDJ;
set up by hand, these are set directly in `mpd.conf` and `config.local.js`. Not included: streaming services other than
TIDAL, Qobuz and HIGHRESAUDIO (i.e. Spotify). With Volumio (the default) nothing changes.

### As a Mac program
**Install:** once in the Terminal, as your normal user (not with `sudo`):

```
curl -fsSL -o xplorio-mac.sh https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/mac/install.sh
bash xplorio-mac.sh
```

(macOS comes with `curl` but not `wget`; with `wget` from Homebrew or MacPorts use `wget -O xplorio-mac.sh …` with the
same address.) The script
1. checks Apple's command line tools (swiftc, to build the program) and starts their installation if needed (window
   “Install”, the script waits),
2. checks MPD, mpc and Node.js (18 or newer) and installs what is missing: with Homebrew or MacPorts, whichever is there.
   If both are there it asks which (Enter takes the better fit). If neither is there it offers the one that fits and
   installs it after asking: **Homebrew** on Macs with Apple silicon and macOS 15 or newer, **MacPorts** on Intel Macs
   and older macOS (Homebrew no longer properly supports either). With MacPorts it takes the newest Node.js that
   installs (`nodejs22`, else `nodejs20`, `nodejs18`),
3. downloads Xplorio from GitHub and runs `tools/mac/make-app.sh` (see below): the first time a window asks for the
   music folder, then **Xplorio.app** is built in Applications. At the end it opens Xplorio.

Options: `--music <folder>` (no folder window), `--brew` or `--port` (install with this one, no question), `--yes` (no
questions), `--branch <branch>` (another branch on GitHub), `--no-open`. If ffmpeg is missing the script says so (TIDAL
then plays AAC only; add it with `brew install ffmpeg` or `sudo port install ffmpeg`). Running the script again updates
Xplorio; the settings stay. Later, updating also works on the settings page (card “Update Xplorio”).

**By hand:** `bash tools/mac/make-app.sh` (in the downloaded Xplorio folder, after `brew install mpd mpc node`; on Macs Homebrew no longer supports, with MacPorts: `sudo port install mpd mpc nodejs22`) builds **Xplorio.app**
in Applications: its own window with Xplorio and its own icon. Opening it starts MPD, the tag service and the web
server; closing the window (or ⌘ Q) stops all three. The first time the script asks for the music folder; a test setup
in `~/xplorio-mpd` is taken over with its library and history. Settings live in `~/Library/Application Support/Xplorio`
(`xplorio.conf`, `config.local.js`, `mpd/`), logs in `~/Library/Logs/Xplorio`. For a newer version run the script again
from the new folder; the settings stay. The program is compiled on the Mac itself (swiftc from Apple's command line tools).

**Empty window with another address** (e.g. `mxstream.local:4040`), node not running: the Mac opened another program
called “Xplorio”, usually a Safari web app for Xplorio on Volumio (“Add to Dock”). The script points it out; delete or
rename that web app and open Xplorio from Applications.

**Settings** (gear → Settings, only without Volumio) replace the plugin's settings page:
- **Music folders:** add or remove folders as links under INTERNAL, USB or NAS (only the link is removed, never music).
  MPD reads the library again afterwards.
- **Audio analysis:** link `essentia.jsonl` (best the file `analyse.py` writes: every new analysis counts at once) or
  upload a copy. A copy there before is kept as `essentia.jsonl.bak`.
  **Analyse on this Mac** runs `analyse.py` (included in the app) over all music folders with low priority (`nice`)
  and writes into this file (into the linked one, if it is a link). Only new and changed tracks; stopping it or quitting
  Xplorio is fine at any time, the next run continues there. Optionally every night at 3 am. Needs Python with Essentia
  ([see below](#audio-analysis-with-essentia-optional-on-a-mac-or-windows-pc)); the app takes the first `python3.11`,
  `python3.12` … from Homebrew or MacPorts that can load `essentia` (`XPLORIO_PYTHON` in `xplorio.conf` picks one).
  On old Intel Macs without AVX2, with MacPorts: `sudo port install python311 py311-pip libsdl2`, then
  `python3.11 -m pip install --user "essentia-tensorflow==2.1b6.dev1110" "numpy<2" mutagen`.
- **Import music:** "Import music …" picks a folder, then the destination (one of the music folders) and copy or
  move. It ends up under `<music folder>/import/<folder name>`; MPD reads it, Xplorio checks the tags (missing artist,
  album, title, track number, genre, year; albums without `cover.jpg`/`folder.jpg`). Folders without title, artist or
  album are recognised as under [Recognise album](#recognise-album): if the disc ID matches exactly, the tags are written
  at once (with "Undo" in the result), otherwise the best match is shown with its probability and "Use"; "Check in the
  tag editor" shows all matches. If tags are still missing then, the import stops before ReplayGain and the audio
  analysis (the analysis would skip these tracks) and opens the tag editor with the folder; "Continue with ReplayGain and
  analysis" in the result carries on. Otherwise, when switched on and installed, it runs rsgain and the audio analysis on this folder only. Moving to another drive deletes the source only
  once everything has arrived.
- **ReplayGain (rsgain):** "Add ReplayGain tags" runs `rsgain easy -S` over all music folders (only albums without
  tags) with low priority, optionally every night at 2 am (the audio analysis then starts from 3 am, once rsgain is
  done). Needs rsgain (`brew install rsgain`) and write access to the music. The files rsgain changes are taken over by
  the audio analysis with their new size and time, without analysing them again; MPD then reads the library.
- **Backup:** copies Xplorio's own data (data folder with analysis, history, ratings, smart playlists, check results)
  and the settings (`xplorio.conf`, `config.local.js`, `mpd.conf`, MPD's playlists) to
  `<target folder>/Xplorio-Sicherung/<date>`, with a button or every night at 1 am. Unchanged files are hard links to the
  previous backup, yet each one is complete; the last 7 are kept. Caches (artist photos, radio covers, TIDAL cache,
  track lists) and sign-ins (`tidal.json`, `qobuz.json`, `hra.json`, `lastfm.json`, `keys.json`, `admin.json`) are left out. To restore: quit
  Xplorio, copy `daten/` of a backup into the data folder (`TAGS_DATA` in `xplorio.conf`), start Xplorio and sign in to
  TIDAL, Qobuz, HIGHRESAUDIO and Last.fm again.
- **Update Xplorio:** shows the installed version (commit, from `update.json` in the settings folder) and the newest
  commit of the branch on GitHub. "Update now" runs `xplorio-update.sh` (inside the app): downloads the zip, quits
  Xplorio, rebuilds the app and starts it again. The log is in `~/Library/Logs/Xplorio/update.log`; if something fails,
  the previous version starts again. Another branch: enter it on the card (empty = default).
- **Last.fm:** API key and secret (stored in `keys.json` in the data folder).
- **Password:** for the services on the "System" page and the file manager (which only works with a password).
  Changing it needs the current one; a new one logs out all other devices.
- **Audio output** (gear → Playback, at the top): “Find devices” adds every sound device of the Mac as an MPD output to `mpd.conf` (MPD restarts
  briefly), plus “System output”, which follows the Mac's sound output (AirPlay too). One output plays at a time.
  “Exclusive” (`hog_device`) reserves USB DACs and the like for Xplorio; the sample rate then follows the music.
  “Software volume control” off (`mixer_type "none"`): MPD plays at 100 % and leaves the samples untouched
  (bit-perfect); the amplifier or DAC sets the volume. “DSD as DoP” (`dop`) sends DSD files unchanged to USB DACs, only for DACs with DoP (others play noise).
  The system output, AirPlay and Bluetooth keep MPD's volume.
  With the Rotel control the volume slider sets the amplifier only while an output that leads into the amplifier plays
  (e.g. the USB DAC into the amplifier); through any other (system output, AirPlay, Bluetooth, Mac speakers, HDMI to a
  TV or surround receiver) it sets MPD's volume, and the amplifier's power button, remote control and input display
  disappear. Which outputs lead into the amplifier is set in the Rotel card under "Rotel is connected to"; "Automatic"
  takes all device outputs except HDMI, AirPlay, Bluetooth and the Mac speakers.
  A Marantz receiver (so far the NR1506) is controlled the same way: "Marantz receiver" card in the Mac settings, enter
  its address, and on the receiver set "Network Control" under Network to "Always On". Xplorio then controls the
  Marantz while it plays over HDMI (or the outputs chosen under "Marantz is connected to") and the Rotel for the others.
  The tag service runs a second bridge for it (port 8767).
  “DSD through ffmpeg” switches off MPD's own DSD decoders (`dsf`, `dsdiff`) in `mpd.conf`; ffmpeg then converts DSD
  to PCM. Needed with MPD 0.24.0 from MacPorts, whose DSD decoder only produces noise on the Mac; needs an MPD with
  ffmpeg (`sudo port upgrade --enforce-variants mpd +mad +ffmpeg`), otherwise the switch does not appear. Fixed from MPD 0.24.19 on (not yet in MacPorts; script `mpd-neu.sh` with the guides).
  “Decode HDCD” (Automatic/Off): in the background Xplorio checks the first track of each album in CD format with
  ffmpeg's `hdcd` filter (up to 5 minutes, low priority, result in `hdcd.json`). Albums with HDCD codes show the “HDCD”
  badge in versions and the player, on every system with ffmpeg, Volumio too. If an album uses HDCD audibly (Peak
  Extend or gain adjustment), Xplorio switches to a second output to the same device for that album (“<name> · HDCD”,
  with `filters "HDCD"` and without ReplayGain) and back afterwards; everything else stays bit-perfect. Needs an MPD
  with libavfilter (MacPorts with `+ffmpeg`, Homebrew; not mpd.exe from musicpd.org), otherwise the switch does not
  appear. It switches itself on once the first album with an HDCD effect is found (MPD restarts once for it, only while
  nothing plays). Off if the DAC decodes HDCD itself.
  These switches and the “Buffer” (`audio_buffer_size`: default 4 MB, 16, 32, 64 or 128 MB, against dropouts at high rates and
  with slow disks) are under the folding “Expert settings”.
  MPD cannot open Bluetooth devices itself (OSStatus -10851): they play through “System output”, “Use” makes them the
  Mac's sound output.
- **Rotel amplifier:** on/off, address and model (`ROTEL`, `ROTEL_HOST`, `ROTEL_MODEL` in `config.local.js`). The tag
  service then runs the Rotel bridge (`rotel/rotel-bridge.js`, port 8765) itself and restarts it after every change;
  input names (`ROTEL_INPUTS`) and own profiles as on Volumio, as own lines in `config.local.js`.
- **Interface:** effects “Light” (`EFFECTS: 'lite'`: no blurred cover in the background, no frosted glass, VU meter at
  30 instead of 60 frames a second; saves a lot of processing power on older Macs), language, appearance, history, release dates, artist names, moods, colour, M4A check, further hosts, VU meter (0 VU level, needle, delay).
  Stored in `config.local.js`; own lines below `/* ---- own additions (kept) ---- */` stay.

Without Volumio Xplorio also takes over:
- **Radio:** search stations on radio-browser.info, tap plays, **+** saves to “My stations” (`radio-favourites.json` in the data folder). TuneIn addresses from Volumio (`opml.radiotime.com/Tune.ashx?id=…`) and `.pls` and `.m3u` addresses are resolved to the actual stream when played.
- **Favourites** (thumbs up): as the MPD playlist “Xplorio Favoriten” (hidden in the playlist list).
- **Smart playlists:** the same rules and editor as with the plugin; the tag service evaluates them and writes MPD
  playlists (after saving, when the library changes, and once a day). Rules in `smart-playlists/smart_playlists.txt`
  in the data folder (a copied file is picked up after about 2 minutes). MPD needs `playlist_directory` for this (added by `make-app.sh`).
- **Endless playback (AutoDJ):** ∞ on the repeat button or the card under gear → Playback. When 3 or fewer tracks are left
  after the one playing, the tag service adds a track by a similar artist (Last.fm, needs the API key) from your own
  library. As in the plugin: recent artists and tracks are not repeated right away, exclude keywords (title or album)
  and a maximum length. It pauses while repeat is on.
- **VU meter:** `make-app.sh` adds the fifo output “VU” (`44100:16:2`, off) to `mpd.conf`; the tag service switches it on
  only while someone looks at the needles. MPD restarts once after that.
- **System page:** MPD, tag service, web server and (when switched on) the Rotel bridge with “Restart”; password only if
  one is set. No restart or power-off of the Mac.
- **TIDAL:** with your own TIDAL account (card “TIDAL” on the settings page: **Sign in to TIDAL** shows a code that you
  confirm at link.tidal.com; no password in Xplorio). Then the search gives TIDAL hits, artist and album pages, and
  playing puts the tracks into MPD's queue. The building blocks come from Michal Tamas' Volumio TIDAL plugin (MIT,
  `tags/tidal/`). MPD gets addresses of a small proxy on the Mac (`127.0.0.1:7780`, `TIDAL_PORT`): it fetches the stream
  only when the track plays, ffmpeg turns TIDAL's segments into one FLAC file and keeps it in the cache (`tidal-cache` in
  the data folder, 1 GB, `TIDAL_CACHE_MB`). Seeking works once a track has fully loaded. Quality (Max/hi-res, HiFi,
  AAC 320) and the number of search hits (10/20/50) on the card. Needs Node 18 or newer and ffmpeg (`brew install
  ffmpeg` or `sudo port install ffmpeg`); without ffmpeg AAC only. Of the login only the refresh token is kept, in `tidal.json` in the data
  folder (readable by the user only); access token, account ID and country stay in memory.
- **Qobuz:** with your own Qobuz subscription (card “Qobuz”: **Sign in to Qobuz**, then open Qobuz' sign-in page and sign
  in there; Qobuz sends the browser back to the tag service (`/mpd/qobuz/oauth`), which completes the sign-in. If that
  page does not load, copy its address from the address bar into the field on the card). No password in Xplorio.
  Search, artist pages (albums, EPs and singles, appearances, similar artists), album and playlist pages, your own
  collection and new releases. Qobuz no longer hands out keys of its own: like upmpdcli, qobuz-dl and streamrip, Xplorio
  takes the app ID, signing secret and OAuth key from Qobuz' web player (play.qobuz.com) and remembers them. Playback:
  MPD gets addresses of a small redirector on the computer (`127.0.0.1:7781`, `STREAMS_PORT`), which asks Qobuz for the
  (signed, short-lived) address of the FLAC file only when the track plays and sends MPD there. No ffmpeg, no cache,
  seeking works right away. Quality (hi-res up to 192 kHz, up to 96 kHz, CD, MP3 320) and search hits on the card. Qobuz'
  token is kept in `qobuz.json` in the data folder (readable by the user only). MPD's own Qobuz plugin is not needed (it
  can only play, not search, and is missing from most builds).
- **HIGHRESAUDIO:** with your own HIGHRESAUDIO subscription (card “HIGHRESAUDIO”: e-mail and password, **Sign in**).
  Through the same interface as HIGHRESAUDIO's apps, Volumio and upmpdcli. Search (finds albums; HIGHRESAUDIO has no artist
  pages), album pages, categories, HIGHRESAUDIO's playlists and your own collection (albums, tracks, playlists). Playback
  through the same redirector (`127.0.0.1:7781`) in original quality. HIGHRESAUDIO ends a session after 30 minutes
  without use; Xplorio keeps it alive and otherwise signs in again. For that, e-mail and password stay in `hra.json` in
  the data folder (readable by the user only, not in the backup).

### On Windows
Xplorio4Win starts the same as the Mac program on Windows 10 and 11: MPD (`mpd.exe`), tag service and web server, and opens
Xplorio in the browser. Tested on Windows 10 and 11 x86 on a MacBook Air (Boot Camp) and on Windows 11 (ARM) in a virtual machine.

**Set up once:**
1. Install **Node.js** (LTS) from [nodejs.org](https://nodejs.org).
2. Install **Python 3** from [python.org](https://www.python.org/downloads/windows/), ticking “Add python.exe to PATH”
   (for the tag editor and covers from the files; Xplorio brings mutagen along).
3. **MPD:** download `mpd.exe` from [musicpd.org/download/win32/0.23.9](https://www.musicpd.org/download/win32/0.23.9/)
   and copy to `%LOCALAPPDATA%\Xplorio\mpd\mpd.exe`. Not 0.25: that Windows build lacks FLAC and crashes on
   M4A files with an embedded cover.
4. Download **Xplorio** as a ZIP from GitHub and unpack it, e.g. to `%LOCALAPPDATA%\Xplorio\xplorio-main`.
5. In the `tools\win` folder double-click `xplorio-start.bat` once. A desktop shortcut “Xplorio” with its icon
   appears; after that a double-click on it is enough. If Windows asks about the firewall for Node.js: allow.
6. In Xplorio, add the music folder under gear → Settings → Music folders (e.g. `C:\Users\<name>\Music`).

**Options** of `xplorio-start.bat`: `-Music <folder>` (link a music folder under USB right away, only needed without
the settings page), `-Update` (rescan the music), `-Exclusive` (WASAPI exclusive,
bit-perfect to a USB DAC), `-Device <name>` (output device; the names are in `mpd.log` after the first playback),
`-Mpd <path>` (another mpd.exe), `-Desktop` (create the shortcut again). Enter in the window stops everything.

**Where things are:** all under `%LOCALAPPDATA%\Xplorio`: `daten\` (MPD database, playlists), `xplorio-daten\`
(history, ratings, analysis), `musik\USB` (link to the music folder), `mpd.conf` (rewritten on every start), `logs\`
(`mpd.log`, `mpd-version.txt`, `tags-fehler.log`, `web-fehler.log`).

**Audio output:** gear → Playback → “Audio output” → “Find devices” adds every active Windows playback device (from the
registry, with the name WASAPI knows) as an MPD output, plus “System output” (Windows' default device, shared).
Exclusive, volume on the amplifier and DoP per device as on the Mac. From then on the settings page owns the output:
`mpd.conf` stays as it is on start, `-Device` and `-Exclusive` no longer apply.

**Bit-perfect:** choose a USB DAC and turn on “Exclusive” (before: `-Exclusive`), and in the Windows sound settings for
the DAC under “Advanced” tick “Allow applications to take exclusive control of this device”. WASAPI is built into
Windows, nothing to install. In a virtual machine exclusive mode usually does not work.

**VU meter and spectrum:** Windows has no fifo output. Instead the start script adds an httpd output “VU” with the wave
encoder on `127.0.0.1:8001` only; the tag service reads the same PCM there and turns it on only while someone watches.
It does not show up as a stream for the phone.

**ReplayGain (rsgain), import and backup** work as on the Mac. rsgain: unpack the Windows ZIP from the
[release page](https://github.com/complexlogic/rsgain/releases) into `%LOCALAPPDATA%\Xplorio\rsgain\` (or have
`rsgain.exe` on the PATH).

**Rotel and Marantz:** enter them under gear → Settings as on the Mac; the tag service starts the bridge (`rotel/rotel-bridge.js`) itself and ends it with Xplorio. On the first start the Windows firewall may ask about Node.js (port 8765 or 8767), so that iPad and phone can reach the bridge.

**No sleep while listening:** while music plays, Xplorio keeps the PC awake (like `caffeinate` on the Mac); the screen may still turn off.

**Updating:** gear → Settings → “Update Xplorio” shows the installed and the newest version on GitHub (branch `main`).
“Update now” downloads the zip, stops Xplorio, replaces the files in the Xplorio folder (`config.local.js`, music and
data stay) and starts Xplorio again in a new window. Log: `logs\update.log`. By hand:
`powershell -ExecutionPolicy Bypass -File tools\win\xplorio-update.ps1 -Branch main`.
**Music folders** can be added there too (a path like `C:\Users\<name>\Music` or “Choose …”); on Windows one folder
per place (INTERNAL, USB, NAS). Windows links a network drive (e.g. `Z:\Music`) only with Developer Mode turned on
(Settings → System → For developers); without it Xplorio says so when adding the folder.

**Notes:** Windows locks files that are playing: tags of the current track can only be saved after stopping. Audio analysis runs through WSL:
there is no Essentia for Windows, but the Linux one runs in WSL. Install it once as described under audio analysis
(`wsl --install`, then in Ubuntu a venv `~/mx-essentia` with `essentia-tensorflow` and `mutagen`); gear → Settings →
“Analyse on this PC (through WSL)” then starts, stops and schedules it like on the Mac (other Python: `XPLORIO_WSL_PYTHON`;
the music must be on a drive with a letter; a mapped network drive such as `Z:` is mounted in WSL by Xplorio itself before the run, shares without a letter do not work). On the System page MPD, tag service, web server and the amplifier bridge can be restarted as on the Mac. When a USB DAC is switched off and on again, Xplorio opens its output again by itself (Windows audio devices checked every 5 s with `reg query`).

### On Linux
Xplorio4Linux runs on a Linux computer without Volumio (Debian, Ubuntu, Raspberry Pi OS, Fedora, Arch, openSUSE, Alpine), also
on a Raspberry Pi without a screen, with the same settings page and update as the Mac program and Xplorio4Win. Tested
on Ubuntu 24.04 (in a virtual machine).

**Install:** once in a terminal, as your normal user (not with `sudo`):

```
wget -O xplorio-linux.sh https://raw.githubusercontent.com/Celindir69/xplorio/main/tools/linux/install.sh
bash xplorio-linux.sh
```

The script downloads Xplorio from GitHub, offers to install what is missing (MPD, mpc, Node.js 18 or newer, Python 3,
ffmpeg; it asks first and uses `sudo`), asks for the music folder (may be left empty and set on the settings page) and
sets up MPD, the tag service and the web server as systemd user services (`xplorio-mpd`, `xplorio-tags`, `xplorio-web`,
together `xplorio.target`) that start with the computer, also without logging in (`loginctl enable-linger`). If the
system's own MPD (package `mpd`) runs, it offers to switch it off (it holds port 6600 and the sound card). Then open
`http://localhost:4040/`, or `http://<computer>:4040/` on phone and tablet. Everything else: gear → settings.

**Start and quit:** the “Xplorio” icon on the desktop and in the menu starts Xplorio if needed and opens it in the browser.
Quit: right click on the icon → “Xplorio beenden”, “Quit” on the System page, or `xplorio stop` in a terminal (`xplorio`
also knows `start`, `restart`, `status`, `open`, `update`, `uninstall`; it lives in `~/.local/bin`).

**Shut down the computer:** gear → “Quit Xplorio” and the System page also offer “Shut down computer” and “Restart
computer”, handy without a screen. For this the install script asks once for a sudo rule (`/etc/sudoers.d/xplorio-power`)
or doas rule (`/etc/doas.d/xplorio-power.conf`) that allows exactly `poweroff` and `reboot`; add it later with
`bash ~/.local/share/xplorio/app/tools/linux/install.sh --power`.

**USB sticks without a desktop (Alpine and others without systemd):** nothing mounts them. The install script offers to
do it like Volumio: every stick plugged in shows up under USB with its name (a drive of its own, with a trash), MPD reads
it, and it disappears when pulled (a rule for mdev or udev, `/usr/local/sbin/xplorio-usbmount`). The place USB must not
be a music folder for this; add it later with `bash ~/.local/share/xplorio/app/tools/linux/install.sh --automount`.

Options: `--music <folder>`, `--branch <branch>`, `--yes` (no questions), `--uninstall` (removes services and program;
settings, library and history stay).

**Where things are:** `~/.local/share/xplorio`: `app/`, `mpd/`, `daten/`, `musik/`, `logs/`, `config.local.js`,
`xplorio.conf`; the services in `~/.config/systemd/user` (`systemctl --user restart xplorio.target`).

**Audio output:** “Find devices” adds every ALSA sound card as an MPD output (device `hw:…`, straight to the card),
plus “System output”: PulseAudio or PipeWire with a desktop (Bluetooth too), else ALSA's default device. A device output
has the card to itself, so there is no “exclusive” switch; bit-perfect with “volume on the amplifier”.

**Update:** gear → settings → “Update Xplorio” (branch `main`); if the new version does not start, the old one keeps
running. Log: `logs/update.log`. By hand: `bash ~/.local/share/xplorio/app/tools/linux/xplorio-update.sh`.

**Without systemd (Alpine Linux with OpenRC, Void, Devuan …):** the same script. Instead of systemd,
`tools/linux/xplorio-svc.sh` starts MPD, tag service and web server (each in a process group of its own, again after a
crash); the service files are in `~/.local/share/xplorio/dienste`. They start with the computer through OpenRC
(`/etc/local.d/xplorio.start`, service `local`; the script asks). On Alpine, first as root:

```
apk add bash sudo                      # or doas instead of sudo
# in /etc/apk/repositories enable the …/community line (remove the #), then:
apk update
addgroup <user> audio                  # access to the sound card
echo '<user> ALL=(ALL) ALL' > /etc/sudoers.d/<user>
```

Then log in again as the user and install as above (BusyBox `wget` does https). The script installs the rest (MPD, mpc,
Node.js, Python 3, ffmpeg) with `apk add`. Also on 32-bit computers (Atom netbooks, `x86`): Alpine still builds Node.js
for them. Without a desktop, open `http://<computer>:4040/` in the browser of another device. No sleep inhibit
(`systemd-inhibit` is missing), no audio analysis (Essentia needs glibc).

**Audio analysis:** a Python environment with Essentia (64-bit Intel/AMD only):
`python3 -m venv ~/.local/share/xplorio/essentia && ~/.local/share/xplorio/essentia/bin/pip install essentia-tensorflow mutagen`.
