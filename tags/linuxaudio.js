/* Sound devices under Linux (Xplorio4Linux, tools/linux/install.sh): every playback device ALSA knows becomes an MPD
   output (type "alsa", device "hw:CARD=<id>,DEV=<n>": straight to the card, nothing converted on the way), as the
   Core Audio helper does on the Mac. Read from /proc/asound, so no extra program is needed (aplay may be missing).
   The system output: PulseAudio or PipeWire (type "pulse", follows the desktop's sound setting, also Bluetooth) when its
   socket is there, else ALSA's "default".
   Node 8, ES5 only. */
var fs = require('fs');
var path = require('path');

/* /proc/asound/cards -> {index: {id, driver, name}} */
function parseCards(text) {
  var out = {};
  String(text || '').split('\n').forEach(function(l){
    var m = /^\s*(\d+)\s+\[([^\]]*)\]\s*:\s*(\S+)\s+-\s+(.*?)\s*$/.exec(l);
    if (m) out[m[1]] = {id: m[2].trim(), driver: m[3], name: m[4]};
  });
  return out;
}
/* /proc/asound/pcm -> [{card, dev, id, name}] of the devices that can play */
function parsePcm(text) {
  var out = [];
  String(text || '').split('\n').forEach(function(l){
    var m = /^(\d+)-(\d+):\s*(.*)$/.exec(l);
    if (!m) return;
    var parts = m[3].split(' : ').map(function(s){ return s.trim(); });
    if (!parts.some(function(p){ return /^playback\b/.test(p); })) return;
    out.push({card: String(+m[1]), dev: String(+m[2]), id: parts[0] || '', name: parts[1] || parts[0] || ''});
  });
  return out;
}
/* the kind of a device, in the words of macaudio.js: usb, hdmi, builtin, virtual or other */
function kindOf(card, pcm, usb) {
  var all = [card.id, card.driver, card.name, pcm.id, pcm.name].join(' ');
  if (usb || /USB-Audio/i.test(card.driver)) return 'usb';
  if (/hdmi|displayport|\bdp\b/i.test(all)) return 'hdmi';
  if (/loopback|dummy|virtual|aloop/i.test(all)) return 'virtual';
  if (/bluez|bluetooth/i.test(all)) return 'bluetooth';
  return 'builtin';
}
/* cards, pcm (texts of /proc/asound), usb(cardIndex) -> {devices: [{name, device, transport, outputs}]} (the shape of
   audiodevices on the Mac, macaudio.parseDevices). name: what the settings page shows and MPD's output is called */
function build(cardsText, pcmText, usb) {
  var cards = parseCards(cardsText), pcms = parsePcm(pcmText), per = {}, out = [];
  pcms.forEach(function(p){ per[p.card] = (per[p.card] || 0) + 1; });
  pcms.forEach(function(p){
    var c = cards[p.card];
    if (!c) return;
    var kind = kindOf(c, p, usb ? usb(p.card) : false);
    if (kind === 'virtual') return;
    var name = c.name || c.id;
    if (per[p.card] > 1) name += ' (' + (p.name || p.id || p.dev) + ')';
    while (out.some(function(o){ return o.name === name; })) name += ' ';
    out.push({name: name, device: 'hw:CARD=' + c.id + ',DEV=' + p.dev, transport: kind, outputs: 1});
  });
  return {devices: out};
}

/* the devices now -> cb(err, {devices}); dir: /proc/asound (tests: another folder) */
function list(cb, dir) {
  dir = dir || '/proc/asound';
  fs.readFile(path.join(dir, 'cards'), 'utf8', function(e1, cards){
    if (e1) return cb(null, {devices: []});   /* no sound card (e.g. WSL in Windows 11): only the system output */
    fs.readFile(path.join(dir, 'pcm'), 'utf8', function(e2, pcm){
      if (e2) pcm = '';
      cb(null, build(cards, pcm, function(i){ return fs.existsSync(path.join(dir, 'card' + i, 'usbid')); }));
    });
  });
}

/* PulseAudio or PipeWire (pipewire-pulse) answers for this user: MPD's "pulse" output then follows the desktop's choice */
/* WSL (Linux in Windows 11): WSLg's PulseAudio server, the sound goes to Windows */
var WSLG = '/mnt/wslg/PulseServer';
function pulseSocket(env, wslg) {
  env = env || process.env;
  if (env.PULSE_SERVER) return true;
  if (fs.existsSync(wslg === undefined ? WSLG : wslg)) return true;
  var run = env.XDG_RUNTIME_DIR || (process.getuid ? '/run/user/' + process.getuid() : '');
  return !!run && fs.existsSync(path.join(run, 'pulse', 'native'));
}
function systemType(env, wslg) { return pulseSocket(env, wslg) ? 'pulse' : 'alsa'; }

module.exports = {parseCards: parseCards, parsePcm: parsePcm, build: build, list: list, kindOf: kindOf, pulseSocket: pulseSocket, systemType: systemType};
