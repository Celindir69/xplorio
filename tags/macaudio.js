/* Audio output on the Mac (settings page, PLAYER 'mpd'): every sound device macOS knows becomes an MPD output
   (type "osx" with its device name), plus "Systemausgabe" (no device: follows the Mac's sound setting, also AirPlay).
   One of them plays at a time: switching enables it and disables the other sound outputs (other outputs such as the
   VU fifo or a stream stay as they are). MPD keeps the choice in its state file.
   New devices: scan -> the managed part of mpd.conf is written again and MPD restarts.
   "Exclusive" (hog_device): no other program plays on the device at the same time, the sample rate follows the music.
   "Volume on the amplifier" (mixer_type "none" on the device outputs): MPD does not touch the samples (bit-perfect),
   the volume is set on the amplifier/DAC. "DSD as DoP" (dop): DSD files go unchanged, packed in PCM frames, to the outputs
   that lead to an external DAC or receiver: USB, HDMI/DisplayPort and other digital devices (not the built-in speakers,
   AirPlay, Bluetooth or virtual devices). Only for DACs/receivers that understand DoP; others play noise.
   Exclusive, volume on the amplifier and DoP are remembered per device (in its block of mpd.conf): switching one changes
   only the output playing (opts.device), every other scan keeps what each device had (a new device starts with all off).
   "DSD through ffmpeg": MPD's own DSD decoders (dsf, dsdiff) switched off, ffmpeg decodes DSD to PCM instead. MPD 0.24.0
   (MacPorts) turns DSD into noise on the Mac; needs an MPD with ffmpeg (sudo port install mpd +mad +ffmpeg).
   opts also: decoders(cb(err, text)) (mpd --version)
   "HDCD" (hdcdauto.js): with an MPD that has the hdcd filter (built with FFmpeg's libavfilter, opts.linked(cb(err, text)):
   otool -L / ldd of mpd), each sound output gets a twin "<name> · HDCD" for the same device with filters "HDCD". It
   stays off; hdcdauto.js switches the playing output over to its twin while an HDCD album with an audible effect plays
   (useTwin) and back after it. The filter always works on 44.1 kHz / 16 bit and makes normal CDs 6 dB quieter, so it is
   never on for them. The twins have replay_gain_handler "none": MPD's ReplayGain filter comes before the others and turns
   16 bit into 24 bit with the software mixer, then the hdcd filter (only for 16 bit) would let everything through
   unchanged; ReplayGain would destroy the codes anyway. Twins are left out of the list on the settings page; the output shows as playing while its twin does.
   Node 8, ES5 only.
   opts: mpd(cmds, cb(err, lists)), confFile (mpd.conf), devices(cb(err, json)) (audiodevices, else system_profiler SPAudioDataType -json),
         restart(cb) (MPD stops and starts again), listDevices(cb(err, json)) and setDefault(uid, cb(err)) (audiodevices only:
         the Mac's sound output for devices played through "Systemausgabe") */
var fs = require('fs');

var BEGIN = '# ---- Xplorio: audio outputs (settings page; replaced on every device scan) ----';
var END = '# ---- Xplorio: end of audio outputs ----';
var SYSTEM = 'Systemausgabe';
var TWIN = ' \u00b7 HDCD';                          /* name suffix of the twin outputs with the HDCD filter */
var HDCD_FILTER = 'HDCD';
function isTwin(b) { return !!b && String(b.filters || '').split(',').map(function(x){ return x.trim(); }).indexOf(HDCD_FILTER) >= 0; }
/* the sound output plugin: "osx" on the Mac, "wasapi" on Windows (Xplorio4Win; opts.type). Same idea on both: one output
   per device plus the system output; "exclusive" is hog_device there and exclusive here.
   Linux (Xplorio4Linux): "alsa" per device (device "hw:…": straight to the card, nothing else plays on it meanwhile, so
   no switch for exclusive), the system output "pulse" (PulseAudio/PipeWire) or ALSA's default (opts.systemType) */
var SOUND_TYPES = /^(osx|wasapi|alsa|pulse|pipewire)$/;
function hogKey(type) { return type === 'wasapi' ? 'exclusive' : type === 'alsa' || type === 'pulse' ? '' : 'hog_device'; }
var NO_HOG = /^(airplay|bluetooth)$/;          /* exclusive (hog_device) keeps these silent: macOS does not hand them over */
/* MPD cannot open Bluetooth devices itself (OSStatus -10851): they play through "Systemausgabe", choosing one makes it the
   Mac's sound output (audiodevices set <uid>). Only with the helper's uid; without it they get an output like the others */
var DOP_KINDS = /^(usb|hdmi|other)$/;      /* DoP only where the bits reach an external DAC/receiver unchanged */
function viaSystem(d) { return d.kind === 'bluetooth' && !!d.uid; }

/* devices that can play -> [{name, kind}]: from audiodevices (tools/mac/audiodevices.swift), else from system_profiler */
function parseDevices(json) {
  var out = [], data = json;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { return out; } }
  if (data && Array.isArray(data.devices)) {               /* audiodevices (Core Audio names, exactly as MPD looks for them) */
    data.devices.forEach(function(d){
      if (!d || typeof d.name !== 'string' || !d.name || !(d.outputs > 0)) return;
      if (out.some(function(o){ return o.name === d.name; })) return;
      var o = {name: d.name, kind: /^(usb|builtin|airplay|bluetooth|hdmi|virtual)$/.test(d.transport) ? d.transport : 'other'};
      if (typeof d.device === 'string' && d.device) o.device = d.device;   /* Linux: ALSA's name for MPD ("hw:CARD=…,DEV=…") */
      if (typeof d.uid === 'string' && d.uid) { o.uid = d.uid; o.def = d['default'] === true; }
      out.push(o);
    });
    return out;
  }
  var groups = (data && data.SPAudioDataType) || [];
  groups.forEach(function(g){
    (g._items || []).forEach(function(d){
      if (!d || typeof d._name !== 'string' || !d._name.trim()) return;
      if (!d.coreaudio_device_output && !d.coreaudio_output_source && !d.coreaudio_default_audio_output_device) return;
      var t = String(d.coreaudio_device_transport || '');
      var kind = /usb/.test(t) ? 'usb' : /airplay/.test(t) ? 'airplay' : /bluetooth/.test(t) ? 'bluetooth' : /hdmi|displayport/.test(t) ? 'hdmi'
               : /builtin/.test(t) ? 'builtin' : /virtual/.test(t) ? 'virtual' : 'other';
      if (!out.some(function(o){ return o.name === d._name; })) out.push({name: d._name.trim(), kind: kind});
    });
  });
  return out;
}

/* Windows: the active playback devices from the registry (MMDevices\Audio\Render), as PowerShell prints them
   ([{name, desc, iface, hw, ff}] or one object) -> the same shape as audiodevices ({devices: [{name, transport, outputs}]}).
   name: the friendly name WASAPI and MPD know ("Lautsprecher (FiiO K11)"); hw: the hardware behind it ("{1}.USB\VID_…",
   "{1}.HDAUDIO\FUNC_01&VEN_10EC…", Bluetooth "…BTHENUM…"); ff: form factor (9 = HDMI/DisplayPort display) */
var WIN_DEVICES = "$r = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render'; " +
  "@(Get-ChildItem $r | ForEach-Object { if ((Get-ItemProperty $_.PSPath).DeviceState -ne 1) { return }; " +
  "$p = Get-ItemProperty (Join-Path $_.PSPath 'Properties'); [pscustomobject]@{ " +
  "name = $p.'{a45c254e-df1c-4efd-8020-67d146a850e0},14'; desc = $p.'{a45c254e-df1c-4efd-8020-67d146a850e0},2'; " +
  "iface = $p.'{b3f8fa53-0004-438e-9003-51a46e139bfc},6'; hw = $p.'{b3f8fa53-0004-438e-9003-51a46e139bfc},2'; " +
  "ff = $p.'{1da5d803-d492-4edd-8c23-e0c0ffee7f0e},0' } }) | ConvertTo-Json -Compress";
function parseWinDevices(json) {
  var data = json;
  if (typeof data === 'string') { try { data = JSON.parse(data || '[]'); } catch (e) { return {devices: []}; } }
  if (data && !Array.isArray(data)) data = [data];
  var out = [];
  (data || []).forEach(function(d){
    if (!d) return;
    var name = String(d.name || '').trim() || (d.desc ? String(d.desc).trim() + (d.iface ? ' (' + String(d.iface).trim() + ')' : '') : '');
    if (!name || out.some(function(o){ return o.name === name; })) return;
    out.push({name: name, transport: winTransport(name, d.hw, d.ff), outputs: 1});
  });
  return {devices: out};
}
/* the kind of a Windows playback device from its hardware id and form factor (9 = HDMI/DisplayPort display) */
function winTransport(name, hw, ff) {
  hw = String(hw || '');
  if (/BTHENUM|BTHHFENUM|BTHLEDEVICE|bluetooth/i.test(hw)) return 'bluetooth';
  if (+ff === 9 || /hdmi|displayport/i.test(name)) return 'hdmi';
  if (/\bUSB\\/i.test(hw)) return 'usb';
  if (/HDAUDIO\\|INTELAUDIO\\|ACPI\\/i.test(hw)) return 'builtin';
  return 'other';
}

/* Windows, quick (reg.exe instead of PowerShell, for the watch every few seconds): "reg query <WIN_RENDER_KEY> /s" ->
   {devices: [{name, transport, outputs}]} of the active devices (DeviceState 0x1). reg.exe prints in the console's code
   page, so letters beyond ASCII may come out wrong: compare names with winKey */
var WIN_RENDER_KEY = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render';
function winRegRaw(text) {
  var devs = {}, order = [], cur = null, props = false;
  String(text || '').split(/\r?\n/).forEach(function(l){
    var k = /^HKEY_[^\\]+\\.*\\Render\\(\{[^}\\]+\})(\\Properties)?\s*$/i.exec(l);
    if (k) {
      cur = k[1].toLowerCase(); props = !!k[2];
      if (!devs[cur]) { devs[cur] = {}; order.push(cur); }
      return;
    }
    if (/^HKEY_/i.test(l)) { cur = null; return; }
    if (!cur) return;
    var v = /^\s+(\S.*?)\s+(REG_\w+)\s+(.*?)\s*$/.exec(l);
    if (!v) return;
    if (!props && v[1] === 'DeviceState') devs[cur].state = parseInt(v[3], 16);
    var key = props ? v[1].toLowerCase() : '';
    if (key === '{a45c254e-df1c-4efd-8020-67d146a850e0},14') devs[cur].name = v[3];
    else if (key === '{b3f8fa53-0004-438e-9003-51a46e139bfc},2') devs[cur].hw = v[3];                   /* hardware id */
    else if (key === '{1da5d803-d492-4edd-8c23-e0c0ffee7f0e},0') devs[cur].ff = parseInt(v[3], 16);    /* form factor */
  });
  return {devs: devs, order: order};
}
/* known: {id: {name, hw, ff}} from an earlier full query, for a query of the states only */
function winRegBuild(raw, known) {
  var out = [];
  raw.order.forEach(function(id){
    var d = raw.devs[id], k = known && known[id] || {}, name = d.name || k.name;
    if (d.state === 1 && name && !out.some(function(o){ return o.name === name; }))
      out.push({name: name, transport: winTransport(name, d.hw || k.hw, d.ff !== undefined ? d.ff : k.ff), outputs: 1});
  });
  return {devices: out};
}
function parseWinReg(text) { return winRegBuild(winRegRaw(text)); }

/* Windows, every few seconds (the USB DAC watch): the full "reg query /s" prints every property of every device ever
   connected, a lot of text. Usually only the DeviceState values are asked for; the full list is read again after
   WIN_REG_FULL_MS or when an active device shows up that it does not know. run(args, cb(err, stdout)) runs reg.exe */
var WIN_REG_FULL_MS = 10 * 60 * 1000;
function WinRegDevices(run) { this.run = run; this.known = null; this.at = 0; }
WinRegDevices.prototype.list = function(cb) {
  var self = this;
  if (!this.known || Date.now() - this.at > WIN_REG_FULL_MS) return this.full(cb);
  this.run(['query', WIN_RENDER_KEY, '/s', '/v', 'DeviceState'], function(e, out){
    if (e) return cb(e, '');
    var raw = winRegRaw(out);
    if (raw.order.some(function(id){ return raw.devs[id].state === 1 && !(self.known[id] && self.known[id].name); })) return self.full(cb);
    cb(null, winRegBuild(raw, self.known));
  });
};
WinRegDevices.prototype.full = function(cb) {
  var self = this;
  this.run(['query', WIN_RENDER_KEY, '/s'], function(e, out){
    if (e) return cb(e, '');
    var raw = winRegRaw(out);
    self.known = raw.devs; self.at = Date.now();
    cb(null, winRegBuild(raw));
  });
};
function winKey(name) { return String(name || '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }

/* audio_output blocks of mpd.conf -> [{start, end, type, name, device}] (start/end: character positions) */
function blocks(text) {
  var re = /^[ \t]*audio_output[ \t]*\{[^}]*\}[ \t]*\n?/gm, m, out = [];
  while ((m = re.exec(text))) {
    var b = m[0];
    function val(k) { var x = new RegExp('^\\s*' + k + '\\s+"((?:[^"\\\\]|\\\\.)*)"', 'm').exec(b); return x ? x[1].replace(/\\(.)/g, '$1') : ''; }
    out.push({start: m.index, end: m.index + b.length, type: val('type'), name: val('name'), device: val('device'), hog: val('hog_device') === 'yes' || val('exclusive') === 'yes',
              mixer: val('mixer_type'), dop: val('dop') === 'yes', filters: val('filters')});
  }
  return out;
}
function q(s) { return '"' + String(s).replace(/[\\"]/g, '\\$&').replace(/[\r\n]/g, ' ') + '"'; }

/* mpd.conf with all "osx" outputs replaced by the managed part: Systemausgabe and one per device.
   opts: {exclusive, fixedVolume, dop, device} (or just exclusive as a boolean). Each of exclusive, fixedVolume, dop:
   true/false -> set (only for the device named in device, else for all), left out -> every device keeps its own.
   opts.hdcd: true/false -> twin outputs with the HDCD filter (see above) written or not, left out -> as before */
var PER_DEVICE = ['exclusive', 'fixedVolume', 'dop'];
function devOf(d) { return d.device || d.name; }   /* what MPD's device line holds: the name (Mac, Windows), ALSA's id (Linux) */
function writeConf(text, devices, opts, type, systemType) {
  if (typeof opts !== 'object' || !opts) opts = {exclusive: !!opts};
  type = type || 'osx';
  var hk = hogKey(type), pad = '           '.slice(hk.length);
  var had = {}, all = blocks(text);
  var hdcd = typeof opts.hdcd === 'boolean' ? opts.hdcd : all.some(isTwin);
  all.forEach(function(b){
    if (!SOUND_TYPES.test(b.type) || !b.device || had[b.device] || isTwin(b)) return;
    had[b.device] = {exclusive: b.hog, fixedVolume: b.mixer === 'none', dop: b.dop};
  });
  function on(key, name) {
    var own = !!(had[name] && had[name][key]);
    if (typeof opts.device === 'string' && name !== opts.device) return own;
    return typeof opts[key] === 'boolean' ? opts[key] : own;
  }
  var keep = '', pos = 0, i0 = text.indexOf(BEGIN), i1 = text.indexOf(END);
  if (i0 >= 0 && i1 > i0) text = text.slice(0, i0) + text.slice(i1 + END.length).replace(/^\n/, '');
  blocks(text).forEach(function(b){
    if (!SOUND_TYPES.test(b.type)) return;
    keep += text.slice(pos, b.start); pos = b.end;
  });
  keep += text.slice(pos);
  var names = [SYSTEM], lines = [BEGIN], twins = [];
  if (hdcd) lines.push('filter {', '  plugin     "hdcd"', '  name       ' + q(HDCD_FILTER), '}');
  function output(name, body) {
    lines.push('audio_output {', '  type       ' + body[0], '  name       ' + q(name));
    lines.push.apply(lines, body.slice(1));
    lines.push('}');
    if (hdcd) twins.push(['audio_output {', '  type       ' + body[0], '  name       ' + q(twinName(name))]
      .concat(body.slice(1), ['  replay_gain_handler "none"', '  filters    ' + q(HDCD_FILTER), '  enabled    "no"', '}']));
  }
  output(SYSTEM, [q(systemType || type), '  mixer_type "software"']);
  (devices || []).forEach(function(d){
    if (viaSystem(d)) return;
    var name = d.name, dev = devOf(d);
    while (names.indexOf(name) >= 0) name += ' ';
    names.push(name);
    var body = [q(type), '  device     ' + q(dev)];
    if (hk && on('exclusive', dev) && !NO_HOG.test(d.kind)) body.push('  ' + hk + pad + '"yes"');
    if (on('dop', dev) && DOP_KINDS.test(d.kind)) body.push('  dop        "yes"');
    body.push('  mixer_type ' + (on('fixedVolume', dev) && !NO_HOG.test(d.kind) ? '"none"' : '"software"'));
    output(name, body);
  });
  twins.forEach(function(t){ lines.push.apply(lines, t); });
  lines.push(END);
  return keep.replace(/\n*$/, '\n') + lines.join('\n') + '\n';
}

/* decoder blocks of mpd.conf -> [{start, end, plugin, enabled}] */
function decoderBlocks(text) {
  var re = /^[ \t]*decoder[ \t]*\{[^}]*\}[ \t]*\n?/gm, m, out = [];
  while ((m = re.exec(text))) {
    var b = m[0], pl = /^\s*plugin\s+"([^"]*)"/m.exec(b), en = /^\s*enabled\s+"([^"]*)"/m.exec(b);
    out.push({start: m.index, end: m.index + b.length, plugin: pl ? pl[1] : '', enabled: !en || en[1] !== 'no'});
  }
  return out;
}
var DSD_PLUGINS = ['dsf', 'dsdiff'];
var DSD_NOTE = '# Xplorio: DSD through ffmpeg (settings page, audio output)';
/* MPD's DSD decoders off (both) */
function dsdViaFfmpeg(text) {
  var off = decoderBlocks(text).filter(function(d){ return DSD_PLUGINS.indexOf(d.plugin) >= 0 && !d.enabled; }).map(function(d){ return d.plugin; });
  return DSD_PLUGINS.every(function(p){ return off.indexOf(p) >= 0; });
}
/* mpd.conf with the dsf/dsdiff decoder blocks removed and, if on, written again (switched off) */
function writeDsd(text, on) {
  var keep = '', pos = 0;
  decoderBlocks(text).forEach(function(d){
    if (DSD_PLUGINS.indexOf(d.plugin) < 0) return;
    keep += text.slice(pos, d.start); pos = d.end;
  });
  keep += text.slice(pos);
  keep = keep.split('\n').filter(function(l){ return l !== DSD_NOTE; }).join('\n');
  if (!on) return keep;
  return keep.replace(/\n*$/, '\n') + DSD_NOTE + '\n' + DSD_PLUGINS.map(function(p){
    return 'decoder {\n  plugin     "' + p + '"\n  enabled    "no"\n}';
  }).join('\n') + '\n';
}
/* audio_buffer_size (KiB) of mpd.conf, 0 = MPD's default (4 MiB). MPD refuses 32768 chunks of 4 KiB or more
   ("buffer size is too big", src/config/PlayerConfig.cxx), i.e. exactly 128 MiB, and would not start: the top step
   is 8 KiB short of it (shown as 128 MB) */
var BUFFERS = [0, 16384, 32768, 65536, 131064];
function bufferSize(text) { var m = /^[ \t]*audio_buffer_size[ \t]+"?(\d+)/m.exec(text); return m ? +m[1] : 0; }
function writeBuffer(text, kib) {
  var t = text.replace(/^[ \t]*audio_buffer_size[ \t]+[^\n]*\n?/gm, '');
  if (!kib) return t;
  return t.replace(/\n*$/, '\n') + 'audio_buffer_size "' + kib + '"\n';
}

/* input_cache of mpd.conf (MB, 0 = off): MPD loads the next files of the queue into memory before they play, as they are
   on disk (FLAC stays packed), so playback no longer waits for the disk (USB/SMR drives, network shares, disks that
   sleep). Needs MPD 0.23; before 0.24.17 the cache had deadlock and data race bugs (MPD's NEWS 0.24.10, 0.24.16, 0.24.17),
   so it is offered only from there. An unknown block stops MPD from starting. Offered up to a quarter of the memory */
var CACHES = [0, 256, 512, 1024, 2048];
var CACHE_MPD = [0, 24, 17];
function inputCache(text) {
  var b = /^[ \t]*input_cache[ \t]*\{([^}]*)\}/m.exec(text);
  if (!b) return 0;
  var m = /^[ \t]*size[ \t]+"?(\d+)[ \t]*([kKMG]?)B?"?/m.exec(b[1]);
  if (!m) return 0;
  var f = {'': 1 / 1048576, k: 1 / 1024, K: 1 / 1024, M: 1, G: 1024}[m[2]];
  return Math.round(+m[1] * f);
}
function writeInputCache(text, mb) {
  var t = text.replace(/^[ \t]*input_cache[ \t]*\{[^}]*\}[ \t]*\n?/gm, '');
  if (!mb) return t;
  return t.replace(/\n*$/, '\n') + 'input_cache {\n  size "' + (mb % 1024 ? mb + ' MB' : mb / 1024 + ' GB') + '"\n}\n';
}
/* "Music Player Daemon 0.25.2" of mpd --version: new enough for the input cache? */
function cacheOk(versionText) {
  var m = /Music Player Daemon (\d+)\.(\d+)(?:\.(\d+))?/.exec(String(versionText || ''));
  if (!m) return false;
  var v = [+m[1], +m[2], +(m[3] || 0)];
  for (var i = 0; i < 3; i++) if (v[i] !== CACHE_MPD[i]) return v[i] > CACHE_MPD[i];
  return true;
}
/* the sizes offered with this much memory (bytes) */
function cachesFor(totalBytes) { return CACHES.filter(function(mb){ return mb * 1048576 * 4 <= totalBytes; }); }

/* format of the stream to the phone (the httpd output "Mobile" that make-app.sh adds; Xplorio > headphones button).
   mp3: as set up (192 kbit/s); mp3hq: LAME VBR V0 (about 245 kbit/s); opus: 160 kbit/s in Ogg (MPD makes it 48 kHz);
   flac: lossless in CD quality (about 900 kbit/s). Offered only what MPD's encoders allow (mpd --version) */
var STREAMS = {
  mp3:   {encoder: 'lame', lines: ['bitrate         "192"'], format: '44100:16:2'},
  mp3hq: {encoder: 'lame', lines: ['quality         "0"'], format: '44100:16:2'},
  opus:  {encoder: 'opus', lines: ['bitrate         "160000"'], format: '48000:16:2'},
  flac:  {encoder: 'flac', lines: ['compression     "5"'], format: '44100:16:2'}
};
var STREAM_KEYS = ['mp3', 'mp3hq', 'opus', 'flac'];
var STREAM_SET = /^[ \t]*(encoder|bitrate|quality|compression|format)[ \t]+[^\n]*\n?/gm;
function streamBlock(text) { return blocks(text).filter(function(b){ return b.type === 'httpd' && !/vu/i.test(b.name); })[0] || null; }   /* not the VU feed (Windows) */
/* the stream's format as one of STREAM_KEYS, '' = something else (set by hand), null = no stream output */
function streamFormat(text) {
  var b = streamBlock(text);
  if (!b) return null;
  var body = text.slice(b.start, b.end);
  function val(k) { var x = new RegExp('^\\s*' + k + '\\s+"([^"]*)"', 'm').exec(body); return x ? x[1] : ''; }
  var enc = val('encoder') || 'vorbis';
  if (enc === 'lame') return val('quality') === '0' && !val('bitrate') ? 'mp3hq' : val('bitrate') === '192' && !val('quality') ? 'mp3' : '';
  if (enc === 'opus') return 'opus';
  if (enc === 'flac') return 'flac';
  return '';
}
function writeStream(text, key) {
  var b = streamBlock(text), f = STREAMS[key];
  if (!b || !f) return text;
  var body = text.slice(b.start, b.end).replace(STREAM_SET, '');
  var set = ['  encoder         "' + f.encoder + '"'].concat(f.lines.map(function(l){ return '  ' + l; }), ['  format          "' + f.format + '"']).join('\n') + '\n';
  body = body.replace(/\}([ \t]*\n?)$/, set + '}$1');
  return text.slice(0, b.start) + body + text.slice(b.end);
}
/* which STREAM_KEYS MPD can encode: "Encoder plugins:" of mpd --version */
function streamsOf(versionText) {
  var m = /^\s*Encoder plugins:\s*\n?([\s\S]*?)(?:\n\s*\n|\n[A-Z][a-z]+ plugins:|$)/m.exec(String(versionText || ''));
  var have = m ? m[1].replace(/[\[\]]/g, ' ') : '';
  return STREAM_KEYS.filter(function(k){ return new RegExp('(^|\\s)' + STREAMS[k].encoder + '(\\s|$)').test(have); });
}

/* replaygain_missing_preamp (dB) of mpd.conf: gain for everything without ReplayGain tags (radio, streaming, untagged
   files) while ReplayGain is on. Tagged files are levelled to about -18 LUFS, streams are usually much louder.
   0 = MPD's default (unchanged). The wrongly named "replay_gain_missing_preamp" of an earlier version, which MPD
   refuses to start with, is removed */
var PREAMPS = [0, -3, -6, -9, -12];
function missingPreamp(text) { var m = /^[ \t]*replaygain_missing_preamp[ \t]+"?(-?\d+(?:\.\d+)?)/m.exec(text); return m ? +m[1] : 0; }
function writeMissingPreamp(text, db) {
  var t = text.replace(/^[ \t]*replay_?gain_missing_preamp[ \t]+[^\n]*\n?/gm, '');
  if (!db) return t;
  return t.replace(/\n*$/, '\n') + 'replaygain_missing_preamp "' + db + '"\n';
}

/* mpd --version lists a decoder plugin [ffmpeg] that knows dsf */
function ffmpegDecodes(versionText) { return /^\s*\[ffmpeg\][^\n]*\bdsf\b/m.test(String(versionText || '')); }

/* name of a twin output -> name of its output ("DAC · HDCD" -> "DAC", trailing blanks of doubled names kept) */
function baseName(name) { var i = String(name).indexOf(TWIN); return i < 0 ? String(name) : name.slice(0, i) + name.slice(i + TWIN.length); }
function twinName(name) { return String(name).replace(/ +$/, '') + TWIN + String(name).replace(/^.*?( *)$/, '$1'); }
/* does this MPD have the hdcd filter? It is built in whenever MPD is linked with libavfilter (otool -L / ldd) */
function linksAvfilter(text) { return /libavfilter/.test(String(text || '')); }

/* MPD's "outputs" lines -> [{id, name, plugin, enabled}] */
function parseOutputs(lines) {
  var out = [], cur = null;
  (lines || []).forEach(function(l){
    var i = l.indexOf(': '), k = l.slice(0, i), v = l.slice(i + 2);
    if (k === 'outputid') { cur = {id: +v, name: '', plugin: '', enabled: false}; out.push(cur); }
    else if (cur && k === 'outputname') cur.name = v;
    else if (cur && k === 'plugin') cur.plugin = v;
    else if (cur && k === 'outputenabled') cur.enabled = v === '1';
  });
  return out;
}

function MacAudio(opts) { this.o = opts; this.busy = false; }

MacAudio.prototype.conf = function() { try { return fs.readFileSync(this.o.confFile, 'utf8'); } catch (e) { return ''; } };

/* sound outputs (from mpd.conf: type osx; plugin from MPD where it says) */
MacAudio.prototype.status = function(cb) {
  var self = this, conf = blocks(this.conf());
  this.o.mpd(['outputs'], function(err, lists){
    if (err) return cb(err);
    var all = parseOutputs(lists[0]), twinOn = {}, twins = [];    /* an HDCD twin playing: its output counts as playing */
    all.forEach(function(o){
      var b = conf.filter(function(x){ return x.name === o.name; })[0];
      if (!isTwin(b)) return;
      twins.push({id: o.id, name: o.name, base: baseName(o.name), enabled: o.enabled});
      if (o.enabled) twinOn[baseName(o.name)] = true;
    });
    var outs = all.filter(function(o){
      var b = conf.filter(function(x){ return x.name === o.name; })[0];
      return b ? SOUND_TYPES.test(b.type) && !isTwin(b) : SOUND_TYPES.test(o.plugin) && o.name.indexOf(TWIN) < 0;
    }).map(function(o){
      var b = conf.filter(function(x){ return x.name === o.name; })[0] || {};
      var r = {id: o.id, name: o.name.trim(), device: b.device || '', enabled: o.enabled || !!twinOn[o.name], system: !b.device, hog: !!b.hog, fixed: b.mixer === 'none', dop: !!b.dop};
      if (twinOn[o.name]) r.hdcd = true;
      return r;
    });
    var managed = self.conf().indexOf(BEGIN) >= 0;
    var confText = self.conf();
    function done(list) {
      /* the expert settings per device: those of the device playing now (none: the system output plays) */
      var cur = list.filter(function(o){ return o.enabled && !o.system && !o.via && o.device; })[0];
      self.ffmpegOk(function(ff){
      self.hdcdOk(function(hok){
      cb(null, {hdcd: {ok: hok, on: conf.some(isTwin), playing: list.some(function(o){ return o.hdcd; })}, twins: twins, outputs: list, dsdFfmpeg: dsdViaFfmpeg(confText), ffmpegDecoder: ff, stream: streamFormat(confText), streams: self.encoders || [], bufferKib: bufferSize(confText), buffers: BUFFERS,
                inputCache: inputCache(confText), inputCaches: self.cacheOk ? self.caches() : [], exclusive: !!(cur && cur.hog), fixedVolume: !!(cur && cur.fixed),
                dop: !!(cur && cur.dop), current: cur ? cur.device : '', currentName: cur ? cur.name : '', managed: managed, busy: self.busy});
      });
      });
    }
    var sys = outs.filter(function(o){ return o.system; })[0];
    if (!sys || !self.o.listDevices) return done(outs);
    self.o.listDevices(function(e, json){                 /* Bluetooth: through the system output */
      var via = e ? [] : parseDevices(json).filter(viaSystem);
      done(outs.concat(via.map(function(d){
        return {id: 'via:' + d.uid, name: d.name.trim(), enabled: sys.enabled && d.def, system: false, hog: false, via: true};
      })));
    });
  });
};

/* which amplifier does the sound go into? Only there do its volume, on/off, inputs and remote control make sense; with
   none the volume slider sets MPD's volume and the amplifiers' controls step aside.
   amps: {rotel: names, marantz: names} for the amplifiers that are switched on; names: the sound outputs the amplifier
   hangs on (APP_CONFIG.ROTEL_OUTPUTS / MARANTZ_OUTPUTS, chosen on the settings page), [] = automatic:
   Rotel: a device output, unless macOS says it is HDMI/DisplayPort, AirPlay, Bluetooth, the Mac's own speakers or a
   virtual device. Marantz (receiver at the Mac's HDMI): an HDMI/DisplayPort output. The system output counts for none.
   No sound output on (only the stream to the phone): the first amplifier, as before. cb(err, 'rotel'|'marantz'|false) */
var NOT_AMP = /^(hdmi|airplay|bluetooth|builtin|virtual)$/;
var BRANDS = ['rotel', 'marantz'];
function namesOf(v) { return (Array.isArray(v) ? v : []).map(function(n){ return String(n).trim(); }).filter(Boolean); }
MacAudio.prototype.ampFor = function(amps, cb) {
  var on = BRANDS.filter(function(k){ return amps && Object.prototype.hasOwnProperty.call(amps, k) && amps[k] !== null && amps[k] !== false; });
  if (!on.length) return cb(null, false);
  var self = this, conf = blocks(this.conf());
  this.o.mpd(['outputs'], function(err, lists){
    if (err) return cb(err);
    var out = parseOutputs(lists[0]).filter(function(o){
      var b = conf.filter(function(x){ return x.name === o.name; })[0];
      return o.enabled && (b ? SOUND_TYPES.test(b.type) : SOUND_TYPES.test(o.plugin));
    })[0];
    if (!out) return cb(null, on[0]);
    if (isTwin(conf.filter(function(x){ return x.name === out.name; })[0])) out = {name: baseName(out.name)};   /* HDCD twin: as its output */
    var name = out.name.trim();
    var chosen = on.filter(function(k){ return namesOf(amps[k]).indexOf(name) >= 0; })[0];
    if (chosen) return cb(null, chosen);
    var auto = on.filter(function(k){ return !namesOf(amps[k]).length; });
    var b = conf.filter(function(x){ return x.name === out.name; })[0];
    if (!auto.length || !(b && b.device)) return cb(null, false);
    /* Windows: no automatic (the kind of a device depends on its driver); nothing chosen: the amplifier is always there */
    if (self.o.type === 'wasapi') return cb(null, auto.indexOf('rotel') >= 0 ? 'rotel' : auto[0]);
    self.kinds(function(k){
      var kind = k[b.device] || k[name] || '';
      if (kind === 'hdmi' && auto.indexOf('marantz') >= 0) return cb(null, 'marantz');
      cb(null, !NOT_AMP.test(kind) && auto.indexOf('rotel') >= 0 ? 'rotel' : false);
    });
  });
};
/* the Rotel alone (older callers): cb(err, true/false) */
MacAudio.prototype.ampOutput = function(names, cb) {
  if (typeof names === 'function') { cb = names; names = []; }
  this.ampFor({rotel: namesOf(names)}, function(e, a){ cb(e, e ? undefined : a === 'rotel'); });
};
/* {device name: kind} from the Core Audio helper (quick); kept a minute; {} without the helper */
MacAudio.prototype.kinds = function(cb) {
  var self = this;
  if (this.kindsAt && Date.now() - this.kindsAt < 60000) return cb(this.kindMap || {});
  if (!this.o.listDevices) return cb({});
  this.o.listDevices(function(e, json){
    var m = {};
    if (!e) parseDevices(json).forEach(function(d){ m[d.name] = d.kind; if (d.device) m[d.device] = d.kind; });
    self.kindMap = m; self.kindsAt = Date.now();
    cb(m);
  });
};

/* does MPD have the ffmpeg decoder (with DSD)? asked once */
MacAudio.prototype.ffmpegOk = function(cb) {
  var self = this;
  if (this.ffmpeg !== undefined) return cb(this.ffmpeg);
  if (!this.o.decoders) return cb(false);
  this.o.decoders(function(e, text){ self.ffmpeg = !e && ffmpegDecodes(text); self.encoders = e ? [] : streamsOf(text); self.cacheOk = !e && cacheOk(text); cb(self.ffmpeg); });
};
/* does MPD have the hdcd filter (linked with libavfilter, opts.linked)? asked once; false without opts.linked (Windows:
   the MPD from musicpd.org is built without libavfilter) */
MacAudio.prototype.hdcdOk = function(cb) {
  var self = this;
  if (this.hdcd !== undefined) return cb(this.hdcd);
  if (!this.o.linked) return cb(false);
  this.o.linked(function(e, text){ self.hdcd = !e && linksAvfilter(text); cb(self.hdcd); });
};
/* HDCD twins on/off: mpd.conf, MPD restarts (the output playing plays again) */
MacAudio.prototype.setHdcd = function(on, cb) {
  var self = this;
  this.hdcdOk(function(ok){
    if (on && !ok) return cb(new Error('version'));
    if (self.conf().indexOf(BEGIN) < 0) return cb(new Error('conf'));   /* only the managed part has the outputs to double */
    self.scan({hdcd: !!on}, function(e){ cb(e); });
  });
};
/* play on the HDCD twin of the output playing now (on) or back on the output itself. Nothing if no sound output plays
   (e.g. only the stream to the phone) or the output has no twin. The volume of the software mixer goes along.
   cb(err, switched, the twin plays now). Only MPD's "outputs" and mpd.conf: quick enough for every change of MPD */
MacAudio.prototype.useTwin = function(on, cb) {
  var self = this;
  if (this.busy) return cb(null, false, false);
  var conf = blocks(this.conf());
  this.o.mpd(['outputs'], function(err, lists){
    if (err) return cb(err);
    var outs = parseOutputs(lists[0]).map(function(o){
      var b = conf.filter(function(x){ return x.name === o.name; })[0];
      return b && SOUND_TYPES.test(b.type) ? {id: o.id, name: o.name, enabled: o.enabled, twin: isTwin(b)} : null;
    }).filter(Boolean);
    var playing = outs.filter(function(o){ return o.enabled; })[0];
    if (!playing || playing.twin === !!on) return cb(null, false, !!(playing && playing.twin));
    var base = playing.twin ? baseName(playing.name) : playing.name;
    var twin = outs.filter(function(o){ return o.twin && baseName(o.name) === base; })[0];
    var own = outs.filter(function(o){ return !o.twin && o.name === base; })[0];
    if (!twin || !own) return cb(null, false, playing.twin);
    var from = on ? own.id : twin.id, to = on ? twin.id : own.id;
    self.o.mpd(['status'], function(e1, lists){
      var vol = -1;
      (e1 ? [] : lists[0] || []).forEach(function(l){ var m = /^volume: (-?\d+)/.exec(l); if (m) vol = +m[1]; });
      /* first on, then off: with no output enabled for a moment MPD pauses ("Failed to open audio output"); both are
         MPD's own outputs, so "exclusive" (hog mode, per process) lets the second one have the device */
      var cmds = ['enableoutput ' + to, 'disableoutput ' + from];
      if (vol >= 0) cmds.push('setvol ' + vol);
      self.o.mpd(cmds, function(e2){ cb(e2, !e2, e2 ? playing.twin : !!on); });
    });
  });
};
/* format of the stream to the phone (one of STREAM_KEYS that MPD can encode): mpd.conf, MPD restarts */
MacAudio.prototype.setStream = function(key, cb) {
  if (STREAM_KEYS.indexOf(key) < 0 || (this.encoders && this.encoders.indexOf(key) < 0)) return cb(new Error('value'));
  if (streamFormat(this.conf()) === null) return cb(new Error('output'));
  this.change(function(t){ return writeStream(t, key); }, cb);
};

/* DSD through ffmpeg on/off: mpd.conf, MPD restarts */
MacAudio.prototype.setDsd = function(on, cb) { this.change(function(t){ return writeDsd(t, !!on); }, cb); };
/* MPD's buffer for decoded music (KiB, one of BUFFERS; 0 = default): mpd.conf, MPD restarts */
MacAudio.prototype.setBuffer = function(kib, cb) {
  if (BUFFERS.indexOf(kib) < 0) return cb(new Error('value'));
  this.change(function(t){ return writeBuffer(t, kib); }, cb);
};
/* sizes of the input cache offered here (MB): a quarter of the memory at most (opts.totalmem for the tests) */
MacAudio.prototype.caches = function() { return cachesFor(this.o.totalmem || require('os').totalmem()); };
/* MPD's input cache (MB, one of caches(); 0 = off): mpd.conf, MPD restarts. Only with an MPD that has it working */
MacAudio.prototype.setInputCache = function(mb, cb) {
  if (mb && !this.cacheOk) return cb(new Error('version'));
  if (this.caches().indexOf(mb) < 0) return cb(new Error('value'));
  this.change(function(t){ return writeInputCache(t, mb); }, cb);
};
/* gain for streams and untagged files with ReplayGain on (dB, one of PREAMPS): mpd.conf, MPD restarts */
MacAudio.prototype.setMissingPreamp = function(db, cb) {
  if (PREAMPS.indexOf(db) < 0) return cb(new Error('value'));
  this.change(function(t){ return writeMissingPreamp(t, db); }, cb);
};
MacAudio.prototype.change = function(fn, cb) {
  var self = this;
  if (this.busy) return cb(new Error('busy'));
  var text = this.conf();
  if (!text) return cb(new Error('conf'));
  var neu = fn(text);
  if (neu === text) return cb(null);
  try { fs.writeFileSync(this.o.confFile + '.neu', neu); fs.renameSync(this.o.confFile + '.neu', this.o.confFile); }
  catch (e) { return cb(e); }
  this.busy = true;
  this.o.restart(function(e){
    if (!e) { self.busy = false; return cb(null); }
    /* MPD did not come back (e.g. it refuses the new mpd.conf): the old one back and MPD started with it */
    try { fs.writeFileSync(self.o.confFile + '.neu', text); fs.renameSync(self.o.confFile + '.neu', self.o.confFile); }
    catch (e2) { self.busy = false; return cb(e); }
    self.o.restart(function(){ self.busy = false; cb(e); });
  });
};

/* the device output last chosen to play on (its device line), kept in opts.prefFile (in memory without it).
   Set when a device output is chosen (select) or seen playing while its device is there; cleared when the system output
   (or a Bluetooth device through it) is chosen on purpose. watch() goes back to it when it turns up again */
MacAudio.prototype.pref = function() {
  if (this.prefDev === undefined) {
    this.prefDev = '';
    if (this.o.prefFile) { try { this.prefDev = String(JSON.parse(fs.readFileSync(this.o.prefFile, 'utf8')).device || ''); } catch (e) { /* none yet */ } }
  }
  return this.prefDev;
};
MacAudio.prototype.setPref = function(dev) {
  dev = dev || '';
  if (dev === this.pref()) return;
  this.prefDev = dev;
  if (!this.o.prefFile) return;
  try { fs.writeFileSync(this.o.prefFile + '.neu', JSON.stringify({device: dev}) + '\n'); fs.renameSync(this.o.prefFile + '.neu', this.o.prefFile); }
  catch (e) { /* kept in memory */ }
};

/* Called every few seconds (tag-service.js); only with the Core Audio helper. cb(err, [names reopened])
   - a device that was gone (USB DAC or amplifier switched off) is back: MPD would go on "playing" into nothing. MPD looks
     the device up only when an output is enabled, so the playing output is disabled and enabled again (what switching
     away and back does).
   - the device chosen last (pref) is there, but the system output plays instead of it (switched while the device was
     gone, e.g. an update or restart with the amplifier off): back to the chosen device. If a device scan meanwhile dropped
     its output from mpd.conf, the devices are scanned again first (once each time the device turns up) */
MacAudio.prototype.watch = function(cb) {
  var self = this;
  cb = cb || function(){};
  if (this.busy || !this.o.listDevices) return cb(null, []);
  var conf = blocks(this.conf()).filter(function(b){ return SOUND_TYPES.test(b.type); });
  var devConf = conf.filter(function(b){ return b.device; });
  if (!devConf.length && !this.pref()) return cb(null, []);
  this.o.listDevices(function(e, json){
    if (e) return cb(e);
    var key = self.o.type === 'wasapi' ? winKey : function(x){ return x; };   /* Windows: names from reg.exe (parseWinReg) */
    var devs = parseDevices(json), here = devs.map(function(d){ return key(devOf(d)); }), seen = self.seen || {}, back = [];
    var pref = self.pref(), prefHere = !!pref && here.indexOf(key(pref)) >= 0;
    self.seen = {};
    devConf.forEach(function(b){
      var now = here.indexOf(key(b.device)) >= 0;
      self.seen[b.device] = now;
      if (now && seen[b.device] === false) back.push(b.name);
    });
    if (pref && !prefHere) self.rescanned = false;                 /* gone again: one more scan when it is back */
    self.o.mpd(['outputs'], function(err, lists){
      if (err) return cb(err);
      var outs = parseOutputs(lists[0]).map(function(o){
        var b = conf.filter(function(x){ return x.name === o.name; })[0];
        return b ? {id: o.id, name: o.name, enabled: o.enabled, device: b.device || '', system: !b.device, twin: isTwin(b)} : null;
      }).filter(Boolean);
      /* learn the device playing now (also for setups from before pref existed) */
      var playing = outs.filter(function(o){ return o.enabled && o.device && here.indexOf(key(o.device)) >= 0; })[0];
      if (playing) self.setPref(playing.device);
      pref = self.pref(); prefHere = !!pref && here.indexOf(key(pref)) >= 0;
      var sys = outs.filter(function(o){ return o.system && !o.twin; })[0];
      var mine = outs.filter(function(o){ return o.device && !o.twin && key(o.device) === key(pref); })[0];
      if (sys && !sys.enabled && outs.some(function(o){ return o.twin && o.system && o.enabled; })) sys = {id: sys.id, enabled: true};   /* its HDCD twin plays */
      var dev = prefHere && devs.filter(function(d){ return key(devOf(d)) === key(pref); })[0];
      if (prefHere && sys && sys.enabled && !(dev && viaSystem(dev))) {
        if (mine && !mine.enabled) {
          return self.select(mine.id, function(e2){ cb(e2, e2 ? [] : [mine.name.trim()]); });
        }
        if (!mine && !self.rescanned) {                             /* its output is gone from mpd.conf: scan, then choose it */
          self.rescanned = true;
          return self.scan({}, function(e2){
            if (e2) return cb(e2);
            self.status(function(e3, st){
              if (e3) return cb(e3);
              var o = st.outputs.filter(function(x){ return x.device && key(x.device) === key(pref); })[0];
              if (!o) return cb(null, []);
              self.select(o.id, function(e4){ cb(e4, e4 ? [] : [o.name]); });
            });
          });
        }
      }
      var cmds = [];
      outs.forEach(function(o){
        if (o.enabled && back.indexOf(o.name) >= 0) cmds.push('disableoutput ' + o.id, 'enableoutput ' + o.id);
      });
      if (!cmds.length) return cb(null, []);
      self.o.mpd(cmds, function(e2){ cb(e2, back); });
    });
  });
};

/* play on this output only */
MacAudio.prototype.select = function(id, cb, opts) {
  var self = this;
  opts = opts || {};
  this.status(function(err, st){
    if (err) return cb(err);
    var o = st.outputs.filter(function(x){ return x.id === id; })[0];
    if (!o) return cb(new Error('output'));
    if (o.via) {                                         /* make it the Mac's output, then play on the system output */
      var sys = st.outputs.filter(function(x){ return x.system; })[0];
      return self.o.setDefault(String(id).slice(4), function(e){
        if (e) return cb(new Error('output'));
        self.setPref('');                                 /* chosen on purpose: the system output */
        self.select(sys.id, cb, {keepPref: true});
      });
    }
    var cmds = ['enableoutput ' + id];
    st.outputs.forEach(function(x){ if (x.id !== id && x.enabled && !x.via && !x.hdcd) cmds.push('disableoutput ' + x.id); });
    (st.twins || []).forEach(function(x){ if (x.enabled) cmds.unshift('disableoutput ' + x.id); });   /* an HDCD twin first: it may hold the device */
    self.o.mpd(cmds, function(e){
      if (!e && !opts.keepPref) self.setPref(o.system ? '' : o.device);   /* chosen: watch() comes back to it */
      cb(e);
    });
  });
};

/* look for devices, write mpd.conf, restart MPD, the output playing before plays again (by name).
   opts: {exclusive, fixedVolume, dop, device} or just exclusive (see writeConf). Switched on for a device that cannot take
   it (DoP: not USB/HDMI; exclusive, amplifier volume: AirPlay, Bluetooth) or that is gone: error 'kind', nothing written */
MacAudio.prototype.scan = function(opts, cb) {
  var self = this;
  if (this.busy) return cb(new Error('busy'));
  this.busy = true;
  function done(e, r) { self.busy = false; cb(e, r); }
  this.status(function(e0, st){
    var was = !e0 && st.outputs.filter(function(o){ return o.enabled; })[0];
    self.o.devices(function(err, json){
      if (err) return done(err);
      var devices = parseDevices(json), text = self.conf();
      if (!text) return done(new Error('conf'));
      if (opts && typeof opts.device === 'string') {
        var dev = devices.filter(function(d){ return devOf(d) === opts.device && !viaSystem(d); })[0];
        if (!dev || (opts.dop && !DOP_KINDS.test(dev.kind)) || ((opts.exclusive || opts.fixedVolume) && NO_HOG.test(dev.kind))) return done(new Error('kind'));
      }
      var sys = typeof self.o.systemType === 'function' ? self.o.systemType() : self.o.systemType;
      var neu = writeConf(text, devices, opts, self.o.type, sys);
      if (neu !== text) {
        try { fs.writeFileSync(self.o.confFile + '.neu', neu); fs.renameSync(self.o.confFile + '.neu', self.o.confFile); }
        catch (e) { return done(e); }
      }
      var restart = neu !== text ? self.o.restart : function(c){ c(); };
      restart(function(e2){
        if (e2) return done(e2);
        self.status(function(e3, st2){
          if (e3) return done(e3);
          var target = st2.outputs.filter(function(o){ return was && o.name === was.name; })[0] || st2.outputs.filter(function(o){ return o.system; })[0];
          if (!target) return done(null, {devices: devices.length});
          self.busy = false;
          self.select(target.id, function(e4){ cb(e4, {devices: devices.length}); }, {keepPref: true});   /* a restore, not a choice */
        });
      });
    });
  });
};

module.exports = {isTwin: isTwin, baseName: baseName, twinName: twinName, linksAvfilter: linksAvfilter, TWIN: TWIN, MacAudio: MacAudio, WIN_DEVICES: WIN_DEVICES, parseWinDevices: parseWinDevices, WIN_RENDER_KEY: WIN_RENDER_KEY, parseWinReg: parseWinReg, WinRegDevices: WinRegDevices, winKey: winKey, SOUND_TYPES: SOUND_TYPES, DOP_KINDS: DOP_KINDS, PER_DEVICE: PER_DEVICE, streamFormat: streamFormat, writeStream: writeStream, streamsOf: streamsOf, STREAM_KEYS: STREAM_KEYS, missingPreamp: missingPreamp, writeMissingPreamp: writeMissingPreamp, PREAMPS: PREAMPS, writeBuffer: writeBuffer, bufferSize: bufferSize, BUFFERS: BUFFERS, inputCache: inputCache, writeInputCache: writeInputCache, cacheOk: cacheOk, cachesFor: cachesFor, CACHES: CACHES, writeDsd: writeDsd, dsdViaFfmpeg: dsdViaFfmpeg, ffmpegDecodes: ffmpegDecodes, decoderBlocks: decoderBlocks, viaSystem: viaSystem, parseDevices: parseDevices, blocks: blocks, writeConf: writeConf, parseOutputs: parseOutputs, BEGIN: BEGIN, END: END, SYSTEM: SYSTEM};
