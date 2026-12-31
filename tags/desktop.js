/* What differs between the Mac, Windows and Linux for Xplorio's own MPD (PLAYER 'mpd'): the folder and file dialog of
   the settings page, the sound devices (macaudio.js asks for them) and restarting MPD after mpd.conf changed.
   Moved here from tag-service.js as it was. create({mpd(cmds, cb), conf: mpd.conf path, systemctl, linux() -> bool}).
   Node 8, ES5 only. */
var fs = require('fs');
var os = require('os');
var path = require('path');
var cp = require('child_process');
var macaudio = require('./macaudio.js');
var linuxaudio = require('./linuxaudio.js');

/* Windows: the request to stay awake, held by a PowerShell that waits for the tag service (keepAwake) */
var WIN_AWAKE = "Add-Type -Namespace Xp -Name Pw -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; " +
                "[void][Xp.Pw]::SetThreadExecutionState([uint32]2147483649); Wait-Process -Id ";

function create(o) {
  function choose(kind, cb) {
    if (process.platform === 'win32') {                   /* Windows: the system's folder or file dialog, in front of the browser */
      var dlg = kind === 'file'
        ? '$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = "essentia.jsonl|*.jsonl"; $ok = $d.ShowDialog($f); $r = $d.FileName'
        : '$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Musikordner"; $ok = $d.ShowDialog($f); $r = $d.SelectedPath';
      /* Windows lets only the program in front bring a window to the front (the browser): borrow its input for a moment
         (AttachThreadInput), else the dialog opened behind the browser */
      var ps = 'Add-Type -AssemblyName System.Windows.Forms, System.Drawing; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
        'Add-Type -Namespace XpWin -Name Fg -MemberDefinition \'' +
        '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); ' +
        '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p); ' +
        '[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId(); ' +
        '[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on); ' +
        '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); ' +
        '[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);\'; ' +
        '$f = New-Object System.Windows.Forms.Form -Property @{TopMost = $true; ShowInTaskbar = $false; StartPosition = 0; ' +
        'Location = (New-Object System.Drawing.Point(-2000, -2000)); Size = (New-Object System.Drawing.Size(1, 1))}; $f.Show(); ' +
        'try { $t1 = [XpWin.Fg]::GetWindowThreadProcessId([XpWin.Fg]::GetForegroundWindow(), [IntPtr]::Zero); $t2 = [XpWin.Fg]::GetCurrentThreadId(); ' +
        '[void][XpWin.Fg]::AttachThreadInput($t2, $t1, $true); [void][XpWin.Fg]::SetForegroundWindow($f.Handle); [void][XpWin.Fg]::BringWindowToTop($f.Handle); ' +
        '[void][XpWin.Fg]::AttachThreadInput($t2, $t1, $false) } catch { }; $f.Activate(); ' + dlg +
        '; if ($ok -eq [System.Windows.Forms.DialogResult]::OK) { $r }';
      return cp.execFile('powershell', ['-NoProfile', '-STA', '-Command', ps], {timeout: 300000}, function(e, out, err){
        if (e) console.error('choose: ' + e.message + ' ' + String(err || '').slice(0, 500));
        cb(e, e ? '' : String(out).trim());
      });
    }
    if (process.platform === 'linux') {                   /* Linux with a desktop: zenity (GNOME and others) or kdialog (KDE) */
      var ch = linuxChooser();
      if (!ch) return cb(new Error('nochooser'));
      var args = ch === 'kdialog' ? (kind === 'file' ? ['--getopenfilename', os.homedir(), '*.jsonl'] : ['--getexistingdirectory', os.homedir()])
        : ['--file-selection', '--title=' + (kind === 'file' ? 'essentia.jsonl' : 'Musikordner')].concat(kind === 'file' ? ['--file-filter=*.jsonl'] : ['--directory']);
      return cp.execFile(ch, args, {timeout: 300000}, function(e, out){ cb(e, e ? '' : String(out).trim().replace(/\/$/, '') || ''); });
    }
    var what = kind === 'file' ? 'choose file with prompt "essentia.jsonl"' : 'choose folder with prompt "Musikordner"';
    cp.execFile('osascript', ['-e', 'POSIX path of (' + what + ')'], {timeout: 300000}, function(e, out){
      cb(e, e ? '' : String(out).trim().replace(/\/$/, '') || '');
    });
  }
  function canChoose() { return process.platform === 'darwin' || process.platform === 'win32' || (o.linux() && !!linuxChooser()); }
  /* Linux: a folder dialog needs a desktop session (its display handed to the user's services, as GNOME and KDE do) and
     zenity or kdialog */
  function linuxChooser() {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return '';
    var dirs = String(process.env.PATH || '/usr/bin:/bin').split(':');
    var names = ['zenity', 'kdialog'];
    for (var i = 0; i < names.length; i++) for (var j = 0; j < dirs.length; j++) if (dirs[j] && fs.existsSync(path.join(dirs[j], names[i]))) return names[i];
    return '';
  }
  var winReg = new macaudio.WinRegDevices(function(args, cb){       /* the sound devices from the registry (Windows) */
    cp.execFile('reg', args, {timeout: 10000, maxBuffer: 8 * 1024 * 1024, windowsHide: true}, function(e, out){ cb(e, e ? '' : String(out)); });
  });
  function devices(cb) {
    if (process.env.XPLORIO_AUDIO_DEVICES) return fs.readFile(process.env.XPLORIO_AUDIO_DEVICES, 'utf8', cb);   /* tests */
    if (process.platform === 'win32') {                   /* Windows: active playback devices from the registry (WASAPI names) */
      return cp.execFile('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + macaudio.WIN_DEVICES],
        {timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true}, function(e, out){ cb(e, e ? '' : macaudio.parseWinDevices(String(out))); });
    }
    if (process.platform === 'linux') return linuxaudio.list(cb);   /* Linux: ALSA's cards from /proc/asound */
    if (process.platform !== 'darwin') return cb(new Error('nodevices'));
    var helper = path.join(__dirname, '..', 'mac', 'audiodevices');     /* Core Audio's own names: the ones MPD looks for */
    if (fs.existsSync(helper)) return cp.execFile(helper, [], {timeout: 15000}, function(e, out){ cb(e, out); });
    cp.execFile('system_profiler', ['SPAudioDataType', '-json'], {timeout: 30000, maxBuffer: 4 * 1024 * 1024}, function(e, out){ cb(e, out); });
  }
  function listDevices(cb) {                            /* only the Core Audio helper: quick, knows uid and the Mac's output */
    var helper = path.join(__dirname, '..', 'mac', 'audiodevices');
    if (process.env.XPLORIO_AUDIO_DEVICES) return fs.readFile(process.env.XPLORIO_AUDIO_DEVICES, 'utf8', cb);   /* tests */
    if (process.platform === 'win32') return winReg.list(cb);   /* Windows: reg.exe is quick (no PowerShell every 5 s) */
    if (process.platform === 'linux') return linuxaudio.list(cb);
    if (!fs.existsSync(helper)) return cb(new Error('nodevices'));
    cp.execFile(helper, [], {timeout: 10000}, function(e, out){ cb(e, out); });
  }
  function setDefault(uid, cb) {
    var helper = path.join(__dirname, '..', 'mac', 'audiodevices');
    if (process.env.XPLORIO_AUDIO_SET) return fs.appendFile(process.env.XPLORIO_AUDIO_SET, uid + '\n', cb);       /* tests */
    cp.execFile(helper, ['set', uid], {timeout: 10000}, function(e){ cb(e); });
  }
  function decoders(cb) {
    if (process.env.XPLORIO_MPD_VERSION) return fs.readFile(process.env.XPLORIO_MPD_VERSION, 'utf8', cb);   /* tests */
    cp.execFile(process.env.MPD_BIN || 'mpd', ['--version'], {timeout: 10000, maxBuffer: 1024 * 1024}, function(e, out){ cb(e, out); });
  }
  function linked(cb) {                                 /* the libraries of mpd: with libavfilter it has the hdcd filter */
    if (process.env.XPLORIO_MPD_LINKED) return fs.readFile(process.env.XPLORIO_MPD_LINKED, 'utf8', cb);   /* tests */
    if (process.platform === 'win32') return cb(null, '');            /* musicpd.org builds it without libavfilter */
    var bin = process.env.MPD_BIN || ['/opt/local/bin/mpd', '/opt/homebrew/bin/mpd', '/usr/local/bin/mpd', '/usr/bin/mpd'].filter(function(f){ return fs.existsSync(f); })[0];
    if (!bin) return cb(new Error('mpd'));
    cp.execFile(process.platform === 'darwin' ? 'otool' : 'ldd', process.platform === 'darwin' ? ['-L', bin] : [bin],
      {timeout: 10000, maxBuffer: 1024 * 1024}, function(e, out){ cb(e, out); });
  }
  function mpdPing(tries, cb) {
    o.mpd(['ping'], function(e){ if (!e || tries <= 0) return cb(e); setTimeout(function(){ mpdPing(tries - 1, cb); }, 500); });
  }
  /* restart MPD with a changed mpd.conf. "mpd <conf> --kill" needs pid_file in mpd.conf (older setups from ~/xplorio-mpd
     have none): if MPD still answers after that, the PID from xplorio-services.sh (run/mpd.pid) is stopped. Only when the
     old MPD is gone is the new one started (else it cannot get the port and the old one keeps playing unchanged) */
  function mpdDown(tries, cb) {
    o.mpd(['ping'], function(e){ if (e) return cb(true); if (tries <= 0) return cb(false); setTimeout(function(){ mpdDown(tries - 1, cb); }, 250); });
  }
  /* Windows (Xplorio4Win): MPD's "kill" command, if need be taskkill; start again hidden. The new PID goes into
     run/pids.txt, which the start script stops on Enter and the update stops before replacing files */
  function mpdRestartWin(cb) {
    var bin = process.env.MPD_BIN || 'mpd.exe', pids = process.env.XPLORIO_RUN ? path.join(process.env.XPLORIO_RUN, 'pids.txt') : '';
    function start() {
      try {
        var ch = cp.spawn(bin, [o.conf], {detached: true, stdio: 'ignore', windowsHide: true});
        ch.on('error', function(e){ console.error('MPD restart failed: ' + e.message); });
        ch.unref();
        require('./lowprio.js').higher(ch.pid);         /* MPD before the analysis and everything else ("above normal") */
        if (pids && ch.pid) { try { fs.appendFileSync(pids, ch.pid + '\r\n'); } catch (e) { /* the update then misses it */ } }
      } catch (e) { console.error('MPD restart failed: ' + e.message); }
      mpdPing(40, cb);
    }
    console.error('MPD: restarting for the changed mpd.conf');
    o.mpd(['kill'], function(){
      mpdDown(20, function(down){
        if (down) return setTimeout(start, 500);
        cp.execFile('taskkill', ['/IM', path.basename(bin), '/F'], {timeout: 10000, windowsHide: true}, function(){
          mpdDown(20, function(down2){
            if (!down2) { console.error('MPD restart failed: the running MPD did not stop'); return cb(new Error('restart')); }
            setTimeout(start, 500);
          });
        });
      });
    });
  }
  /* Linux (Xplorio4Linux): MPD is the systemd service xplorio-mpd of the user */
  function mpdRestartLinux(cb) {
    console.error('MPD: restarting for the changed mpd.conf');
    cp.execFile(o.systemctl, ['--user', 'restart', 'xplorio-mpd.service'], {timeout: 30000}, function(e){
      if (e) { console.error('MPD restart failed: ' + e.message); return cb(new Error('restart')); }
      mpdPing(40, cb);
    });
  }
  function mpdRestart(cb) {
    if (process.platform === 'win32') return mpdRestartWin(cb);
    if (o.linux()) return mpdRestartLinux(cb);
    var bin = process.env.MPD_BIN || 'mpd', pidFile = process.env.XPLORIO_RUN ? path.join(process.env.XPLORIO_RUN, 'mpd.pid') : '';
    function killByPid(done) {
      var pid = 0;
      try { pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10) || 0; } catch (e) { /* none */ }
      if (!pid) return done();
      cp.execFile('ps', ['-p', String(pid), '-o', 'comm='], {timeout: 5000}, function(e, out){
        if (!e && /mpd\s*$/.test(String(out).trim())) { try { process.kill(pid, 'SIGTERM'); } catch (e2) { /* gone */ } }
        done();
      });
    }
    function start() {
      try {                                                /* as xplorio-services.sh: in the foreground, detached (MPD's own fork dies on older macOS) */
        var ch = cp.spawn(bin, [o.conf, '--no-daemon'], {detached: true, stdio: 'ignore'});
        ch.on('error', function(e){ console.error('MPD restart failed: ' + e.message); });
        ch.unref();
        if (pidFile && ch.pid) { try { fs.writeFileSync(pidFile, String(ch.pid)); } catch (e) { /* stop then falls back to --kill */ } }
      } catch (e) { console.error('MPD restart failed: ' + e.message); }
      mpdPing(40, cb);
    }
    console.error('MPD: restarting for the changed mpd.conf');
    cp.execFile(bin, [o.conf, '--kill'], {timeout: 15000}, function(){
      mpdDown(12, function(down){
        if (down) return setTimeout(start, 500);
        killByPid(function(){
          mpdDown(32, function(down2){
            if (!down2) { console.error('MPD restart failed: the running MPD did not stop'); return cb(new Error('restart')); }
            setTimeout(start, 500);
          });
        });
      });
    });
  }

  /* while music plays, the computer does not go to sleep. Mac: caffeinate (idle and system sleep; the display may still
     sleep), ends when playback stops or the tag service ends (-w). Windows: SetThreadExecutionState (system required) in a
     hidden PowerShell that waits for the tag service; the request ends with that process. Linux: systemd-inhibit holds off
     sleep while its command (sleep) runs; ends with the tag service's unit (without systemd there is none: the error
     leaves it empty) */
  var awake = null;
  function keepAwake(play) {
    if (play && !awake) {
      try {
        awake = process.platform === 'win32'
          ? cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_AWAKE + process.pid], {stdio: 'ignore', windowsHide: true})
          : o.linux()
          ? cp.spawn('systemd-inhibit', ['--what=sleep:idle', '--who=Xplorio', '--why=Musik läuft', '--mode=block', 'sleep', 'infinity'], {stdio: 'ignore'})
          : cp.spawn('caffeinate', ['-i', '-s', '-w', String(process.pid)], {stdio: 'ignore'});
        awake.on('error', function(){ awake = null; });
        awake.on('exit', function(){ awake = null; });
      } catch (e) { awake = null; }
    } else if (!play && awake) { try { awake.kill(); } catch (e) { /* gone */ } awake = null; }
  }
  process.on('exit', function(){ if (awake) { try { awake.kill(); } catch (e) { /* gone */ } } });

  return {keepAwake: keepAwake, choose: choose, canChoose: canChoose, linuxChooser: linuxChooser, devices: devices, listDevices: listDevices,
    setDefault: setDefault, decoders: decoders, linked: linked, restart: mpdRestart, ping: mpdPing};
}

module.exports = {create: create};
