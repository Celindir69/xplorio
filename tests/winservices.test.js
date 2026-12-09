/* Services under Windows (tags/winservices.js) and the USB DAC watch with reg.exe (tags/macaudio.js parseWinReg) */
var assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), EventEmitter = require('events');
var ws = require('../tags/winservices.js'), macaudio = require('../tags/macaudio.js');
var n = 0, queue = [];
function t(name, fn) { queue.push([name, fn]); }

var NETSTAT = '\r\nAktive Verbindungen\r\n\r\n  Proto  Lokale Adresse         Remoteadresse          Status           PID\r\n' +
  '  TCP    0.0.0.0:3002           0.0.0.0:0              ABH\u00d6REN         812\r\n' +
  '  TCP    0.0.0.0:4040           0.0.0.0:0              ABH\u00d6REN         4711\r\n' +
  '  TCP    127.0.0.1:4040         127.0.0.1:55000        HERGESTELLT      4711\r\n';

t('netstat: the PID listening on a port (German and English Windows), pids.txt kept up to date', function(done){
  assert.strictEqual(ws.listenPid(NETSTAT, 4040), 4711);
  assert.strictEqual(ws.listenPid('  TCP    0.0.0.0:4040   0.0.0.0:0   LISTENING   99\r\n', 4040), 99);
  assert.strictEqual(ws.listenPid(NETSTAT, 404), 0);
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winsvc-')), f = path.join(dir, 'pids.txt');
  fs.writeFileSync(f, '100\r\n4711\r\n300\r\n');
  ws.replacePid(f, 4711, 5000);
  ws.replacePid(f, 1, 6000);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '100\r\n5000\r\n300\r\n6000\r\n');
  done();
});

function make(extra) {
  var log = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winsvc-'));
  fs.mkdirSync(path.join(dir, 'run')); fs.mkdirSync(path.join(dir, 'logs'));
  fs.writeFileSync(path.join(dir, 'run', 'pids.txt'), '10\r\n4711\r\n');
  var o = {mpdPort: 6600, webPort: 4040, tagsStarted: 123, runDir: path.join(dir, 'run'), appDir: 'C:\\Xplorio', logDir: path.join(dir, 'logs'),
    ping: function(port, cb){ cb(port !== 6600); },
    mpdRestart: function(cb){ log.push('mpd'); cb(null); },
    execFile: function(bin, args, opts, cb){ log.push(bin + ' ' + args.join(' ')); cb(null, NETSTAT); },
    spawn: function(bin, args, opts){ log.push('spawn ' + args.join(' ') + ' ' + opts.cwd + ' ' + (opts.env.HTTP_PORT || '') + ' ' + (opts.env.XPLORIO_RESTART_OF || '') + ' ' + opts.windowsHide);
      var ch = new EventEmitter(); ch.pid = 5555; ch.unref = function(){}; return ch; },
    kill: function(pid){ log.push('kill ' + pid); }, exit: function(c){ log.push('exit ' + c); }, node: 'node.exe'};
  Object.keys(extra || {}).forEach(function(k){ o[k] = extra[k]; });
  return {s: new ws.WinServices(o), log: log, dir: dir};
}

t('status: MPD, tag service, web server; the bridge only when switched on', function(done){
  var m = make({rotel: {on: function(){ return true; }, since: function(){ return 77; }, restart: function(){}}});
  m.s.status(function(st){
    assert.deepStrictEqual(st.units.map(function(u){ return u.id + ':' + u.active; }), ['mpd:inactive', 'xplorio-tags:active', 'xplorio-web:active', 'xplorio-rotel:active']);
    assert.strictEqual(st.units[1].since, 123); assert.strictEqual(st.mac, true); assert.strictEqual(st.win, true);
    done();
  });
});

t('restart: MPD; web server stopped by its port and started hidden with its logs; pids.txt follows', function(done){
  var m = make();
  m.s.act('mpd', 'restart', 'xplorio-tags', function(c, r){
    assert.deepStrictEqual(r, {ok: true}); assert.deepStrictEqual(m.log, ['mpd']);
    m.s.act('xplorio-web', 'restart', 'xplorio-tags', function(c2, r2){
      assert.deepStrictEqual(r2, {ok: true});
      assert.deepStrictEqual(m.log.slice(1), ['netstat -ano -p tcp', 'kill 4711', 'spawn ' + path.join('server', 'xplorio-server.js') + ' C:\\Xplorio 4040  true']);
      assert.strictEqual(fs.readFileSync(path.join(m.dir, 'run', 'pids.txt'), 'utf8'), '10\r\n5555\r\n');
      m.s.act('xplorio-tags', 'restart', 'xplorio-tags', function(c3, r3){
        assert.deepStrictEqual(r3, {ok: true, self: true});
        setTimeout(function(){
          assert.strictEqual(m.log[4], 'spawn ' + path.join('tags', 'tag-service.js') + ' C:\\Xplorio ' + (process.env.HTTP_PORT || '') + ' ' + process.pid + ' true');
          assert.strictEqual(m.log[5], 'exit 0');
          m.s.act('xplorio-rotel', 'restart', '', function(c4){ assert.strictEqual(c4, 400); m.s.act('mpd', 'stop', '', function(c5){ assert.strictEqual(c5, 400); done(); }); });
        }, 350);
      });
    });
  });
});

var REG = '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\{0A}\r\n    DeviceState    REG_DWORD    0x1\r\n\r\n' +
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\{0A}\\Properties\r\n' +
  '    {a45c254e-df1c-4efd-8020-67d146a850e0},14    REG_SZ    Lautsprecher (FiiO K11)\r\n\r\n' +
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\{0B}\r\n    DeviceState    REG_DWORD    0x4\r\n' +
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\{0B}\\Properties\r\n' +
  '    {a45c254e-df1c-4efd-8020-67d146a850e0},14    REG_SZ    Kopfh\ufffdrer (USB DAC)\r\n';

t('reg.exe: active devices only; names compared without letters beyond ASCII (code page)', function(done){
  assert.deepStrictEqual(macaudio.parseWinReg(REG), {devices: [{name: 'Lautsprecher (FiiO K11)', transport: 'other', outputs: 1}]});
  assert.strictEqual(macaudio.winKey('Kopfh\u00f6rer (USB DAC)'), macaudio.winKey('Kopfh\ufffdrer (USB DAC)'));
  done();
});

t('watch under Windows: USB DAC switched off and on again -> its WASAPI output is opened again', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winsvc-')), conf = path.join(dir, 'mpd.conf');
  fs.writeFileSync(conf, 'audio_output {\n  type "wasapi"\n  name "Kopfhörer (USB DAC)"\n  device "Kopfhörer (USB DAC)"\n  exclusive "yes"\n}\n');
  var reg = REG.replace('0x4', '0x4'), sent = [];
  var a = new macaudio.MacAudio({confFile: conf, type: 'wasapi',
    listDevices: function(cb){ cb(null, macaudio.parseWinReg(reg)); },
    mpd: function(cmds, cb){ sent.push(cmds.join(';')); cb(null, [['outputid: 0', 'outputname: Kopfhörer (USB DAC)', 'outputenabled: 1']]); }});
  a.watch(function(e, back){
    assert.deepStrictEqual(back, []);                                 /* off: noted */
    reg = REG.replace('0x4', '0x1');
    a.watch(function(e2, back2){
      assert.deepStrictEqual(back2, ['Kopfhörer (USB DAC)']);
      assert.deepStrictEqual(sent, ['outputs', 'outputs', 'disableoutput 0;enableoutput 0']);   /* outputs: every look */
      done();
    });
  });
});

var RENDER = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\';
function regDev(id, name, hw, ff) {
  return RENDER + id + '\r\n    DeviceState    REG_DWORD    0x1\r\n\r\n' + RENDER + id + '\\Properties\r\n' +
    '    {a45c254e-df1c-4efd-8020-67d146a850e0},14    REG_SZ    ' + name + '\r\n' +
    (hw ? '    {b3f8fa53-0004-438e-9003-51a46e139bfc},2    REG_SZ    ' + hw + '\r\n' : '') +
    (ff !== undefined ? '    {1da5d803-d492-4edd-8c23-e0c0ffee7f0e},0    REG_DWORD    0x' + ff.toString(16) + '\r\n' : '') + '\r\n';
}
var REG_KINDS = regDev('{1A}', 'Lautsprecher (Apple Audio Device)', '{1}.HDAUDIO\\FUNC_01&VEN_106B&DEV_4206', 1) +
  regDev('{1B}', 'Lautsprecher (FiiO K11)', '{1}.USB\\VID_2972&PID_0047&MI_00', 1) +
  regDev('{1C}', 'DELL U2720Q (NVIDIA High Definition Audio)', '{1}.HDAUDIO\\FUNC_01&VEN_10DE', 9) +
  regDev('{1D}', 'Kopfhörer (AirPods)', '{1}.BTHENUM\\{0000110b}', 3);

t('reg.exe: the kind of each device from its hardware id and form factor', function(done){
  assert.deepStrictEqual(macaudio.parseWinReg(REG_KINDS).devices.map(function(d){ return d.transport; }), ['builtin', 'usb', 'hdmi', 'bluetooth']);
  done();
});

t('Windows: no automatic; nothing chosen = the Rotel always, else only behind the outputs chosen', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'winsvc-')), conf = path.join(dir, 'mpd.conf'), on = 'Lautsprecher (Apple Audio Device)';
  fs.writeFileSync(conf, ['Lautsprecher (Apple Audio Device)', 'Lautsprecher (FiiO K11)'].map(function(n){
    return 'audio_output {\n  type "wasapi"\n  name "' + n + '"\n  device "' + n + '"\n}\n'; }).join(''));
  var a = new macaudio.MacAudio({confFile: conf, type: 'wasapi',
    listDevices: function(cb){ cb(null, macaudio.parseWinReg(REG_KINDS)); },
    mpd: function(cmds, cb){ cb(null, [['outputid: 0', 'outputname: ' + on, 'outputenabled: 1']]); }});
  a.ampFor({rotel: []}, function(e, t1){
    assert.strictEqual(t1, 'rotel');
    a.ampFor({rotel: ['Lautsprecher (FiiO K11)']}, function(e2, t2){
      assert.strictEqual(t2, false);
      on = 'Lautsprecher (FiiO K11)';
      a.ampFor({rotel: ['Lautsprecher (FiiO K11)']}, function(e3, t3){ assert.strictEqual(t3, 'rotel'); done(); });
    });
  });
});

t('reg.exe every few seconds: only the states, the full list at the start and for a device it does not know', function(done){
  var calls = [], full = REG_KINDS, states = function(txt){
    return txt.split('\r\n\r\n').filter(function(b){ return /DeviceState/.test(b); }).join('\r\n\r\n') + '\r\n\r\nEnd of search: 4 match(es) found.\r\n';
  };
  var w = new macaudio.WinRegDevices(function(args, cb){ calls.push(args.length); cb(null, args.indexOf('/v') >= 0 ? states(full) : full); });
  w.list(function(e, d1){
    assert.deepStrictEqual(d1.devices.map(function(d){ return d.transport; }), ['builtin', 'usb', 'hdmi', 'bluetooth']);
    w.list(function(e2, d2){
      assert.deepStrictEqual(d2, d1);                                            /* names and kinds from the full list */
      full = full.replace(RENDER + '{1B}\r\n    DeviceState    REG_DWORD    0x1', RENDER + '{1B}\r\n    DeviceState    REG_DWORD    0x4');
      w.list(function(e3, d3){
        assert.deepStrictEqual(d3.devices.map(function(d){ return d.name; }).indexOf('Lautsprecher (FiiO K11)'), -1);
        full += regDev('{1E}', 'Lautsprecher (Neuer DAC)', '{1}.USB\\VID_1234', 1);
        w.list(function(e4, d4){
          assert.strictEqual(d4.devices[d4.devices.length - 1].name, 'Lautsprecher (Neuer DAC)');
          assert.deepStrictEqual(calls, [3, 5, 5, 5, 3]);                         /* full, states, states, states -> full */
          done();
        });
      });
    });
  });
});

(function run(i){
  if (i >= queue.length) { console.log(n + ' tests passed'); return; }
  queue[i][1](function(){ n++; console.log('ok   ' + queue[i][0]); run(i + 1); });
})(0);
