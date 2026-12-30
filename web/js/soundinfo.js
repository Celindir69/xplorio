/* What Xplorio knows about the sound of one track: the values the Mood Mix uses, the audio analysis (Essentia, tags/essentia.js)
   and the Last.fm tags. One view for the "Klang" tab in the player info (info.js) and the i in the tag editor (tagedit.js).
   Data: GET /moodtags?artist=&title=&album= {track, artist, audio, sound, result}. ES5. */

var SOUND_LANG3 = {de: 'deu', en: 'eng', fr: 'fra', it: 'ita', es: 'spa', nl: 'nld', pt: 'por', sv: 'swe'};

function soundLoad(ar, ti, al) {
  return tagGetJson('/moodtags?artist=' + encodeURIComponent(ar || '') + '&title=' + encodeURIComponent(ti || '') +
                    '&album=' + encodeURIComponent(al || ''));
}

function soundPct(x) { return typeof x === 'number' ? Math.round(x * 100) + '\u00a0%' : ''; }
function soundMood(m) { return typeof mixName === 'function' ? mixName(m) : m; }
function soundFx(f) { return typeof mixFxName === 'function' ? mixFxName(f) : f; }
function soundDs(d) { return typeof mixDsName === 'function' ? mixDsName(d) : d; }
function soundLang(l) { var c = SOUND_LANG3[l]; return c ? T('tag.lang.' + c) : String(l || '').toUpperCase(); }
/* Last.fm tags: [[name, weight]] or [name] -> "rock, 80s, …" */
function soundTags(g, n) {
  return (Array.isArray(g) ? g : []).slice(0, n || 10).map(function(x){ return Array.isArray(x) ? x[0] : x; })
    .filter(function(x){ return x; }).join(', ');
}
/* [[class, probability]] strongest first -> "Klavier 62 %, Gitarre 31 %" */
function soundPairs(a, name, n) {
  return (Array.isArray(a) ? a.slice() : []).sort(function(x, y){ return y[1] - x[1]; }).slice(0, n || 5)
    .map(function(x){ return name(x[0]) + '\u00a0' + soundPct(x[1]); }).join(', ');
}

/* {heading, rows: [[label, value]]} -> section element; empty values are left out */
function soundSection(head, rows) {
  rows = rows.filter(function(r){ return r[1] !== '' && r[1] !== null && r[1] !== undefined; });
  if (!rows.length) return null;
  var sec = document.createElement('div'); sec.className = 'snSec';
  var h = document.createElement('div'); h.className = 'infoSection'; h.textContent = head;
  var tb = document.createElement('div'); tb.className = 'qiRows snRows';
  rows.forEach(function(r){
    var a = document.createElement('span'); a.className = 'qiKey'; a.textContent = r[0];
    var b = document.createElement('span'); b.className = 'qiVal'; b.textContent = String(r[1]);
    tb.appendChild(a); tb.appendChild(b);
  });
  sec.appendChild(h); sec.appendChild(tb);
  return sec;
}

/* the answer of soundLoad -> element */
function soundView(d) {
  var box = document.createElement('div'); box.className = 'snView';
  var r = d && d.result, s = d && d.sound, au = d && d.audio;
  function add(el) { if (el) box.appendChild(el); }
  if (r) {
    var src = r.src === 'artist' ? T('sound.src.artist') : r.audio ? T('sound.src.audio') : T('sound.src.tags');
    add(soundSection(T('sound.mix'), [
      [T('sound.moods'), (r.mood || []).map(soundMood).join(', ')],
      [T('sound.energy'), typeof r.energy === 'number' ? T('sound.energyOf', {n: r.energy}) : ''],
      [T('sound.styles'), (r.style || []).join(', ')],
      [T('sound.ds'), (r.ds || []).map(soundDs).join(', ')],
      [T('sound.fx'), (r.fx || []).map(soundFx).join(', ')],
      [T('sound.lang'), r.lang ? soundLang(r.lang) : ''],
      [T('sound.src'), src]
    ]));
  }
  if (au) {
    var m = au.mood || {};
    add(soundSection(T('sound.audio'), [
      [T('sound.bpm'), typeof au.bpm === 'number' ? Math.round(au.bpm) + ' BPM' : ''],
      [T('sound.key'), s && s.key ? s.key : ''],
      [T('sound.dance'), soundPct(au.dance)],
      [T('sound.voice'), soundPct(au.voice)],
      [T('sound.female'), au.xv && typeof au.voice === 'number' && au.voice >= 0.5 ? soundPct(au.fem) : ''],
      [T('sound.acoustic'), au.xv ? soundPct(au.acou) : ''],
      [T('sound.electronic'), au.xv ? soundPct(au.elec) : ''],
      [T('sound.probs'), ['happy', 'party', 'relaxed', 'sad', 'aggressive'].filter(function(k){ return typeof m[k] === 'number'; })
        .map(function(k){ return T('sound.p.' + k) + ' ' + soundPct(m[k]); }).join(', ')],
      [T('sound.inst'), au.xv ? soundPairs((au.inst || []).filter(function(x){ return x[0] !== 'voice'; }), function(c){ return soundFx('i:' + c); }) : ''],
      [T('sound.theme'), au.xv ? soundPairs(au.theme, function(c){ return soundFx('t:' + c); }, 4) : ''],
      [T('sound.dstyles'), soundPairs(au.styles, function(c){ return soundDs(String(c).split('---').pop()); }, 4)],
      [T('sound.audioMoods'), s ? (s.mood || []).map(soundMood).join(', ') : '']
    ]));
    if (!au.xv) add(soundNote(T('sound.noFx')));
  } else add(soundNote(T('sound.noAudio')));
  add(soundSection(T('sound.lastfm'), [[T('sound.lfTrack'), soundTags(d && d.track)], [T('sound.lfArtist'), soundTags(d && d.artist)]]));
  return box;
}
function soundNote(t) { var n = document.createElement('div'); n.className = 'syNote'; n.textContent = t; return n; }

/* fills el with the view for this track (loading note first); stale answers are dropped via el._snKey */
function soundFill(el, ar, ti, al) {
  var key = [ar, ti, al].join('|');
  el._snKey = key;
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild(soundNote(T('hist.loading')));
  soundLoad(ar, ti, al).then(function(d){
    if (el._snKey !== key) return;
    while (el.firstChild) el.removeChild(el.firstChild);
    el.appendChild(d && d.ok ? soundView(d) : soundNote(T('sound.none')));
  }).catch(function(){
    if (el._snKey !== key) return;
    while (el.firstChild) el.removeChild(el.firstChild);
    el.appendChild(soundNote(T('tag.serviceDown')));
  });
}

/* the sheet (tag editor): like the quality panel */
var soundSheet = null;
function soundSheetShow(ar, ti, al) {
  if (!soundSheet) {
    soundSheet = document.createElement('div'); soundSheet.id = 'soundSheet';
    soundSheet.innerHTML = '<div class="spHead"></div><div class="snBody"></div><div class="spBtns"><button class="amSheetBtn ok"></button></div>';
    soundSheet.querySelector('button').addEventListener('click', function(ev){ ev.stopPropagation(); soundSheet.classList.remove('on'); });
    soundSheet.addEventListener('click', function(ev){ ev.stopPropagation(); });
    document.body.appendChild(soundSheet);
    document.addEventListener('click', function(ev){ if (soundSheet.classList.contains('on') && !ev.target.closest('#soundSheet, .snBtn')) soundSheet.classList.remove('on'); });
  }
  soundSheet.querySelector('button').textContent = T('amexport.close');
  soundSheet.querySelector('.spHead').textContent = T('sound.title', {t: ti || ''});
  soundFill(soundSheet.querySelector('.snBody'), ar, ti, al);
  soundSheet.classList.add('on');
}
