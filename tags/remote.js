/* Playback on this device (headphones button, web/js/remote.js; ?player=remote|both|lokal): MPD's stream output ("httpd" in
   /etc/mpd.conf, from the "MPD HTTP & Icecast output" plugin or added by hand; Xplorio never changes the file) goes to the
   browser through the tag service; the ALSA output (amplifier) is switched off for "remote". On the Mac (Xplorio4Mac) the
   sound outputs are "osx" ones, of which only the chosen one plays: "remote" switches off the ones playing, "lokal"
   switches those back on (their names: lastOn), else the first one (the system output). Pure helpers here, the service is in tag-service.js. Node 8, ES5 only. */
var net = require('net');

/* bitrate in kbit/s: lame and vorbis take kbit/s, opus bit/s ("auto"/"max": unknown) */
function kbps(encoder, v) { var n = parseInt(v, 10) || 0; return encoder === 'opus' && n >= 1000 ? Math.round(n / 1000) : n; }

/* audio_output blocks of mpd.conf -> [{type, name, port, enabled, encoder, bitrate, path, format}] */
function confOutputs(text) {
  var out = [], re = /audio_output\s*\{([^}]*)\}/g, m;
  text = String(text || '').split(/\r?\n/).map(function(l){                 /* comments out, "#" inside quotes stays */
    return l.replace(/^((?:[^"#]|"[^"]*")*)#.*$/, '$1');
  }).join('\n');
  while ((m = re.exec(text))) {
    var o = {};
    m[1].split(/\r?\n/).forEach(function(l){
      var k = /^\s*([a-z_]+)\s+"([^"]*)"/i.exec(l);
      if (k) o[k[1].toLowerCase()] = k[2];
    });
    out.push({type: o.type || '', name: o.name || '', port: parseInt(o.port, 10) || 8000, enabled: o.enabled !== 'no', encoder: o.encoder || 'lame',
              bitrate: kbps(o.encoder, o.bitrate), path: o.path || '', format: o.format || ''});   /* path, format: fifo output (vumeter.js) */
  }
  return out;
}

/* lines of MPD's "outputs" -> [{id, name, enabled, plugin}] */
function parseOutputs(lines) {
  var out = [], cur = null;
  lines.forEach(function(l){
    var i = l.indexOf(': ');
    if (i < 0) return;
    var k = l.slice(0, i), v = l.slice(i + 2);
    if (k === 'outputid') { cur = {id: +v, name: '', enabled: false, plugin: ''}; out.push(cur); }
    else if (cur && k === 'outputname') cur.name = v;
    else if (cur && k === 'outputenabled') cur.enabled = v === '1';
    else if (cur && k === 'plugin') cur.plugin = v;
  });
  return out;
}

/* outputs and mpd.conf -> {stream: {id, port, enabled, name, encoder}, alsa: [{id, enabled}], osx: [{id, enabled, name}]}
   or null without a stream output.
   The stream output comes from mpd.conf: from the "MPD HTTP & Icecast output" plugin (mpdoutput, Volumio 4), added by
   hand or by the Mac setup (make-app.sh), which writes its HTTP stream there through Volumio and adds a local-only feed
   for Icecast that is not meant for listeners */
var PLUGIN_FEED = 'mpdoutput-icecast-feed';
function find(outs, conf) {
  var types = {};
  conf.forEach(function(c){ types[c.name] = c; });
  var stream = null, alsa = [], osx = [];
  outs.forEach(function(o){
    var type = o.plugin || (types[o.name] && types[o.name].type) || '';
    if (o.name === PLUGIN_FEED) return;                  /* the feed of the "MPD HTTP & Icecast output" plugin for its Icecast relay */
    if (type === 'httpd' && /vu/i.test(o.name)) return;  /* Windows: the VU meter's feed (tags/vumeter.js), not for listening */
    var c = types[o.name] || {};
    if (type === 'httpd' && !stream) stream = {id: o.id, port: c.port || 8000, enabled: o.enabled, name: o.name, encoder: c.encoder || 'lame', bitrate: c.bitrate || 0};
    if (type === 'alsa') alsa.push({id: o.id, enabled: o.enabled});
    if (type === 'osx' || type === 'wasapi') osx.push({id: o.id, enabled: o.enabled, name: o.name});   /* Mac, Windows */
  });
  return stream ? {stream: stream, alsa: alsa, osx: osx} : null;
}

/* current mode from the outputs: 'lokal' | 'remote' | 'both' */
function modeOf(f) {
  var a = f.alsa.some(function(x){ return x.enabled; }) || (f.osx || []).some(function(x){ return x.enabled; });
  return !f.stream.enabled ? 'lokal' : a ? 'both' : 'remote';
}

/* nobody has listened for a while: back to "lokal"? For "remote" always (the system must not stay silent); for "both" only
   if nobody chose it here (chosen: last mode set through Xplorio): after MPD restarts (Volumio does that when settings
   are saved) every output is on again, and the stream would keep running along unasked */
function idleReset(mode, chosen) {
  return mode === 'remote' || (mode === 'both' && chosen !== 'both');
}

/* MPD commands for a mode (alsa outputs on/off, on the Mac the osx output; stream on/off). lastOn: names of the osx
   outputs that played before "remote" */
function commands(f, mode, lastOn) {
  var cmds = [], osx = f.osx || [];
  var alsaOn = mode !== 'remote', streamOn = mode !== 'lokal';
  if (!alsaOn && !f.alsa.length && !osx.length) return null;      /* nothing to switch off: keep it as it is */
  f.alsa.forEach(function(x){ cmds.push((alsaOn ? 'enableoutput ' : 'disableoutput ') + x.id); });
  if (!f.alsa.length && osx.length) {                              /* Mac: only the chosen output plays */
    if (!alsaOn) osx.forEach(function(x){ if (x.enabled) cmds.push('disableoutput ' + x.id); });
    else if (!osx.some(function(x){ return x.enabled; })) {
      var back = osx.filter(function(x){ return (lastOn || []).indexOf(x.name) >= 0; });
      (back.length ? back : osx.slice(0, 1)).forEach(function(x){ cmds.push('enableoutput ' + x.id); });
    }
  }
  cmds.push((streamOn ? 'enableoutput ' : 'disableoutput ') + f.stream.id);
  return cmds;
}

/* MPD: command (several: command list) -> lines */
function mpd(host, port, cmds, cb) {
  var sock = net.createConnection({host: host, port: port}), buf = '', greeted = false, lines = [], done = false;
  function finish(err) {
    if (done) return;
    done = true; clearTimeout(t);
    try { sock.end('close\n'); } catch (e) { /* closed */ }
    cb(err, lines);
  }
  var t = setTimeout(function(){ finish(new Error('MPD not responding')); sock.destroy(); }, 8000);
  sock.setEncoding('utf8');
  sock.on('data', function(d){
    buf += d;
    var n;
    while ((n = buf.indexOf('\n')) >= 0) {
      var l = buf.slice(0, n); buf = buf.slice(n + 1);
      if (!greeted) {
        greeted = true;
        if (l.indexOf('OK MPD') !== 0) return finish(new Error('not MPD'));
        sock.write(cmds.length > 1 ? 'command_list_begin\n' + cmds.join('\n') + '\ncommand_list_end\n' : cmds[0] + '\n');
        continue;
      }
      if (l === 'OK') return finish(null);
      if (l.indexOf('ACK') === 0) return finish(new Error(l));
      lines.push(l);
    }
  });
  sock.on('error', finish);
  sock.on('close', function(){ finish(new Error('MPD connection closed')); });
}

/* Range header of the browser -> {status, headers, limit} for a live stream: Safari first asks for "bytes=0-1" and only
   plays when ranges are answered; a live stream gets a very long length */
var BIG = 2147483647;
var TYPES = {lame: 'audio/mpeg', shine: 'audio/mpeg', vorbis: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wave: 'audio/wav'};
function rangeAnswer(range, encoder) {
  var head = {'Content-Type': TYPES[encoder] || 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache, no-store'};
  var m = /bytes=(\d+)-(\d*)/.exec(range || '');
  if (!m) return {status: 200, headers: head, limit: 0};
  var start = +m[1], end = m[2] ? Math.min(+m[2], BIG - 1) : BIG - 1;
  if (end < start) end = start;
  head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + BIG;
  head['Content-Length'] = String(end - start + 1);
  return {status: 206, headers: head, limit: end - start + 1};
}

/* Cushion for the live stream: hold back the first ms of music (counted from the first data, so a paused player does
   not count), then pass everything on at once. The browser then starts with a few seconds in its buffer, which
   absorbs MPD's own timing when no sound card sets it ("only this device"). push(chunk, now) -> chunks to send now */
function cushion(ms) {
  var held = [], start = 0, open = !(ms > 0);
  return {push: function(c, now){
    if (open) return [c];
    if (!start) start = now;
    held.push(c);
    if (now - start < ms) return [];
    open = true;
    var out = held; held = [];
    return out;
  }};
}

module.exports = {confOutputs: confOutputs, parseOutputs: parseOutputs, find: find, modeOf: modeOf, idleReset: idleReset, commands: commands, mpd: mpd, rangeAnswer: rangeAnswer, cushion: cushion};
