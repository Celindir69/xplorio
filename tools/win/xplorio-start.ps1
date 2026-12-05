# Xplorio unter Windows (Test-Stand): startet MPD (mpd.exe, WASAPI), den Tag-Dienst und den Webserver und oeffnet
# Xplorio im Browser. Enter im Fenster beendet alles wieder.
#   powershell -ExecutionPolicy Bypass -File xplorio-start.ps1
# Die Musikordner traegt man in Xplorio ein (Zahnrad -> Einstellungen -> Musikordner).
# Optionen:
#   -Music <Ordner>     Musikordner gleich hier unter USB verknuepfen (nur noetig ohne Einstellungsseite)
#   -Mpd <mpd.exe>      Pfad zu mpd.exe (Standard: %LOCALAPPDATA%\Xplorio\mpd\mpd.exe)
#   -Exclusive          WASAPI exklusiv (bit-perfect am USB-DAC; in einer virtuellen Maschine meist nicht moeglich)
#   -Device <Name>      Ausgabegeraet fuer MPD (Standard: Windows-Standardausgabe). Die Namen stehen nach dem ersten
#                       Abspielen in %LOCALAPPDATA%\Xplorio\logs\mpd.log ("enumerate")
#   -Update             Musik neu einlesen
#   -Desktop            Verknuepfung "Xplorio" mit Symbol auf dem Desktop neu anlegen (beim ersten Start automatisch)
# Daten, Einstellungen und Protokolle: %LOCALAPPDATA%\Xplorio. Nur Windows PowerShell 5.1 und Node.js noetig.
param(
  [string]$Music = '',
  [string]$Mpd = '',
  [switch]$Exclusive,
  [string]$Device = '',
  [switch]$Update,
  [switch]$Desktop
)
$ErrorActionPreference = 'Stop'
trap { Write-Host "Fehler: $_ (Zeile $($_.InvocationInfo.ScriptLineNumber))" -ForegroundColor Red; Read-Host 'Enter zum Beenden'; exit 1 }
$App  = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path          # die Xplorio-Dateien (xplorio.html, web, server, tags)
$Base = Join-Path $env:LOCALAPPDATA 'Xplorio'
$Data = Join-Path $Base 'daten'; $Logs = Join-Path $Base 'logs'; $Root = Join-Path $Base 'musik'; $Run = Join-Path $Base 'run'
$MpdPort = 6600; $TagsPort = 8766; $WebPort = 4040
foreach ($d in @($Base, $Data, $Logs, $Root, $Run, (Join-Path $Data 'playlists'), (Join-Path $Base 'xplorio-daten'))) {
  if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null }
}
$StartLog = Join-Path $Logs 'start.log'                                 # was der Start gesehen und getan hat (die Sitzung davor: start-vorher.log)
try { if (Test-Path $StartLog) { Move-Item -Force $StartLog (Join-Path $Logs 'start-vorher.log') } } catch { }
function Note($t) { try { [IO.File]::AppendAllText($StartLog, ("{0:yyyy-MM-dd HH:mm:ss} {1}`r`n" -f (Get-Date), $t)) } catch { } }
function Say($t) { Write-Host $t; Note $t }
function RunFor($exe, $argList, $secs) {                                # kurzes Hilfsprogramm, haengt es, wird es beendet
  $o = Join-Path $Run 'kurz-out.txt'; $e = Join-Path $Run 'kurz-err.txt'
  try {
    $p = Start-Process -FilePath $exe -ArgumentList $argList -NoNewWindow -PassThru -RedirectStandardOutput $o -RedirectStandardError $e
    if (-not $p.WaitForExit($secs * 1000)) { try { $p.Kill() } catch {}; return $null }
    return ((Get-Content $o -Raw -ErrorAction SilentlyContinue) + (Get-Content $e -Raw -ErrorAction SilentlyContinue))
  } catch { return $null }
}
Say 'Xplorio startet ...'
function Fwd($p) { return ($p -replace '\\', '/') }                    # MPD liest Pfade mit / auch unter Windows
function Up($port) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); return $true } catch { return $false } finally { $c.Close() }
}
function WaitUp($port, $secs) {
  for ($i = 0; $i -lt $secs * 2; $i++) { if (Up $port) { return $true }; Start-Sleep -Milliseconds 500 }
  return $false
}
function MpdSay($cmd) {                                                 # ein Befehl an MPD, die Antwort als Text
  $c = New-Object Net.Sockets.TcpClient('127.0.0.1', $MpdPort)
  try {
    $s = $c.GetStream(); $r = New-Object IO.StreamReader($s); $w = New-Object IO.StreamWriter($s)
    [void]$r.ReadLine(); $w.Write("$cmd`n"); $w.Flush()
    $out = @(); while ($true) { $l = $r.ReadLine(); if ($l -eq $null -or $l -eq 'OK' -or $l -like 'ACK*') { $out += $l; break }; $out += $l }
    return ($out -join "`n")
  } finally { $c.Close() }
}
# MPD sauber beenden ("kill"): nur so schreibt es seinen Stand (Warteschlange, Titel, Position) in daten\state. Mit
# Stop-Process -Force stirbt es ohne zu speichern, und beim naechsten Start stehen Titel und Cover einer frueheren Sitzung da
function MpdQuit($secs) {
  if (-not (Up $MpdPort)) { return $true }
  try { [void](MpdSay 'kill') } catch { }                               # MPD schliesst die Verbindung ohne Antwort
  for ($i = 0; $i -lt $secs * 4; $i++) { if (-not (Up $MpdPort)) { return $true }; Start-Sleep -Milliseconds 250 }
  return $false
}
# Reste einer frueheren Sitzung: Startfenster, Tag-Dienst, Webserver und MPD von Xplorio, die noch laufen (Fenster mit X
# geschlossen, Update mit alter Fassung, Absturz). Sonst bleiben die Ports belegt und der Start bricht ab, oder der alte
# Tag-Dienst und Webserver laufen mit dem alten Code weiter. Fremde Programme bleiben unberuehrt
function XplorioLeftovers() {
  $all = @()
  try { $all = @(Get-CimInstance Win32_Process -ErrorAction Stop) } catch { try { $all = @(Get-WmiObject Win32_Process -ErrorAction Stop) } catch { return @() } }
  $mpdPath = ''; try { $mpdPath = [IO.Path]::GetFullPath($Mpd) } catch { }
  return @($all | Where-Object {
    $n = "$($_.Name)".ToLower(); $cl = "$($_.CommandLine)"
    if ($_.ProcessId -eq $PID) { return $false }
    if ($n -eq 'mpd.exe') { return (("$($_.ExecutablePath)" -ieq $mpdPath) -or ($cl.IndexOf($Conf, [StringComparison]::OrdinalIgnoreCase) -ge 0)) }
    if ($n -eq 'node.exe') { return ($cl -match 'tags[\\/]tag-service\.js|server[\\/]xplorio-server\.js') }
    if ($n -eq 'powershell.exe' -or $n -eq 'pwsh.exe') { return ($cl -match 'xplorio-start\.ps1') }
    return $false
  })
}
# wer auf einem Port lauscht (0: niemand)
function ListenPid($port) {
  try { $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1; if ($c) { return [int]$c.OwningProcess } } catch { }
  try {
    foreach ($l in (netstat -ano -p tcp)) { if ($l -match "^\s*TCP\s+\S+:$port\s+\S+\s+\S+\s+(\d+)\s*$" -and $l -match 'LISTEN|ABH') { return [int]$Matches[1] } }
  } catch { }
  return 0
}
function WaitPortsFree($secs) {
  for ($i = 0; $i -lt $secs * 4; $i++) {
    if (-not ((Up $MpdPort) -or (Up $TagsPort) -or (Up $WebPort))) { return $true }
    Start-Sleep -Milliseconds 250
  }
  return $false
}
function StopLeftovers() {
  $left = @(XplorioLeftovers)
  foreach ($p in $left) { Note "Rest gefunden: $($p.Name) PID $($p.ProcessId) $($p.ExecutablePath) | $($p.CommandLine)" }
  if ($left.Count) {
    Say 'Xplorio lief noch (alte Sitzung oder vor dem Update), wird beendet ...'
    if ($left | Where-Object { "$($_.Name)" -ieq 'mpd.exe' }) { Note "MPD kill: $(MpdQuit 10)" }   # erst sauber, damit der Stand gespeichert ist
    foreach ($kind in @('powershell.exe', 'pwsh.exe', 'node.exe', 'mpd.exe')) {    # das alte Startfenster zuerst: es soll nichts mehr beenden
      foreach ($p in ($left | Where-Object { "$($_.Name)" -ieq $kind })) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    }
    [void](WaitPortsFree 10)
  }
  # lauscht auf 6600 noch eine mpd.exe, die oben nicht erkannt wurde (anderer Pfad, Liste nicht lesbar): auch die ist
  # ein Rest von Xplorio. Ein anderes Programm auf dem Port bleibt, der Start meldet es dann
  foreach ($port in @($MpdPort, $TagsPort, $WebPort)) {
    if (-not (Up $port)) { continue }
    $id = ListenPid $port; $pr = $null
    if ($id) { $pr = Get-Process -Id $id -ErrorAction SilentlyContinue }
    $name = if ($pr) { $pr.ProcessName } else { '?' }
    $exe = ''; try { $exe = $pr.Path } catch { }
    Note "Port $port belegt von PID $id ($name) $exe"
    if ($pr -and (($port -eq $MpdPort -and $name -ieq 'mpd') -or ($port -ne $MpdPort -and $name -ieq 'node'))) {
      if ($port -eq $MpdPort) { Note "MPD kill: $(MpdQuit 10)" }
      Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
      [void](WaitPortsFree 20)
      Note "Port $port danach frei: $(-not (Up $port))"
    }
  }
}

# --- Desktop-Verknuepfung (einmal automatisch, mit -Desktop erneut) ---
$LinkDone = Join-Path $Base 'desktop-verknuepfung.txt'
if ($Desktop -or -not (Test-Path $LinkDone)) {
  try {
    $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Xplorio.lnk'
    $sh = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
    $sh.TargetPath = Join-Path $PSScriptRoot 'xplorio-start.bat'
    $sh.WorkingDirectory = $PSScriptRoot
    $sh.IconLocation = (Join-Path $PSScriptRoot 'xplorio.ico') + ',0'
    $sh.Description = 'Xplorio starten'
    $sh.Save()
    Set-Content -Path $LinkDone -Value $lnk -Encoding UTF8
    Say "Verknuepfung auf dem Desktop angelegt: $lnk"
  } catch { Say "Hinweis: Desktop-Verknuepfung ging nicht ($_)" }
}

# --- Node.js ---
$Node = (Get-Command node -ErrorAction SilentlyContinue)
if (-not $Node) { Say 'Node.js fehlt. Bitte von https://nodejs.org die LTS-Version installieren und dieses Fenster neu starten.'; Read-Host 'Enter zum Beenden'; exit 1 }
$Node = $Node.Source

# --- Python (Tag-Editor, Cover aus den Dateien; tags.py bringt mutagen selbst mit) ---
# Der Platzhalter von Windows (WindowsApps\python.exe) oeffnet nur den Microsoft Store und zaehlt nicht.
$Py = ''
foreach ($n in @('python', 'python3')) {
  $c = Get-Command $n -ErrorAction SilentlyContinue | Where-Object { $_.Source -notmatch '\\WindowsApps\\' } | Select-Object -First 1
  if ($c) { $Py = $c.Source; break }
}
if (-not $Py -and (Get-Command py -ErrorAction SilentlyContinue)) {
  $t = RunFor 'py' '-3 -c "import sys; print(sys.executable)"' 10
  if ($t -and $t.Trim() -match '^[A-Za-z]:\\.*python[^\\]*\.exe') { $Py = $Matches[0] }
}
if ($Py) { $env:PYTHON = $Py; $env:XPLORIO_PYTHON = $Py }
else { Say 'Hinweis: Python fehlt (Tag-Editor und Cover aus FLAC-Dateien gehen dann nicht). Installieren von https://www.python.org/downloads/ mit Haken bei "Add python.exe to PATH".' }

# --- mpd.exe ---
if (-not $Mpd) { $Mpd = Join-Path $Base 'mpd\mpd.exe' }
if (-not (Test-Path $Mpd)) { Say "mpd.exe nicht gefunden: $Mpd`nBitte mpd.exe dorthin kopieren oder mit -Mpd angeben."; Read-Host 'Enter zum Beenden'; exit 1 }

$t = RunFor $Mpd '--version' 10                                         # welche Formate diese mpd.exe kann
if ($t) {
  [IO.File]::WriteAllText((Join-Path $Logs 'mpd-version.txt'), $t)
  if ($t -notmatch '\bflac\b') { Say 'Hinweis: Diese mpd.exe kann kein FLAC (siehe logs\mpd-version.txt).' }
} else { Say 'Hinweis: mpd.exe --version antwortet nicht.' }

# --- Musikordner: verknuepft unter musik\INTERNAL, USB oder NAS. Die Einstellungsseite legt sie an; nur mit -Music
#     verknuepft das Skript selbst (unter USB). Ohne -Music bleibt alles, wie die Einstellungsseite es gesetzt hat ---
if ($Music) {
  if (-not (Test-Path $Music)) { Say "Den Musikordner gibt es nicht: $Music"; Read-Host 'Enter zum Beenden'; exit 1 }
  $Usb = Join-Path $Root 'USB'
  $item = Get-Item $Usb -ErrorAction SilentlyContinue
  if ($item -and $item.LinkType -eq 'Junction' -and $item.Target -and ($item.Target | Select-Object -First 1) -ne (Resolve-Path $Music).Path) {
    cmd /c rmdir "$Usb" | Out-Null; $item = $null                        # anderer Ordner gewaehlt: nur die Verknuepfung weg
  }
  if (-not $item) { New-Item -ItemType Junction -Path $Usb -Target (Resolve-Path $Music).Path | Out-Null; $Update = $true }
}
Remove-Item (Join-Path $Base 'musikordner.txt') -ErrorAction SilentlyContinue   # frueher gemerkt, setzte Aenderungen der Einstellungsseite zurueck
if (-not (Get-ChildItem $Root -ErrorAction SilentlyContinue)) { Say 'Noch kein Musikordner: in Xplorio unter Zahnrad -> Einstellungen -> Musikordner eintragen.' }

# --- mpd.conf: bei jedem Start neu, damit -Exclusive und -Device wirken. Hat die Einstellungsseite die Ausgaenge
#     uebernommen ("Geraete suchen", Markierung "Xplorio: audio outputs"), bleibt die Datei, wie sie ist.
#     state_file_interval 10: MPD sichert Warteschlange und Titel 10 s nach jeder Aenderung (Standard 2 min), damit auch
#     nach einem harten Ende (PC aus, Fenster mit X) der letzte Stand da ist. restore_paused: MPD spielt nach dem Start
#     nicht von selbst los (der Titel steht angehalten da, Play spielt ihn), auch nicht mit einem alten Stand ---
$Conf = Join-Path $Base 'mpd.conf'
$Managed = (Test-Path $Conf) -and ((Get-Content $Conf -Raw -Encoding UTF8) -match 'Xplorio: audio outputs')
if ($Managed -and ($Device -or $Exclusive)) { Say 'Hinweis: Die Ausgaenge stellt jetzt die Einstellungsseite ein (Audio-Ausgabe); -Device und -Exclusive gelten nicht mehr.' }
$dev = ''; if ($Device) { $dev = "  device          `"$Device`"`n" }
$excl = 'no'; if ($Exclusive) { $excl = 'yes' }
# VU-Meter und Spektrum: Windows kennt keinen fifo-Ausgang. Ein httpd-Ausgang mit dem wave-Encoder nur auf 127.0.0.1
# liefert dieselben PCM-Daten; der Tag-Dienst schaltet ihn nur ein, solange jemand die Anzeige sieht
$Vu = @"
audio_output {
  type            "httpd"
  name            "VU"
  encoder         "wave"
  bind_to_address "127.0.0.1"
  port            "8001"
  format          "44100:16:2"
  enabled         "no"
  max_clients     "2"
}
"@
$text = @"
music_directory    "$(Fwd $Root)"
db_file            "$(Fwd (Join-Path $Data 'db'))"
state_file         "$(Fwd (Join-Path $Data 'state'))"
state_file_interval "10"
restore_paused     "yes"
sticker_file       "$(Fwd (Join-Path $Data 'sticker.sql'))"
playlist_directory "$(Fwd (Join-Path $Data 'playlists'))"
log_file           "$(Fwd (Join-Path $Logs 'mpd.log'))"
bind_to_address    "127.0.0.1"
port               "$MpdPort"
follow_outside_symlinks "yes"
follow_inside_symlinks  "yes"
audio_output {
  type            "wasapi"
  name            "Windows"
$dev  exclusive       "$excl"
  enumerate       "yes"
  mixer_type      "software"
}
$Vu
"@
if (-not $Managed) { [IO.File]::WriteAllText($Conf, $text, (New-Object Text.UTF8Encoding($false))) }
else {
  $cur = Get-Content $Conf -Raw -Encoding UTF8
  if ($cur -notmatch 'name\s+"VU"') {                                    # aeltere Datei der Einstellungsseite: VU-Ausgang ergaenzen
    [IO.File]::AppendAllText($Conf, "`n$Vu`n", (New-Object Text.UTF8Encoding($false)))
  }
  foreach ($opt in @(@('state_file_interval', '10'), @('restore_paused', 'yes'))) {   # dazu (siehe oben), hinter state_file
    $cur = Get-Content $Conf -Raw -Encoding UTF8
    if ($cur -match "(?m)^\s*$($opt[0])\b") { continue }
    $cur = $cur -replace '(?m)^(\s*state_file\s+"[^"]*"[ \t]*)\r?$', "`$1`n$($opt[0]) `"$($opt[1])`""
    [IO.File]::WriteAllText($Conf, $cur, (New-Object Text.UTF8Encoding($false)))
  }
}

# --- Xplorio als MPD-Player (wie Xplorio4Mac) ---
$Local = Join-Path $App 'web\config.local.js'
if (-not (Test-Path $Local)) { [IO.File]::WriteAllText($Local, "window.APP_CONFIG.PLAYER = 'mpd';`n", (New-Object Text.UTF8Encoding($false))) }

# --- starten ---
$procs = @()
StopLeftovers
try { $sf = Get-Item (Join-Path $Data 'state') -ErrorAction Stop; Note "MPD-Stand daten\state zuletzt gespeichert: $($sf.LastWriteTime)" } catch { Note 'MPD-Stand daten\state fehlt' }
if (Up $MpdPort) {
  $id = ListenPid $MpdPort; $pr = $null; if ($id) { $pr = Get-Process -Id $id -ErrorAction SilentlyContinue }
  if ($pr -and $pr.ProcessName -ieq 'wslrelay') {                         # WSL reicht 6600 an ein MPD in Linux weiter (z. B. Xplorio4Linux im Test)
    Say "Port $MpdPort gehoert einem MPD im Linux unter WSL (wslrelay.exe), nicht diesem Xplorio. Sofort: 'wsl --shutdown'. Dauerhaft in WSL: 'systemctl --user disable --now xplorio-mpd xplorio-tags xplorio-web' (oder dort 'sudo systemctl disable --now mpd')."
  } else { Say "Port $MpdPort ist schon belegt (laeuft noch ein anderes MPD?). Wer ihn belegt, steht in $StartLog" }
  Read-Host 'Enter zum Beenden'; exit 1
}
foreach ($port in @($TagsPort, $WebPort)) {
  if (Up $port) { Say "Port $port ist schon belegt (ein anderes Programm?). Xplorio braucht ihn fuer Tag-Dienst und Webserver."; Read-Host 'Enter zum Beenden'; exit 1 }
}
Say 'MPD startet ...'
$procs += Start-Process -FilePath $Mpd -ArgumentList "`"$Conf`"" -WindowStyle Hidden -PassThru `
  -RedirectStandardError (Join-Path $Logs 'mpd-start.log') -RedirectStandardOutput (Join-Path $Logs 'mpd-out.log')
try { $procs[-1].PriorityClass = 'AboveNormal' } catch { }     # MPD vor Analyse und ReplayGain (die laufen 'Niedriger als normal')
if (-not (WaitUp $MpdPort 20)) { Say "MPD startet nicht. Den Grund zeigen $Logs\mpd.log und mpd-start.log"; Read-Host 'Enter zum Beenden'; exit 1 }
$env:XPLORIO_PLAYER = 'mpd'; $env:MPD_HOST = '127.0.0.1'; $env:MPD_PORT = "$MpdPort"; $env:MPD_CONF = $Conf; $env:MPD_BIN = $Mpd
$env:MUSIC_ROOT = $Root; $env:TAGS_DATA = (Join-Path $Base 'xplorio-daten'); $env:XPLORIO_RUN = $Run; $env:XPLORIO_SUPPORT = $Base
$env:XPLORIO_WEB_PORT = "$WebPort"; $env:HTTP_PORT = "$TagsPort"
$env:XPLORIO_ROTEL = 'manage'                                             # Rotel-/Marantz-Bridge laeuft im Tag-Dienst mit (Einstellungen)
$env:XPLORIO_APP = $App; $env:XPLORIO_START_PID = "$PID"                  # fuer das Update aus den Einstellungen (xplorio-update.ps1)
Say 'Tag-Dienst startet ...'
$procs += Start-Process -FilePath $Node -ArgumentList 'tags/tag-service.js' -WorkingDirectory $App -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $Logs 'tags.log') -RedirectStandardError (Join-Path $Logs 'tags-fehler.log')
$env:HTTP_PORT = "$WebPort"
Say 'Webserver startet ...'
$procs += Start-Process -FilePath $Node -ArgumentList 'server/xplorio-server.js' -WorkingDirectory $App -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $Logs 'web.log') -RedirectStandardError (Join-Path $Logs 'web-fehler.log')
Set-Content -Path (Join-Path $Run 'pids.txt') -Value (($procs | ForEach-Object { $_.Id }) + $PID) -Encoding ASCII   # beendet das Update
$ok = (WaitUp $TagsPort 30) -and (WaitUp $WebPort 30)
if ($Update -or -not (Test-Path (Join-Path $Data 'db'))) { Say 'Musik wird eingelesen (laeuft im Hintergrund) ...'; try { [void](MpdSay 'update') } catch { Say "MPD hat das Einlesen abgebrochen oder ist beendet. Den Grund zeigt $Logs\mpd.log" } }
if ($ok) {
  Say "Xplorio laeuft: http://localhost:$WebPort"
  Start-Process "http://localhost:$WebPort"
} else {
  Say "Tag-Dienst oder Webserver antworten nicht. Den Grund zeigen die Dateien in $Logs (tags-fehler.log, web-fehler.log)."
}
Say ''
Read-Host 'Enter beendet Xplorio'
[void](MpdQuit 10)                                                      # MPD zuerst sauber, damit es seinen Stand speichert
foreach ($p in $procs) { try { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force } } catch {} }
$PidFile = Join-Path $Run 'pids.txt'                                     # dazu ein MPD, den die Einstellungen neu gestartet haben
if (Test-Path $PidFile) {
  foreach ($id in (Get-Content $PidFile)) { if ($id -match '^\d+$' -and [int]$id -ne $PID) { Stop-Process -Id ([int]$id) -Force -ErrorAction SilentlyContinue } }
}
Say 'Beendet.'
