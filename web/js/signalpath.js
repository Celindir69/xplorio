/* Signal path in the player view: a small badge next to the quality badge ("Bit-perfect", "Verändert" or "Signalweg"),
   a tap shows every step from the file to the sound output. Facts from the tag service (GET /signalpath, tags/signalpath.js),
   judged here: spJudge is a pure function (tests/signalpath.test.js).
   "Bit-perfect" means: Xplorio sees no step that changes the samples. What the DAC or the amplifier does afterwards,
   Xplorio cannot see; the panel says so.
   Classic script, shared global scope; load order see xplorio.html. */

var SP_LOSSY = /\.(mp3|mp2|m4a|mp4|m4b|aac|ogg|oga|opus|wma)$/i;
/* lossy file? m4a/mp4 hold AAC or ALAC: MPD reports AAC as float ("f"), ALAC with whole bits (16, 24, 32) */
function spLossy(file, bits) { return SP_LOSSY.test(file || '') && !(/\.(m4a|mp4|m4b)$/i.test(file || '') && bits && bits !== 'f'); }

/* "96000:24:2" -> {rate: 96000, bits: '24', ch: 2}, "dsd64:2" -> {dsd: 64, ch: 2}, "48000:f:2" -> bits 'f' */
function spAudio(a) {
  var p = String(a || '').split(':'), d = /^dsd(\d+)$/i.exec(p[0] || '');
  if (d) return {dsd: +d[1], ch: +p[1] || 0};
  if (!/^\d+$/.test(p[0] || '')) return null;
  return {rate: +p[0], bits: p[1] || '', ch: +p[2] || 0};
}
function spRate(hz) { return (Math.round(hz / 100) / 10) + ' kHz'; }
function spBits(b) { return b === 'f' ? '32 bit float' : b + ' bit'; }
function spCh(n) { return typeof qChannels === 'function' ? qChannels(n) : n + 'ch'; }

/* Linux, Volumio: the open stream of the sound card this output plays on (f.hw from /proc/asound). Device "hw:1,0",
   "hw:CARD=x,DEV=0", "plughw:…": that card; anything else ("volumio", "default", PulseAudio): the only open stream,
   if there is exactly one. null: unknown */
function spHwFor(o, hw) {
  if (!hw || !hw.length) return null;
  var d = String(o.device || ''), m = /CARD=([^,]+)(?:,DEV=(\d+))?/.exec(d) || /^(?:plug)?hw:([^,]+)(?:,(\d+))?/.exec(d);
  if (m) {
    var byIdx = /^\d+$/.test(m[1]);
    return hw.filter(function(h){ return (byIdx ? h.card === +m[1] : h.id === m[1]) && (m[2] === undefined || h.dev === +m[2]); })[0] || null;
  }
  return hw.length === 1 ? hw[0] : null;
}
/* ALSA sample format -> bits as MPD writes them ('16', '24', '32', 'f'), 'dsd' for native DSD, '' unknown */
function spHwBits(fmt) {
  var m = /^S(\d+)/.exec(fmt || '');
  if (m) return m[1];
  if (/^FLOAT/.test(fmt || '')) return 'f';
  if (/^DSD/.test(fmt || '')) return 'dsd';
  return '';
}

/* facts -> {verdict: 'bitperfect' | 'altered' | 'open', steps: [{s: 'ok'|'bad'|'open'|'info', k: key, v: vars}]}, null = nothing to judge */
function spJudge(f) {
  if (!f || f.state === 'stop' || !f.outputs || !f.outputs.length) return null;
  var a = spAudio(f.audio), steps = [];
  if (!a) return null;
  var dsd = !!a.dsd, ext = (/\.([a-z0-9]+)$/i.exec(f.file || '') || [])[1] || '';
  function step(s, k, v) { steps.push({s: s, k: k, v: v || {}}); }

  /* 1. the file and what the decoder makes of it */
  var what = [ext.toUpperCase()].concat(dsd ? ['DSD' + a.dsd] : [spRate(a.rate), a.bits && a.bits !== 'f' && !spLossy(f.file, a.bits) ? spBits(a.bits) : ''])
    .concat([a.ch && a.ch !== 2 ? spCh(a.ch) : '']).filter(Boolean).join(' · ');
  step('info', !dsd && spLossy(f.file, a.bits) ? 'sp.sourceLossy' : 'sp.source', {what: what});

  /* 2. ReplayGain and normalization change the level, so every sample */
  if (f.rgMode && f.rgMode !== 'off') {
    if (f.gain && Math.abs(f.gain.db + (f.preamp || 0)) >= 0.01) step(dsd ? 'open' : 'bad', 'sp.rg', {db: qGainTextSafe(f.gain.db + (f.preamp || 0))});
    else if (!f.gain && f.missingPreamp) step(dsd ? 'open' : 'bad', 'sp.rgMissing', {db: qGainTextSafe(f.missingPreamp)});
    else step('ok', 'sp.rgNone');
  } else step('ok', 'sp.rgOff');
  if (f.normalization) step('bad', 'sp.norm');

  /* MPD could not open the device, e.g. PipeWire holds the card ("Device or resource busy") */
  if (f.error && /busy/i.test(f.error)) step('bad', 'sp.devBusy', {msg: f.error});

  /* 3. per sound output: format, DSD, volume, device */
  f.outputs.forEach(function(o){
    /* Linux, Volumio: rate and format at the card itself (sees through ALSA plugins and sound servers) */
    var hwE = spHwFor(o, f.hw), hwFine = false;
    if (hwE) {
      var hb = spHwBits(hwE.format), card = hwE.id || String(hwE.card);
      if (dsd) { if (hb === 'dsd') step('ok', 'sp.hwDsd', {card: card}); }
      else if (hwE.rate !== a.rate) step('bad', 'sp.hwResample', {from: spRate(a.rate), to: spRate(hwE.rate), card: card});
      else if (hb && hb !== 'f' && a.bits && a.bits !== 'f' && +hb < +a.bits) step('bad', 'sp.hwTruncate', {from: spBits(a.bits), to: spBits(hb), card: card});
      else { hwFine = true; step('ok', 'sp.hwOk', {card: card, fmt: spRate(hwE.rate) + (hb && hb !== 'dsd' ? ' · ' + spBits(hb) : '')}); }
    }
    var fmt = String(o.format || f.outputFormat || '').split(':');
    if (dsd) {
      if (o.dop) step('ok', 'sp.dop', {name: o.name});
      else step('bad', 'sp.dsdPcm', {name: o.name});
    } else if (fmt[0]) {
      var r = fmt[0], b = fmt[1] || '*', c = fmt[2] || '*';
      if (r !== '*' && +r !== a.rate) step('bad', 'sp.resample', {from: spRate(a.rate), to: spRate(+r)});
      if (b !== '*' && b !== a.bits) {
        if (b === 'f' || a.bits === 'f') step('open', 'sp.float', {to: spBits(b)});
        else if (+b < +a.bits) step('bad', 'sp.truncate', {from: spBits(a.bits), to: spBits(b)});
        else step('ok', 'sp.pad', {from: spBits(a.bits), to: spBits(b)});
      }
      if ((r === '*' || +r === a.rate) && (b === '*' || b === a.bits)) step('ok', 'sp.noResample');
      if (c !== '*' && a.ch && +c !== a.ch) step('bad', 'sp.channels', {from: spCh(a.ch), to: spCh(+c)});   /* e.g. 5.1 mixed down to 2.0 */
    } else if (o.allowed) step('open', 'sp.allowed', {name: o.name});
    else if (o.device !== null || f.confRead) step('ok', 'sp.noResample');

    if (o.mixer === 'software') {
      if (f.volume !== null && f.volume >= 0 && f.volume < 100) step(dsd ? 'open' : 'bad', 'sp.softVol', {v: f.volume});
      else step('ok', 'sp.softVolFull');
    } else if (o.mixer === 'hardware') step('ok', 'sp.hwVol');
    else if (o.mixer === 'none' || o.mixer === 'null') step('ok', 'sp.fixedVol');
    else step('open', 'sp.volUnknown');

    if (o.type === 'osx') {
      if (!o.device) step('open', 'sp.macSystem', {name: o.name});
      else if (o.hog) step('ok', 'sp.macHog', {name: o.name});
      else step('open', 'sp.macShared', {name: o.name});
    } else if (o.type === 'wasapi') {                    /* Windows: exclusive bypasses the mixer, shared goes through it */
      if (o.exclusive) step('ok', 'sp.winExcl', {name: o.name});
      else step('open', 'sp.winShared', {name: o.name});
    } else if (o.type === 'alsa') {
      if (/^hw:/.test(o.device || '')) step('ok', 'sp.alsaHw', {name: o.name, dev: o.device});
      else if (hwFine) step('ok', 'sp.alsaVia', {name: o.name, dev: o.device || 'default'});   /* e.g. Volumio's "volumio": the card gets the file's format */
      else step('open', 'sp.alsaPlug', {name: o.name, dev: o.device || '?'});
    } else step('open', 'sp.mixed', {name: o.name});
  });

  if (f.crossfade > 0) step('info', 'sp.xfade', {s: f.crossfade});
  /* hi-res: MPD's buffer (standard 4 MiB, 24 bit kept as 32) holds less than 4 s of music ahead, e.g. 2.7 s at
     192 kHz; a hint to make it larger, not a fault */
  if (!dsd && a.rate && f.confRead) {
    var sec = (f.bufferKib || 4096) * 1024 / (a.rate * (a.ch || 2) * 4);
    if (sec < 4) step('info', 'sp.buffer', {s: (Math.round(sec * 10) / 10).toFixed(1)});
  }

  var verdict = steps.some(function(x){ return x.s === 'bad'; }) ? 'altered' : steps.some(function(x){ return x.s === 'open'; }) ? 'open' : 'bitperfect';
  return {verdict: verdict, steps: steps};
}
/* "+3.2 dB" / "−6.1 dB" (qGainText from quality.js if loaded) */
function qGainTextSafe(db) {
  if (typeof qGainText === 'function') return qGainText(db);
  return (db > 0 ? '+' : db < 0 ? '−' : '') + Math.abs(Math.round(db * 10) / 10).toFixed(1) + ' dB';
}

/* ---------- page ---------- */
var spState = {key: '', at: 0, facts: null, uri: null, busy: false};
var SP_EVERY = 30000;            /* asked again while playing: output, mixer or Playback page may change */

function spNorm(uri) { return String(uri || '').replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, ''); }

/* from paintQuality: fetch the facts when the track or the volume changes, else every 30 s */
function spAttach(st) {
  var el = typeof document !== 'undefined' && document.getElementById('mPath');
  if (!el) return;
  var local = typeof TAGS !== 'undefined' && typeof isLocalTrack === 'function' && isLocalTrack(st);
  if (!local) { spPaint(null); return; }
  var key = st.uri + '|' + st.volume + '|' + st.status;
  if (!spState.busy && (key !== spState.key || Date.now() - spState.at > SP_EVERY)) {
    spState.key = key; spState.at = Date.now(); spState.busy = true;
    var uri = st.uri;
    withTimeout(fetch(TAGS + '/signalpath?uri=' + encodeURIComponent(uri)), 8000).then(function(r){ return r.json(); })
      .then(function(j){
        spState.busy = false;
        spState.facts = j && j.ok ? j.path : null; spState.uri = uri;
        if (qualityState) spPaint(qualityState);
      }).catch(function(){ spState.busy = false; spState.facts = null; });
  }
  spPaint(st);
}
function spCurrent(st) {
  var f = spState.facts;
  if (!st || !f || spState.uri !== st.uri || spNorm(st.uri) !== f.file) return null;
  return spJudge(f);
}
function spPaint(st) {
  var el = document.getElementById('mPath');
  if (!el) return;
  var j = st ? spCurrent(st) : null;
  el.className = 'pBadge' + (j ? ' ' + j.verdict : '');
  el.textContent = j ? T('sp.badge.' + j.verdict) : '';
  if (el.parentNode && el.parentNode.classList) el.parentNode.classList.toggle('twoLines', !!j);
  if (spSheet && spSheet.classList.contains('on')) spSheetFill(j);
  if (typeof qiRefresh === 'function') qiRefresh();         /* quality panel: the analysis comes with these facts */
}
/* stop the badge when the player shows something else (record, amplifier input, listening on this device) */
function spHide() { spPaint(null); }

var spSheet = null;
var SP_MARK = {ok: '✓', bad: '✕', open: '?', info: '·'};
function spSheetFill(j) {
  var list = spSheet.querySelector('.spSteps'), sum = spSheet.querySelector('.spSum');
  while (list.firstChild) list.removeChild(list.firstChild);
  if (!j) { sum.textContent = T('sp.none'); return; }
  j.steps.forEach(function(x){
    var li = document.createElement('li'); li.className = 'spStep ' + x.s;
    var m = document.createElement('span'); m.className = 'spMark'; m.textContent = SP_MARK[x.s];
    var t = document.createElement('span'); t.className = 'spText'; t.textContent = T(x.k, x.v);
    li.appendChild(m); li.appendChild(t); list.appendChild(li);
  });
  sum.textContent = T('sp.sum.' + j.verdict);
}
function spSheetShow() {
  if (!spSheet) {
    spSheet = document.createElement('div'); spSheet.id = 'spSheet';
    spSheet.innerHTML = '<div class="spHead"></div><ul class="spSteps"></ul><div class="spSum"></div><div class="spBtns"><button class="amSheetBtn ok"></button></div>';
    spSheet.querySelector('button').addEventListener('click', function(ev){ ev.stopPropagation(); spSheet.classList.remove('on'); });
    spSheet.addEventListener('click', function(ev){ ev.stopPropagation(); });
    document.body.appendChild(spSheet);
  }
  if (typeof qiSheet !== 'undefined' && qiSheet) qiSheet.classList.remove('on');     /* one panel at a time */
  spSheet.querySelector('.spHead').textContent = T('sp.title');
  spSheet.querySelector('button').textContent = T('amexport.close');
  spSheetFill(qualityState ? spCurrent(qualityState) : null);
  spSheet.classList.add('on');
}
(function(){
  if (typeof document === 'undefined') return;
  var el = document.getElementById('mPath');
  if (el) el.addEventListener('click', function(ev){ ev.stopPropagation(); spSheetShow(); });
  document.addEventListener('click', function(ev){ if (spSheet && spSheet.classList.contains('on') && !ev.target.closest('#spSheet, #mPath')) spSheet.classList.remove('on'); });
})();
