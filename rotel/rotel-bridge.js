var net  = require('net');
var http = require('http');
var url  = require('url');

var fs   = require('fs');
var vm   = require('vm');
var path = require('path');

/* Amplifier address from the interface configuration (web/config.js, then web/config.local.js):
   ROTEL_HOST, ROTEL_MODEL, ROTEL_AMP_PORT (amplifier; not set: the model's port, 9590 or 9596) and ROTEL_PORT (this service, 8765).
   The environment variables ROTEL_HOST, ROTEL_PORT (amplifier) and HTTP_PORT take precedence. */
var CONFIG_DIR = process.env.APP_CONFIG_DIR || path.join(__dirname, '..', 'web');   /* app/web in the plugin */
function loadAppConfig() {
  var ctx = {window: {}};
  ['config.js', 'config.local.js'].forEach(function(f){
    try { vm.runInNewContext(fs.readFileSync(CONFIG_DIR + '/' + f, 'utf8'), ctx, {filename: f, timeout: 1000}); }
    catch (e) { if (e.code !== 'ENOENT') console.error('Configuration ' + f + ': ' + e.message); }
  });
  return ctx.window.APP_CONFIG || {};
}
var CFG = loadAppConfig();
/* AMP_BRAND=marantz (set by the tag service on the Mac): the same service for a Marantz/Denon receiver, with the settings
   MARANTZ_HOST, MARANTZ_MODEL, MARANTZ_PORT (this service, 8767), MARANTZ_INPUTS, MARANTZ_XPLORIO_INPUTS,
   MARANTZ_TURNTABLE_INPUTS, MARANTZ_PROFILE instead of the ROTEL_ ones */
var BRAND = process.env.AMP_BRAND === 'marantz' ? 'marantz' : 'rotel';
var PRE = BRAND === 'marantz' ? 'MARANTZ_' : 'ROTEL_';
function cfgOf(k) { return CFG[PRE + k]; }

var ROTEL_HOST = process.env.ROTEL_HOST || cfgOf('HOST') || '';
var HTTP_PORT  = parseInt(process.env.HTTP_PORT  || cfgOf('PORT') || (BRAND === 'marantz' ? '8767' : '8765'), 10);
var MAX_VOL    = 70;   /* safety limit (Rotel: 0-96) */

/* Device profile: commands of the Rotel ASCII protocol V2 (RA-1572 from V2.65, RA-1572MKII; Rotel "RS232 / IP ASCII
   Controller Command List"). Other models: override with ROTEL_PROFILE in web/config.local.js, e.g.
   ROTEL_PROFILE: {sources: [{cmd: 'opt1', name: 'TV'}, {cmd: 'pcusb', name: 'Player'}], speakerB: false}.
   Each entry replaces the default; false hides the control. Only commands from the profile are sent to the amplifier.
   bass/treble: [up, down, center]; balance: [right, left, center] (one step each, or to 0) */
var DEFAULT_PROFILE = {
  model: 'RA-1572 / RA-1572MKII',
  protocol: 'rotel',                                     /* 'denon': Marantz/Denon receivers (MODELS NR1506) */
  port: 9590,
  volUp: 'vol_up', volDown: 'vol_dwn', volSet: 'vol_##',   /* ## = two digits, # = as many as needed */
  queries: ['power?', 'volume?', 'mute?', 'source?'],    /* bypass?, bass? … follow from the profile */
  delimiter: '$',                                        /* end of each reply */
  sources: [
    {cmd: 'cd', name: 'CD'}, {cmd: 'coax1', name: 'Coax 1'}, {cmd: 'coax2', name: 'Coax 2'}, {cmd: 'opt1', name: 'Opt 1'},
    {cmd: 'opt2', name: 'Opt 2'}, {cmd: 'aux', name: 'Aux'}, {cmd: 'tuner', name: 'Tuner'}, {cmd: 'phono', name: 'Phono'},
    {cmd: 'usb', name: 'USB'}, {cmd: 'bluetooth', name: 'Bluetooth'}, {cmd: 'bal_xlr', name: 'XLR'}, {cmd: 'pcusb', name: 'PC-USB'}
  ],
  bypass: ['bypass_on', 'bypass_off'],
  bass: ['bass_up', 'bass_down', 'bass_000'], treble: ['treble_up', 'treble_down', 'treble_000'], toneMax: 10,
  balance: ['balance_r', 'balance_l', 'balance_000'], balanceMax: 15,
  speakerA: ['speaker_a_on', 'speaker_a_off'], speakerB: ['speaker_b_on', 'speaker_b_off'],
  powerOnSource: 'pcusb'                          /* select this input after power-on ('' = don't switch) */
};
/* further models (ROTEL_MODEL): what differs from the RA-1572. Commands from the command lists of the SerialAmpControl
   plugin (ampCommands.json); tone, balance and speakers only where the device has them in the RA-1572's form */
var MODELS = {
  'RA-1572': {},
  'RA-1592': {model: 'RA-1592 (SW 1.52+)', volSet: 'vol_#', sources: [
    {cmd: 'cd', name: 'CD'}, {cmd: 'coax1', name: 'Coax 1'}, {cmd: 'coax2', name: 'Coax 2'}, {cmd: 'coax3', name: 'Coax 3'},
    {cmd: 'opt1', name: 'Opt 1'}, {cmd: 'opt2', name: 'Opt 2'}, {cmd: 'opt3', name: 'Opt 3'}, {cmd: 'aux', name: 'Aux'},
    {cmd: 'tuner', name: 'Tuner'}, {cmd: 'phono', name: 'Phono'}, {cmd: 'usb', name: 'USB'}, {cmd: 'bluetooth', name: 'Bluetooth'},
    {cmd: 'bal_xlr', name: 'XLR'}, {cmd: 'pcusb', name: 'PC-USB'}]},
  'RC-1592': {model: 'RC-1592 (SW 1.53+)', volSet: 'vol_##', queries: ['get_current_power', 'get_volume', 'get_mute_status', 'get_current_source'],
    sources: 'RA-1592', bypass: false, bass: false, treble: false, balance: false, speakerA: false, speakerB: false},
  'RSP-1582': {model: 'RSP-1582 (SW 5)', port: 9596, volUp: 'volume_up', volDown: 'volume_down', volSet: 'volume_#', delimiter: '!',
    queries: ['get_current_power', 'get_volume', 'get_mute_status', 'get_current_source'], powerOnSource: 'pc_usb', sources: [
    {cmd: 'cd', name: 'CD'}, {cmd: 'video1', name: 'Video 1'}, {cmd: 'video2', name: 'Video 2'}, {cmd: 'video3', name: 'Video 3'},
    {cmd: 'video4', name: 'Video 4'}, {cmd: 'video5', name: 'Video 5'}, {cmd: 'video6', name: 'Video 6'}, {cmd: 'video7', name: 'Video 7'},
    {cmd: 'video8', name: 'Video 8'}, {cmd: 'tuner', name: 'Tuner'}, {cmd: 'phono', name: 'Phono'}, {cmd: 'usb', name: 'USB'},
    {cmd: 'pc_usb', name: 'PC-USB'}, {cmd: 'bal_xlr', name: 'XLR'}],
    bypass: false, bass: false, treble: false, balance: false, speakerA: false, speakerB: false}
};
MODELS['RC-1592'].sources = MODELS['RA-1592'].sources;
/* Marantz/Denon receivers: their network protocol (telnet, port 23, "PWON", "MV45", "SIMPLAY", each ended by CR).
   The interface's commands stay the same (power_on, vol_up, the input's cmd) and are translated in denonWire.
   Inputs: cmd = the receiver's input code in lower case without "/" (SAT/CBL -> satcbl). At the receiver
   "Network control" must be "Always on", else it cannot be switched on from standby */
MODELS['NR1506'] = {model: 'Marantz NR1506', protocol: 'denon', port: 23, delimiter: '\r', queries: [], powerOnSource: 'mplay', sources: [
  {cmd: 'satcbl', name: 'CBL/SAT'}, {cmd: 'dvd', name: 'DVD'}, {cmd: 'bd', name: 'Blu-ray'}, {cmd: 'game', name: 'Game'},
  {cmd: 'mplay', name: 'Media Player'}, {cmd: 'tv', name: 'TV Audio'}, {cmd: 'aux1', name: 'AUX'}, {cmd: 'cd', name: 'CD'},
  {cmd: 'phono', name: 'Phono'}, {cmd: 'tuner', name: 'Tuner'}, {cmd: 'net', name: 'Online Music'}, {cmd: 'bt', name: 'Bluetooth'},
  {cmd: 'usbipod', name: 'iPod/USB'}],
  bypass: false, bass: false, treble: false, balance: false, speakerA: false, speakerB: false};
var MARANTZ_MODELS = ['NR1506'];
/* input codes with a "/" in them; the others are the cmd in upper case */
var DENON_SOURCES = {satcbl: 'SAT/CBL', usbipod: 'USB/IPOD'};
/* sources inside "Online Music" that the receiver reports by their own name */
var DENON_NET = /^(net|iradio|server|favorites|spotify|pandora|siriusxm|flickr|lastfm|napster|tidal|deezer|amazonmusic|airplay|usb|ipod)$/;
/* an interface command -> what goes to the receiver ('' = not known) */
function denonWire(p, c) {
  if (c === 'power_on') return 'PWON';
  if (c === 'power_off') return 'PWSTANDBY';
  if (c === 'vol_up') return 'MVUP';
  if (c === 'vol_dwn') return 'MVDOWN';
  if (c === 'mute_on') return 'MUON';
  if (c === 'mute_off') return 'MUOFF';
  if (p.sources.some(function(x){ return x.cmd === c; })) return 'SI' + (DENON_SOURCES[c] || c.toUpperCase());
  return '';
}
/* one message from the receiver -> state (PWON, PWSTANDBY, ZMOFF, MV45, MV455, MVMAX 80, MUON, SIMPLAY) */
function parseDenon(m, st) {
  m = String(m).trim().toUpperCase();
  var r;
  if (m === 'PWON' || m === 'ZMON') return {power: true};
  if (m === 'PWSTANDBY' || m === 'ZMOFF') return {power: false};
  if (m === 'MUON' || m === 'MUOFF') return {mute: m === 'MUON'};
  if ((r = /^MV(\d\d)\d?$/.exec(m))) { var n = parseInt(r[1], 10); return {volume: n >= 99 ? 0 : n}; }   /* 99 = "---" */
  if ((r = /^SI(.+)$/.exec(m))) { var s = norm(r[1]); return {source: DENON_NET.test(s) ? 'net' : s}; }
  return null;
}
/* model (ROTEL_MODEL, default RA-1572) -> its profile before ROTEL_PROFILE */
function modelBase(name) {
  var m = Object.prototype.hasOwnProperty.call(MODELS, name) ? MODELS[name] : {}, b = {};
  Object.keys(DEFAULT_PROFILE).forEach(function(k){ b[k] = Object.prototype.hasOwnProperty.call(m, k) ? m[k] : DEFAULT_PROFILE[k]; });
  return b;
}
var CMD_RE = /^[a-z0-9_+\-]{1,24}$/;
function isDenon(p) { return p.protocol === 'denon'; }
/* input icons in the interface (web/js/controls.js); if not given, derived from the command */
var ICONS = ['phono', 'cd', 'tuner', 'bluetooth', 'usb', 'tv', 'digital', 'aux', 'pc'];
function iconFor(cmd) {
  var c = norm(cmd);
  if (/^phono/.test(c)) return 'phono';
  if (/^cd/.test(c)) return 'cd';
  if (/^(tuner|fm|am|dab)/.test(c)) return 'tuner';
  if (/^(bluetooth|bt)/.test(c)) return 'bluetooth';
  if (/^pc/.test(c)) return 'pc';
  if (/^usb/.test(c)) return 'usb';
  if (/^(opt|coax|hdmi|arc)/.test(c)) return 'digital';
  return 'aux';
}

/* Override the default with ROTEL_PROFILE; invalid commands are dropped.
   inputs (ROTEL_INPUTS): change only the name and icon of individual inputs, e.g. {aux: {name: 'Turntable', icon: 'phono'}}
   players (ROTEL_XPLORIO_INPUTS): the inputs Xplorio plays on, e.g. ['opt1'] for Xplorio on a Mac at the optical input.
   Empty: the power-on input (PC-USB). Elsewhere the interface shows the input instead of the track and locks the controls.
   turntables (ROTEL_TURNTABLE_INPUTS): the inputs a turntable is on, e.g. ['aux'] with an external phono preamp; they get
   the record icon. Empty: the inputs with the record icon (Phono). "Läuft auf dem Plattenspieler" switches to the first */
function makeProfile(over, inputs, model, players, turntables) {
  var p = {}, o = over && typeof over === 'object' ? over : {}, base = modelBase(model);
  Object.keys(base).forEach(function(k){ p[k] = Object.prototype.hasOwnProperty.call(o, k) ? o[k] : base[k]; });
  p.sources = (Array.isArray(p.sources) ? p.sources : []).map(function(x){
    return typeof x === 'string' ? {cmd: x, name: x} : {cmd: String(x && x.cmd || ''), name: String(x && (x.name || x.cmd) || '')};
  }).filter(function(x){ return CMD_RE.test(x.cmd); });
  var ins = {};
  if (inputs && typeof inputs === 'object') Object.keys(inputs).forEach(function(k){ ins[norm(k)] = inputs[k]; });
  var icons = {};
  ((over && Array.isArray(over.sources)) ? over.sources : []).forEach(function(x){ if (x && x.icon) icons[norm(x.cmd)] = String(x.icon); });
  var tt = (Array.isArray(turntables) ? turntables : []).map(norm).filter(Boolean);
  p.sources = p.sources.map(function(x){
    var o = ins[norm(x.cmd)], name = typeof o === 'string' ? o : (o && o.name), icon = (o && o.icon) || icons[norm(x.cmd)];
    if (ICONS.indexOf(icon) < 0 && tt.indexOf(norm(x.cmd)) >= 0) icon = 'phono';   /* turntable: record icon, unless chosen */
    return {cmd: x.cmd, name: String(name || x.name).slice(0, 40), icon: ICONS.indexOf(icon) >= 0 ? icon : iconFor(x.cmd)};
  });
  function cmds(v, len) { return Array.isArray(v) && v.length === len && v.every(function(c){ return CMD_RE.test(String(c)); }) ? v.map(String) : false; }
  ['bypass', 'speakerA', 'speakerB'].forEach(function(k){ p[k] = cmds(p[k], 2); });
  ['bass', 'treble', 'balance'].forEach(function(k){ p[k] = cmds(p[k], 3); });
  p.toneMax = Math.max(1, Math.min(20, parseInt(p.toneMax, 10) || 10));
  p.balanceMax = Math.max(1, Math.min(30, parseInt(p.balanceMax, 10) || 15));
  p.powerOnSource = CMD_RE.test(String(p.powerOnSource || '')) ? p.powerOnSource : '';
  p.players = playerInputs(p, players);
  /* after power-on: switch to an Xplorio input (the power-on input if it is one of them, else the first) */
  if (p.powerOnSource && !isPlayer(p, p.powerOnSource)) p.powerOnSource = p.players[0];
  p.turntables = turntableInputs(p, tt);
  ['volUp', 'volDown'].forEach(function(k){ if (!CMD_RE.test(String(p[k] || ''))) p[k] = base[k]; });
  if (!/^[a-z_]{1,20}#{1,3}$/.test(String(p.volSet || ''))) p.volSet = base.volSet;
  p.queries = (Array.isArray(p.queries) ? p.queries : base.queries).map(String).filter(function(q){ return /^[a-z0-9_]{1,30}\??$/.test(q); });
  p.protocol = base.protocol === 'denon' ? 'denon' : 'rotel';
  if (isDenon(p)) p.queries = ['PW?', 'ZM?', 'MV?', 'MU?', 'SI?'];
  p.delimiter = isDenon(p) ? '\r' : p.delimiter === '!' ? '!' : '$';
  p.port = parseInt(p.port, 10) > 0 ? parseInt(p.port, 10) : base.port;
  return p;
}
/* Xplorio inputs: those of the list the amplifier has (written like in its profile), in the profile's order;
   none: the power-on input as before (PC-USB) */
function playerInputs(p, list) {
  var want = (Array.isArray(list) ? list : []).map(norm).filter(Boolean);
  var out = p.sources.filter(function(x){ return want.indexOf(norm(x.cmd)) >= 0; }).map(function(x){ return x.cmd; });
  return out.length ? out : [p.powerOnSource || 'pcusb'];
}
/* turntable inputs: those of the list the amplifier has and Xplorio does not play on; none: the inputs with the record icon */
function turntableInputs(p, want) {
  var ok = p.sources.filter(function(x){ return !isPlayer(p, x.cmd); });
  var out = ok.filter(function(x){ return want.indexOf(norm(x.cmd)) >= 0; });
  if (!out.length) out = ok.filter(function(x){ return x.icon === 'phono'; });
  return out.map(function(x){ return x.cmd; });
}
function isPlayer(p, src) {
  var s = norm(src);
  return !!s && (p.players || []).some(function(x){ return norm(x) === s; });
}
/* replies: tone +03 / -03 / 000, balance L05 / R05 / 000 (left is negative) */
function parseTone(v) { var n = parseInt(v, 10); return isNaN(n) ? null : n; }
function parseBalance(v) {
  var m = /^([lr]?)(\d+)$/.exec(String(v));
  if (!m) return null;
  return m[1] === 'l' ? -parseInt(m[2], 10) : parseInt(m[2], 10);
}
/* allowed commands for /cmd */
function allowedCmds(p) {
  var a = ['vol_up', 'vol_dwn', 'mute_on', 'mute_off', 'power_on', 'power_off'];   /* vol_up/vol_dwn: the model's own (volCmd) */
  p.sources.forEach(function(x){ a.push(x.cmd); });
  ['bypass', 'speakerA', 'speakerB', 'bass', 'treble', 'balance'].forEach(function(k){ if (p[k]) a = a.concat(p[k]); });
  if (isDenon(p)) return a;
  var cfgCmds = [CFG.ROTEL_CMD_POWER_ON, CFG.ROTEL_CMD_POWER_OFF].filter(function(c){ return CMD_RE.test(String(c || '')); });
  return a.concat(cfgCmds);
}
/* queries after connecting */
function queries(p) {
  var q = p.queries.slice();
  if (p.bypass) q.push('bypass?');
  if (p.bass) q.push('bass?');
  if (p.treble) q.push('treble?');
  if (p.balance) q.push('balance?');
  if (p.speakerA || p.speakerB) q.push('speaker?');
  return q;
}

/* query that fetches the new state after a command (not every device reports every change by itself) */
function queryFor(p, c) {
  var q = null;
  ['bypass', 'bass', 'treble', 'balance', 'speakerA', 'speakerB'].forEach(function(k){
    if (p[k] && p[k].indexOf(c) >= 0) q = /^speaker/.test(k) ? 'speaker?' : k + '?';
  });
  if (!q && p.sources.some(function(x){ return x.cmd === c; })) q = sourceQuery(p);
  if (!q && isDenon(p) && /^power_/.test(c)) q = 'PW?';
  return q;
}
/* the model's source query ("source?" or "get_current_source"; Denon: "SI?") */
function sourceQuery(p) { if (isDenon(p)) return 'SI?'; return p.queries.filter(function(q){ return /source/.test(q); })[0] || 'source?'; }
/* the model's power query ("power?" or "get_current_power"; Denon: "PW?"): also the heartbeat */
function powerQuery(p) { if (isDenon(p)) return 'PW?'; return p.queries.filter(function(q){ return /power/.test(q); })[0] || 'power?'; }
/* a query as it goes to the amplifier: "power?" as it is, "get_volume" with "!"; Denon: "PW?" with CR */
function wire(q) { if (/^[A-Z]{2}\?$/.test(q)) return q + '\r'; return /\?$/.test(q) ? q : q + '!'; }

/* the interface always sends vol_up / vol_dwn; the model may call them differently */
function volCmd(p, c) { return c === 'vol_up' ? p.volUp : c === 'vol_dwn' ? p.volDown : c; }
/* volume value -> command: "vol_##" two digits (vol_05), "vol_#" as it is (vol_5) */
function volSetCmd(p, v) {
  if (isDenon(p)) return 'MV' + (v < 10 ? '0' : '') + v;
  var n = (p.volSet.match(/#+$/) || ['#'])[0].length, s = String(v);
  while (s.length < n) s = '0' + s;
  return p.volSet.replace(/#+$/, s);
}
var ROTEL_MODEL = String(process.env.ROTEL_MODEL || cfgOf('MODEL') || (BRAND === 'marantz' ? 'NR1506' : 'RA-1572'));
if ((BRAND === 'marantz') !== (MARANTZ_MODELS.indexOf(ROTEL_MODEL) >= 0)) ROTEL_MODEL = BRAND === 'marantz' ? 'NR1506' : 'RA-1572';
var PROFILE = makeProfile(cfgOf('PROFILE'), cfgOf('INPUTS'), ROTEL_MODEL, cfgOf('XPLORIO_INPUTS'), cfgOf('TURNTABLE_INPUTS'));
var ROTEL_PORT = parseInt(process.env.ROTEL_PORT || cfgOf('AMP_PORT') || PROFILE.port, 10);
var POWER_ON_SOURCE = PROFILE.powerOnSource;

var state = {connected:false, power:null, volume:null, mute:null, source:null,
             bypass:null, bass:null, treble:null, balance:null, speakerA:null, speakerB:null};
var sock = null, buf = '', retry = null, connectTimer = null, sourceTimer = null;
/* Heartbeat: an amplifier that goes to standby (or is switched off at the mains) often drops off the network without
   closing the connection. TCP keepalive notices that only after about ten minutes (75 s x 9 probes), so until then
   the interface still showed "on", and after switching on again the bridge did not reconnect either.
   Now: after HEARTBEAT_IDLE ms without anything from the amplifier, ask for the power state; nothing back for
   HEARTBEAT_DEAD ms: drop the connection (state unknown = off in the interface) and connect again */
var HEARTBEAT_EVERY = parseInt(process.env.ROTEL_HEARTBEAT_MS, 10) || 5000;   /* (environment: tests only) */
var HEARTBEAT_IDLE = 2 * HEARTBEAT_EVERY, HEARTBEAT_DEAD = 4 * HEARTBEAT_EVERY;
var lastRx = 0, heartbeat = null;
function beat(mine) {
  if (mine !== sock || !state.connected) return;
  var idle = Date.now() - lastRx;
  if (idle >= HEARTBEAT_DEAD) { mine.destroy(); return; }
  if (idle >= HEARTBEAT_IDLE) ask(powerQuery(PROFILE));
}

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

/* true if the command actually went to the amplifier. Denon: the interface's command translated, at most one every 60 ms
   (faster ones the receiver drops) */
var denonQueue = [], denonTimer = null;
function denonSend(w) {
  denonQueue.push(w);
  if (denonTimer) return;
  (function next() {
    var x = denonQueue.shift();
    if (x === undefined || !sock || !state.connected) { denonQueue = []; denonTimer = null; return; }
    sock.write(x + '\r');
    denonTimer = setTimeout(next, 60);
  })();
}
function send(c) {
  if (!sock || !state.connected) return false;
  if (isDenon(PROFILE)) {
    var w = /^MV\d\d$/.test(c) ? c : denonWire(PROFILE, c);
    if (!w) return false;
    denonSend(w); return true;
  }
  sock.write(c + '!'); return true;
}
/* a query to the amplifier */
function ask(q) {
  if (!sock || !state.connected) return;
  if (isDenon(PROFILE)) denonSend(q.replace(/\r$/, '')); else sock.write(wire(q));
}

/* Input after power-on: the amplifier needs a moment to start up and only accepts
   commands after that. So: send, wait briefly, query, and repeat up to five times
   if needed. */
function ensureSource(tries) {
  clearTimeout(sourceTimer);
  if (!POWER_ON_SOURCE || !state.connected || state.power !== true) return;
  if (norm(state.source) === norm(POWER_ON_SOURCE) || isPlayer(PROFILE, state.source)) return;   /* already on an Xplorio input */
  if (tries <= 0) return;
  send(POWER_ON_SOURCE);
  sourceTimer = setTimeout(function(){
    ask(sourceQuery(PROFILE));
    sourceTimer = setTimeout(function(){ ensureSource(tries - 1); }, 1000);
  }, 1500);
}

function parseMsg(m) {
  if (isDenon(PROFILE)) {
    var d = parseDenon(m, state);
    if (!d) return;
    if (d.power !== undefined) { m = 'power=' + (d.power ? 'on' : 'off'); }
    else { Object.keys(d).forEach(function(k){ state[k] = d[k]; }); return; }
  }
  m = m.trim();
  var i = m.indexOf('=');
  if (i < 0) return;
  var k = m.slice(0, i).toLowerCase(), v = m.slice(i + 1).toLowerCase();
  if (k === 'volume') { var n = parseInt(v, 10); if (!isNaN(n)) state.volume = n; }
  else if (k === 'mute')   state.mute  = (v === 'on');
  else if (k === 'power') {
    var was = state.power;
    state.power = (v === 'on');
    /* change from standby to "on" (not on the first query after connecting) */
    if (was === false && state.power === true) {
      clearTimeout(sourceTimer);
      sourceTimer = setTimeout(function(){ ensureSource(5); }, 2000);
    }
    if (!state.power) clearTimeout(sourceTimer);
  }
  else if (k === 'source') state.source = v;
  else if (k === 'bypass') state.bypass = (v === 'on');
  else if (k === 'tone')   state.bypass = (v === 'off');      /* older firmware: tone control on = bypass off */
  else if (k === 'bass')    state.bass    = parseTone(v);
  else if (k === 'treble')  state.treble  = parseTone(v);
  else if (k === 'balance') state.balance = parseBalance(v);
  else if (k === 'speaker') { state.speakerA = v === 'a' || v === 'a_b'; state.speakerB = v === 'b' || v === 'a_b'; }
  else if (!unknownSeen[k]) { unknownSeen[k] = true; console.log('Rotel reports: ' + m); }   /* once per key, helps with other models */
}
var unknownSeen = {};

function connect() {
  clearTimeout(retry);
  if (!ROTEL_HOST) { console.error(PRE + 'HOST missing (web/config.local.js or environment variable): no connection to the amplifier'); return; }
  buf = '';
  sock = net.createConnection({host:ROTEL_HOST, port:ROTEL_PORT});
  sock.setEncoding('ascii');
  sock.setKeepAlive(true, 10000);
  /* if connecting hangs (amplifier does not answer), abort after 5 s and try again */
  clearTimeout(connectTimer);
  var mine = sock;
  connectTimer = setTimeout(function(){ if (mine === sock && !state.connected) mine.destroy(); }, 5000);
  sock.on('connect', function(){
    clearTimeout(connectTimer);
    state.connected = true;
    lastRx = Date.now();
    clearInterval(heartbeat);
    heartbeat = setInterval(function(){ beat(mine); }, HEARTBEAT_EVERY);
    if (isDenon(PROFILE)) { PROFILE.queries.forEach(ask); return; }   /* the receiver reports changes by itself */
    send('rs232_update_on');          /* Rotel reports changes by itself */
    queries(PROFILE).forEach(function(q){ sock.write(wire(q)); });
  });
  sock.on('data', function(d){
    lastRx = Date.now();
    buf += d;
    var parts = buf.split(PROFILE.delimiter);
    buf = parts.pop();
    if (buf.length > 4096) buf = '';                    /* no "$" (or "!", CR) for that long: not an amplifier reply, start over */
    parts.forEach(parseMsg);
  });
  sock.on('error', function(){});
  sock.on('close', function(){
    clearTimeout(connectTimer);
    clearTimeout(sourceTimer);
    clearInterval(heartbeat); heartbeat = null;
    clearTimeout(denonTimer); denonTimer = null; denonQueue = [];
    state.connected = false;
    state.power = null;               /* unknown rather than a stale value */
    sock = null;
    clearTimeout(retry);
    retry = setTimeout(connect, 5000);
  });
}

/* ---------- Access protection (copy of tags/guard.js; carry changes over there too) ----------
   Only the interface on this device may switch: host from the home network (against DNS rebinding),
   origin from the same device; without an origin (curl), /cmd and /vol need the X-Xplorio header. */
var LOCAL_SUFFIX = /\.(local|lan|home|internal|home\.arpa|fritz\.box|localdomain)$/;

/* "name:port" or "[::1]:port" -> lowercase name */
function hostName(h) {
  h = String(h || '').trim().toLowerCase();
  if (h.charAt(0) === '[') { var e = h.indexOf(']'); return e > 0 ? h.slice(1, e) : ''; }
  var i = h.indexOf(':');
  if (i >= 0 && h.indexOf(':', i + 1) < 0) h = h.slice(0, i);    /* IPv6 without brackets: unchanged */
  return h.replace(/\.$/, '');
}

function isIp(h) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || (h.indexOf(':') >= 0 && /^[0-9a-f:.]+$/.test(h));
}

/* extra: additional allowed names (APP_CONFIG.ALLOWED_HOSTS) */
function hostOk(h, extra) {
  var n = hostName(h);
  if (!n) return false;
  if ((extra || []).some(function(x){ return hostName(x) === n; })) return true;
  return n === 'localhost' || isIp(n) || /^[a-z0-9-]+$/.test(n) || LOCAL_SUFFIX.test(n);
}

/* origin "http://name:port" -> name, else '' ("null", file:, garbage) */
function originName(o) {
  var m = /^https?:\/\/([^\/?#]+)$/i.exec(String(o || '').trim());
  return m ? hostName(m[1].replace(/^[^@]*@/, '')) : '';
}

/* Checks a request. Result: {ok, origin, reason}
   origin: the allowed origin for Access-Control-Allow-Origin ('' = none)
   write:  true for requests that change something */
function check(req, write, extra) {
  var h = req.headers || {}, host = h.host, origin = h.origin;
  if (!hostOk(host, extra)) return {ok: false, origin: '', reason: 'host'};
  if (origin !== undefined) {
    var on = originName(origin);
    if (!on || on !== hostName(host) && !(extra || []).some(function(x){ return hostName(x) === on; }))
      return {ok: false, origin: '', reason: 'origin'};
    return {ok: true, origin: String(origin).trim(), reason: ''};
  }
  if (write && !h['x-xplorio'] && !/^application\/(json|x-ndjson)\b/i.test(String(h['content-type'] || '')))
    return {ok: false, origin: '', reason: 'marker'};
  return {ok: true, origin: '', reason: ''};
}

/* CORS headers: only for the allowed origin */
function corsHeaders(origin) {
  var o = {'Vary': 'Origin'};
  if (origin) {
    o['Access-Control-Allow-Origin'] = origin;
    o['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    o['Access-Control-Allow-Headers'] = 'Content-Type, X-Xplorio';
    o['Access-Control-Max-Age'] = '600';
  }
  return o;
}

var EXTRA_HOSTS = [].concat(CFG.ALLOWED_HOSTS || [], String(process.env.XPLORIO_HOSTS || '').split(','))
  .map(function(x){ return String(x).trim(); }).filter(Boolean);

var ALLOWED = allowedCmds(PROFILE);

var server = http.createServer(function(req, res){
  var u = url.parse(req.url, true), ok = true, error = null;
  var g = check(req, u.pathname === '/cmd' || u.pathname === '/vol', EXTRA_HOSTS);
  if (!g.ok) {
    res.writeHead(403, {'Content-Type':'application/json', 'Vary':'Origin', 'Cache-Control':'no-store'});
    return res.end(JSON.stringify({ok:false, error:'not allowed (' + g.reason + ')'}));
  }
  var head = corsHeaders(g.origin);
  head['Content-Type'] = 'application/json';
  head['Cache-Control'] = 'no-store';
  if (req.method === 'OPTIONS') { res.writeHead(204, head); return res.end(); }
  if (u.pathname === '/cmd' && ALLOWED.indexOf(u.query.c) > -1) {
    if (!send(volCmd(PROFILE, u.query.c))) { ok = false; error = 'not connected'; }
    else {
      var q = queryFor(PROFILE, u.query.c);
      if (q) setTimeout(function(){ ask(q); }, 300);
    }
  } else if (u.pathname === '/vol') {
    var v = parseInt(u.query.v, 10);
    if (!isNaN(v)) {
      v = Math.max(0, Math.min(MAX_VOL, v));
      if (send(volSetCmd(PROFILE, v))) state.volume = v;
      else { ok = false; error = 'not connected'; }
    }
  } else if (u.pathname === '/profile') {
    /* for the remote control: which controls exist (without commands) */
    res.writeHead(200, head);
    return res.end(JSON.stringify({ok: true, state: state, profile: {brand: BRAND, model: PROFILE.model, maxVol: MAX_VOL,
      sources: PROFILE.sources, player: PROFILE.players[0], players: PROFILE.players, turntables: PROFILE.turntables, bypass: !!PROFILE.bypass, bass: !!PROFILE.bass, treble: !!PROFILE.treble, toneMax: PROFILE.toneMax,
      balance: !!PROFILE.balance, balanceMax: PROFILE.balanceMax, speakerA: !!PROFILE.speakerA, speakerB: !!PROFILE.speakerB,
      cmd: {bypass: PROFILE.bypass, speakerA: PROFILE.speakerA, speakerB: PROFILE.speakerB, bass: PROFILE.bass, treble: PROFILE.treble, balance: PROFILE.balance}}}));
  } else if (u.pathname !== '/state') {
    ok = false; error = 'unknown';
  }
  res.writeHead(ok ? 200 : (error === 'unknown' ? 404 : 503), head);
  var out = {ok:ok, state:state};
  if (error) out.error = error;
  res.end(JSON.stringify(out));
});

if (require.main === module) {
  server.listen(HTTP_PORT); connect();
  /* run by the tag service (Mac, XPLORIO_ROTEL_PARENT): end with it. Otherwise a bridge left behind (tag service killed,
     update) keeps the port and every new one fails with EADDRINUSE */
  var parent = parseInt(process.env.XPLORIO_ROTEL_PARENT, 10);
  if (parent > 1) setInterval(function(){
    var alive = true;
    try { process.kill(parent, 0); } catch (e) { alive = e.code === 'EPERM'; }
    if (!alive || process.ppid === 1) process.exit(0);
  }, 5000).unref();
}
module.exports = {powerQuery: powerQuery, MODELS: MODELS, MARANTZ_MODELS: MARANTZ_MODELS, denonWire: denonWire, parseDenon: parseDenon, isPlayer: isPlayer, volCmd: volCmd, volSetCmd: volSetCmd, queryFor: queryFor, server: server, check: check, hostOk: hostOk, makeProfile: makeProfile, allowedCmds: allowedCmds, queries: queries,
  parseMsg: parseMsg, state: state};
