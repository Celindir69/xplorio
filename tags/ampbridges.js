/* Amplifier bridges on the Mac, Windows and Linux (XPLORIO_ROTEL=manage, set by tools/mac/xplorio-services.sh and
   tools/win/xplorio-start.ps1). On Volumio the plugin runs rotel/rotel-bridge.js as a service. Here the tag service runs it
   as a child while APP_CONFIG.ROTEL is on and ROTEL_HOST is set, and starts it again when its settings change (it reads
   them at the start). The same script runs a second time for a Marantz receiver (AMP_BRAND=marantz) while MARANTZ is on
   and MARANTZ_HOST set. They end together with the tag service. Moved here from tag-service.js as it was.
   create({config() -> APP_CONFIG, configDir, ownPort: the tag service's port}). Node 8, ES5 only. */
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var ROTEL_SCRIPT = path.join(__dirname, '..', 'rotel', 'rotel-bridge.js');

function create(o) {
  function ampBridge(brand, label, defPort) {
    var P = brand === 'marantz' ? 'MARANTZ' : 'ROTEL';
    var b = {child: null, key: '', timer: null, since: null, gen: 0, starting: false};
    function port(c) { return c[P + '_PORT'] || defPort; }
    b.wanted = function() { var c = o.config(); return process.env.XPLORIO_ROTEL === 'manage' && c[P] === true && !!c[P + '_HOST']; };
    b.sync = function sync() {
      if (process.env.XPLORIO_ROTEL !== 'manage') return;
      var c = o.config(), want = c[P] === true && !!c[P + '_HOST'];
      var key = want ? JSON.stringify([c[P + '_HOST'], c[P + '_MODEL'], c[P + '_AMP_PORT'], c[P + '_PORT'], c[P + '_INPUTS'], c[P + '_XPLORIO_INPUTS'], c[P + '_TURNTABLE_INPUTS'], c[P + '_PROFILE'], c.ALLOWED_HOSTS]) : '';
      if (key === b.key && (!want || b.child || b.starting)) return;
      b.key = key;
      var gen = ++b.gen;                                   /* a newer call wins over a start still on its way */
      clearTimeout(b.timer);
      var old = b.child;
      b.child = null; b.since = null;
      if (old) { try { old.kill('SIGTERM'); } catch (e) { /* gone */ } }
      b.starting = false;
      if (!want) return;
      b.starting = true;
      b.timer = setTimeout(function(){ rotelFreePort(port(c), start); }, old ? 800 : 0);   /* the old one frees the port first */
      function start(busy) {
        if (gen !== b.gen) return;
        b.starting = false;
        if (busy) {                                        /* another program has the port: say so once a minute, not every 10 s */
          console.error(label + ' bridge: port ' + port(c) + ' is used by another program (' + busy + '), trying again in 60 s');
          b.key = ''; b.timer = setTimeout(sync, 60000);
          return;
        }
        var env = {};
        Object.keys(process.env).forEach(function(k){ env[k] = process.env[k]; });
        env.APP_CONFIG_DIR = o.configDir; env.HTTP_PORT = String(port(c));
        delete env.ROTEL_HOST; delete env.ROTEL_PORT; delete env.ROTEL_MODEL;
        if (brand === 'marantz') env.AMP_BRAND = 'marantz'; else delete env.AMP_BRAND;
        env.XPLORIO_ROTEL_PARENT = String(process.pid);   /* ends with the tag service (rotel-bridge.js) */
        var ch = b.child = cp.spawn(process.execPath, [ROTEL_SCRIPT], {env: env, stdio: ['ignore', 'inherit', 'inherit']});
        b.since = Date.now();
        console.error(label + ' bridge started (' + c[P + '_HOST'] + ')');
        ch.on('exit', function(code){
          if (b.child !== ch) return;                      /* stopped here */
          b.child = null; b.key = ''; b.since = null;
          console.error(label + ' bridge ended (' + code + '), starting again in 10 s');
          b.timer = setTimeout(sync, 10000);
        });
      }
    };
    b.restart = function() { b.key = ''; b.sync(); };
    return b;
  }
  /* a Rotel bridge left over from before (tag service killed, update) still listening on the port: stopped, it is ours.
     cb(busy): busy = name of another program that has the port, else '' */
  function rotelFreePort(port, cb) {
    if (+port === o.ownPort) return cb('the tag service itself');      /* never the tag service's own port */
    if (process.platform === 'win32') return cb('');                   /* no lsof; a leftover bridge ends with its tag service (XPLORIO_ROTEL_PARENT) */
    var lsof = fs.existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof';   /* not always on the PATH the services get */
    cp.execFile(lsof, ['-nP', '-t', '-iTCP:' + port, '-sTCP:LISTEN'], {timeout: 5000}, function(e, out){
      var pids = String(out || '').split('\n').map(function(x){ return parseInt(x, 10); }).filter(function(x){ return x > 1 && x !== process.pid; });
      if (!pids.length) return cb('');
      var other = '', left = pids.length, killed = false;
      pids.forEach(function(pid){
        cp.execFile('ps', ['-p', String(pid), '-o', 'command='], {timeout: 5000}, function(e2, cmd){
          cmd = String(cmd || '').trim();
          if (/rotel-bridge\.js/.test(cmd)) {
            try { process.kill(pid, 'SIGTERM'); killed = true; console.error('Rotel bridge: stopped a leftover bridge (PID ' + pid + ')'); } catch (e3) { /* gone */ }
          } else if (cmd) other = cmd.split(/\s+/)[0].split('/').pop();
          if (--left) return;
          if (other) return cb(other);
          setTimeout(function(){ cb(''); }, killed ? 800 : 0);
        });
      });
    });
  }

  var rotel = ampBridge('rotel', 'Rotel', 8765), marantz = ampBridge('marantz', 'Marantz', 8767);
  function sync() { rotel.sync(); marantz.sync(); }
  process.on('exit', function(){ [rotel, marantz].forEach(function(b){ if (b.child) { try { b.child.kill('SIGTERM'); } catch (e) { /* gone */ } } }); });
  if (process.env.XPLORIO_ROTEL === 'manage') { setTimeout(sync, 1000); setInterval(sync, 30000).unref(); }
  /* for the services page (macservices.js, winservices.js, linuxservices.js); withMarantz false: the Rotel bridge only */
  function service(withMarantz) {
    if (!withMarantz) return {on: function(){ return rotel.wanted(); }, since: function(){ return rotel.since; }, restart: function(){ rotel.restart(); }};
    return {on: function(){ return rotel.wanted() || marantz.wanted(); }, since: function(){ return rotel.since || marantz.since; },
            restart: function(){ rotel.restart(); marantz.restart(); }};
  }
  return {rotel: rotel, marantz: marantz, sync: sync, service: service};
}

module.exports = {create: create};
