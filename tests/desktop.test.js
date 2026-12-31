/* tags/desktop.js: what differs between Mac, Windows and Linux (sound devices, folder dialog, restarting MPD).
   Only what runs here: the test hooks of the device functions, the dialog without a desktop, the restart on Linux. */
var assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
var desktop = require('../tags/desktop.js');
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-')), queue = [], n = 0;
function t(name, fn) { queue.push([name, fn]); }

t('sound devices, MPD version and libraries come from the test files when set; the chosen device is noted', function(){
  var d = desktop.create({mpd: function(c, cb){ cb(null, [{}]); }, conf: '', systemctl: 'x', linux: function(){ return false; }});
  fs.writeFileSync(path.join(dir, 'dev.json'), '{"x":1}'); fs.writeFileSync(path.join(dir, 'ver'), 'Music Player Daemon 0.24');
  fs.writeFileSync(path.join(dir, 'ldd'), 'libavfilter.so');
  process.env.XPLORIO_AUDIO_DEVICES = path.join(dir, 'dev.json'); process.env.XPLORIO_AUDIO_SET = path.join(dir, 'set');
  process.env.XPLORIO_MPD_VERSION = path.join(dir, 'ver'); process.env.XPLORIO_MPD_LINKED = path.join(dir, 'ldd');
  var got = {};
  return new Promise(function(res){ d.devices(function(e, s){ got.dev = s; d.listDevices(function(e2, s2){ got.list = s2;
    d.setDefault('uid-1', function(){ d.decoders(function(e3, s3){ got.ver = s3; d.linked(function(e4, s4){ got.ldd = s4; res(); }); }); }); }); }); })
    .then(function(){
      assert.deepStrictEqual([got.dev, got.list, got.ver, got.ldd], ['{"x":1}', '{"x":1}', 'Music Player Daemon 0.24', 'libavfilter.so']);
      assert.strictEqual(fs.readFileSync(path.join(dir, 'set'), 'utf8'), 'uid-1\n');
    });
});

t('folder dialog on Linux only with a desktop session and zenity or kdialog', function(){
  if (process.platform !== 'linux') return;
  var d = desktop.create({mpd: function(){}, conf: '', systemctl: 'x', linux: function(){ return true; }});
  var keep = [process.env.DISPLAY, process.env.WAYLAND_DISPLAY, process.env.PATH];
  delete process.env.DISPLAY; delete process.env.WAYLAND_DISPLAY;
  assert.strictEqual(d.canChoose(), false);
  var bin = path.join(dir, 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'kdialog'), '', {mode: 493});
  process.env.DISPLAY = ':0'; process.env.PATH = bin;
  assert.strictEqual(d.linuxChooser(), 'kdialog');
  assert.strictEqual(d.canChoose(), true);
  if (keep[0] === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = keep[0];
  if (keep[1] !== undefined) process.env.WAYLAND_DISPLAY = keep[1];
  process.env.PATH = keep[2];
});

t('restart on Linux: systemctl --user restart xplorio-mpd.service, then waits until MPD answers', function(){
  if (process.platform === 'win32') return;
  var log = path.join(dir, 'calls'), sc = path.join(dir, 'systemctl'), pings = 0;
  fs.writeFileSync(sc, '#!/bin/sh\necho "$*" >>"' + log + '"\n', {mode: 493});
  var d = desktop.create({mpd: function(cmds, cb){ assert.deepStrictEqual(cmds, ['ping']); pings++; cb(pings < 2 ? new Error('down') : null); },
    conf: '', systemctl: sc, linux: function(){ return true; }});
  return new Promise(function(res){ d.restart(res); }).then(function(e){
    assert.ifError(e);
    assert.strictEqual(fs.readFileSync(log, 'utf8'), '--user restart xplorio-mpd.service\n');
    assert.strictEqual(pings, 2);
  });
});

t('awake while music plays (Linux: systemd-inhibit), ended when it stops', function(){
  if (process.platform !== 'linux') return;
  var bin = path.join(dir, 'inh'), log = path.join(dir, 'inhibit'), keep = process.env.PATH;
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'systemd-inhibit'), '#!/bin/sh\necho "$*" >"' + log + '"\nexec sleep 30\n', {mode: 493});
  process.env.PATH = bin + ':' + keep;
  var d = desktop.create({mpd: function(){}, conf: '', systemctl: 'x', linux: function(){ return true; }});
  d.keepAwake(true); d.keepAwake(true);                      /* once only */
  process.env.PATH = keep;
  return new Promise(function(res){ setTimeout(res, 400); }).then(function(){
    assert.strictEqual(fs.readFileSync(log, 'utf8'), '--what=sleep:idle --who=Xplorio --why=Musik läuft --mode=block sleep infinity\n');
    d.keepAwake(false);
  });
});

(function next(i){
  if (i >= queue.length) { console.log(n + ' tests passed'); return; }
  Promise.resolve().then(queue[i][1]).then(function(){ n++; console.log('ok   ' + queue[i][0]); next(i + 1); },
    function(e){ console.log('FAIL ' + queue[i][0] + '\n' + (e && e.stack || e)); process.exitCode = 1; next(i + 1); });
})(0);
