/* Updating Xplorio on the Mac from the settings page ("Xplorio aktualisieren"): which version is installed (update.json,
   written by tools/mac/xplorio-update.sh), which one is the newest on GitHub (last commit of the branch), and the update
   itself: the script runs on its own (detached), quits Xplorio, builds the app again and starts it.
   Node 8, ES5 only.
   opts: repo ("owner/name"), branch() -> branch from the environment, settingsFile (branch chosen on the card), defaultBranch, stateFile (update.json), script (xplorio-update.sh in the app),
         logFile, env (extra environment for the script), spawn, get(url, cb(err, json)), now(), tmpDir,
         windows (the script is xplorio-update.ps1 for Windows PowerShell instead of bash),
         linux (the script runs as a systemd service of the user, systemd-run --user),
         agent, app (Mac: start at login, see below) */
var fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), https = require('https');

var CHECK_MS = 10 * 60 * 1000;

function httpsJson(url, cb) {
  var done = false;
  function end(e, v) { if (!done) { done = true; cb(e, v); } }
  var req = https.get(url, {headers: {'User-Agent': 'Xplorio', Accept: 'application/vnd.github+json'}}, function(res){
    var data = '';
    res.setEncoding('utf8');
    res.on('data', function(d){ data += d; if (data.length > 2000000) req.abort(); });
    res.on('end', function(){
      if (res.statusCode !== 200) return end(new Error('HTTP ' + res.statusCode));
      try { end(null, JSON.parse(data)); } catch (e) { end(e); }
    });
  });
  req.on('error', function(e){ end(e); });
  req.setTimeout(15000, function(){ req.abort(); end(new Error('timeout')); });
}

function Updater(o) {
  this.o = o;
  this.now = o.now || Date.now;
  this.get = o.get || httpsJson;
  this.spawn = o.spawn || cp.spawn;
  this.cache = null;          /* {at, branch, latest} */
  this.started = 0;
}
/* the environment, else the one chosen on the card, else that of the last successful update, else defaultBranch */
Updater.prototype.branch = function() {
  var inst = this.installed();
  return (this.o.branch && this.o.branch()) || this.chosen() || (inst.ok && inst.sha && inst.branch) || this.o.defaultBranch || 'main';
};
Updater.prototype.chosen = function() {
  try { return String(JSON.parse(fs.readFileSync(this.o.settingsFile, 'utf8')).branch || ''); } catch (e) { return ''; }
};
/* branch chosen on the card ('' = back to the default) -> error code or '' */
Updater.prototype.setBranch = function(b) {
  b = String(b || '').trim();
  if (b && (!/^[A-Za-z0-9._\/-]{1,100}$/.test(b) || /\.\.|^[-\/]|\/$/.test(b))) return 'value';
  try { fs.writeFileSync(this.o.settingsFile + '.neu', JSON.stringify({branch: b})); fs.renameSync(this.o.settingsFile + '.neu', this.o.settingsFile); }
  catch (e) { return 'fs'; }
  this.cache = null;
  return '';
};

/* update.json: {sha, branch, at, ok, error} */
Updater.prototype.installed = function() {
  try { var d = JSON.parse(fs.readFileSync(this.o.stateFile, 'utf8')); return d && typeof d === 'object' ? d : {}; }
  catch (e) { return {}; }
};

/* the last commit of the branch on GitHub -> cb({sha, date, message} or {error}) */
Updater.prototype.latest = function(force, cb) {
  var self = this, br = this.branch(), c = this.cache;
  if (!force && c && c.branch === br && this.now() - c.at < CHECK_MS) return cb(c.latest);
  var url = 'https://api.github.com/repos/' + this.o.repo + '/commits/' + encodeURIComponent(br);
  this.get(url, function(e, j){
    var l = e || !j || !j.sha ? {error: 'net'}
      : {sha: String(j.sha), date: j.commit && j.commit.committer && j.commit.committer.date || '',
         message: String(j.commit && j.commit.message || '').split('\n')[0].slice(0, 200)};
    self.cache = {at: self.now(), branch: br, latest: l};
    cb(l);
  });
};

Updater.prototype.status = function(force, cb) {
  var self = this;
  this.latest(force, function(l){
    var inst = self.installed();
    var running = !!self.started && self.now() - self.started < 15 * 60 * 1000;
    cb({ok: true, branch: self.branch(), defaultBranch: self.o.defaultBranch || 'main', installed: inst, latest: l, running: running, script: fs.existsSync(self.o.script),
        newer: !!l.sha && l.sha !== inst.sha, log: inst.ok === false ? self.tail() : [], autostart: self.autostart()});
  });
};

/* the end of the last update's log (shown when it failed) */
Updater.prototype.tail = function() {
  try {
    var t = fs.readFileSync(this.o.logFile, 'utf8');
    return t.split(/\r?\n|\r/).map(function(l){ return l.trim(); }).filter(Boolean).slice(-8);
  } catch (e) { return []; }
};

/* starts the script on its own: it outlives the tag service, which ends when Xplorio quits -> cb(error code or null) */
Updater.prototype.install = function(cb) {
  if (this.started && this.now() - this.started < 15 * 60 * 1000) return cb('running');
  if (!fs.existsSync(this.o.script)) return cb('script');
  var win = !!this.o.windows;
  /* a copy: the build replaces the app the script is in; a new name each time (Windows may still hold the last one) */
  var tmp = path.join(this.o.tmpDir || os.tmpdir(), 'xplorio-update-' + process.pid + (win ? '-' + this.now() + '.ps1' : '.sh')), fd;
  try { fs.writeFileSync(tmp, fs.readFileSync(this.o.script)); }
  catch (e) { console.error('update: copy of the script failed: ' + e.message); return cb('fs'); }
  try { fs.mkdirSync(path.dirname(this.o.logFile)); } catch (e) { if (e.code !== 'EEXIST') { console.error('update: ' + e.message); return cb('fs'); } }
  var env = {}, self = this, log = this.o.logFile;
  Object.keys(process.env).forEach(function(k){ env[k] = process.env[k]; });
  Object.keys(this.o.env || {}).forEach(function(k){ env[k] = this.o.env[k]; }, this);
  env.XPLORIO_UPDATE_STATE = this.o.stateFile;
  function note(t) { try { fs.appendFileSync(log, new Date().toTimeString().slice(0, 8) + ' ' + t + (win ? '\r\n' : '\n')); } catch (e) { /* no log */ } }
  if (win) {
    /* Windows: the script writes its log itself (XPLORIO_UPDATE_LOG); no handle of the tag service is passed on, which
       the script ends. What goes wrong before the script's first line is noted here (error, early exit) */
    try { fs.writeFileSync(log, ''); } catch (e) { console.error('update: log ' + e.message); return cb('fs'); }
    env.XPLORIO_UPDATE_LOG = log;
    var ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (!(this.o.exists || fs.existsSync)(ps)) ps = 'powershell';
    var br = this.branch();
    if (!/^[A-Za-z0-9._\/-]{1,100}$/.test(br)) br = 'main';
    /* through "start" of cmd.exe: PowerShell gets a console of its own (minimised) and is no child of the tag service,
       which the script ends. PowerShell started straight from here without a console ran no line of the script */
    var line = 'start "Xplorio-Update" /min "' + ps + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + tmp + '" -Branch ' + br;
    var cmdExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    if (!(this.o.exists || fs.existsSync)(cmdExe)) cmdExe = 'cmd.exe';
    note('Xplorio startet das Update: ' + line);
    try {
      var wch = this.spawn(cmdExe, ['/d', '/s', '/c', '"' + line + '"'], {stdio: 'ignore', env: env, windowsHide: true, windowsVerbatimArguments: true});
      if (wch.on) {
        wch.on('error', function(e){ note('Start fehlgeschlagen: ' + (e && e.message)); self.started = 0; });
        wch.on('exit', function(code){
          note(code ? 'Start fehlgeschlagen (cmd.exe Code ' + code + ')' : 'PowerShell gestartet');
          if (code) self.started = 0;
        });
      }
      if (wch.unref) wch.unref();
    } catch (e) { note('Start fehlgeschlagen: ' + (e && e.message)); return cb('start'); }
    this.started = this.now();
    return cb(null);
  }
  if (this.o.linux && !this.o.noSystemd) {   /* without systemd (xplorio-svc.sh): detached like on the Mac, below */
    /* Linux: the tag service is a systemd service of the user; whatever it starts belongs to it and ends when the update
       stops Xplorio. So the script runs as a service of its own (systemd-run --user), with the settings it needs passed on;
       it writes its log itself (XPLORIO_UPDATE_LOG) */
    try { fs.writeFileSync(log, ''); } catch (e) { return cb('fs'); }
    var lbr = this.branch();
    if (!/^[A-Za-z0-9._\/-]{1,100}$/.test(lbr)) lbr = 'main';
    var args = ['--user', '--collect', '--quiet', '--unit=xplorio-update-' + this.now()];
    ['XPLORIO_UPDATE_STATE', 'XPLORIO_SUPPORT', 'XPLORIO_REPO', 'XPLORIO_APP'].forEach(function(k){ if (env[k]) args.push('--setenv=' + k + '=' + env[k]); });
    args.push('--setenv=XPLORIO_UPDATE_LOG=' + log, '/bin/bash', tmp, lbr);
    note('Xplorio startet das Update: systemd-run ' + args.join(' '));
    try {
      var lch = this.spawn('systemd-run', args, {stdio: 'ignore', env: env});
      if (lch.on) {
        lch.on('error', function(e){ note('Start fehlgeschlagen: ' + (e && e.message)); self.started = 0; });
        lch.on('exit', function(code){ if (code) { note('Start fehlgeschlagen (systemd-run Code ' + code + ')'); self.started = 0; } });
      }
      if (lch.unref) lch.unref();
    } catch (e) { note('Start fehlgeschlagen: ' + (e && e.message)); return cb('start'); }
    this.started = this.now();
    return cb(null);
  }
  try { fd = fs.openSync(log, 'w'); } catch (e) { return cb('fs'); }
  try {
    var ch = this.spawn('/bin/bash', [tmp, this.branch()], {detached: true, stdio: ['ignore', fd, fd], env: env});
    if (ch.unref) ch.unref();
  } catch (e) { try { fs.closeSync(fd); } catch (e2) { /* closed */ } return cb('start'); }
  try { fs.closeSync(fd); } catch (e) { /* the child has its own */ }
  this.started = this.now();
  cb(null);
};

/* ---------- start at login (Mac): a launch agent of the user that opens Xplorio.app by its path (/usr/bin/open). It
   survives every update, unlike a login item, which macOS ties to the app it saw then (rebuilt and signed anew by each
   update). opts.agent: path of the plist, opts.app: path of Xplorio.app (empty when not running from an app) ---------- */
function xmlText(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function agentText(app) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0">\n<dict>\n' +
    '  <key>Label</key><string>local.xplorio.autostart</string>\n' +
    '  <key>ProgramArguments</key><array><string>/usr/bin/open</string><string>' + xmlText(app) + '</string></array>\n' +
    '  <key>RunAtLoad</key><true/>\n' +
    '  <key>LimitLoadToSessionType</key><string>Aqua</string>\n' +
    '</dict>\n</plist>\n';
}
/* writes the plist (also from make-app.sh, when the app moved) */
function writeAgent(file, app) {
  try { fs.mkdirSync(path.dirname(file), {recursive: true}); } catch (e) { /* exists */ }
  fs.writeFileSync(file + '.neu', agentText(app));
  fs.renameSync(file + '.neu', file);
}
/* undefined: not available (no app, or not a Mac) */
Updater.prototype.autostart = function() {
  if (!this.o.agent || !this.o.app) return undefined;
  return fs.existsSync(this.o.agent);
};
/* on/off -> error code or '' */
Updater.prototype.setAutostart = function(on) {
  if (this.autostart() === undefined) return 'value';
  try {
    if (on) writeAgent(this.o.agent, this.o.app);
    else if (fs.existsSync(this.o.agent)) fs.unlinkSync(this.o.agent);
  } catch (e) { console.error('autostart: ' + e.message); return 'fs'; }
  return '';
};

module.exports = {Updater: Updater, httpsJson: httpsJson, writeAgent: writeAgent, agentText: agentText};
