/* volume slider on the Mac with the amplifier (macaudio.js ampOutput, GET /mac/volume): amplifier for a device output,
   MPD's volume for the system output (Bluetooth, AirPlay, Mac speakers) */
var assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
var ma = require('../tags/macaudio.js');

var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-vol-')), conf = path.join(dir, 'mpd.conf');
fs.writeFileSync(conf, 'music_directory "/m"\naudio_output {\n  type "osx"\n  name "' + ma.SYSTEM + '"\n}\naudio_output {\n  type "osx"\n  name "RME"\n  device "RME"\n}\n' +
                       'audio_output {\n  type "httpd"\n  name "Mobile"\n}\n');
var outs = [{id: 0, name: ma.SYSTEM, plugin: 'osx', enabled: false}, {id: 1, name: 'RME', plugin: 'osx', enabled: true}, {id: 2, name: 'Mobile', plugin: 'httpd', enabled: true}];
function mpd(cmds, cb) {
  var res = cmds.map(function(c){
    if (c === 'outputs') return [].concat.apply([], outs.map(function(o){ return ['outputid: ' + o.id, 'outputname: ' + o.name, 'plugin: ' + o.plugin, 'outputenabled: ' + (o.enabled ? 1 : 0)]; }));
    return [];
  });
  setImmediate(function(){ cb(null, res); });
}
var a = new ma.MacAudio({mpd: mpd, confFile: conf});
a.ampOutput(function(e, amp){
  assert.ifError(e); assert.strictEqual(amp, true);                           /* USB DAC into the amplifier */
  outs[1].enabled = false; outs[0].enabled = true;
  a.ampOutput(function(e2, amp2){
    assert.strictEqual(amp2, false);                                         /* system output: MPD's volume */
    outs[0].enabled = false;
    a.ampOutput(function(e3, amp3){
      assert.strictEqual(amp3, true);                                        /* only the stream to the phone: as before */
      console.log('ok   volume slider: amplifier for a device output, MPD for the system output, nothing on: amplifier');
      hdmi();
    });
  });
});

/* HDMI to a surround receiver (a device output, but not the amplifier): automatic says no; chosen outputs win */
function hdmi() {
  fs.writeFileSync(conf, 'audio_output {\n  type "osx"\n  name "RME"\n  device "RME"\n}\naudio_output {\n  type "osx"\n  name "DENON-AVR"\n  device "DENON-AVR"\n}\n');
  outs = [{id: 0, name: 'RME', plugin: 'osx', enabled: false}, {id: 1, name: 'DENON-AVR', plugin: 'osx', enabled: true}];
  var asked = 0;
  var b = new ma.MacAudio({mpd: mpd, confFile: conf, listDevices: function(cb){
    asked++;
    cb(null, JSON.stringify({devices: [{name: 'RME', transport: 'usb', outputs: 2, uid: 'u1'}, {name: 'DENON-AVR', transport: 'hdmi', outputs: 8, uid: 'u2'}]}));
  }});
  b.ampOutput([], function(e, amp){
    assert.ifError(e); assert.strictEqual(amp, false);                       /* HDMI: not the amplifier */
    b.ampOutput(['DENON-AVR'], function(e2, amp2){
      assert.strictEqual(amp2, true);                                        /* chosen: the amplifier hangs there */
      outs[1].enabled = false; outs[0].enabled = true;
      b.ampOutput(function(e3, amp3){
        assert.strictEqual(amp3, true);                                      /* USB: automatic, the amplifier */
        b.ampOutput(['DENON-AVR'], function(e4, amp4){
          assert.strictEqual(amp4, false);                                   /* chosen elsewhere: USB is not it */
          assert.strictEqual(asked, 1);                                      /* device kinds asked once, then kept */
          console.log('ok   HDMI receiver: not the amplifier automatically; chosen outputs decide');
          both(b);
        });
      });
    });
  });
}

/* Rotel and Marantz: USB goes to the Rotel, HDMI to the Marantz; chosen outputs win; nothing switched on: none */
function both(b) {
  outs[0].enabled = false; outs[1].enabled = true;                         /* DENON-AVR (HDMI) plays */
  b.ampFor({rotel: [], marantz: []}, function(e, t){
    assert.strictEqual(t, 'marantz');
    b.ampFor({rotel: []}, function(e2, t2){
      assert.strictEqual(t2, false);                                       /* only the Rotel: HDMI is not it */
      outs[1].enabled = false; outs[0].enabled = true;                     /* RME (USB) plays */
      b.ampFor({rotel: [], marantz: []}, function(e3, t3){
        assert.strictEqual(t3, 'rotel');
        b.ampFor({rotel: [], marantz: ['RME']}, function(e4, t4){
          assert.strictEqual(t4, 'marantz');                               /* chosen for the Marantz */
          b.ampFor({}, function(e5, t5){
            assert.strictEqual(t5, false);
            outs[0].enabled = false;
            b.ampFor({marantz: []}, function(e6, t6){
              assert.strictEqual(t6, 'marantz');                           /* only the stream: the amplifier there is */
              console.log('ok   Rotel and Marantz: USB to the Rotel, HDMI to the Marantz, chosen outputs win');
              console.log('3 tests passed');
            });
          });
        });
      });
    });
  });
}
