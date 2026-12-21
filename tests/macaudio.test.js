/* Audio output on the Mac (tags/macaudio.js): devices -> MPD outputs, switching, device scan with MPD restart */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var ma = require('../tags/macaudio.js');
var n = 0, pending = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function ta(name, fn) { pending++; fn(function(){ n++; console.log('ok   ' + name); if (!--pending) console.log(n + ' tests passed'); }); }

var PROFILER = {SPAudioDataType: [{_name: 'Devices', _items: [
  {_name: 'RME ADI-2 DAC', coreaudio_device_output: 2, coreaudio_device_transport: 'coreaudio_device_type_usb', coreaudio_device_srate: 768000},
  {_name: 'MacBook Pro-Lautsprecher', coreaudio_device_output: 2, coreaudio_device_transport: 'coreaudio_device_type_builtin'},
  {_name: 'MacBook Pro-Mikrofon', coreaudio_device_input: 1, coreaudio_device_transport: 'coreaudio_device_type_builtin'},
  {_name: 'Wohnzimmer', coreaudio_device_output: 2, coreaudio_device_transport: 'coreaudio_device_type_airplay'},
  {_name: 'Say "Hi"', coreaudio_device_output: 2}
]}]};
var BT = '{"devices":[{"name":"B&W Headphones","transport":"bluetooth","outputs":2},{"name":"RME","transport":"usb","outputs":2}]}';
var CONF = 'music_directory "/m"\nport "6600"\naudio_output {\n  type       "osx"\n  name       "Mac"\n  mixer_type "software"\n}\n' +
           'audio_output {\n  type "fifo"\n  name "vu"\n  path "/tmp/vu"\n}\n';

t('devices: only those that play, with their kind', function(){
  assert.deepStrictEqual(ma.parseDevices(JSON.stringify(PROFILER)), [
    {name: 'RME ADI-2 DAC', kind: 'usb'}, {name: 'MacBook Pro-Lautsprecher', kind: 'builtin'}, {name: 'Wohnzimmer', kind: 'airplay'}, {name: 'Say "Hi"', kind: 'other'}]);
  assert.deepStrictEqual(ma.parseDevices('kaputt'), []);
  assert.deepStrictEqual(ma.parseDevices('{"devices":[{"name":"ROTEL USB Audio 2.0 ","transport":"usb","outputs":2},{"name":"Mikro","transport":"usb","outputs":0}]}'),
    [{name: 'ROTEL USB Audio 2.0 ', kind: 'usb'}]);                          /* Core Audio's name exactly, even with a space */
});

t('mpd.conf: osx outputs replaced by system output and one per device; other outputs stay; again gives the same', function(){
  var d = ma.parseDevices(PROFILER), c = ma.writeConf(CONF, d, true), b = ma.blocks(c);
  assert.deepStrictEqual(b.map(function(x){ return [x.type, x.name, x.device, x.hog]; }), [
    ['fifo', 'vu', '', false], ['osx', ma.SYSTEM, '', false], ['osx', 'RME ADI-2 DAC', 'RME ADI-2 DAC', true],
    ['osx', 'MacBook Pro-Lautsprecher', 'MacBook Pro-Lautsprecher', true], ['osx', 'Wohnzimmer', 'Wohnzimmer', false], ['osx', 'Say "Hi"', 'Say "Hi"', true]]);
  assert.ok(c.indexOf('music_directory "/m"') === 0);
  assert.strictEqual(ma.writeConf(c, d, true), c);
  var off = ma.writeConf(c, d, false);
  assert.ok(ma.blocks(off).every(function(x){ return !x.hog; }));
  assert.strictEqual((off.match(/audio_output/g) || []).length, 6);
  var bt = ma.blocks(ma.writeConf(CONF, ma.parseDevices(BT), true)).map(function(x){ return [x.name, x.hog]; });
  assert.deepStrictEqual(bt.slice(2), [['B&W Headphones', false], ['RME', true]]);   /* Bluetooth: never exclusive, it stays silent */
});

t('DSD through ffmpeg: MPD\'s dsf/dsdiff decoders off (also hand-written ones are taken over), on and off again; ffmpeg seen in mpd --version', function(){
  var hand = CONF + 'decoder {\n  plugin "dsf"\n  enabled "no"\n}\ndecoder {\n  plugin "dsdiff"\n  enabled "no"\n}\ndecoder {\n  plugin "flac"\n}\n';
  assert.strictEqual(ma.dsdViaFfmpeg(CONF), false);
  assert.strictEqual(ma.dsdViaFfmpeg(hand), true);
  var on = ma.writeDsd(hand, true);
  assert.strictEqual(ma.dsdViaFfmpeg(on), true);
  assert.strictEqual(ma.decoderBlocks(on).filter(function(d){ return d.plugin === 'dsf'; }).length, 1);   /* not twice */
  assert.strictEqual(ma.writeDsd(on, true), on);
  var off = ma.writeDsd(on, false);
  assert.strictEqual(ma.dsdViaFfmpeg(off), false);
  assert.deepStrictEqual(ma.decoderBlocks(off).map(function(d){ return d.plugin; }), ['flac']);   /* other decoders stay */
  assert.strictEqual(ma.blocks(off).length, ma.blocks(CONF).length);                               /* outputs untouched */
  var d = ma.parseDevices(PROFILER);
  assert.strictEqual(ma.dsdViaFfmpeg(ma.writeConf(on, d, true)), true);                            /* a device scan keeps it */
  assert.strictEqual(ma.ffmpegDecodes('Decoder plugins:\n [dsf] dsf\n [ffmpeg] 264 dff dsf flac\n'), true);
  assert.strictEqual(ma.ffmpegDecodes('Decoder plugins:\n [dsf] dsf\n'), false);
});

t('buffer: audio_buffer_size written once, replaced, removed for the default; only the offered sizes', function(){
  var t1 = ma.writeBuffer(CONF, 16384);
  assert.strictEqual(ma.bufferSize(t1), 16384);
  var t2 = ma.writeBuffer(t1, 32768);
  assert.strictEqual(ma.bufferSize(t2), 32768);
  assert.strictEqual((t2.match(/audio_buffer_size/g) || []).length, 1);
  assert.strictEqual(ma.bufferSize(ma.writeBuffer(t2, 0)), 0);
  assert.strictEqual(ma.writeBuffer(t2, 0).indexOf('audio_buffer_size'), -1);
  assert.strictEqual(ma.blocks(t2).length, ma.blocks(CONF).length);
  var a = new ma.MacAudio({confFile: '/gibt/es/nicht'});
  a.setBuffer(1234, function(e){ assert.strictEqual(e && e.message, 'value'); });
  assert.deepStrictEqual(ma.BUFFERS.slice(-2), [65536, 131064]);                                  /* 64 and 128 MB */
  ma.BUFFERS.forEach(function(k){ assert.ok(k * 1024 / 4096 < 32768, k); });                       /* MPD starts with each */
});

t('input cache: input_cache block written once, replaced, removed at 0; read in MB, GB and KiB', function(){
  var t1 = ma.writeInputCache(CONF, 1024);
  assert.ok(/^input_cache \{\n  size "1 GB"\n\}$/m.test(t1));
  assert.strictEqual(ma.inputCache(t1), 1024);
  var t2 = ma.writeInputCache(t1, 512);
  assert.ok(/size "512 MB"/.test(t2));
  assert.strictEqual((t2.match(/input_cache/g) || []).length, 1);
  assert.strictEqual(ma.inputCache(t2), 512);
  assert.strictEqual(ma.writeInputCache(t2, 0).indexOf('input_cache'), -1);
  assert.strictEqual(ma.blocks(t2).length, ma.blocks(CONF).length);                             /* audio outputs untouched */
  assert.strictEqual(ma.inputCache(CONF), 0);
  assert.strictEqual(ma.inputCache('input_cache {\n    size "2GB"\n}\n'), 2048);                 /* written by hand */
  assert.strictEqual(ma.inputCache('input_cache {\n  size "268435456"\n}\n'), 256);              /* bytes without suffix */
  assert.strictEqual(ma.inputCache(ma.writeInputCache('input_cache {\n  size "2GB"\n}\n', 256)), 256);
});

t('input cache: only from MPD 0.24.17 (cache bugs fixed), at most a quarter of the memory', function(){
  assert.strictEqual(ma.cacheOk('Music Player Daemon 0.25.2 (0.25.2)\n'), true);
  assert.strictEqual(ma.cacheOk('Music Player Daemon 0.24.17\n'), true);
  assert.strictEqual(ma.cacheOk('Music Player Daemon 0.24.16\n'), false);
  assert.strictEqual(ma.cacheOk('Music Player Daemon 0.23.12 (0.23.12)\n'), false);
  assert.strictEqual(ma.cacheOk('Music Player Daemon 1.0\n'), true);
  assert.strictEqual(ma.cacheOk(''), false);
  var G = 1024 * 1048576;
  assert.deepStrictEqual(ma.cachesFor(16 * G), [0, 256, 512, 1024, 2048]);
  assert.deepStrictEqual(ma.cachesFor(4 * G), [0, 256, 512, 1024]);
  assert.deepStrictEqual(ma.cachesFor(1 * G), [0, 256]);
  var a = new ma.MacAudio({confFile: '/gibt/es/nicht', totalmem: 4 * G}), got = [];
  a.setInputCache(512, function(e){ got.push(e && e.message); });               /* MPD version not known yet */
  a.cacheOk = true;
  a.setInputCache(2048, function(e){ got.push(e && e.message); });              /* more than a quarter */
  a.setInputCache(300, function(e){ got.push(e && e.message); });
  assert.deepStrictEqual(got, ['version', 'value', 'value']);
});

t('ReplayGain for radio/streaming: replaygain_missing_preamp written once, replaced, removed at 0; only offered values', function(){
  var t1 = ma.writeMissingPreamp(CONF, -6);
  assert.strictEqual(ma.missingPreamp(t1), -6);
  assert.ok(/^replaygain_missing_preamp "-6"$/m.test(t1));                 /* MPD's name (replay_gain_… stops MPD from starting) */
  var wrong = CONF + 'replay_gain_missing_preamp "-6"\n';
  assert.strictEqual(ma.writeMissingPreamp(wrong, 0).indexOf('missing_preamp'), -1);              /* the wrong name of an earlier version goes */
  assert.strictEqual((ma.writeMissingPreamp(wrong, -3).match(/missing_preamp/g) || []).length, 1);
  var t2 = ma.writeMissingPreamp(t1, -9);
  assert.strictEqual(ma.missingPreamp(t2), -9);
  assert.strictEqual((t2.match(/replaygain_missing_preamp/g) || []).length, 1);
  assert.strictEqual(ma.writeMissingPreamp(t2, 0).indexOf('replaygain_missing_preamp'), -1);
  assert.strictEqual(ma.missingPreamp(CONF), 0);
  assert.strictEqual(ma.blocks(t2).length, ma.blocks(CONF).length);
  var a = new ma.MacAudio({confFile: '/gibt/es/nicht'});
  a.setMissingPreamp(-5, function(e){ assert.strictEqual(e && e.message, 'value'); });
});

t('mpd.conf change: MPD does not come back -> the old mpd.conf is written again and MPD restarted with it', function(){
  var f = require('path').join(require('os').tmpdir(), 'xplorio-macaudio-' + process.pid + '.conf');
  require('fs').writeFileSync(f, CONF);
  var starts = 0, got = null;
  var a = new ma.MacAudio({confFile: f, restart: function(cb){ starts++; cb(starts === 1 ? new Error('mpd') : null); }});
  a.setMissingPreamp(-6, function(e){ got = e; });
  assert.strictEqual(got && got.message, 'mpd');
  assert.strictEqual(starts, 2);
  assert.strictEqual(require('fs').readFileSync(f, 'utf8'), CONF);
  assert.strictEqual(a.busy, false);
  require('fs').unlinkSync(f);
});

t('volume on the amplifier (mixer none) and DSD as DoP (USB DACs and HDMI, not speakers/AirPlay); the system output keeps its volume', function(){
  var d = ma.parseDevices(PROFILER), c = ma.writeConf(CONF, d, {exclusive: true, fixedVolume: true, dop: true}), b = ma.blocks(c);
  var osx = b.filter(function(x){ return x.type === 'osx'; }).map(function(x){ return [x.name, x.mixer, x.dop]; });
  var kinds = {}; d.forEach(function(x){ kinds[x.name] = x.kind; });
  osx.forEach(function(o){
    if (o[0] === ma.SYSTEM) return assert.deepStrictEqual(o.slice(1), ['software', false]);
    assert.strictEqual(o[2], /^(usb|hdmi|other)$/.test(kinds[o[0]]), o[0]);
    assert.strictEqual(o[1], /^(airplay|bluetooth)$/.test(kinds[o[0]]) ? 'software' : 'none', o[0]);
  });
  assert.ok(osx.some(function(o){ return o[2]; }), 'one USB DAC with DoP');
  var back = ma.blocks(ma.writeConf(c, d, {exclusive: true, fixedVolume: false, dop: false}));
  assert.ok(back.every(function(x){ return x.type !== 'osx' || (x.mixer === 'software' && !x.dop); }));
});

t('DSD as DoP also on HDMI (receiver on HDMI, no USB DAC): the setting stays on', function(){
  var d = ma.parseDevices('{"devices":[{"name":"MARANTZ AVR","transport":"hdmi","outputs":8},{"name":"MacBook Pro-Lautsprecher","transport":"builtin","outputs":2}]}');
  var b = ma.blocks(ma.writeConf(CONF, d, {dop: true})).filter(function(x){ return x.type === 'osx'; });
  var dop = {}; b.forEach(function(x){ dop[x.name] = x.dop; });
  assert.deepStrictEqual(dop, {Systemausgabe: false, 'MARANTZ AVR': true, 'MacBook Pro-Lautsprecher': false});
});

t('expert settings per device: a change goes to the device named, the others and a plain scan keep their own', function(){
  var d = ma.parseDevices('{"devices":[{"name":"MARANTZ AVR","transport":"hdmi","outputs":8},{"name":"ROTEL USB","transport":"usb","outputs":2}]}');
  function st(text) {
    var o = {}; ma.blocks(text).forEach(function(x){ if (x.device) o[x.device] = [x.hog, x.mixer, x.dop]; }); return o;
  }
  var c = ma.writeConf(CONF, d, {device: 'MARANTZ AVR', dop: true});
  assert.deepStrictEqual(st(c), {'MARANTZ AVR': [false, 'software', true], 'ROTEL USB': [false, 'software', false]});
  c = ma.writeConf(c, d, {device: 'ROTEL USB', exclusive: true, fixedVolume: true});
  assert.deepStrictEqual(st(c), {'MARANTZ AVR': [false, 'software', true], 'ROTEL USB': [true, 'none', false]});
  assert.strictEqual(ma.writeConf(c, d, {}), c);                                          /* device scan: all kept */
  d.push({name: 'Neu', kind: 'usb'});
  assert.deepStrictEqual(st(ma.writeConf(c, d, {}))['Neu'], [false, 'software', false]);  /* a new device starts with all off */
});

function fakeMpd(conf) {
  var outs = [];
  function sync() {
    var old = outs;
    outs = ma.blocks(fs.readFileSync(conf, 'utf8')).map(function(b, i){
      var was = old.filter(function(o){ return o.name === b.name; })[0];
      return {id: i, name: b.name, plugin: b.type, enabled: was ? was.enabled : i === 0};
    });
  }
  sync();
  var m = function(cmds, cb){
    var res = cmds.map(function(c){
      var x;
      if (c === 'outputs') return [].concat.apply([], outs.map(function(o){ return ['outputid: ' + o.id, 'outputname: ' + o.name, 'plugin: ' + o.plugin, 'outputenabled: ' + (o.enabled ? 1 : 0)]; }));
      if ((x = /^(en|dis)ableoutput (\d+)$/.exec(c))) outs[+x[2]].enabled = x[1] === 'en';
      return [];
    });
    setImmediate(function(){ cb(null, res); });
  };
  m.sync = sync; m.outs = function(){ return outs; };
  return m;
}

ta('switch: one sound output plays, the VU fifo stays; scan keeps the choice across the restart', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-audio-')), conf = path.join(dir, 'mpd.conf');
  fs.writeFileSync(conf, CONF);
  var mpd = fakeMpd(conf), restarts = 0;
  mpd.outs()[1].enabled = true;                                        /* vu on */
  var a = new ma.MacAudio({mpd: mpd, confFile: conf, devices: function(cb){ cb(null, JSON.stringify(PROFILER)); },
                           restart: function(cb){ restarts++; mpd.sync(); cb(); }});
  a.status(function(err, st){
    assert.ifError(err);
    assert.deepStrictEqual(st.outputs.map(function(o){ return o.name; }), ['Mac']);    /* the fifo is no sound output */
    a.scan(false, function(e2, r){
      assert.ifError(e2);
      assert.strictEqual(r.devices, 4); assert.strictEqual(restarts, 1);
      a.status(function(e3, st3){
        var names = st3.outputs.map(function(o){ return o.name; });
        assert.deepStrictEqual(names, [ma.SYSTEM, 'RME ADI-2 DAC', 'MacBook Pro-Lautsprecher', 'Wohnzimmer', 'Say "Hi"']);
        assert.ok(st3.outputs[0].enabled && st3.outputs[0].system);              /* "Mac" is gone: system output */
        var rme = st3.outputs[1].id;
        a.select(rme, function(e4){
          assert.ifError(e4);
          var on = mpd.outs().filter(function(o){ return o.enabled; }).map(function(o){ return o.name; });
          assert.deepStrictEqual(on, ['vu', 'RME ADI-2 DAC']);
          a.scan(true, function(e5){
            assert.ifError(e5);
            a.status(function(e6, st6){
              assert.strictEqual(st6.exclusive, true);
              assert.deepStrictEqual(st6.outputs.filter(function(o){ return o.enabled; }).map(function(o){ return o.name; }), ['RME ADI-2 DAC']);
              a.select(99, function(e7){ assert.strictEqual(e7.message, 'output'); done(); });
            });
          });
        });
      });
    });
  });
});

ta('scan with a device: only that device changes; DoP on a speaker is refused, nothing written', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-audio-')), conf = path.join(dir, 'mpd.conf');
  fs.writeFileSync(conf, CONF);
  var mpd = fakeMpd(conf);
  var a = new ma.MacAudio({mpd: mpd, confFile: conf, devices: function(cb){ cb(null, JSON.stringify(PROFILER)); }, restart: function(cb){ mpd.sync(); cb(); }});
  a.scan({}, function(e){
    assert.ifError(e);
    var before = fs.readFileSync(conf, 'utf8');
    a.scan({device: 'MacBook Pro-Lautsprecher', dop: true}, function(e2){
      assert.strictEqual(e2.message, 'kind');
      assert.strictEqual(fs.readFileSync(conf, 'utf8'), before);
      a.scan({device: 'RME ADI-2 DAC', dop: true}, function(e3){
        assert.ifError(e3);
        var rme = mpd.outs().filter(function(o){ return o.name === 'RME ADI-2 DAC'; })[0];
        a.select(rme.id, function(){
          a.status(function(e4, st){
            assert.deepStrictEqual([st.current, st.dop, st.exclusive], ['RME ADI-2 DAC', true, false]);
            assert.deepStrictEqual(ma.blocks(fs.readFileSync(conf, 'utf8')).filter(function(x){ return x.dop; }).map(function(x){ return x.name; }), ['RME ADI-2 DAC']);
            done();
          });
        });
      });
    });
  });
});

ta('Bluetooth (with uid): no MPD output of its own, choosing it switches the Mac output and plays on the system output', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-audio-')), conf = path.join(dir, 'mpd.conf');
  var BTU = {devices: [{name: 'B&W Headphones', transport: 'bluetooth', outputs: 2, uid: 'bt-1', 'default': false},
                       {name: 'RME', transport: 'usb', outputs: 2, uid: 'usb-1', 'default': true}]};
  fs.writeFileSync(conf, CONF);
  var mpd = fakeMpd(conf), set = [];
  var a = new ma.MacAudio({mpd: mpd, confFile: conf, devices: function(cb){ cb(null, JSON.stringify(BTU)); },
                           listDevices: function(cb){ cb(null, JSON.stringify(BTU)); },
                           setDefault: function(uid, cb){ set.push(uid); BTU.devices.forEach(function(d){ d['default'] = d.uid === uid; }); cb(); },
                           restart: function(cb){ mpd.sync(); cb(); }});
  a.scan(true, function(e){
    assert.ifError(e);
    assert.deepStrictEqual(ma.blocks(fs.readFileSync(conf, 'utf8')).map(function(b){ return b.name; }), ['vu', ma.SYSTEM, 'RME']);
    a.status(function(e2, st){
      var bt = st.outputs.filter(function(o){ return o.via; })[0];
      assert.deepStrictEqual([bt.id, bt.name, bt.enabled], ['via:bt-1', 'B&W Headphones', false]);
      a.select('via:bt-1', function(e3){
        assert.ifError(e3);
        assert.deepStrictEqual(set, ['bt-1']);
        a.status(function(e4, st4){
          assert.deepStrictEqual(st4.outputs.filter(function(o){ return o.enabled; }).map(function(o){ return o.name; }), [ma.SYSTEM, 'B&W Headphones']);
          done();
        });
      });
    });
  });
});

ta('USB DAC off and on again: the playing output is opened again once; others and a device that stays are left alone', function(done){
  var conf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ma-w-')), 'mpd.conf');
  fs.writeFileSync(conf, 'audio_output {\n  type "osx"\n  name "ROTEL"\n  device "ROTEL USB Audio 2.0"\n}\n' +
                         'audio_output {\n  type "osx"\n  name "Lautsprecher"\n  device "Lautsprecher"\n}\n');
  var present = ['ROTEL USB Audio 2.0', 'Lautsprecher'], sent = [];
  var a = new ma.MacAudio({confFile: conf,
    listDevices: function(cb){ cb(null, JSON.stringify({devices: present.map(function(nm){ return {name: nm, transport: 'usb', outputs: 2}; })})); },
    mpd: function(cmds, cb){
      if (cmds[0] === 'outputs') return cb(null, [['outputid: 0', 'outputname: ROTEL', 'plugin: osx', 'outputenabled: 1',
                                                   'outputid: 1', 'outputname: Lautsprecher', 'plugin: osx', 'outputenabled: 0']]);
      sent.push(cmds); cb(null, [[]]);
    }});
  a.watch(function(e, back){
    assert.deepStrictEqual(back, []);                              /* first look: nothing known yet */
    present = ['Lautsprecher'];
    a.watch(function(e2, back2){
      assert.deepStrictEqual(back2, []);                           /* switched off */
      present = ['ROTEL USB Audio 2.0', 'Lautsprecher'];
      a.watch(function(e3, back3){
        assert.deepStrictEqual(back3, ['ROTEL']);
        assert.deepStrictEqual(sent, [['disableoutput 0', 'enableoutput 0']]);
        a.watch(function(e4, back4){
          assert.deepStrictEqual(back4, []);                       /* still there: nothing more */
          assert.strictEqual(sent.length, 1);
          done();
        });
      });
    });
  });
});

/* a fake MPD with enabled flags that select() and watch() change */
function flagMpd(outs, sent) {
  return function(cmds, cb){
    if (cmds[0] === 'outputs') return cb(null, [[].concat.apply([], outs.map(function(o, i){
      return ['outputid: ' + i, 'outputname: ' + o.name, 'plugin: osx', 'outputenabled: ' + (o.on ? 1 : 0)];
    }))]);
    sent.push(cmds);
    cmds.forEach(function(c){ var m = /^(enable|disable)output (\d+)$/.exec(c); if (m) outs[+m[2]].on = m[1] === 'enable'; });
    cb(null, [[]]);
  };
}
var ROTEL_CONF = 'audio_output {\n  type "osx"\n  name "Systemausgabe"\n}\n' +
                 'audio_output {\n  type "osx"\n  name "ROTEL"\n  device "ROTEL USB Audio 2.0"\n}\n';

ta('chosen device back after the system output took over while it was gone: plays on it again; kept in prefFile', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-p-')), conf = path.join(dir, 'mpd.conf'), pref = path.join(dir, 'audio-output.json');
  fs.writeFileSync(conf, ROTEL_CONF);
  var outs = [{name: 'Systemausgabe', on: false}, {name: 'ROTEL', on: true}], sent = [], present = ['ROTEL USB Audio 2.0', 'Lautsprecher'];
  function opts() { return {confFile: conf, prefFile: pref, mpd: flagMpd(outs, sent),
    listDevices: function(cb){ cb(null, JSON.stringify({devices: present.map(function(nm){ return {name: nm, transport: 'usb', outputs: 2}; })})); }}; }
  var a = new ma.MacAudio(opts());
  a.watch(function(){
    assert.strictEqual(JSON.parse(fs.readFileSync(pref, 'utf8')).device, 'ROTEL USB Audio 2.0');   /* learned from what plays */
    /* update with the amplifier off: a new tag service, the system output plays (however it got there) */
    present = ['Lautsprecher']; outs[0].on = true; outs[1].on = false;
    var b = new ma.MacAudio(opts());
    b.watch(function(e, back){
      assert.deepStrictEqual(back, []);
      assert.ok(outs[0].on && !outs[1].on);                       /* gone: nothing to switch to */
      present = ['ROTEL USB Audio 2.0', 'Lautsprecher'];
      b.watch(function(e2, back2){
        assert.ifError(e2);
        assert.deepStrictEqual(back2, ['ROTEL']);
        assert.ok(!outs[0].on && outs[1].on);                    /* the amplifier again, the system output off */
        done();
      });
    });
  });
});

ta('system output chosen on purpose: stays, also when the device comes back', function(done){
  var conf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ma-s-')), 'mpd.conf');
  fs.writeFileSync(conf, ROTEL_CONF);
  var outs = [{name: 'Systemausgabe', on: false}, {name: 'ROTEL', on: true}], sent = [], present = ['ROTEL USB Audio 2.0'];
  var a = new ma.MacAudio({confFile: conf, mpd: flagMpd(outs, sent),
    listDevices: function(cb){ cb(null, JSON.stringify({devices: present.map(function(nm){ return {name: nm, transport: 'usb', outputs: 2}; })})); }});
  a.watch(function(){
    assert.strictEqual(a.pref(), 'ROTEL USB Audio 2.0');
    a.select(0, function(e){
      assert.ifError(e);
      assert.strictEqual(a.pref(), '');
      present = [];
      a.watch(function(){
        present = ['ROTEL USB Audio 2.0'];
        a.watch(function(e2, back){
          assert.deepStrictEqual(back, []);
          assert.ok(outs[0].on && !outs[1].on);
          done();
        });
      });
    });
  });
});

ta('chosen device whose output a scan dropped (it was off): scanned again when it is back, then plays on it', function(done){
  var conf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ma-r-')), 'mpd.conf');
  fs.writeFileSync(conf, 'audio_output {\n  type "osx"\n  name "Systemausgabe"\n}\n');
  var outs = [{name: 'Systemausgabe', on: true}], sent = [], present = [], restarts = 0;
  var devJson = function(){ return JSON.stringify({devices: present.map(function(nm){ return {name: nm, transport: 'usb', outputs: 2}; })}); };
  var a = new ma.MacAudio({confFile: conf, mpd: flagMpd(outs, sent),
    listDevices: function(cb){ cb(null, devJson()); }, devices: function(cb){ cb(null, devJson()); },
    restart: function(cb){                                       /* MPD reads mpd.conf again: one output per block */
      restarts++;
      var was = {}; outs.forEach(function(o){ was[o.name] = o.on; });
      outs.length = 0;
      ma.blocks(fs.readFileSync(conf, 'utf8')).forEach(function(b){ outs.push({name: b.name, on: b.name in was ? was[b.name] : true}); });
      cb();
    }});
  a.setPref('ROTEL USB Audio 2.0');
  a.watch(function(e, back){
    assert.deepStrictEqual(back, []);                             /* not there yet */
    present = ['ROTEL USB Audio 2.0'];
    a.watch(function(e2, back2){
      assert.ifError(e2);
      assert.strictEqual(restarts, 1);
      assert.deepStrictEqual(back2, ['ROTEL USB Audio 2.0']);
      assert.deepStrictEqual(outs.filter(function(o){ return o.on; }).map(function(o){ return o.name; }), ['ROTEL USB Audio 2.0']);
      done();
    });
  });
});

t('stream to the phone: format read, rewritten in its block, offered by MPD\'s encoders', function(){
  var c = CONF + 'audio_output {\n  type            "httpd"\n  name            "Mobile"\n  encoder         "lame"\n  bitrate         "192"\n  format          "44100:16:2"\n  port            "8000"\n  enabled         "no"\n}\n';
  assert.strictEqual(ma.streamFormat(CONF), null);                 /* no stream output */
  assert.strictEqual(ma.streamFormat(c), 'mp3');
  var o = ma.writeStream(c, 'opus');
  assert.strictEqual(ma.streamFormat(o), 'opus');
  assert.ok(/encoder\s+"opus"\n\s+bitrate\s+"160000"\n\s+format\s+"48000:16:2"\n\}/.test(o));
  assert.ok(o.indexOf('port            "8000"') > 0 && o.indexOf(CONF) === 0);   /* the rest stays */
  assert.strictEqual((o.match(/encoder/g) || []).length, 1);
  assert.strictEqual(ma.streamFormat(ma.writeStream(o, 'mp3hq')), 'mp3hq');
  assert.ok(!/bitrate/.test(ma.writeStream(o, 'mp3hq')));             /* VBR: quality only */
  assert.strictEqual(ma.streamFormat(ma.writeStream(o, 'flac')), 'flac');
  var back = ma.writeStream(ma.writeStream(c, 'flac'), 'mp3');
  assert.strictEqual(ma.streamFormat(back), 'mp3');
  assert.strictEqual(ma.writeStream(back, 'mp3'), back);             /* same again: unchanged, MPD does not restart */
  assert.deepStrictEqual(ma.streamsOf('Encoder plugins:\n null vorbis opus lame wave flac\n\nArchive plugins:\n zzip'), ['mp3', 'mp3hq', 'opus', 'flac']);
  assert.deepStrictEqual(ma.streamsOf('Encoder plugins:\n null lame\nArchive plugins: zzip'), ['mp3', 'mp3hq']);
  assert.deepStrictEqual(ma.streamsOf(''), []);
});

t('Windows: devices from the registry with their kind, wasapi outputs with "exclusive"', function(){
  var j = JSON.stringify([
    {name: 'Lautsprecher (Realtek(R) Audio)', hw: '{1}.HDAUDIO\\FUNC_01&VEN_10EC', ff: 1},
    {name: null, desc: 'Lautsprecher', iface: 'FiiO K11', hw: '{1}.USB\\VID_2972&PID_0047', ff: 1},
    {name: 'LG TV (NVIDIA High Definition Audio)', hw: '{1}.HDAUDIO\\FUNC_01&VEN_10DE', ff: 9},
    {name: 'Kopfhörer (AirPods)', hw: '{2}.\\\\?\\BTHENUM#x'}]);
  var devs = ma.parseDevices(ma.parseWinDevices(j));
  assert.deepStrictEqual(devs.map(function(d){ return d.kind; }), ['builtin', 'usb', 'hdmi', 'bluetooth']);
  assert.strictEqual(devs[1].name, 'Lautsprecher (FiiO K11)');
  assert.deepStrictEqual(ma.parseWinDevices('').devices, []);
  assert.strictEqual(ma.parseWinDevices(JSON.stringify({name: 'Einzeln (USB DAC)', hw: '{1}.USB\\x'})).devices.length, 1);
  var conf = ma.writeConf('music_directory "x"\naudio_output {\n  type "wasapi"\n  name "Windows"\n  exclusive "no"\n}\n', devs,
    {exclusive: true, device: 'Lautsprecher (FiiO K11)'}, 'wasapi');
  var b = ma.blocks(conf);
  assert.deepStrictEqual(b.map(function(x){ return x.type; }), ['wasapi', 'wasapi', 'wasapi', 'wasapi', 'wasapi']);
  assert.ok(!b.some(function(x){ return x.name === 'Windows'; }));               /* the start script's output is replaced */
  assert.deepStrictEqual(b.filter(function(x){ return x.hog; }).map(function(x){ return x.device; }), ['Lautsprecher (FiiO K11)']);
  assert.ok(/\n  exclusive  "yes"\n/.test(conf) && !/hog_device/.test(conf));
  var again = ma.writeConf(conf, devs, {}, 'wasapi');                            /* a new scan keeps exclusive per device */
  assert.deepStrictEqual(ma.blocks(again).filter(function(x){ return x.hog; }).map(function(x){ return x.device; }), ['Lautsprecher (FiiO K11)']);
});
