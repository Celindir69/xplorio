# Xplorio4Win aktualisieren: neueste Fassung von GitHub laden, Xplorio beenden, die Dateien ersetzen und Xplorio wieder
# starten. Einstellungen, Musik und Daten (%LOCALAPPDATA%\Xplorio) bleiben, ebenso web\config.local.js.
# Startet der Knopf "Jetzt aktualisieren" in den Einstellungen (Karte "Xplorio aktualisieren"), von Hand:
#   powershell -ExecutionPolicy Bypass -File xplorio-update.ps1 -Branch main
# Welche Fassung installiert ist, steht danach in %LOCALAPPDATA%\Xplorio\update.json (Commit aus dem Zip-Kommentar).
param([string]$Branch = 'main')
$ErrorActionPreference = 'Stop'
$Repo = if ($env:XPLORIO_REPO) { $env:XPLORIO_REPO } else { 'Celindir69/xplorio' }
$Base = if ($env:XPLORIO_SUPPORT) { $env:XPLORIO_SUPPORT } else { Join-Path $env:LOCALAPPDATA 'Xplorio' }
$State = if ($env:XPLORIO_UPDATE_STATE) { $env:XPLORIO_UPDATE_STATE } else { Join-Path $Base 'update.json' }
$App = if ($env:XPLORIO_APP) { $env:XPLORIO_APP } else { (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$Pids = Join-Path $Base 'run\pids.txt'
$Url = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"
$Tmp = Join-Path $env:TEMP ('xplorio-update-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$Step = 'download'; $Sha = ''; $OldSha = ''; $Quit = $false
try { $OldSha = (Get-Content $State -Raw | ConvertFrom-Json).sha } catch {}

$LogFile = $env:XPLORIO_UPDATE_LOG                                    # aus Xplorio gestartet: Protokoll direkt in die Datei
function Log($t) {
  $l = "{0:HH:mm:ss} {1}" -f (Get-Date), $t
  Write-Output $l
  if ($LogFile) { try { [IO.File]::AppendAllText($LogFile, $l + "`r`n") } catch {} }
}
Log "Update gestartet (Zweig $Branch, Xplorio-Ordner $App)"
function SaveState($ok, $sha, $err) {
  $j = @{sha = "$sha"; branch = $Branch; at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); ok = $ok; error = "$err"} | ConvertTo-Json -Compress
  [IO.File]::WriteAllText("$State.neu", $j, (New-Object Text.UTF8Encoding($false)))
  Move-Item -Force "$State.neu" $State
}
function StartXplorio {
  $bat = Join-Path $App 'tools\win\xplorio-start.bat'
  Log "Starte Xplorio: $bat"
  Start-Process -FilePath $bat -WorkingDirectory (Split-Path $bat)
}

try {
  New-Item -ItemType Directory -Path $Tmp | Out-Null
  Log "Lade $Url"
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $ProgressPreference = 'SilentlyContinue'
  $zip = Join-Path $Tmp 'xplorio.zip'
  Invoke-WebRequest -Uri $Url -OutFile $zip -UseBasicParsing

  $Step = 'unzip'
  # GitHub schreibt den Commit in den Kommentar am Ende des Zip-Archivs
  $bytes = [IO.File]::ReadAllBytes($zip); $n = [Math]::Min(65536, $bytes.Length)
  $tail = [Text.Encoding]::ASCII.GetString($bytes, $bytes.Length - $n, $n)
  if ($tail -match '([0-9a-f]{40})') { $Sha = $Matches[1] }
  Expand-Archive -Path $zip -DestinationPath (Join-Path $Tmp 'x') -Force
  $Dir = (Get-ChildItem (Join-Path $Tmp 'x') -Directory | Select-Object -First 1).FullName
  if (-not $Dir -or -not (Test-Path (Join-Path $Dir 'tools\win\xplorio-start.ps1'))) { throw 'xplorio-start.ps1 nicht im Zip gefunden' }

  $Step = 'quit'
  Log 'Beende Xplorio ...'
  if (Test-Path $Pids) {
    foreach ($id in (Get-Content $Pids)) { if ($id -match '^\d+$' -and [int]$id -ne $PID) { Stop-Process -Id ([int]$id) -Force -ErrorAction SilentlyContinue } }
  }
  if ($env:XPLORIO_START_PID -match '^\d+$') { Stop-Process -Id ([int]$env:XPLORIO_START_PID) -Force -ErrorAction SilentlyContinue }
  $Quit = $true
  Start-Sleep -Seconds 2

  $Step = 'copy'
  Log "Ersetze die Dateien in $App"
  & robocopy $Dir $App /E /R:3 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy meldet Fehler $LASTEXITCODE" }
  SaveState $true $Sha ''
  Log ('Fertig' + $(if ($Sha) { ': ' + $Sha.Substring(0, 7) } else { '' }))
} catch {
  Log "Aktualisierung abgebrochen (Schritt: $Step): $_"
  try { SaveState $false $OldSha $Step } catch {}
} finally {
  if ($Quit) { StartXplorio }                                         # vorher abgebrochen: die alte Fassung laeuft noch
  if (Test-Path $Tmp) { Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue }
}
