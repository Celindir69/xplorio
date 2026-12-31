/* tags/ampbridges.js: the tag service runs the amplifier bridge as a child while it is switched on (XPLORIO_ROTEL=manage),
   starts it again when its settings change and stops it when it is switched off */
var assert = require('assert'), net = require('net'), os = require('os'), fs = require('fs'), path = require('path');
process.env.XPLORIO_ROTEL = 'manage';
var cfg = {ROTEL: true, ROTEL_HOST: '127.0.0.1', ROTEL_AMP_PORT: 1, ROTEL_PORT: 0};
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amps-'));
function freePort(cb) { var s = net.createServer().listen(0, function(){ var p = s.address().port; s.close(function(){ cb(p); }); }); }
function wait(ms) { return new Promise(function(r){ setTimeout(r, ms); }); }
var amps;
freePort(function(port){
  cfg.ROTEL_PORT = port;
  amps = require('../tags/ampbridges.js').create({config: function(){ return cfg; }, configDir: dir, ownPort: 1});
  var first;
  amps.sync();
  wait(1500).then(function(){
    assert.ok(amps.rotel.child, 'bridge started');
    assert.ok(amps.rotel.since > 0);
    assert.strictEqual(amps.marantz.child, null);              /* Marantz is off */
    assert.strictEqual(amps.service(true).on(), true);
    assert.strictEqual(amps.service(false).since(), amps.rotel.since);
    console.log('ok   switched on: the Rotel bridge runs, Marantz not');
    first = amps.rotel.child;
    amps.sync();
    assert.strictEqual(amps.rotel.child, first);
    cfg.ROTEL_INPUTS = ['opt1'];
    amps.sync();
    return wait(2500);
  }).then(function(){
    assert.ok(amps.rotel.child && amps.rotel.child !== first, 'started again');
    console.log('ok   same settings: keeps running; changed settings: started again');
    var ch = amps.rotel.child;
    cfg.ROTEL = false;
    amps.sync();
    assert.strictEqual(amps.rotel.child, null);
    assert.strictEqual(amps.service(true).on(), false);
    return new Promise(function(res){ if (ch.exitCode !== null || ch.signalCode) return res(); ch.on('exit', res); });
  }).then(function(){
    console.log('ok   switched off: the bridge is stopped');
    console.log('3 tests passed');
    process.exit(0);
  }).catch(function(e){ console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
});
