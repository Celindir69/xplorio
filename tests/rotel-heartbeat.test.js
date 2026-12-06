/* Rotel bridge heartbeat: an amplifier that falls silent without closing the connection (standby, network off) is
   noticed within seconds instead of after TCP keepalive's ten minutes, and the bridge connects again on its own */
var assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http');
var BRIDGE = path.join(__dirname, '..', 'rotel', 'rotel-bridge.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotel-beat-'));
var HTTP = 18771, conns = [], silent = false, asked = 0;
var amp = net.createServer(function(c){
  conns.push(c);
  c.setEncoding('ascii');
  c.on('error', function(){});
  c.on('data', function(d){
    if (silent) return;                                       /* "standby without network": swallow everything, close nothing */
    if (/power\?/.test(d)) { asked++; c.write('power=on$'); }
  });
});
function state(cb) {
  http.get({host: '127.0.0.1', port: HTTP, path: '/state'}, function(r){
    var b = ''; r.on('data', function(x){ b += x; }); r.on('end', function(){ cb(JSON.parse(b).state); });
  }).on('error', function(){ cb(null); });
}
amp.listen(0, '127.0.0.1', function(){
  var env = Object.assign({}, process.env, {APP_CONFIG_DIR: dir, ROTEL_HOST: '127.0.0.1', ROTEL_PORT: String(amp.address().port),
    HTTP_PORT: String(HTTP), ROTEL_HEARTBEAT_MS: '200', XPLORIO_ROTEL_PARENT: String(process.pid)});
  var ch = cp.spawn(process.execPath, [BRIDGE], {env: env, stdio: 'ignore'});
  function done(e) { ch.kill('SIGKILL'); conns.forEach(function(c){ c.destroy(); }); amp.close(); if (e) throw e; }
  setTimeout(function(){
    state(function(s){
      try { assert.ok(s && s.connected && s.power === true, 'connected and on'); } catch (e) { return done(e); }
      console.log('ok   connected, power on');
      var before = asked;
      setTimeout(function(){
        try { assert.ok(asked > before, 'idle connection: the bridge asks for the power state'); } catch (e) { return done(e); }
        console.log('ok   idle: heartbeat asks power?');
        silent = true;                                        /* amplifier falls silent */
        setTimeout(function(){
          state(function(s2){
            try {
              assert.ok(!s2.connected && s2.power === null, 'silent amplifier: connection dropped, state unknown');
            } catch (e) { return done(e); }
            console.log('ok   silent amplifier: dropped within seconds');
            silent = false;                                   /* back: the bridge reconnects (retry after 5 s) */
            setTimeout(function(){
              state(function(s3){
                try { assert.ok(s3.connected && s3.power === true, 'back on: reconnected'); } catch (e) { return done(e); }
                console.log('ok   amplifier back: reconnected and on');
                console.log('4 tests passed');
                done();
              });
            }, 6500);
          });
        }, 1400);
      }, 700);
    });
  }, 800);
});
