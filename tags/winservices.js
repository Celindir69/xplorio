/* Services for the "System" page under Windows (Xplorio4Win, tools/win/xplorio-start.ps1): the same answers as
   macservices.js. MPD, tag service, web server and (when it is switched on) the Rotel/Marantz bridge, each with "restart".
   - MPD: as after an audio device change (mpdRestart: MPD's kill, then started again hidden).
   - Web server: the process listening on its port (netstat) is stopped and started again hidden, logs as from the start script.
   - Tag service restarting itself: answer first, start the new one (it waits until the port is free, XPLORIO_RESTART_OF)
     and leave.
   The PIDs in run\pids.txt (stopped by Enter in the start window and by the update) are kept up to date.
   No restart or power-off of the PC. Node 8, ES5 only.
   opts: ping(port, cb(ok)), mpdPort, webPort, tagsStarted (ms), runDir, appDir, logDir, mpdRestart(cb(err)),
         rotel: {on(), since(), restart()}, spawn, execFile, kill(pid), exit(), node (path), env */
var fs = require('fs'), path = require('path'), cp = require('child_process'), net = require('net');

function tcpPing(port, cb) {
  var done = false, s = net.createConnection({host: '127.0.0.1', port: port});
  function end(ok) { if (done) return; done = true; s.destroy(); cb(ok); }
  s.setTimeout(1500, function(){ end(false); });
  s.on('connect', function(){ end(true); });
  s.on('error', function(){ end(false); });
}

/* netstat -ano -p tcp -> PID listening on port (0: none) */
function listenPid(out, port) {
  var re = new RegExp('^\\s*TCP\\s+\\S+:' + port + '\\s+\\S+\\s+\\S+\\s+(\\d+)\\s*$', 'i'), pid = 0;
  String(out || '').split(/\r?\n/).some(function(l){
    var m = re.exec(l);
    if (m && /LISTEN|ABH/i.test(l)) { pid = +m[1]; return true; }   /* LISTENING; German Windows: ABHÖREN */
    return false;
  });
  return pid;
}

/* run\pids.txt: old PID replaced by the new one (or added) */
function replacePid(file, oldPid, newPid) {
  if (!file) return;
  var list = [];
  try { list = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(function(x){ return /^\d+$/.test(x.trim()); }).map(function(x){ return x.trim(); }); }
  catch (e) { /* not there */ }
  var i = list.indexOf(String(oldPid));
  if (i >= 0) list[i] = String(newPid); else list.push(String(newPid));
  try { fs.writeFileSync(file, list.join('\r\n') + '\r\n'); } catch (e) { /* the update then misses it */ }
}

function WinServices(o) {
  this.o = o;
  this.ping = o.ping || tcpPing;
  this.spawn = o.spawn || cp.spawn;
  this.execFile = o.execFile || cp.execFile;
  this.webSince = null;
}
WinServices.prototype.pidsFile = function() { return this.o.runDir ? path.join(this.o.runDir, 'pids.txt') : ''; };

/* {ok, units: [{id, active, sub, since, actions}], sudo: true, mac: true, win: true} */
WinServices.prototype.status = function(cb) {
  var self = this, o = this.o, units = [];
  function unit(id, on, since) { return {id: id, active: on ? 'active' : 'inactive', sub: on ? 'running' : 'dead', since: on ? since : null, actions: ['restart']}; }
  this.ping(o.mpdPort, function(mpdOn){
    units.push(unit('mpd', mpdOn, null));
    units.push(unit('xplorio-tags', true, o.tagsStarted));
    self.ping(o.webPort, function(webOn){
      units.push(unit('xplorio-web', webOn, self.webSince));
      if (o.rotel && o.rotel.on()) units.push(unit('xplorio-rotel', !!o.rotel.since(), o.rotel.since()));
      cb({ok: true, units: units, sudo: true, mac: true, win: true});
    });
  });
};

/* a Node script of Xplorio, hidden, detached, output appended to its logs -> child */
WinServices.prototype.startNode = function(script, out, err, env) {
  var o = this.o, a = 'ignore', b = 'ignore';
  try { if (o.logDir) { a = fs.openSync(path.join(o.logDir, out), 'a'); b = fs.openSync(path.join(o.logDir, err), 'a'); } } catch (e) { a = b = 'ignore'; }
  var ch = this.spawn(o.node || process.execPath, [script], {cwd: o.appDir, env: env, detached: true, windowsHide: true, stdio: ['ignore', a, b]});
  [a, b].forEach(function(fd){ if (typeof fd === 'number') { try { fs.closeSync(fd); } catch (e) { /* closed */ } } });
  if (ch && ch.unref) ch.unref();
  return ch;
};
function envWith(extra) {
  var env = {};
  Object.keys(process.env).forEach(function(k){ env[k] = process.env[k]; });
  Object.keys(extra).forEach(function(k){ env[k] = extra[k]; });
  return env;
}

/* cb(code, obj) like services.js act */
WinServices.prototype.act = function(id, action, selfId, cb) {
  var self = this, o = this.o;
  if (action !== 'restart' || ['mpd', 'xplorio-tags', 'xplorio-web', 'xplorio-rotel'].indexOf(id) < 0) return cb(400, {ok: false, error: 'not allowed'});
  if (id === 'xplorio-rotel') {
    if (!o.rotel || !o.rotel.on()) return cb(400, {ok: false, error: 'not allowed'});
    o.rotel.restart();
    return cb(200, {ok: true});
  }
  if (id === 'mpd') return o.mpdRestart(function(e){ cb(200, e ? {ok: false, error: 'mpd'} : {ok: true}); });   /* answers once it is back */
  if (!o.appDir) return cb(200, {ok: false, error: 'nosudo'});
  if (id === 'xplorio-tags') {
    cb(200, {ok: true, self: true});
    var ch = this.startNode(path.join('tags', 'tag-service.js'), 'tags.log', 'tags-fehler.log', envWith({XPLORIO_RESTART_OF: String(process.pid)}));
    if (!ch || !ch.pid) return;
    return setTimeout(function(){ (o.exit || process.exit)(0); }, 300);
  }
  /* web server: stop whoever listens on its port, start it again */
  this.execFile('netstat', ['-ano', '-p', 'tcp'], {timeout: 10000, windowsHide: true}, function(e, out){
    var old = listenPid(out, o.webPort);
    if (old) { try { (o.kill || process.kill)(old); } catch (x) { /* already gone */ } }
    setTimeout(function(){
      var ch = self.startNode(path.join('server', 'xplorio-server.js'), 'web.log', 'web-fehler.log', envWith({HTTP_PORT: String(o.webPort)}));
      if (!ch || !ch.pid) return cb(200, {ok: false, error: 'start'});
      self.webSince = Date.now();
      replacePid(self.pidsFile(), old, ch.pid);
      cb(200, {ok: true});
    }, old ? 800 : 0);
  });
};

module.exports = {WinServices: WinServices, listenPid: listenPid, replacePid: replacePid};
