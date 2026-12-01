/* Signal path (player view, badge "Bit-perfect"): the facts about what happens to the music between the file and the
   sound output, from MPD (status, outputs, replay_gain_status) and mpd.conf (resampling, mixer, DoP, exclusive).
   Only facts here; web/js/signalpath.js judges them and words them in the chosen language.
   What the DAC or the amplifier does afterwards is beyond Xplorio's sight. Node 8, ES5 only, no packages. */

/* output plugins that make sound on this machine (the rest: stream, fifo for the VU meter, recorder, ...) */
var SOUND = /^(alsa|osx|pulse|pipewire|jack|oss|ao|sndio|wasapi|winmm|openal|sles|haiku)$/;

/* comments out ("#" inside quotes stays) */
function uncomment(text) {
  return String(text || '').split(/\r?\n/).map(function(l){ return l.replace(/^((?:[^"#]|"[^"]*")*)#.*$/, '$1'); }).join('\n');
}
function pairs(body) {
  var o = {};
  body.split(/\r?\n/).forEach(function(l){
    var k = /^\s*([a-z_]+)\s+"([^"]*)"/i.exec(l);
    if (k) o[k[1].toLowerCase()] = k[2];
  });
  return o;
}

/* mpd.conf -> {global: {audio_output_format, samplerate_converter, replaygain_missing_preamp, ...},
                outputs: [{type, name, device, mixer, format, dop, hog, integer, exclusive, allowed}]} */
function parseConf(text) {
  var t = uncomment(text), outputs = [], m, re = /audio_output\s*\{([^}]*)\}/g;
  while ((m = re.exec(t))) {
    var o = pairs(m[1]);
    outputs.push({type: o.type || '', name: o.name || '', device: o.device || '', mixer: o.mixer_type || '', format: o.format || '',
                  dop: o.dop === 'yes', hog: o.hog_device === 'yes', integer: o.integer_mode === 'yes', exclusive: o.exclusive === 'yes', allowed: o.allowed_formats || ''});
  }
  var top = t.replace(/[a-z_]+\s*\{[^}]*\}/gi, '');          /* blocks out: what is left are the global settings */
  return {global: pairs(top), outputs: outputs};
}

/* lines of MPD's "outputs" -> [{name, enabled, plugin}] */
function parseOutputs(lines) {
  var out = [], cur = null;
  (lines || []).forEach(function(l){
    var i = l.indexOf(': ');
    if (i < 0) return;
    var k = l.slice(0, i), v = l.slice(i + 2);
    if (k === 'outputid') { cur = {name: '', enabled: false, plugin: ''}; out.push(cur); }
    else if (cur && k === 'outputname') cur.name = v;
    else if (cur && k === 'outputenabled') cur.enabled = v === '1';
    else if (cur && k === 'plugin') cur.plugin = v;
  });
  return out;
}

function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

/* everything together -> the facts for the browser.
   st: MPD status, song: currentsong, outs: parseOutputs, conf: parseConf (null = not readable), rgMode, gain: {mode, db} | null,
   normalization: true/false/null */
function facts(st, song, outs, conf, rgMode, gain, normalization) {
  st = st || {}; conf = conf || {global: {}, outputs: [], unread: true};
  var g = conf.global || {};
  var sound = [];
  (outs || []).forEach(function(o){
    if (!o.enabled) return;
    var c = null;
    (conf.outputs || []).some(function(x){ if (x.name === o.name) { c = x; return true; } return false; });
    var type = o.plugin || (c && c.type) || '';
    if (!SOUND.test(type)) return;
    sound.push({name: o.name, type: type, device: c ? c.device : null, mixer: c ? (c.mixer || g.mixer_type || 'hardware') : null,
                format: c ? c.format : '', dop: !!(c && c.dop), hog: !!(c && c.hog), integer: !!(c && c.integer), exclusive: !!(c && c.exclusive), allowed: c ? c.allowed : ''});
  });
  return {
    state: st.state || 'stop',
    file: song && song.file || '',
    audio: st.audio || '',
    volume: st.volume === undefined ? null : parseInt(st.volume, 10),
    crossfade: parseInt(st.xfade, 10) || 0,
    rgMode: rgMode || 'off',
    gain: gain || null,
    missingPreamp: num(g.replaygain_missing_preamp),
    preamp: num(g.replaygain_preamp),
    normalization: normalization === null || normalization === undefined ? (g.volume_normalization ? /^yes$/i.test(g.volume_normalization) : null) : !!normalization,
    outputFormat: g.audio_output_format || '',
    confRead: !conf.unread,
    outputs: sound
  };
}

/* opts: fields(cmd, cb(err, fields)) one MPD command, lines(cmds, cb(err, lines)), confText() -> string | null,
   normalization() -> bool | null, gain(cb({ok, mode, gain})) for the playing file (null: none, e.g. a stream) */
function collect(opts, cb) {
  opts.fields('status', function(err, st){
    if (err) return cb({ok: false, error: 'mpd'});
    opts.fields('currentsong', function(e2, song){
      opts.lines(['outputs'], function(e3, lines){
        if (e3) return cb({ok: false, error: 'mpd'});
        var text = opts.confText(), conf = text === null ? null : parseConf(text);
        function done(rgMode, gain) {
          cb({ok: true, path: facts(st, e2 ? {} : song, parseOutputs(lines), conf, rgMode, gain, opts.normalization())});
        }
        if (!opts.gain) {
          return opts.fields('replay_gain_status', function(e4, rg){ done(!e4 && rg.replay_gain_mode || 'off', null); });
        }
        opts.gain(function(o){ done(o && o.mode || 'off', o && o.gain || null); });
      });
    });
  });
}

module.exports = {parseConf: parseConf, parseOutputs: parseOutputs, facts: facts, collect: collect, SOUND: SOUND};
