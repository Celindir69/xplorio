/* Marantz receiver (rotel/rotel-bridge.js with AMP_BRAND=marantz): the receiver's network protocol (telnet, CR) against a
   fake receiver; the interface's commands are translated, its state follows the replies */
var assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http');
var rb = require('../rotel/rotel-bridge.js');
var BRIDGE = path.join(__dirname, '..', 'rotel', 'rotel-bridge.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marantz-'));

/* profile and translation without a receiver */
var p = rb.makeProfile(null, null, 'NR1506');
assert.strictEqual(p.protocol, 'denon'); assert.strictEqual(p.port, 23); assert.deepStrictEqual(p.players, ['mplay']);
assert.deepStrictEqual(p.turntables, ['phono']);
assert.strictEqual(rb.denonWire(p, 'power_off'), 'PWSTANDBY'); assert.strictEqual(rb.denonWire(p, 'satcbl'), 'SISAT/CBL');
assert.strictEqual(rb.denonWire(p, 'rm'), ''); assert.strictEqual(rb.volSetCmd(p, 7), 'MV07');
assert.deepStrictEqual(rb.parseDenon('MV455'), {volume: 45}); assert.deepStrictEqual(rb.parseDenon('MVMAX 80'), null);
assert.deepStrictEqual(rb.parseDenon('SIUSB/IPOD'), {source: 'usbipod'}); assert.deepStrictEqual(rb.parseDenon('SIIRADIO'), {source: 'net'});
assert.ok(rb.allowedCmds(p).indexOf('mplay') >= 0 && rb.allowedCmds(p).indexOf('bypass_on') < 0);
assert.strictEqual(rb.makeProfile(null, null, 'NR1506', ['tv']).powerOnSource, 'tv');   /* Mac at "TV Audio": switches there */
console.log('ok   NR1506 profile: inputs, commands and replies translated');

/* the bridge against a fake receiver */
var got = [], st = {PW: 'PWSTANDBY', MV: 'MV30', MU: 'MUOFF', SI: 'SITV'};
var fake = net.createServer(function(s){
  var buf = '';
  s.on('data', function(d){
    buf += d; var parts = buf.split('\r'); buf = parts.pop();
    parts.forEach(function(m){
      got.push(m);
      if (/^(PW|MV|MU|SI)\?$/.test(m)) return s.write(st[m.slice(0, 2)] + '\r');
      if (m === 'ZM?') return s.write((st.PW === 'PWON' ? 'ZMON' : 'ZMOFF') + '\r');
      if (m === 'PWON') { st.PW = 'PWON'; s.write('PWON\r'); }
      else if (m === 'MVUP') { st.MV = 'MV305'; s.write('MV305\rMVMAX 80\r'); }
      else if (/^SI/.test(m)) { st.SI = m; s.write(m + '\r'); }
      else if (/^MV\d\d$/.test(m)) { st.MV = m; s.write(m + '\r'); }
    });
  });
});
function get(port, p, cb) {
  http.get({host: '127.0.0.1', port: port, path: p, headers: {'X-Xplorio': '1'}}, function(r){
    var b = ''; r.on('data', function(d){ b += d; }); r.on('end', function(){ cb(JSON.parse(b)); });
  }).on('error', function(){ setTimeout(function(){ get(port, p, cb); }, 200); });
}
fake.listen(0, '127.0.0.1', function(){
  var http_port = 18799;
  var env = Object.assign({}, process.env, {AMP_BRAND: 'marantz', ROTEL_HOST: '127.0.0.1', ROTEL_PORT: String(fake.address().port),
                                            HTTP_PORT: String(http_port), APP_CONFIG_DIR: dir});
  var ch = cp.spawn(process.execPath, [BRIDGE], {env: env, stdio: 'ignore'});
  function done(err) { ch.kill(); fake.close(); if (err) throw err; }
  setTimeout(function(){
    get(http_port, '/state', function(j){
      try {
        assert.deepStrictEqual([j.state.connected, j.state.power, j.state.volume, j.state.mute, j.state.source], [true, false, 30, false, 'tv']);
        assert.ok(got.indexOf('PW?') >= 0 && got.indexOf('SI?') >= 0);
      } catch (e) { return done(e); }
      get(http_port, '/profile', function(pj){
        try { assert.strictEqual(pj.profile.brand, 'marantz'); assert.deepStrictEqual(pj.profile.players, ['mplay']); } catch (e) { return done(e); }
        get(http_port, '/cmd?c=power_on', function(){
          get(http_port, '/cmd?c=vol_up', function(){
            get(http_port, '/vol?v=95', function(vj){
              setTimeout(function(){
                get(http_port, '/state', function(j2){
                  try {
                    assert.ok(got.indexOf('PWON') >= 0 && got.indexOf('MVUP') >= 0);
                    assert.ok(got.indexOf('MV70') >= 0, 'volume capped at 70');
                    assert.strictEqual(j2.state.power, true); assert.strictEqual(j2.state.volume, 70);
                    assert.ok(got.indexOf('SIMPLAY') >= 0, 'after power-on: the Xplorio input');
                    assert.strictEqual(j2.state.source, 'mplay');
                  } catch (e) { return done(e); }
                  console.log('ok   bridge with a fake receiver: state, power on, volume, input after power-on');
                  console.log('2 tests passed');
                  done();
                });
              }, 5000);
            });
          });
        });
      });
    });
  }, 1200);
});
