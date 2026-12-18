/* Services for the "System" page under Linux (Xplorio4Linux, tools/linux/install.sh): MPD, tag service and web server
   run as systemd services of the user (systemctl --user, units xplorio-mpd, xplorio-tags, xplorio-web), so neither sudo
   nor a password of the computer is needed. The same answers as macservices.js; each with "restart", the Rotel/Marantz
   bridge (runs inside the tag service) too. No restart or power-off of the computer. Without systemd (Alpine with OpenRC …)
   opts.systemctl is its stand-in tools/linux/xplorio-svc.sh, which knows the same commands.
   Node 8, ES5 only.
   opts: tagsStarted (ms), mpdPort, webPort, ping(port, cb(ok)) (when systemctl does not answer), rotel: {on(), since(), restart()}, mpdRestart(cb(err)), run(file, args, cb(err, stdout)) (tests),
         exit() (tests), now() */
var cp = require('child_process');
var services = require('./services.js'), macservices = require('./macservices.js');

var UNITS = [{id: 'mpd', unit: 'xplorio-mpd'}, {id: 'xplorio-tags', unit: 'xplorio-tags'}, {id: 'xplorio-web', unit: 'xplorio-web'}];
var PROPS = 'Id,LoadState,ActiveState,SubState,ActiveEnterTimestampMonotonic';

function defaultRun(file, args, cb) {
  cp.execFile(file, args, {timeout: 10000}, function(err, stdout){ cb(err, String(stdout || '')); });
}

function LinuxServices(o) {
  this.o = o || {};
  this.run = this.o.run || defaultRun;
  this.now = this.o.now || Date.now;
  this.sc = this.o.systemctl || 'systemctl';
}

/* {ok, units: [{id, active, sub, since, actions}], sudo: true, mac: true, linux: true} */
LinuxServices.prototype.status = function(cb) {
  var self = this, o = this.o;
  this.run(this.sc, ['--user', 'show', '-p', PROPS].concat(UNITS.map(function(u){ return u.unit + '.service'; })), function(err, out){
    if (err && !out) return self.pinged(cb);
    var uptime = 0;
    try { uptime = parseFloat(require('fs').readFileSync('/proc/uptime', 'utf8')); } catch (e) { /* no start times */ }
    var by = {};
    services.parseShow(out, uptime, self.now()).forEach(function(p){ by[p.id] = p; });
    var units = UNITS.map(function(u){
      var p = by[u.unit] || {};
      var since = u.id === 'xplorio-tags' ? (p.since || o.tagsStarted || null) : p.since;
      return {id: u.id, active: p.active || 'inactive', sub: p.sub || 'dead', since: p.active === 'active' ? since : null, actions: ['restart']};
    });
    if (o.rotel && o.rotel.on()) {
      var s = o.rotel.since();
      units.push({id: 'xplorio-rotel', active: s ? 'active' : 'inactive', sub: s ? 'running' : 'dead', since: s || null, actions: ['restart']});
    }
    cb({ok: true, units: units, sudo: true, mac: true, linux: true});
  });
};

/* systemctl does not answer (no user session of systemd): at least whether each one answers on its port */
LinuxServices.prototype.pinged = function(cb) {
  var o = this.o, ping = o.ping || macservices.tcpPing, units = [];
  function unit(id, on, since) { return {id: id, active: on ? 'active' : 'inactive', sub: on ? 'running' : 'dead', since: on ? since : null, actions: ['restart']}; }
  ping(o.mpdPort || 6600, function(mpdOn){
    units.push(unit('mpd', mpdOn, null));
    units.push(unit('xplorio-tags', true, o.tagsStarted || null));
    ping(o.webPort || 4040, function(webOn){
      units.push(unit('xplorio-web', webOn, null));
      if (o.rotel && o.rotel.on()) units.push(unit('xplorio-rotel', !!o.rotel.since(), o.rotel.since()));
      cb({ok: true, units: units, sudo: true, mac: true, linux: true});
    });
  });
};

/* cb(code, obj) like services.js act */
LinuxServices.prototype.act = function(id, action, selfId, cb) {
  var o = this.o, unit = UNITS.filter(function(u){ return u.id === id; })[0];
  if (action !== 'restart' || (!unit && id !== 'xplorio-rotel')) return cb(400, {ok: false, error: 'not allowed'});
  if (id === 'xplorio-rotel') {
    if (!o.rotel || !o.rotel.on()) return cb(400, {ok: false, error: 'not allowed'});
    o.rotel.restart();
    return cb(200, {ok: true});
  }
  if (id === 'mpd' && o.mpdRestart) return o.mpdRestart(function(e){ cb(200, e ? {ok: false, error: 'mpd'} : {ok: true}); });
  if (id === 'xplorio-tags') {
    /* answer first: systemd stops this process; --no-block, so systemctl does not wait for it */
    cb(200, {ok: true, self: true});
    var run = this.run, sc = this.sc;
    return setTimeout(function(){ run(sc, ['--user', '--no-block', 'restart', unit.unit + '.service'], function(){}); }, 300);
  }
  this.run(this.sc, ['--user', 'restart', unit.unit + '.service'], function(err){
    cb(200, err ? {ok: false, error: 'nosudo'} : {ok: true});
  });
};

/* switch the computer off or restart it (System page). Needs root: a rule for exactly these two commands that install.sh
   sets up (sudo: /etc/sudoers.d/xplorio-power, doas on Alpine: /etc/doas.d/xplorio-power.conf); with systemd also
   "systemctl poweroff" where polkit allows it to the user. The command returns at once, the computer goes down after it.
   cb(code, obj) like act; error 'nosudo' when nothing is allowed */
var POWER_BINS = {poweroff: ['/sbin/poweroff', '/usr/sbin/poweroff'], reboot: ['/sbin/reboot', '/usr/sbin/reboot']};
LinuxServices.prototype.power = function(action, cb) {
  if (!Object.prototype.hasOwnProperty.call(POWER_BINS, action)) return cb(400, {ok: false, error: 'not allowed'});
  var exists = this.o.exists || require('fs').existsSync, run = this.run, sc = this.sc, o = this.o;
  var bin = POWER_BINS[action].filter(function(b){ return exists(b); })[0] || POWER_BINS[action][0];
  var tries = [];
  if (exists('/usr/bin/sudo') || exists('/bin/sudo')) tries.push(['sudo', ['-n', bin]]);
  if (exists('/usr/bin/doas') || exists('/bin/doas')) tries.push(['doas', ['-n', bin]]);
  if (!o.noSystemd) tries.push([sc, [action]]);
  (function next(i){
    if (i >= tries.length) return cb(200, {ok: false, error: 'nosudo'});
    run(tries[i][0], tries[i][1], function(err){
      if (err) return next(i + 1);
      console.log('Computer: ' + action + ' (System page, ' + tries[i][0] + ')');
      cb(200, {ok: true});
    });
  })(0);
};

/* /proc/net/route -> the default gateway ("172.20.48.1"), '' without one. In WSL that is the Windows side
   (tag-service.js: the Windows browser counts as this computer) */
function wslGateway(routeText) {
  var gw = '';
  String(routeText || '').split('\n').some(function(l){
    var f = l.trim().split(/\s+/);
    if (f[1] !== '00000000' || !/^[0-9A-Fa-f]{8}$/.test(f[2] || '') || f[2] === '00000000') return false;
    var n = parseInt(f[2], 16);
    gw = [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255].join('.');
    return true;
  });
  return gw;
}

module.exports = {LinuxServices: LinuxServices, UNITS: UNITS, wslGateway: wslGateway};
