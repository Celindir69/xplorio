/* Xplorio4Linux: ALSA devices from /proc/asound (linuxaudio.js), alsa/pulse outputs in mpd.conf (macaudio.js), the
   System page through systemctl --user (linuxservices.js), the update as a service of its own (macupdate.js) and the
   installer (tools/linux/install.sh) end to end with a stand-in for systemctl (tests/fake-systemctl.sh) and a real MPD,
   when there is one */
var assert = require('assert');
var cp = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var linuxaudio = require('../tags/linuxaudio.js');
var macaudio = require('../tags/macaudio.js');
var linuxservices = require('../tags/linuxservices.js');
var macupdate = require('../tags/macupdate.js');
var ROOT = path.join(__dirname, '..');
var n = 0, pending = [];
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function later(name, fn) { pending.push({name: name, fn: fn}); }
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-linux-')); }

var CARDS = ' 0 [Headphones     ]: bcm2835_headpho - bcm2835 Headphones\n                      bcm2835 Headphones\n' +
            ' 1 [K11            ]: USB-Audio - FiiO K11\n                      FiiO K11 at usb-xhci, high speed\n' +
            ' 2 [PCH            ]: HDA-Intel - HDA Intel PCH\n                      HDA Intel PCH at 0xf1220000 irq 140\n' +
            ' 3 [Loopback       ]: Loopback - Loopback\n                      Loopback 1\n';
var PCM = '00-00: bcm2835 Headphones : bcm2835 Headphones : playback 8\n01-00: USB Audio : USB Audio : playback 1 : capture 1\n' +
          '02-00: ALC3246 Analog : ALC3246 Analog : playback 1 : capture 1\n02-03: HDMI 0 : HDMI 0 : playback 1\n02-02: ALC Alt : ALC Alt : capture 1\n' +
          '03-00: Loopback PCM : Loopback PCM : playback 8 : capture 8\n';

t('linuxaudio: playback devices with ALSA ids and kinds, loopback left out', function(){
  var d = linuxaudio.build(CARDS, PCM, function(i){ return i === '1'; }).devices;
  assert.deepStrictEqual(d.map(function(x){ return [x.name, x.device, x.transport]; }), [
    ['bcm2835 Headphones', 'hw:CARD=Headphones,DEV=0', 'builtin'],
    ['FiiO K11', 'hw:CARD=K11,DEV=0', 'usb'],
    ['HDA Intel PCH (ALC3246 Analog)', 'hw:CARD=PCH,DEV=0', 'builtin'],
    ['HDA Intel PCH (HDMI 0)', 'hw:CARD=PCH,DEV=3', 'hdmi']]);
});
t('linuxaudio: list() reads a folder like /proc/asound; none -> no devices', function(){
  var dir = tmp();
  fs.writeFileSync(path.join(dir, 'cards'), CARDS); fs.writeFileSync(path.join(dir, 'pcm'), PCM);
  fs.mkdirSync(path.join(dir, 'card1')); fs.writeFileSync(path.join(dir, 'card1', 'usbid'), '2972:0047\n');
  var got = null, err = null;
  linuxaudio.list(function(e, r){ got = r; }, dir);
  linuxaudio.list(function(e, r){ err = [e, r]; }, path.join(dir, 'nichts'));
  later('linuxaudio: list results', function(done){
    setTimeout(function(){
      assert.strictEqual(got.devices.length, 4);
      assert.strictEqual(got.devices[1].transport, 'usb');
      assert.deepStrictEqual(err, [null, {devices: []}]);   /* WSL: no sound card, only the system output */
      done();
    }, 200);
  });
});
t('linuxaudio: system output pulse with a PulseAudio/PipeWire socket, else alsa', function(){
  var dir = tmp();
  var none = path.join(dir, 'keinwslg');
  assert.strictEqual(linuxaudio.systemType({XDG_RUNTIME_DIR: dir}, none), 'alsa');
  fs.writeFileSync(path.join(dir, 'PulseServer'), '');
  assert.strictEqual(linuxaudio.systemType({XDG_RUNTIME_DIR: dir}, path.join(dir, 'PulseServer')), 'pulse');   /* WSLg */
  fs.mkdirSync(path.join(dir, 'pulse')); fs.writeFileSync(path.join(dir, 'pulse', 'native'), '');
  assert.strictEqual(linuxaudio.systemType({XDG_RUNTIME_DIR: dir}, none), 'pulse');
  assert.strictEqual(linuxaudio.systemType({PULSE_SERVER: 'tcp:x'}), 'pulse');
});
t('macaudio: alsa outputs carry the ALSA id as device, no exclusive line, settings kept per device', function(){
  var devs = macaudio.parseDevices(linuxaudio.build(CARDS, PCM, function(i){ return i === '1'; }));
  var conf = 'music_directory "/m"\naudio_output {\n  type       "alsa"\n  name       "Systemausgabe"\n  mixer_type "software"\n}\naudio_output {\n  type "fifo"\n  name "VU"\n  path "/x"\n}\n';
  var a = macaudio.writeConf(conf, devs, {device: 'hw:CARD=K11,DEV=0', fixedVolume: true, dop: true, exclusive: true}, 'alsa', 'pulse');
  var b = macaudio.blocks(a);
  assert.deepStrictEqual(b.map(function(x){ return x.type + '|' + x.name + '|' + x.device; }), ['fifo|VU|', 'pulse|Systemausgabe|',
    'alsa|bcm2835 Headphones|hw:CARD=Headphones,DEV=0', 'alsa|FiiO K11|hw:CARD=K11,DEV=0', 'alsa|HDA Intel PCH (ALC3246 Analog)|hw:CARD=PCH,DEV=0', 'alsa|HDA Intel PCH (HDMI 0)|hw:CARD=PCH,DEV=3']);
  var k11 = b.filter(function(x){ return x.name === 'FiiO K11'; })[0];
  assert.ok(k11.mixer === 'none' && k11.dop && !k11.hog);
  assert.ok(!/hog_device|exclusive/.test(a));
  /* a plain scan keeps it; another device changes only that one */
  var c = macaudio.writeConf(a, devs, {device: 'hw:CARD=PCH,DEV=3', dop: true}, 'alsa', 'alsa');
  var b2 = macaudio.blocks(c);
  assert.ok(b2.filter(function(x){ return x.name === 'FiiO K11'; })[0].mixer === 'none');
  assert.ok(b2.filter(function(x){ return x.device === 'hw:CARD=PCH,DEV=3'; })[0].dop);
  assert.strictEqual(b2.filter(function(x){ return x.name === 'Systemausgabe'; })[0].type, 'alsa');
});
t('macaudio: Mac and Windows confs unchanged by the Linux part', function(){
  var a = macaudio.writeConf('', [{name: 'DAC', kind: 'usb'}], {device: 'DAC', exclusive: true}, 'osx');
  assert.ok(/type       "osx"\n  name       "DAC"\n  device     "DAC"\n  hog_device "yes"/.test(a));
  var w = macaudio.writeConf('', [{name: 'DAC', kind: 'usb'}], {device: 'DAC', exclusive: true}, 'wasapi');
  assert.ok(/exclusive  "yes"/.test(w) && /type       "wasapi"\n  name       "Systemausgabe"/.test(w));
});

t('linuxservices: status from systemctl --user show, restart through systemctl', function(){
  var calls = [];
  var show = 'Id=xplorio-mpd.service\nLoadState=loaded\nActiveState=active\nSubState=running\nActiveEnterTimestampMonotonic=1000000\n\n' +
             'Id=xplorio-tags.service\nLoadState=loaded\nActiveState=active\nSubState=running\nActiveEnterTimestampMonotonic=0\n\n' +
             'Id=xplorio-web.service\nLoadState=loaded\nActiveState=failed\nSubState=failed\nActiveEnterTimestampMonotonic=0\n';
  var s = new linuxservices.LinuxServices({tagsStarted: 5, run: function(f, a, cb){ calls.push(f + ' ' + a.join(' ')); cb(null, a[1] === 'show' ? show : ''); }});
  var st = null;
  s.status(function(r){ st = r; });
  assert.ok(st.ok && st.linux && st.mac && st.sudo);
  assert.deepStrictEqual(st.units.map(function(u){ return u.id + ':' + u.active; }), ['mpd:active', 'xplorio-tags:active', 'xplorio-web:failed']);
  assert.strictEqual(st.units[1].since, 5);
  var r = null;
  s.act('xplorio-web', 'restart', 'xplorio-tags', function(c, o){ r = [c, o]; });
  assert.deepStrictEqual(r, [200, {ok: true}]);
  assert.strictEqual(calls[calls.length - 1], 'systemctl --user restart xplorio-web.service');
  s.act('volumio', 'restart', '', function(c){ r = c; });
  assert.strictEqual(r, 400);
  s.act('xplorio-web', 'stop', '', function(c){ r = c; });
  assert.strictEqual(r, 400);
});
t('linuxservices: without systemd the ports tell', function(){
  var s = new linuxservices.LinuxServices({mpdPort: 6600, webPort: 4040, run: function(f, a, cb){ cb(new Error('no bus'), ''); },
    ping: function(port, cb){ cb(port === 6600); }});
  var st = null;
  s.status(function(r){ st = r; });
  assert.deepStrictEqual(st.units.map(function(u){ return u.id + ':' + u.active; }), ['mpd:active', 'xplorio-tags:active', 'xplorio-web:inactive']);
});
t('linuxservices: default gateway from /proc/net/route (WSL: the Windows side)', function(){
  var route = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n' +
              'eth0\t0030A8C0\t00000000\t0001\t0\t0\t0\t00F0FFFF\t0\t0\t0\n' +
              'eth0\t00000000\t013014AC\t0003\t0\t0\t0\t00000000\t0\t0\t0\n';
  assert.strictEqual(linuxservices.wslGateway(route), '172.20.48.1');
  assert.strictEqual(linuxservices.wslGateway('Iface\tDestination\tGateway\n'), '');
});
t('macupdate: on Linux the script runs through systemd-run --user with its settings', function(){
  var dir = tmp(), script = path.join(dir, 'xplorio-update.sh'), got = null;
  fs.writeFileSync(script, '#!/bin/bash\n');
  var u = new macupdate.Updater({repo: 'a/b', linux: true, defaultBranch: 'main', stateFile: path.join(dir, 'update.json'), settingsFile: path.join(dir, 's.json'),
    script: script, logFile: path.join(dir, 'logs', 'update.log'), tmpDir: dir, env: {XPLORIO_SUPPORT: dir, XPLORIO_APP: '/app'}, now: function(){ return 42; },
    spawn: function(f, a){ got = [f, a]; return {on: function(){}, unref: function(){}}; }});
  var e = 'x';
  u.install(function(err){ e = err; });
  assert.strictEqual(e, null);
  assert.strictEqual(got[0], 'systemd-run');
  var a = got[1];
  assert.deepStrictEqual(a.slice(0, 4), ['--user', '--collect', '--quiet', '--unit=xplorio-update-42']);
  assert.ok(a.indexOf('--setenv=XPLORIO_SUPPORT=' + dir) >= 0 && a.indexOf('--setenv=XPLORIO_APP=/app') >= 0);
  assert.ok(a.indexOf('--setenv=XPLORIO_UPDATE_LOG=' + path.join(dir, 'logs', 'update.log')) >= 0);
  assert.deepStrictEqual(a.slice(-3, -1), ['/bin/bash', path.join(dir, 'xplorio-update-' + process.pid + '.sh')]);
  assert.strictEqual(a[a.length - 1], 'main');
});
t('scripts: bash syntax', function(){
  ['install.sh', 'xplorio-update.sh', 'xplorio.sh', 'xplorio-svc.sh', 'xplorio-usbmount.sh'].forEach(function(f){
    var r = cp.spawnSync('bash', ['-n', path.join(ROOT, 'tools', 'linux', f)], {encoding: 'utf8'});
    assert.strictEqual(r.status, 0, f + ': ' + r.stderr);
  });
});

/* ---------- the installer end to end ---------- */
function has(bin) { return cp.spawnSync('sh', ['-c', 'command -v ' + bin], {encoding: 'utf8'}).status === 0; }
function portFree(p, cb) { var s = require('net').createServer(); s.once('error', function(){ cb(false); }); s.listen(p, '127.0.0.1', function(){ s.close(function(){ cb(true); }); }); }
function get(url, cb) {
  http.get(url, function(res){ var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(null, res.statusCode, d); }); }).on('error', function(e){ cb(e); });
}
later('install.sh: installs, starts MPD, tag service and web server as user services; update keeps settings', function(done){
  if (process.platform !== 'linux' || !has('mpd') || !has('node')) { console.log('skip install.sh (needs Linux with mpd)'); return done(); }
  portFree(4040, function(a){ portFree(8766, function(b){ portFree(6600, function(c){
    if (!a || !b || !c) { console.log('skip install.sh (ports 4040, 8766 or 6600 in use)'); return done(); }
    var dir = tmp(), music = path.join(dir, 'Musik');
    fs.mkdirSync(path.join(dir, 'nobrowser'));                  /* "xplorio open" opens no real browser */
    fs.writeFileSync(path.join(dir, 'nobrowser', 'xdg-open'), '#!/bin/sh\nexit 0\n', {mode: 0o755});
    fs.mkdirSync(path.join(music, 'A', 'B'), {recursive: true});
    var env = Object.assign({}, process.env, {HOME: path.join(dir, 'home'), XPLORIO_ALLOW_ROOT: '1', XPLORIO_UNITS: path.join(dir, 'units'), XPLORIO_INIT: 'systemd',
      XPLORIO_SYSTEMCTL: path.join(__dirname, 'fake-systemctl.sh'), FAKE_RUN: path.join(dir, 'run'), XDG_DATA_HOME: '', XDG_CONFIG_HOME: '', XDG_RUNTIME_DIR: dir, DISPLAY: '', WAYLAND_DISPLAY: ''});
    fs.mkdirSync(env.HOME); fs.mkdirSync(env.FAKE_RUN);
    var base = path.join(env.HOME, '.local', 'share', 'xplorio');
    function stop() { cp.spawnSync(env.XPLORIO_SYSTEMCTL, ['--user', 'stop', 'xplorio-web.service', 'xplorio-tags.service', 'xplorio-mpd.service'], {env: env}); }
    var r = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'linux', 'install.sh'), '--yes', '--music', music], {env: env, encoding: 'utf8', timeout: 120000});
    try {
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.ok(/Fertig\. Xplorio läuft/.test(r.stdout), r.stdout);
      assert.strictEqual(fs.readlinkSync(path.join(base, 'musik', 'USB')), music);
      assert.strictEqual(fs.readlinkSync(path.join(base, 'app', 'web', 'config.local.js')), path.join(base, 'config.local.js'));
      assert.ok(/PLAYER = 'mpd'/.test(fs.readFileSync(path.join(base, 'config.local.js'), 'utf8')));
      var tagsUnit = fs.readFileSync(path.join(env.XPLORIO_UNITS, 'xplorio-tags.service'), 'utf8');
      assert.ok(/Environment=XPLORIO_LINUX=1/.test(tagsUnit) && /MPD_CONF=.*mpd\/mpd\.conf/.test(tagsUnit));
      assert.ok(/WantedBy=default.target/.test(fs.readFileSync(path.join(env.XPLORIO_UNITS, 'xplorio.target'), 'utf8')));
      ['mpd', 'tags', 'web'].forEach(function(u){
        assert.ok(/PartOf=xplorio\.target/.test(fs.readFileSync(path.join(env.XPLORIO_UNITS, 'xplorio-' + u + '.service'), 'utf8')), u);
      });
      /* the command "xplorio" and the icon that starts Xplorio and opens it; right click quits */
      assert.strictEqual(fs.readlinkSync(path.join(env.HOME, '.local', 'bin', 'xplorio')), path.join(base, 'app', 'tools', 'linux', 'xplorio.sh'));
      var desk = fs.readFileSync(path.join(env.HOME, '.local', 'share', 'applications', 'xplorio.desktop'), 'utf8');
      assert.ok(/Exec=\/bin\/bash ".*xplorio\.sh" open/.test(desk) && /\[Desktop Action stop\]\nName=Xplorio beenden\nExec=.*xplorio\.sh" stop/.test(desk), desk);
      var conf = fs.readFileSync(path.join(base, 'mpd', 'mpd.conf'), 'utf8');
      assert.ok(/type       "alsa"\n  name       "Systemausgabe"/.test(conf) && /name       "VU"/.test(conf), conf);
    } catch (e) { stop(); throw e; }
    get('http://127.0.0.1:4040/', function(e1, code){
      get('http://127.0.0.1:8766/mac/audio', function(e2, code2, body2){
        get('http://127.0.0.1:8766/services', function(e3, code3, body3){
          try {
            assert.ok(!e1 && code === 200, 'web ' + (e1 || code));
            var au = JSON.parse(body2);
            assert.ok(au.ok && au.linux && au.canScan, body2);
            assert.strictEqual(au.outputs[0].name, 'Systemausgabe');
            var sv = JSON.parse(body3);
            assert.ok(sv.ok && sv.linux, body3);
            /* "xplorio stop" ends all three, "xplorio open" starts them again */
            var xs = path.join(env.HOME, '.local', 'bin', 'xplorio');
            var st = cp.spawnSync(xs, ['stop'], {env: env, encoding: 'utf8'});
            assert.strictEqual(st.status, 0, st.stdout + st.stderr);
            assert.deepStrictEqual(fs.readdirSync(env.FAKE_RUN).filter(function(f){ return /\.pid$/.test(f); }), []);
            var op = cp.spawnSync(xs, ['open'], {env: Object.assign({}, env, {PATH: path.join(dir, 'nobrowser') + ':' + env.PATH}), encoding: 'utf8', timeout: 60000});
            assert.strictEqual(op.status, 0, op.stdout + op.stderr);
            assert.strictEqual(fs.readdirSync(env.FAKE_RUN).filter(function(f){ return /\.pid$/.test(f); }).length, 3);
            /* the update: same files once more, settings stay, the program is swapped */
            fs.appendFileSync(path.join(base, 'config.local.js'), "window.APP_CONFIG.THEME = 'dark';\n");
            fs.writeFileSync(path.join(base, 'app', 'alt.txt'), 'x');
            var u = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'linux', 'install.sh'), '--update', ROOT], {env: env, encoding: 'utf8', timeout: 120000});
            assert.strictEqual(u.status, 0, u.stdout + u.stderr);
            assert.ok(!fs.existsSync(path.join(base, 'app', 'alt.txt')) && !fs.existsSync(path.join(base, 'app.alt')));
            assert.ok(/THEME = 'dark'/.test(fs.readFileSync(path.join(base, 'app', 'web', 'config.local.js'), 'utf8')));
            assert.strictEqual(fs.readlinkSync(path.join(base, 'musik', 'USB')), music);
          } catch (x) { stop(); throw x; }
          get('http://127.0.0.1:4040/', function(e4, code4){
            stop();
            assert.ok(!e4 && code4 === 200, 'web after update ' + (e4 || code4));
            /* removing: services and program gone, settings stay */
            var rm = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'linux', 'install.sh'), '--uninstall'], {env: env, encoding: 'utf8'});
            assert.strictEqual(rm.status, 0, rm.stdout + rm.stderr);
            assert.ok(!fs.existsSync(path.join(base, 'app')) && !fs.existsSync(path.join(env.XPLORIO_UNITS, 'xplorio-tags.service')));
            assert.ok(!fs.existsSync(path.join(env.HOME, '.local', 'bin', 'xplorio')));
            assert.ok(fs.existsSync(path.join(base, 'config.local.js')));
            done();
          });
        });
      });
    });
  }); }); });
});

function post(port, route, body, cb) {
  var data = JSON.stringify(body);
  var rq = http.request({host: '127.0.0.1', port: port, path: route, method: 'POST', headers: {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data)}}, function(res){
    var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(null, res.statusCode, d); });
  });
  rq.on('error', function(e){ cb(e); }); rq.end(data);
}
function waitFor(test, ms, cb) { var end = Date.now() + ms; (function again(){ if (test()) return cb(true); if (Date.now() > end) return cb(false); setTimeout(again, 300); })(); }
function alive(file) { try { process.kill(parseInt(fs.readFileSync(file, 'utf8'), 10), 0); return true; } catch (e) { return false; } }

t('xplorio-svc.sh: show of units that are not there and not running', function(){
  var dir = tmp();
  fs.mkdirSync(path.join(dir, 'dienste'));
  fs.writeFileSync(path.join(dir, 'dienste', 'xplorio-web.service'), '[Service]\nExecStart=/bin/true\n');
  var r = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'linux', 'xplorio-svc.sh'), '--user', 'show', '-p', 'Id,LoadState', 'xplorio-web.service', 'xplorio-mpd.service'],
    {env: Object.assign({}, process.env, {XPLORIO_SUPPORT: dir}), encoding: 'utf8'});
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, 'Id=xplorio-web.service\nLoadState=loaded\nActiveState=inactive\nSubState=dead\nActiveEnterTimestampMonotonic=0\n\n' +
    'Id=xplorio-mpd.service\nLoadState=not-found\nActiveState=inactive\nSubState=dead\nActiveEnterTimestampMonotonic=0\n\n');
});
t('linuxservices: without systemd the stand-in named in opts.systemctl', function(){
  var calls = [];
  var s = new linuxservices.LinuxServices({systemctl: '/x/xplorio-svc.sh', run: function(f, a, cb){ calls.push(f); cb(null, ''); }});
  s.act('xplorio-web', 'restart', 'xplorio-tags', function(){});
  s.status(function(){});
  assert.deepStrictEqual(calls, ['/x/xplorio-svc.sh', '/x/xplorio-svc.sh']);
});
t('linuxservices: switch the computer off through sudo, else doas, else systemctl; nosudo when nothing is allowed', function(){
  function make(have, allow, noSystemd) {
    var calls = [], res = null;
    var s = new linuxservices.LinuxServices({systemctl: 'systemctl', noSystemd: noSystemd, exists: function(p){ return have.indexOf(p) >= 0; },
      run: function(f, a, cb){ calls.push(f + ' ' + a.join(' ')); cb(allow.indexOf(f) >= 0 ? null : new Error('no')); }});
    return {s: s, calls: calls, go: function(act){ s.power(act, function(c, o){ res = [c, o]; }); return res; }};
  }
  var a = make(['/usr/bin/sudo', '/usr/bin/doas', '/sbin/poweroff'], ['doas'], true);
  assert.deepStrictEqual(a.go('poweroff'), [200, {ok: true}]);
  assert.deepStrictEqual(a.calls, ['sudo -n /sbin/poweroff', 'doas -n /sbin/poweroff']);
  var b = make(['/usr/sbin/reboot'], ['systemctl'], false);
  assert.deepStrictEqual(b.go('reboot'), [200, {ok: true}]);
  assert.deepStrictEqual(b.calls, ['systemctl reboot']);
  var c = make(['/usr/bin/sudo'], [], true);
  assert.deepStrictEqual(c.go('poweroff'), [200, {ok: false, error: 'nosudo'}]);
  assert.deepStrictEqual(make([], [], true).go('halt'), [400, {ok: false, error: 'not allowed'}]);
});
t('xplorio-usbmount.sh: a USB stick is mounted under USB/<label> with the user as owner, unmounted when pulled; others left alone', function(){
  var dir = tmp(), bin = path.join(dir, 'bin'), sys = path.join(dir, 'sys'), base = path.join(dir, 'musik', 'USB'), log = path.join(dir, 'calls');
  [bin, sys, base].forEach(function(d){ fs.mkdirSync(d, {recursive: true}); });
  function tool(name, body) { fs.writeFileSync(path.join(bin, name), '#!/bin/sh\necho "' + name + ' $*" >>"' + log + '"\n' + (body || ''), {mode: 0o755}); }
  tool('blkid', 'case "$1" in */sdb1) echo "$1: LABEL=\\"MX Stick\\" UUID=\\"AB-12\\" TYPE=\\"vfat\\"" ;; */sdc1) echo "$1: UUID=\\"u2\\" TYPE=\\"ext4\\"" ;; esac\n');
  tool('mount'); tool('umount'); tool('logger'); tool('mpc');
  fs.mkdirSync(path.join(dir, 'devices', 'pci0000:00', 'usb1', '1-1', 'sdb1'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'devices', 'pci0000:00', 'ata1', 'sda1'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'devices', 'pci0000:00', 'usb2', '2-1', 'sdc1'), {recursive: true});
  fs.symlinkSync(path.join(dir, 'devices', 'pci0000:00', 'usb1', '1-1', 'sdb1'), path.join(sys, 'sdb1'));
  fs.symlinkSync(path.join(dir, 'devices', 'pci0000:00', 'ata1', 'sda1'), path.join(sys, 'sda1'));
  fs.symlinkSync(path.join(dir, 'devices', 'pci0000:00', 'usb2', '2-1', 'sdc1'), path.join(sys, 'sdc1'));
  var conf = path.join(dir, 'usbmount.conf'), mounts = path.join(dir, 'mounts'), fstab = path.join(dir, 'fstab');
  fs.writeFileSync(conf, 'XUSER="x"\nXUID="1000"\nXGID="1000"\nMOUNT_BASE="' + base + '"\nMPD_PORT=""\n');
  fs.writeFileSync(mounts, '/dev/sda3 / ext4 rw 0 0\n');
  fs.writeFileSync(fstab, 'UUID=u2 /media/platte ext4 defaults 0 2\n');
  function run(action, dev) {
    return cp.spawnSync('sh', [path.join(ROOT, 'tools', 'linux', 'xplorio-usbmount.sh')], {encoding: 'utf8',
      env: Object.assign({}, process.env, {PATH: bin + ':' + process.env.PATH, ACTION: action, MDEV: dev, XPLORIO_USBMOUNT_CONF: conf,
        XPLORIO_SYS: sys, XPLORIO_MOUNTS: mounts, XPLORIO_FSTAB: fstab})});
  }
  assert.strictEqual(run('add', 'sdb1').status, 0);
  var calls = fs.readFileSync(log, 'utf8');
  assert.ok(calls.indexOf('mount -t vfat -o rw,noatime,uid=1000,gid=1000,umask=022,utf8,shortname=mixed /dev/sdb1 ' + base + '/MX Stick') >= 0, calls);
  assert.ok(fs.statSync(path.join(base, 'MX Stick')).isDirectory());
  fs.writeFileSync(log, '');
  run('add', 'sda1'); run('add', 'sdc1'); run('add', 'sdb');                 /* internal disk, in fstab, whole disk */
  assert.ok(!/^mount /m.test(fs.readFileSync(log, 'utf8')), fs.readFileSync(log, 'utf8'));
  fs.appendFileSync(mounts, '/dev/sdb1 ' + base.replace(/ /g, '\\040') + '/MX\\040Stick vfat rw 0 0\n');
  assert.strictEqual(run('remove', 'sdb1').status, 0);
  assert.ok(fs.readFileSync(log, 'utf8').indexOf('umount -l ' + base + '/MX Stick') >= 0);
  assert.ok(!fs.existsSync(path.join(base, 'MX Stick')));
});
t('drives: USB sticks mounted right into USB/<name> are drives each (mount points count like links)', function(){
  var root = tmp(); fs.mkdirSync(path.join(root, 'USB', 'Stick'), {recursive: true});
  var drives = require('../tags/drives.js'), realLstat = fs.lstatSync;
  fs.lstatSync = function(p){ var st = realLstat.apply(fs, arguments); if (p === path.join(root, 'USB', 'Stick')) { st = Object.assign(Object.create(Object.getPrototypeOf(st)), st); st.dev = st.dev + 1; } return st; };
  try {
    drives.setup(root, true);
    assert.deepStrictEqual(drives.wholeList(root), []);
    assert.strictEqual(drives.driveOf('USB/Stick/A/1.flac', root), 'USB/Stick');
  } finally { fs.lstatSync = realLstat; drives.setup(root, false); }
});
t('macupdate: on Linux without systemd the script runs detached, not through systemd-run', function(){
  var dir = tmp(), script = path.join(dir, 'xplorio-update.sh'), got = null;
  fs.writeFileSync(script, '#!/bin/bash\n');
  var u = new macupdate.Updater({repo: 'a/b', linux: true, noSystemd: true, defaultBranch: 'main', stateFile: path.join(dir, 'update.json'), settingsFile: path.join(dir, 's.json'),
    script: script, logFile: path.join(dir, 'logs', 'update.log'), tmpDir: dir, env: {XPLORIO_SUPPORT: dir}, now: function(){ return 42; },
    spawn: function(f, a, o){ got = [f, a, o]; return {on: function(){}, unref: function(){}}; }});
  u.install(function(){});
  assert.strictEqual(got[0], '/bin/bash');
  assert.strictEqual(got[2].detached, true);
  assert.strictEqual(got[1][got[1].length - 1], 'main');
});

/* Alpine with OpenRC and other systems without systemd: the same services through xplorio-svc.sh */
later('install.sh without systemd: xplorio-svc.sh starts, restarts (also the tag service itself) and stops the three', function(done){
  if (process.platform !== 'linux' || !has('mpd') || !has('node') || !has('setsid')) { console.log('skip install.sh without systemd (needs Linux with mpd)'); return done(); }
  portFree(4040, function(a){ portFree(8766, function(b){ portFree(6600, function(c){
    if (!a || !b || !c) { console.log('skip install.sh without systemd (ports in use)'); return done(); }
    var dir = tmp(), music = path.join(dir, 'Musik');
    fs.mkdirSync(path.join(music, 'A'), {recursive: true});
    var env = Object.assign({}, process.env, {HOME: path.join(dir, 'home'), XPLORIO_ALLOW_ROOT: '1', XPLORIO_INIT: 'plain', XDG_DATA_HOME: '', XDG_CONFIG_HOME: '',
      XDG_RUNTIME_DIR: dir, DISPLAY: '', WAYLAND_DISPLAY: ''});
    delete env.XPLORIO_SYSTEMCTL; delete env.XPLORIO_UNITS; delete env.XPLORIO_SUPPORT;
    fs.mkdirSync(env.HOME);
    var base = path.join(env.HOME, '.local', 'share', 'xplorio'), svc = path.join(base, 'app', 'tools', 'linux', 'xplorio-svc.sh'), runDir = path.join(base, 'run');
    function stop() { cp.spawnSync('bash', [svc, 'stop', 'xplorio.target'], {env: env}); }
    function pid(u) { return path.join(runDir, 'xplorio-' + u + '.service.pid'); }
    var r = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'linux', 'install.sh'), '--yes', '--music', music], {env: env, encoding: 'utf8', timeout: 120000});
    try {
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.ok(/Fertig\. Xplorio läuft/.test(r.stdout), r.stdout);
      var tagsUnit = fs.readFileSync(path.join(base, 'dienste', 'xplorio-tags.service'), 'utf8');
      assert.ok(tagsUnit.indexOf('Environment=XPLORIO_SYSTEMCTL=' + svc) >= 0, tagsUnit);
      ['mpd', 'tags', 'web'].forEach(function(u){ assert.ok(alive(pid(u)), u); });
    } catch (e) { stop(); throw e; }
    get('http://127.0.0.1:8766/services', function(e1, c1, b1){
      var sv;
      try {
        sv = JSON.parse(b1);
        assert.ok(sv.ok && sv.linux, b1);
        assert.deepStrictEqual(sv.units.map(function(x){ return x.id + ':' + x.active; }), ['mpd:active', 'xplorio-tags:active', 'xplorio-web:active']);
      } catch (x) { stop(); throw x; }
      var oldTags = fs.readFileSync(pid('tags'), 'utf8');
      /* the System page restarts the tag service: it ends itself, xplorio-svc.sh (detached) starts it again */
      post(8766, '/service', {unit: 'xplorio-tags', action: 'restart'}, function(e2, c2, b2){
        waitFor(function(){ return fs.existsSync(pid('tags')) && fs.readFileSync(pid('tags'), 'utf8') !== oldTags && alive(pid('tags')); }, 20000, function(ok){
          try { assert.ok(!e2 && /"ok":true/.test(b2), b2); assert.ok(ok, 'tag service not restarted'); } catch (x) { stop(); throw x; }
          /* "xplorio stop" and "xplorio start" without systemd */
          var xs = path.join(env.HOME, '.local', 'bin', 'xplorio');
          var st = cp.spawnSync(xs, ['stop'], {env: env, encoding: 'utf8'});
          try {
            assert.strictEqual(st.status, 0, st.stdout + st.stderr);
            ['mpd', 'tags', 'web'].forEach(function(u){ assert.ok(!fs.existsSync(pid(u)), u); });
            var sa = cp.spawnSync(xs, ['start'], {env: env, encoding: 'utf8', timeout: 60000});
            assert.strictEqual(sa.status, 0, sa.stdout + sa.stderr);
          } catch (x) { stop(); throw x; }
          waitFor(function(){ return alive(pid('tags')); }, 20000, function(){
            /* "Beenden" on the System page ends all three */
            post(8766, '/power', {action: 'quit'}, function(e3, c3, b3){
              waitFor(function(){ return !['mpd', 'tags', 'web'].some(function(u){ return fs.existsSync(pid(u)); }); }, 20000, function(ok3){
                if (!ok3) stop();
                assert.ok(/"ok":true/.test(b3 || ''), b3);
                assert.ok(ok3, 'quit did not stop all three');
                var rm = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'linux', 'install.sh'), '--uninstall'], {env: env, encoding: 'utf8'});
                assert.strictEqual(rm.status, 0, rm.stdout + rm.stderr);
                assert.ok(!fs.existsSync(path.join(base, 'app')) && !fs.existsSync(path.join(base, 'dienste', 'xplorio-tags.service')));
                done();
              });
            });
          });
        });
      });
    });
  }); }); });
});

(function next(){
  var p = pending.shift();
  if (!p) return console.log(n + ' tests passed');
  p.fn(function(){ n++; console.log('ok   ' + p.name); next(); });
})();
