/* Quality panel in the player view: a tap on the quality badge ("Hi-Res", "Lossless", "Lossy", "DSD" …) explains what the
   label means and, for files of the own collection, what the audio analysis on the Mac heard in this file: are all
   24 bits in use, does the music reach above CD height or stop behind a filter, does an MP3's content fit its bitrate
   (the same check as "Real quality" in the library check, tags/hiresauth.js now). Same look as the signal path panel (signalpath.js).
   qiJudge is a pure function (tests/qualityinfo.test.js). Classic script, shared global scope; load order see xplorio.html. */

var QI_CD_RATE = 44100;            /* Hz: below this a lossless file holds less than a CD */

/* "21000" -> "21", 22050 -> "22.05" (in the language's number format if langNum is there) */
function qiKhz(hz) {
  var v = Math.round(hz / 10) / 100;
  return typeof langNum === 'function' ? langNum(v) : String(v);
}

/* "Lavf60.16.100" (ffmpeg's libraries) -> "ffmpeg (Lavf60.16.100)", else as written */
function qiEncName(n) { n = String(n || ''); return /^Lav[fc]\d/.test(n) ? 'ffmpeg (' + n + ')' : n; }

/* the file's details, one per row: [{k: label key, v: text vars}] (from classifyQuality's info; streams: none) */
function qiRows(q) {
  var i = q.info, rows = [];
  if (!i || q.kind === 'stream') return rows;
  function row(k, key, v) { rows.push({k: k, t: key, v: v || {}}); }
  if (i.ch) row('qi.row.ch', i.ch === 1 ? 'qi.ch.mono' : i.ch === 2 ? 'qi.ch.stereo' : 'qi.ch.surround', {n: qChannels(i.ch)});
  if (i.rate) row('qi.row.rate', i.rate >= 1e6 ? 'qi.mhz' : 'qi.khz', {v: i.rate >= 1e6 ? qiKhz(i.rate / 1000) : qiKhz(i.rate)});
  if (q.kind === 'dsd') row('qi.row.bits', 'qi.bits', {n: 1});
  else if (i.bits) row('qi.row.bits', 'qi.bits', {n: i.bits});
  if (i.codec) row('qi.row.codec', 'qi.plain', {v: i.codec});
  if (i.kbps) row('qi.row.kbps', i.vbr ? 'qi.kbpsVbr' : 'qi.kbps', {n: i.kbps});
  if (i.orig) row('qi.row.orig', 'qi.khz', {v: qiKhz(i.orig)});
  return rows;
}

/* q: classifyQuality / remoteQuality ({kind, label, tech}); hr: the analysis of this file (tag service /signalpath, field hr):
   undefined = not a file of the own collection (or not known yet), null = not analysed, {err: 1},
   {sr, b, eb, cut, padded, upsampled, lossy} or for MP3/AAC/Ogg {lossyFile: true, sr, kbps, cut, transcoded}
   why: when hr is null, why there is none (tag service hrWhy): 'track' = not in the analysis file, 'old' = analysed before the
   quality check existed, 'err' = the check could not read the file, 'version' = another version was checked; '' = unknown
   -> {title: {label}, steps: [{s: 'ok'|'bad'|'open'|'info', k, v}], sum: key or ''}, null = nothing to explain */
function qiJudge(q, hr, why) {
  if (!q || !q.kind) return null;
  var steps = [], k = q.kind;
  function step(s, key, v) { steps.push({s: s, k: key, v: v || {}}); }
  step('info', 'qi.what.' + (['hires', 'lossless', 'lossy', 'dsd', 'mqa', 'hdcd', 'radio', 'stream'].indexOf(k) > -1 ? k : 'other'), {label: q.label});
  var rows = qiRows(q);
  /* the encoder, as written in the file (LAME tag, iTunes, libFLAC …) */
  if (hr && hr.enc && (k === 'lossy' ? hr.lossyFile : !hr.lossyFile) && rows.length) {
    rows.push({k: 'qi.row.enc', t: hr.encs ? 'qi.encSet' : 'qi.plain', v: {v: qiEncName(hr.enc), set: hr.encs || ''}});
  }
  if (rows.length) steps.push({s: 'info', k: k === 'radio' ? 'qi.radioHead' : 'qi.fileHead', v: {}, rows: rows});
  else if (q.tech && q.tech.length) step('info', k === 'radio' || k === 'stream' ? 'qi.stream' : 'qi.file', {what: q.tech.join(' · ')});

  /* HDCD: does the CD use it, and does MPD decode it here (Mac) */
  if (k === 'hdcd' && q.info && q.info.hdcd) {
    var hd = q.info.hdcd;
    step(hd.r === 2 && hd.dec ? 'ok' : 'info', hd.r !== 2 ? 'qi.hdcdNoEffect' : hd.dec ? 'qi.hdcdDecoded' : 'qi.hdcdNotDecoded');
  }
  var pcm = k === 'hires' || k === 'lossless' || k === 'mqa' || k === 'hdcd', sum = '';
  /* below CD rate (e.g. 16 or 22.05 kHz): exact, from the file's header. The music can reach at most half the rate, so
     the file is lossless but holds less than a CD; the frequency picture below has nothing to look at (it searches from 12 kHz) */
  var low = pcm && q.info && q.info.rate > 0 && q.info.rate < QI_CD_RATE;
  if (low) step('bad', 'qi.lowRate', {rate: qiKhz(q.info.rate), nyq: qiKhz(q.info.rate / 2)});
  var none = hr === null && QI_WHY[why] ? QI_WHY[why] : 'qi.none';
  /* MP3, AAC, Ogg: does the content fit the bitrate? (a 320 kbps file that stops at 16 kHz like a 128 kbps one) */
  if (k === 'lossy' && hr !== undefined) {
    if (hr === null) { step('open', none); sum = why === 'old' ? 'qi.sum.old' : 'qi.sum.none'; }
    else if (!hr.lossyFile) { step('open', 'qi.none'); sum = 'qi.sum.none'; }
    else if (hr.err) { step('open', 'qi.err'); sum = 'qi.sum.none'; }
    else {
      var lp = hr.lp ? qiKhz(hr.lp) : '';                  /* LAME's own filter: the measured end is judged against it */
      if (hr.transcoded) step('bad', lp ? 'qi.transcodedLp' : 'qi.transcoded', {cut: qiKhz(hr.cut), kbps: hr.kbps, lp: lp});
      else if (hr.cut > 0) step('ok', lp ? 'qi.cutLossyLp' : hr.kbps ? 'qi.cutLossy' : 'qi.cutLossyNoRate', {cut: qiKhz(hr.cut), kbps: hr.kbps, lp: lp});
      else step('ok', 'qi.noCutLossy');
      sum = hr.transcoded ? (lp ? 'qi.sum.badLossyLp' : 'qi.sum.badLossy') : 'qi.sum.okLossy';
    }
  }
  if (pcm && hr !== undefined) {
    if (hr === null) { step('open', none); sum = why === 'old' ? 'qi.sum.old' : 'qi.sum.none'; }
    else if (hr.lossyFile) { step('open', 'qi.none'); sum = 'qi.sum.none'; }
    else if (hr.err) { step('open', 'qi.err'); sum = 'qi.sum.none'; }
    else {
      /* bit depth: 24 bit with the lowest 8 bits zero everywhere = 16 bit content (exact) */
      if (hr.b > 16) {
        if (hr.padded) step('bad', 'qi.padded', {b: hr.b, eb: hr.eb});
        else if (hr.eb > 0) step('ok', hr.eb >= hr.b ? 'qi.bitsAll' : 'qi.bitsUsed', {b: hr.b, eb: hr.eb});
      }
      /* frequency picture: where the music stops (estimate) */
      var nyq = qiKhz(hr.sr / 2);
      if (low || (hr.sr > 0 && hr.sr < QI_CD_RATE)) { /* said above; no filter search below 12 kHz */ }
      else if (hr.upsampled) step('bad', 'qi.upsampled', {rate: qiKhz(hr.sr), cut: qiKhz(hr.cut), nyq: nyq});
      else if (hr.lossy) step('bad', 'qi.lossy', {cut: qiKhz(hr.cut)});
      else if (hr.cut > 0) step('ok', hr.sr >= 88200 ? 'qi.cutHires' : 'qi.cutCd', {cut: qiKhz(hr.cut), nyq: nyq});
      else step('ok', 'qi.noCut', {nyq: nyq});
      sum = steps.some(function(x){ return x.s === 'bad'; }) ? 'qi.sum.bad' : 'qi.sum.ok';
    }
  }
  /* the low rate is the only doubt (or there is no analysis to judge by): say what it means */
  if (low && (!sum || sum === 'qi.sum.ok' || (sum === 'qi.sum.bad' &&
      !steps.some(function(x){ return x.s === 'bad' && x.k !== 'qi.lowRate'; })))) sum = 'qi.sum.lowRate';
  return {title: {label: q.label}, steps: steps, sum: sum};
}

/* hr null: the line for each reason the tag service gives (hrWhy) */
var QI_WHY = {track: 'qi.notIn', old: 'qi.old', err: 'qi.err', version: 'qi.otherVersion'};

/* ---------- page ---------- */
var qiSheet = null;
/* the analysis of the playing file from the signal path facts (signalpath.js fetches them for local tracks) */
function qiHr(st) {
  if (typeof spState === 'undefined' || !st) return undefined;
  var f = spState.facts;
  if (!f || spState.uri !== st.uri || spNorm(st.uri) !== f.file) return undefined;
  return f.hr === undefined ? undefined : f.hr;      /* older tag service without the field: say nothing about the analysis */
}
/* why the playing file has no analysis result (same facts; '' = older tag service) */
function qiWhy(st) {
  if (typeof spState === 'undefined' || !st || !spState.facts || spState.uri !== st.uri) return '';
  return spState.facts.hrWhy || '';
}
function qiCurrent() {
  var st = typeof qualityState !== 'undefined' ? qualityState : null;
  if (!st) return null;
  var rq = typeof remoteQuality === 'function' ? remoteQuality() : null;
  var q = rq || classifyQuality(st, window.APP_CONFIG);
  return qiJudge(q, rq ? undefined : qiHr(st), rq ? '' : qiWhy(st));
}
function qiSheetFill(j) {
  var list = qiSheet.querySelector('.spSteps'), sum = qiSheet.querySelector('.spSum');
  while (list.firstChild) list.removeChild(list.firstChild);
  qiSheet.querySelector('.spHead').textContent = j ? T('qi.title', j.title) : T('qi.titlePlain');
  if (!j) { sum.textContent = T('qi.nothing'); sum.style.display = ''; return; }
  j.steps.forEach(function(x){
    var li = document.createElement('li'); li.className = 'spStep ' + x.s;
    var m = document.createElement('span'); m.className = 'spMark'; m.textContent = SP_MARK[x.s];
    var t = document.createElement('span'); t.className = 'spText'; t.textContent = T(x.k, x.v);
    if (x.rows) {                                        /* "Laut Datei": one value per row */
      var tb = document.createElement('div'); tb.className = 'qiRows';
      x.rows.forEach(function(r){
        var a = document.createElement('span'); a.className = 'qiKey'; a.textContent = T(r.k);
        var b = document.createElement('span'); b.className = 'qiVal'; b.textContent = T(r.t, r.v);
        tb.appendChild(a); tb.appendChild(b);
      });
      t.appendChild(tb);
    }
    li.appendChild(m); li.appendChild(t); list.appendChild(li);
  });
  sum.textContent = j.sum ? T(j.sum) : '';
  sum.style.display = j.sum ? '' : 'none';
}
function qiSheetShow() {
  if (!qiSheet) {
    qiSheet = document.createElement('div'); qiSheet.id = 'qiSheet';
    qiSheet.innerHTML = '<div class="spHead"></div><ul class="spSteps"></ul><div class="spSum"></div><div class="spBtns"><button class="amSheetBtn ok"></button></div>';
    qiSheet.querySelector('button').addEventListener('click', function(ev){ ev.stopPropagation(); qiSheet.classList.remove('on'); });
    qiSheet.addEventListener('click', function(ev){ ev.stopPropagation(); });
    document.body.appendChild(qiSheet);
  }
  if (typeof spSheet !== 'undefined' && spSheet) spSheet.classList.remove('on');     /* one panel at a time */
  qiSheet.querySelector('button').textContent = T('amexport.close');
  qiSheetFill(qiCurrent());
  qiSheet.classList.add('on');
}
/* from spPaint (new facts) and paintQuality: keep an open panel up to date */
function qiRefresh() {
  if (!qiSheet || !qiSheet.classList.contains('on')) return;
  var el = document.getElementById('mBadge');
  if (el && !el.textContent) { qiSheet.classList.remove('on'); return; }   /* record, amplifier input: no badge, no panel */
  qiSheetFill(qiCurrent());
}
(function(){
  if (typeof document === 'undefined') return;
  var el = document.getElementById('mBadge');
  if (el) el.addEventListener('click', function(ev){ if (!el.textContent) return; ev.stopPropagation(); qiSheetShow(); });
  document.addEventListener('click', function(ev){ if (qiSheet && qiSheet.classList.contains('on') && !ev.target.closest('#qiSheet, #mBadge')) qiSheet.classList.remove('on'); });
})();
