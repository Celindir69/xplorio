/* Tag editor: edit tags of local files (m4a, flac, mp3, dsf) via the tag service on the player (tags/tag-service.js).
   Classic script, shared global scope; see xplorio.html for load order. */
var TAGS = 'http://' + location.hostname + ':' + ((window.APP_CONFIG && window.APP_CONFIG.TAGS_PORT) || 8766);
var TAG_LOCAL_RE = /^(music-library\/|\/?mnt\/)?(USB|INTERNAL|NAS)\//;
var TAG_COMMON = [['artist', T('tag.field.artist')], ['albumartist', T('tag.field.albumartist')], ['album', T('tag.field.album')],
                  ['genre', T('tag.field.genre')], ['date', T('tag.field.year')], ['composer', T('tag.field.composer')], ['disc', T('tag.field.disc')],
                  ['language', T('tag.field.language')], ['comment', T('tag.field.comment')]];
/* language of the lyrics as MusicBrainz Picard writes it (ISO 639-2); the Mood Mix extras use it ("Passt zusammen") */
var TAG_LANGS = ['deu', 'eng', 'fra', 'ita', 'spa', 'nld', 'por', 'swe', 'zxx'];

var overlayTags = document.getElementById('overlayTags');
var tagBody     = document.getElementById('tagBody');
var tagSave     = document.getElementById('tagSave');
var tagUndo     = document.getElementById('tagUndo');
var tagStatus   = document.getElementById('tagStatus');
var tagFiles    = [];     /* [{uri, ok, error, tags, titleIn, trackIn}] */
var tagCommon   = {};     /* field name -> {input, mixed} */
var tagBatch    = null;
var tagMode     = 'album';  /* 'album': editor for selected files; 'artist': bulk editing per artist */

/* only local files on the player can be edited (not TIDAL, Qobuz, radio) */
function isLocalTrack(t) {
  return !!t && (t.service || 'mpd') === 'mpd' && TAG_LOCAL_RE.test(t.uri || '') && !tagMacJunk(t.uri);
}
/* "._01 Title.flac": AppleDouble file of the Mac, no music (the tag service leaves it out of the library with .mpdignore) */
function tagMacJunk(uri) { return /(^|\/)\._[^\/]*$/.test(String(uri || '')); }

var TAG_PEN_SVG = '<svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';

/* Pen button. A tap calls onClick and triggers nothing in the surrounding row
   (no playing, no swiping in the queue). */
function tagPenButton(cls, title, onClick) {
  var b = document.createElement('div');
  b.className = cls || 'tagEditMini';
  b.title = title;
  b.innerHTML = TAG_PEN_SVG;
  ['touchstart', 'touchend', 'pointerdown'].forEach(function(ev){
    b.addEventListener(ev, function(e){ e.stopPropagation(); }, {passive:true});
  });
  b.addEventListener('click', function(e){ e.stopPropagation(); onClick(); });
  return b;
}

/* pen for specific files; files: [{uri, title}] or a function returning them */
function tagEditButton(files, heading, cls, opts) {
  return tagPenButton(cls, T('tag.edit'), function(){
    openTagEditor(typeof files === 'function' ? files() : files, heading, opts);
  });
}

/* pen in the artist view: edit all of the artist's tracks together */
function tagArtistButton(name) {
  return tagPenButton('browseEditBtn', T('tag.editArtist'), function(){ openArtistEditor(name); });
}

/* pen for a single track, only for local files; otherwise null */
function tagTrackButton(t) {
  if (!isLocalTrack(t)) return null;
  var title = t.title || t.name || '';
  return tagEditButton([{uri:t.uri, title:title}], title);
}

/* pen for an album in a list (search, artist page): reads the tracks only on tap; local only, otherwise null */
function tagAlbumButton(al) {
  if (!al || !al.uri || (al.service || 'mpd') !== 'mpd' || streamOf(al.uri)) return null;
  return tagPenButton('tagEditMini', T('tag.edit'), function(){
    if (tagBusyOn) return;                                /* already loading: a second tap changes nothing */
    tagBusy(T('tag.loadingTracks'));
    browseGet(al.uri).then(function(j){
      var files = browseItems(j).filter(isLocalTrack).map(function(t){ return {uri:t.uri, title:t.title || t.name || ''}; });
      if (files.length) openTagEditor(files, al.title || al.name || '', {move: true});
      else { tagBusy(''); showToast(T('tag.noLocalTracks')); }
    }).catch(function(){ tagBusy(''); showToast(T('tag.albumUnreadable')); });
  });
}

/* pen in the player next to the quality display: only while a local file is playing */
var mEdit = null, mEditUri = '', mInput = null;
function tagPaintPlayer(st) {
  if (!mEdit) {
    var row = document.getElementById('mTechRow');
    if (!row) return;
    mEdit = tagEditButton(function(){ return [{uri:mEditUri, title:mTitle.textContent}]; }, null, 'tagEditMini');
    mEdit.id = 'mEdit';
    row.appendChild(mEdit);
  }
  var inp = typeof rotelInput === 'function' ? rotelInput() : null;   /* other input on the amplifier: icon instead of pen */
  if (st && st.trackType === 'input') inp = null;                         /* large icon already sits in place of the cover */
  var local = !inp && !!st && st.trackType !== 'input' && st.trackType !== 'webradio' && isLocalTrack(st);
  mEditUri = local ? st.uri : '';
  mEdit.style.display = local ? '' : 'none';
  if (inp && !mInput) {
    mInput = document.createElement('span');
    mInput.id = 'mInput'; mInput.className = 'inputIcon';
    mInput.addEventListener('click', function(){ if (typeof openPlayback === 'function') openPlayback(); });   /* remote control */
    mEdit.parentNode.appendChild(mInput);
  }
  if (!mInput) return;
  mInput.style.display = inp ? '' : 'none';
  var ic = inp ? (ROTEL_ICONS[inp.icon] || ROTEL_ICONS.aux) : '';
  if (inp && mInput.getAttribute('data-icon') !== ic) {
    mInput.setAttribute('data-icon', ic);
    mInput.title = inp.name;
    mInput.innerHTML = '<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="' + ic + '"/></svg>';
  }
}

/* JSON to the tag service (as text/plain: no browser preflight request needed). No time limit: writing many files can
   take minutes */
function tagPost(route, body) {
  var opts = {method: 'POST', headers: {'Content-Type': 'text/plain;charset=UTF-8'}, body: JSON.stringify(body)};
  var safe = route === '/read' || (route === '/files' && body && /^(job|list)$/.test(body.op));   /* only reads repeat */
  return (safe ? tagFetchRetry(TAGS + route, opts) : fetch(TAGS + route, opts)).then(tagJson).then(tagNoWrite).then(function(res){
    if ((route === '/cover' || route === '/undo') && typeof coverStampsSoon === 'function') coverStampsSoon();   /* new cover in the player (poll.js) */
    return res;
  });
}
/* connection broken before an answer (TypeError: closed keep-alive connection, Wi-Fi waking up, service restarting):
   try again after 1 s and 3 s. Only for requests that change nothing; writing has its own repeat (tagPostRetry). */
var TAG_FETCH_RETRY = [1000, 3000];
function tagFetchRetry(url, opts) {
  var n = 0;
  function attempt() {
    return fetch(url, opts).catch(function(e){
      if (!(e instanceof TypeError) || n >= TAG_FETCH_RETRY.length || (opts && opts.signal && opts.signal.aborted)) throw e;
      return new Promise(function(ok){ setTimeout(ok, TAG_FETCH_RETRY[n++]); }).then(attempt);
    });
  }
  return attempt();
}
/* answer of the tag service; not JSON (e.g. an error page of a proxy): a readable error instead of a JSON parse error */
function tagJson(r) {
  if (!/json/i.test(r.headers.get('content-type') || '')) throw new Error('HTTP ' + r.status);
  return r.json();
}

/* missing write permission: say how to fix it (files copied over Volumio's network share belong to the guest user) */
var TAG_NOWRITE = /permission denied|read-only|no write permission|EACCES|EPERM/i;
function tagNoWrite(res) {
  function fix(o) { if (o && o.error && TAG_NOWRITE.test(o.error)) o.error = T(/[A-Za-z]:\\/.test(o.error) ? 'tag.noWriteWin' : 'tag.noWrite', {error: o.error}); }
  if (res) { fix(res); (res.items || []).forEach(fix); (res.folders || []).forEach(fix); }
  return res;
}

function tagField(label, input, extra) {
  var l = document.createElement('label');
  l.className = 'tagField';
  var s = document.createElement('span');
  s.textContent = label;
  l.appendChild(s);
  if (extra) {                                     /* e.g. "Aa" menu to the right of the input field */
    var line = document.createElement('div');
    line.className = 'tagLine';
    line.appendChild(input); line.appendChild(extra);
    l.appendChild(line);
  } else l.appendChild(input);
  return l;
}

/* "Aa" menu with the text functions (textfn.js); onPick(fn) applies the chosen function */
function tagAaMenu(onPick, title) {
  var sel = document.createElement('select');
  sel.className = 'tagAa';
  sel.title = title || T('tag.textFn');
  var o = document.createElement('option');
  o.value = ''; o.textContent = 'Aa';
  sel.appendChild(o);
  TEXT_FUNCS.forEach(function(f){
    var op = document.createElement('option');
    op.value = f[0]; op.textContent = f[1];
    sel.appendChild(op);
  });
  sel.addEventListener('click', function(e){ e.stopPropagation(); });
  sel.addEventListener('change', function(){
    var fn = textFunc(sel.value);
    sel.value = '';
    if (fn) onPick(fn);
  });
  return sel;
}

/* Discogs main genres (like TOPS in tags/genres.js): picker next to each genre field, custom values remain possible */
var GENRE_TOPS = ['Blues', 'Brass & Military', "Children's", 'Classical', 'Electronic', 'Folk, World, & Country', 'Funk / Soul',
                  'Hip Hop', 'Jazz', 'Latin', 'Non-Music', 'Pop', 'Reggae', 'Rock', 'Stage & Screen'];
/* menu right of the language field: "deu – Deutsch" etc.; the field itself stays free (other codes) */
function tagLangMenu(input) {
  var sel = document.createElement('select');
  sel.className = 'tagAa tagGenre';
  sel.title = T('tag.langHint');
  [''].concat(TAG_LANGS).forEach(function(c){
    var o = document.createElement('option');
    o.value = c; o.textContent = c ? c + ' – ' + T('tag.lang.' + c) : T('tag.langPick');
    sel.appendChild(o);
  });
  sel.addEventListener('click', function(e){ e.stopPropagation(); });
  sel.addEventListener('change', function(){
    var c = sel.value;
    sel.value = '';
    if (!c) return;
    input.value = c;
    input.setAttribute('data-dirty', '1');
    input.dispatchEvent(new Event('input'));
  });
  return sel;
}

function tagGenreMenu(input) {
  var sel = document.createElement('select');
  sel.className = 'tagAa tagGenre';
  sel.title = T('tag.genreTopHint');
  [''].concat(GENRE_TOPS).forEach(function(g){
    var o = document.createElement('option');
    o.value = g; o.textContent = g || T('tag.genreTop');
    sel.appendChild(o);
  });
  sel.addEventListener('click', function(e){ e.stopPropagation(); });
  sel.addEventListener('change', function(){
    var g = sel.value;
    sel.value = '';
    if (!g) return;
    input.value = g;
    input.setAttribute('data-dirty', '1');
    input.dispatchEvent(new Event('input'));
  });
  return sel;
}

/* main genre from the audio analysis (and the genre tags) of the tracks shown, as the library check suggests it:
   a line below the genre field with "Use"; not shown when the field already says it */
var tagGenreSuggest = null;
function tagGenreHint(input) {
  var g = tagGenreSuggest;
  if (!g || !g.genre || String(input.value).trim().toLowerCase() === g.genre.toLowerCase()) return null;
  var box = histEl('div', 'tagGenreHint'), use = document.createElement('button');
  var why = g.how === 'table' ? T('tag.genreSug.tags') : T('tag.genreSug.audio', {p: Math.round((g.share || 0) * 100), n: g.tracks});
  box.appendChild(histEl('span', '', T('tag.genreSug', {g: g.genre}) + (g.subs && g.subs.length ? ' (' + g.subs.join(', ') + ')' : '') + ' · ' + why));
  use.type = 'button'; use.className = 'tagBtn'; use.textContent = T('tag.rec.use');
  use.addEventListener('click', function(){
    input.value = g.genre; input.setAttribute('data-dirty', '1'); input.placeholder = '';
    input.dispatchEvent(new Event('input'));
    box.parentNode.removeChild(box);
  });
  box.appendChild(use);
  return box;
}

/* apply a text function to an input field and mark it as changed */
function tagApplyFn(input, fn) {
  var v = fn(input.value);
  if (v === input.value) return;
  input.value = v;
  input.setAttribute('data-dirty', '1');
}

function tagInput(value, cls) {
  var i = document.createElement(cls === 'tagMulti' ? 'textarea' : 'input');   /* comment field: multi-line */
  if (cls === 'tagMulti') i.rows = 2; else i.type = 'text';
  i.className = 'tagIn' + (cls ? ' ' + cls : '');
  i.value = value || '';
  i.autocomplete = 'off'; i.autocorrect = 'off'; i.spellcheck = false;
  i.addEventListener('input', function(){ i.setAttribute('data-dirty', '1'); });
  return i;
}

/* busy: still loading, the panel at the bottom stays (with spinner); otherwise (result or error) it goes */
function tagMsg(text, busy) {
  while (tagBody.firstChild) tagBody.removeChild(tagBody.firstChild);
  tagBody.appendChild(browseNote(text));
  tagBusy(busy ? text : '');
}

/* panel at the bottom with spinner from the tap on a pen until the editor is drawn (the panel of amexport.js), so it is
   clear the tap arrived; meanwhile further taps on album pens are ignored */
var tagBusyOn = false;
function tagBusy(text) {
  tagBusyOn = !!text;
  if (typeof amSheetShow !== 'function') return;
  if (text) amSheetShow(text); else amSheetHide();
}

/* files: [{uri, title}]; opts.move: the editor shows a whole album, offer "Move album" (true: its folder from the files,
   or a list of folders, e.g. a version of a duplicate album) */
var tagMoveDirs = null;
/* opts.onClose: once the editor is closed (any way: X, Escape, after Undo or "Move album"), e.g. the next album of an
   import; opening the editor again on top drops it */
var tagOnClose = null;
if (typeof MutationObserver !== 'undefined' && overlayTags) new MutationObserver(function(){
  if (overlayTags.classList.contains('on') || !tagOnClose) return;
  var f = tagOnClose; tagOnClose = null;
  setTimeout(f, 0);
}).observe(overlayTags, {attributes: true, attributeFilter: ['class']});
function openTagEditor(files, heading, opts) {
  files = files.filter(function(f){ return !tagMacJunk(f.uri); });
  tagOnClose = opts && opts.onClose || null;
  tagMode = 'album';
  tagLastOpen = [files, heading, opts];                   /* back from the file manager */
  tagMoveDirs = opts && opts.move ? (Array.isArray(opts.move) ? opts.move : tagAlbumDir(files)) : null;
  var seq = ++artSeq;                                     /* discard a late answer for a previously opened album */
  tagSave.textContent = T('tag.save');
  if (!heading && files.length === 1) heading = files[0].title;
  document.getElementById('tagTitle').textContent = heading || T('tag.edit');
  tagBatch = null; tagUndo.style.display = 'none'; tagSave.disabled = true; tagStatus.textContent = '';
  tagMsg(T('tag.loading'), true);
  overlayTags.classList.add('on');
  var uris = files.map(function(f){ return f.uri; }), items = [], genre = null;
  tagInChunks(uris, TAG_CHUNK * 2, function(part, done){   /* in parts: the tag service takes at most 500 per request */
    if (seq !== artSeq) return Promise.reject(new Error('abgebrochen'));
    if (uris.length > part.length) tagMsg(T('tag.readingProgress', {done: langNum(Math.min(done, uris.length)), total: langNum(uris.length)}), true);
    return tagPost('/read', {uris: part}).then(function(res){
      if (!res.ok) throw new Error(res.error || T('tag.unknown'));
      items = items.concat(res.items);
      tagCanAnalyse = !!res.analysis;
      if (res.genre && (!genre || res.genre.tracks > genre.tracks)) genre = res.genre;   /* read in parts: the part with most analysed tracks */
    });
  }).then(function(){
    tagGenreSuggest = genre;
    if (seq === artSeq) tagRender(files, items);
  }).catch(function(e){
    if (seq !== artSeq || e.message === 'abgebrochen') return;
    tagMsg(e instanceof TypeError ? T('tag.serviceDownPort', {port: (window.APP_CONFIG && window.APP_CONFIG.TAGS_PORT) || 8766})
                                  : T('tag.error', {error: e.message}));
  });
}

/* text for a file that could not be read; a format the tag service does not edit (TAG_EDIT_RE) named as such */
var TAG_EDIT_RE = /\.(m4a|mp4|m4b|flac|mp3|dsf)$/i;      /* EXT_RE in the tag service */
function tagReadError(f) {
  var m = /\.([^.\/]+)$/.exec(f.uri || '');
  if (f.error === 'path not allowed' && m && !TAG_EDIT_RE.test(f.uri)) return T('tag.unsupported', {ext: m[1].toUpperCase()});
  return f.error || T('tag.noTagsReadable');
}

/* i in a track row: what the analysis and Last.fm say about the track's sound (soundinfo.js), as saved in the file */
function tagSoundButton(f) {
  var b = document.createElement('button');
  b.className = 'snBtn'; b.textContent = 'i'; b.title = T('sound.btn');
  b.addEventListener('click', function(ev){
    ev.preventDefault(); ev.stopPropagation();
    soundSheetShow(f.tags.artist || '', f.tags.title || '', f.tags.album || '');
  });
  return b;
}

function tagRender(files, items) {
  tagBusy('');
  tagFiles = items.map(function(it, i){
    return {uri: it.uri, ok: !!it.ok, error: it.error, tags: it.tags || {}, name: files[i] && files[i].title, analysed: it.analysed};
  });
  var good = tagFiles.filter(function(f){ return f.ok; });
  while (tagBody.firstChild) tagBody.removeChild(tagBody.firstChild);
  if (!good.length) {
    tagMsg(tagFiles.length ? tagReadError(tagFiles[0]) : T('tag.noFiles'));
    var bad = tagFilesDir(tagFiles);                    /* the file manager all the same, e.g. to remove files of another format */
    if (bad) tagBody.insertBefore(tagPathBar(bad), tagBody.firstChild);
    return;
  }

  var dir = tagFilesDir(good);
  if (dir) tagBody.appendChild(tagPathBar(dir));
  tagBody.appendChild(tagCoverSection(good));

  tagCommon = {};
  TAG_COMMON.forEach(function(fd){
    var vals = good.map(function(f){ return f.tags[fd[0]] || ''; });
    var same = vals.every(function(v){ return v === vals[0]; });
    var inp = tagInput(same ? vals[0] : '', fd[0] === 'comment' ? 'tagMulti' : '');
    if (!same) inp.placeholder = T('tag.mixed');
    tagCommon[fd[0]] = {input: inp, mixed: !same};
    var aa = fd[0] === 'date' || fd[0] === 'disc' ? null : fd[0] === 'comment' ? tagNoMixButton(tagCommon.comment)
      : fd[0] === 'language' ? tagLangMenu(inp) : tagAaMenu(function(fn){ tagApplyFn(inp, fn); });
    if (fd[0] === 'genre') { var both = document.createDocumentFragment(); both.appendChild(tagGenreMenu(inp)); both.appendChild(aa); aa = both; }
    tagCommon[fd[0]].field = tagBody.appendChild(tagField(fd[1], inp, aa));
    if (fd[0] === 'genre') { var gs = tagGenreHint(inp); if (gs) tagBody.appendChild(gs); }
  });
  tagCompil = null;
  if (good.length > 1) tagBody.appendChild(tagCompilationBox(good));

  if (good.length > 1) {                                /* pattern, replace etc. for the whole album */
    var bulk = document.createElement('button');
    bulk.className = 'tagBtn'; bulk.textContent = T('tag.bulkButton');
    bulk.addEventListener('click', function(){
      openBulkEditor(good.map(function(f){ return f.uri; }), document.getElementById('tagTitle').textContent);
    });
    tagBody.appendChild(bulk);
  }

  if (good.length > 1) { var rec = tagRecognizeSection(good); if (rec) tagBody.appendChild(rec); }
  var ana = tagAnalyseSection(good); if (ana) tagBody.appendChild(ana);

  var h = document.createElement('div');
  h.className = 'infoSection tagSectionAa';
  var hl = document.createElement('span');
  hl.textContent = good.length > 1 ? T('tag.tracks') : T('tag.titleAndNumber');
  h.appendChild(hl);
  var menus = document.createElement('div');
  menus.className = 'tagAaPair';
  menus.appendChild(tagAaMenu(function(fn){              /* to all tracks of the album */
    tagFiles.forEach(function(f){ if (f.titleIn) tagApplyFn(f.titleIn, fn); });
  }, T('tag.textFnAll')));
  if (tagCompil) {                                       /* compilation: the artist column has its own menu */
    tagCompil.label = hl; tagCompil.labelOff = hl.textContent;
    tagCompil.aa = menus.appendChild(tagAaMenu(function(fn){
      tagFiles.forEach(function(f){ if (f.artistIn) tagApplyFn(f.artistIn, fn); });
    }, T('tag.textFnArtists')));
  }
  h.appendChild(menus);
  tagBody.appendChild(h);
  tagFiles.forEach(function(f){
    var row = document.createElement('div');
    row.className = 'tagRow';
    if (!f.ok) {
      row.textContent = (f.name || f.uri) + ': ' + (f.error || T('tag.unreadable'));
      row.classList.add('err');
    } else {
      f.trackIn = tagInput(f.tags.track, 'tagNum');
      f.titleIn = tagInput(f.tags.title, 'tagTit');
      row.appendChild(f.trackIn); row.appendChild(f.titleIn);
      if (tagCompil) {
        f.artistIn = tagInput(f.tags.artist, 'tagArt');
        f.artistIn.placeholder = T('tag.field.artist');
        row.appendChild(f.artistIn);
      }
      if (typeof soundSheetShow === 'function') row.appendChild(tagSoundButton(f));
    }
    tagBody.appendChild(row);
  });
  if (tagMoveDirs && tagMoveDirs.length) tagBody.appendChild(tagMoveSection(tagMoveDirs));
  tagCompilShow();
  tagSave.disabled = false;
}

/* audio analysis of just these files' folders (Mac, POST /mac/analysis {uris}): only offered when tracks with artist and
   title have no analysis yet (a track without them cannot be analysed and matched; the analysis skips it) */
var tagCanAnalyse = false;
function tagAnalyseSection(good) {
  if (!tagCanAnalyse || good.some(function(f){ return f.analysed === undefined; })) return null;
  var tagged = good.filter(function(f){ return f.tags.artist && f.tags.title; }), missing = tagged.filter(function(f){ return !f.analysed; });
  if (!missing.length) return null;
  var box = histEl('div', 'tagRec'), btn = document.createElement('button'), note = histEl('div', 'tagRecNote',
    T(missing.length === tagged.length ? 'tag.ana.none' : 'tag.ana.part', {n: missing.length, m: tagged.length}));
  btn.className = 'tagBtn'; btn.textContent = T('tag.ana.button');
  box.appendChild(btn); box.appendChild(note);
  btn.addEventListener('click', function(){
    btn.disabled = true; note.textContent = T('tag.ana.starting');
    var token = typeof msToken === 'function' ? msToken() : '';
    tagPost('/mac/analysis', {action: 'start', uris: good.map(function(f){ return f.uri; }), token: token}).then(function(r){
      if (r && r.startError) { btn.disabled = false; note.textContent = T('tag.ana.err.' + (['running', 'busy', 'python'].indexOf(r.startError) >= 0 ? r.startError : 'other')); return; }
      if (r && (r.error === 'auth' || r.error === 'pwneeded')) { btn.disabled = false; note.textContent = T('mac.err.' + r.error); return; }
      note.textContent = T('tag.ana.started') + ' ';
      if (typeof openMacSettings === 'function') {
        var a = histEl('a', 'tagRecLink', T('tag.ana.progress'));
        a.href = '#'; a.addEventListener('click', function(e){ e.preventDefault(); navChild(function(){ openMacSettings(T('mac.essentia')); }); });
        note.appendChild(a);
      }
    }).catch(function(){ btn.disabled = false; note.textContent = T('tag.serviceDown'); });
  });
  return box;
}

/* "Recognise album" (POST /albumid, tags/albumid.js): MusicBrainz by track count and lengths (the CD's table of
   contents), folder and file names as hints. A suggestion fills the fields; Save writes it as usual (with Undo).
   Only for the files of one folder (one disc). tagAutoRecognize: start at once (import on the Mac) */
var tagAutoRecognize = false;
function tagAlbumIdText(c) {
  var bits = [c.date ? c.date.slice(0, 4) : '', c.country, c.discs > 1 ? T('tag.rec.disc', {n: c.disc, m: c.discs}) : ''].filter(Boolean);
  return c.title + ' – ' + c.artist + (bits.length ? ' (' + bits.join(', ') + ')' : '');
}
function tagAlbumIdWhy(c) { return T('tag.rec.chance', {p: c.chance}) + ' · ' + T('tag.rec.match.' + c.match); }
function tagRecognizeSection(good) {
  var dirs = {};
  good.forEach(function(f){ var r = histRel(f.uri || ''); dirs[r.slice(0, r.lastIndexOf('/'))] = 1; });
  var oneDir = Object.keys(dirs).length === 1 && good.length <= 99;
  if (good.length > 300) return null;
  var uris = good.map(function(f){ return f.uri; });
  var box = document.createElement('div'), btn = document.createElement('button'), out = document.createElement('div');
  box.className = 'tagRec';
  btn.className = 'tagBtn'; btn.textContent = T('tag.rec.button');
  out.className = 'tagRecList';
  if (oneDir) box.appendChild(btn);

  /* manual search: artist and album at MusicBrainz, Discogs (with a token), Apple Music or Deezer */
  var form = histEl('div', 'tagRecForm'), ai = tagInput('', ''), al = tagInput('', ''), src = document.createElement('select'), go = document.createElement('button');
  ai.placeholder = T('tag.field.artist'); al.placeholder = T('tag.field.album');
  var hint = tagRecHints(good);
  ai.value = (tagCommon.albumartist && !tagCommon.albumartist.mixed && tagCommon.albumartist.input.value) ||
             (tagCommon.artist && !tagCommon.artist.mixed && tagCommon.artist.input.value) || hint.artist;
  al.value = (tagCommon.album && !tagCommon.album.mixed && tagCommon.album.input.value) || hint.album;
  ['mb', 'discogs', 'itunes', 'deezer'].forEach(function(s){
    var o = document.createElement('option'); o.value = s; o.textContent = T('tag.rec.src.' + s); src.appendChild(o);
  });
  try { src.value = localStorage.getItem('tagRecSource') || 'mb'; } catch (e) { /* none */ }
  if (!src.value) src.value = 'mb';
  go.className = 'tagBtn'; go.textContent = T('tag.rec.search');
  form.appendChild(histEl('div', 'tagRecLabel', T('tag.rec.manual')));
  [ai, al].forEach(function(i){ form.appendChild(i); });
  var line = histEl('div', 'tagRecLine'); line.appendChild(src); line.appendChild(go); form.appendChild(line);
  box.appendChild(form); box.appendChild(out);
  [ai, al].forEach(function(i){ i.addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); search(); } }); });
  go.addEventListener('click', search);

  function apply(c) {
    var by = {};
    c.items.forEach(function(it){ by[it.uri] = it.tags; });
    var first = c.items[0] && c.items[0].tags || {};
    /* compilation: marked as such, or the tracks have different artists (a DJ mix under the DJ's name); else the first
       track's artist would go to all of them */
    var va = first.compilation === '1' || c.items.some(function(it){ return it.tags.artist && it.tags.artist !== first.artist; });
    var discs = c.items.map(function(it){ return it.tags.disc || ''; }), oneDisc = discs.every(function(d){ return d === discs[0]; });
    ['album', 'albumartist', 'date'].concat(oneDisc ? ['disc'] : []).concat(va ? [] : ['artist']).forEach(function(k){
      var cf = tagCommon[k];
      if (!cf || first[k] === undefined) return;
      cf.input.value = first[k]; cf.input.setAttribute('data-dirty', '1'); cf.input.placeholder = '';
    });
    if (tagCompil) { tagCompil.box.checked = va; tagCompilShow(); }
    tagFiles.forEach(function(f){
      var t = by[f.uri];
      f.recDisc = !oneDisc && t ? (t.disc || '') : undefined;     /* several discs in one go: each file its own */
      if (!t || !f.ok) return;
      if (f.trackIn) f.trackIn.value = t.track || '';
      if (f.titleIn) f.titleIn.value = t.title || '';
      if (f.artistIn && t.artist) f.artistIn.value = t.artist;   /* none known: the file keeps its own */
    });
    tagStatus.textContent = T('tag.rec.filled');
  }
  function clear() { while (out.firstChild) out.removeChild(out.firstChild); }
  function note(t) { clear(); out.appendChild(histEl('div', 'tagRecNote', t)); }
  /* one entry; a tap opens the preview: file name and length next to the track title and length */
  function row(c, load) {
    var r = histEl('div', 'tagRecRow'), head = histEl('div', 'tagRecHead'), prev = histEl('div', 'tagRecPrev');
    head.appendChild(histEl('div', 'tagRecName', (c.title || '?') + ' – ' + (c.artist || '?')));
    var sub = histEl('div', 'tagRecWhy', tagRecSub(c));
    head.appendChild(sub);
    r.appendChild(head); r.appendChild(prev);
    var open = false, loaded = null;
    head.addEventListener('click', function(){
      open = !open; r.classList.toggle('open', open);
      if (!open) { prev.innerHTML = ''; return; }
      if (loaded) return tagRecPreview(prev, loaded, apply);
      prev.appendChild(histEl('div', 'tagRecNote', T('tag.rec.loading')));
      load().then(function(s){
        loaded = s;
        if (open) { prev.innerHTML = ''; if (s) tagRecPreview(prev, s, apply); else prev.appendChild(histEl('div', 'tagRecNote', T('tag.rec.noTracks'))); }
      }).catch(function(e){ prev.innerHTML = ''; prev.appendChild(histEl('div', 'tagRecNote', e.message || T('tag.serviceDown'))); });
    });
    r.refresh = function(x){ sub.textContent = tagRecSub(x); };
    return r;
  }
  function release(c) {
    return tagPost('/albumrelease', {uris: uris, source: c.source, id: c.id}).then(function(res){
      if (!res.ok) throw new Error(T('tag.error', {error: res.error || T('tag.unknown')}));
      return res.suggestion;
    });
  }
  var seq = 0;
  function search() {
    var a = ai.value.trim(), b = al.value.trim(), s = src.value, my = ++seq;
    if (!a && !b) return;
    try { localStorage.setItem('tagRecSource', s); } catch (e) { /* none */ }
    go.disabled = true; note(T('tag.rec.searchingIn', {src: T('tag.rec.src.' + s)}));   /* not the MusicBrainz text of "Album erkennen" */
    tagPost('/albumsearch', {uris: uris, artist: a, album: b, source: s}).then(function(res){
      go.disabled = false;
      if (my !== seq) return;
      if (!res.ok) return note(/discogs token/.test(res.error || '') ? T('tag.rec.noDiscogs') : T('tag.error', {error: res.error || T('tag.unknown')}));
      var list = res.results || [];
      if (!list.length) return note(T('tag.rec.noneFound'));
      clear();
      out.appendChild(histEl('div', 'tagRecNote', T('tag.rec.results', {n: list.length, m: uris.length})));
      var rows = list.map(function(c){
        var cache = null, r = row(c, function(){ return cache || (cache = release(c)); });
        out.appendChild(r);
        return {c: c, r: r, load: function(){ return cache || (cache = release(c)); }};
      });
      /* Discogs names no track counts in its search: the first ones fetched one after the other (also fills the preview) */
      (function next(i){
        if (my !== seq || i >= rows.length || i >= 10) return;
        var x = rows[i];
        if (x.c.tracks !== null) return next(i + 1);
        x.load().then(function(sg){
          if (sg) { x.c.tracks = sg.tracksTotal; x.c.fits = sg.fit === 'ok'; x.c.format = x.c.format || sg.format; x.r.refresh(x.c); }
          next(i + 1);
        }).catch(function(){ next(i + 1); });
      })(0);
    }).catch(function(){ go.disabled = false; note(T('tag.serviceDown')); });
  }
  /* by track count and lengths (MusicBrainz disc ID) */
  function show(res) {
    clear();
    var list = (res && res.candidates) || [];
    if (!list.length) { out.appendChild(histEl('div', 'tagRecNote', T('tag.rec.none'))); return; }
    list.forEach(function(c, i){
      c.fileNames = res.fileNames;
      var r = row(c, function(){ return Promise.resolve(c); });
      out.appendChild(r);
      if (i === 0 && c.match === 'exact' && tagAutoRecognize) apply(c);
    });
  }
  /* shares seq with search(): whichever was started last fills the list (an "Album erkennen" still running when opening
     the editor no longer replaces the results of a search started meanwhile, nor its text) */
  function run() {
    var my = ++seq;
    btn.disabled = true;
    note(T('tag.rec.searching'));
    tagPost('/albumid', {uris: uris}).then(function(res){
      btn.disabled = false;
      if (my !== seq) { tagAutoRecognize = false; return; }
      if (!res.ok) { out.firstChild.textContent = T('tag.error', {error: res.error || T('tag.unknown')}); return; }
      show(res);
      if (!(res.candidates || []).length && tagAutoRecognize) ai.focus();
      tagAutoRecognize = false;
    }).catch(function(){ btn.disabled = false; if (my === seq) out.firstChild.textContent = T('tag.serviceDown'); tagAutoRecognize = false; });
  }
  btn.addEventListener('click', run);
  if (tagAutoRecognize && oneDir) setTimeout(run, 0);
  return box;
}
/* "2025 · DE · 2×CD · 16 Titel (passt) · Label · Deluxe" */
function tagRecSub(c) {
  var fmt = String(c.format || '').replace(/\b(File|Vinyl|Cassette)\b/g, function(k){ return T('tag.rec.fmt.' + k); });
  var cnt = Array.isArray(c.tracks) ? c.tracks.length : c.tracks;   /* recognition: the track list itself; search: a number */
  var n = cnt === null || cnt === undefined ? '' :
          T('tag.rec.nTracks', {n: cnt}) + (c.fits ? ' ✓' : '');
  var bits = [c.date ? String(c.date).slice(0, 4) : '', c.country, fmt, n, c.label, c.note];
  if (c.match && c.match !== 'manual' && c.chance !== undefined) bits.unshift(tagAlbumIdWhy(c));
  else if (c.source) bits.unshift(T('tag.rec.src.' + c.source));
  return bits.filter(Boolean).join(' · ');
}
function tagRecTime(s) { s = Math.round(s || 0); return s ? Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) : ''; }
/* the preview: each file next to the track it gets, lengths that differ by more than 5 s marked */
function tagRecPreview(el, c, apply) {
  el.innerHTML = '';
  if (c.fit === 'count') el.appendChild(histEl('div', 'tagRecNote tagRecWarn', T('tag.rec.countWarn', {m: c.tracksTotal, n: c.files, k: c.items.length})));
  var names = {};
  (c.fileNames || []).forEach(function(f){ names[f.uri] = f; });
  var grid = histEl('div', 'tagRecGrid');
  grid.appendChild(histEl('div', 'tagRecTh', T('tag.rec.colFile')));
  grid.appendChild(histEl('div', 'tagRecTh', T('tag.rec.colTrack')));
  var order = (c.fileNames && c.fileNames.length ? c.fileNames.map(function(f){ return f.uri; }) : c.items.map(function(it){ return it.uri; }));
  var by = {};
  c.items.forEach(function(it, i){ by[it.uri] = i; });
  order.forEach(function(u){
    var f = names[u] || {name: String(u).split('/').slice(-1)[0], length: 0}, i = by[u], t = i === undefined ? null : c.tracks[i];
    var off = t && f.length && t.length && Math.abs(f.length - t.length) > 5;
    grid.appendChild(histEl('div', 'tagRecCell', f.name + (f.length ? ' (' + tagRecTime(f.length) + ')' : '')));
    grid.appendChild(histEl('div', 'tagRecCell' + (off ? ' tagRecOff' : '') + (t ? '' : ' tagRecNone'),
      t ? (t.disc ? t.disc + '-' : '') + t.n + '. ' + t.title + (t.artist && t.artist !== c.artist ? ' – ' + t.artist : '') + (t.length ? ' (' + tagRecTime(t.length) + ')' : '') : T('tag.rec.noTrack')));
  });
  el.appendChild(grid);
  var b = document.createElement('button');
  b.className = 'tagBtn tagRecUse'; b.textContent = T('tag.rec.useSave');
  b.addEventListener('click', function(){ apply(c); if (!tagSave.disabled) tagSave.click(); });
  el.appendChild(b);
}
/* artist and album from the folder name ("Artist - 2025 - Album [FLAC]", "Artist/Album", disc folders) */
function tagRecHints(good) {
  var rel = histRel(good[0].uri || ''), parts = rel.split('/').slice(0, -1);
  if (parts.length && TAG_DISC_RE.test(parts[parts.length - 1])) parts.pop();
  var folder = (parts.pop() || '').replace(/\s*[\[(][^\])]*[\])]\s*$/g, '').trim(), parent = parts.pop() || '';
  var m = /^(.+?)\s+-\s+(?:(?:19|20)\d\d\s+-\s+)?(.+)$/.exec(folder);
  if (m) return {artist: m[1], album: m[2]};
  return {artist: /^(import|music|musik|usb|internal|nas)$/i.test(parent) ? '' : parent, album: folder.replace(/^(?:19|20)\d\d\s+-\s+/, '')};
}

/* "Compilation" in the album editor: the compilation tag (m4a cpil, ID3 TCMP, Vorbis COMPILATION) for all tracks.
   Ticked, the track list shows the artist per track and the common artist field goes. Ticked from the start
   when a track has the tag or the tracks have different artists; saving then writes the tag as shown. */
var tagCompil = null;     /* {box, aa} while the album editor shows several tracks */
function tagCompilationBox(good) {
  var artists = good.map(function(f){ return f.tags.artist || ''; });
  var l = document.createElement('label'), c = document.createElement('input');
  l.className = 'tagCompil'; l.title = T('tag.compilationHint');
  c.type = 'checkbox';
  c.checked = good.some(function(f){ return f.tags.compilation === '1'; }) ||
              artists.some(function(a){ return a !== artists[0]; });
  l.appendChild(c); l.appendChild(document.createTextNode(' ' + T('tag.compilation')));
  tagCompil = {box: c, aa: null};
  c.addEventListener('change', function(){
    var aa = tagCommon.albumartist;                      /* empty album artist: suggest "Various Artists" */
    if (c.checked && aa && !aa.mixed && !aa.input.value.trim()) {
      aa.input.value = 'Various Artists'; aa.input.setAttribute('data-dirty', '1');
    }
    tagCompilShow();
  });
  return l;
}
function tagCompilShow() {
  var on = !!(tagCompil && tagCompil.box.checked);
  tagBody.classList.toggle('tagCompilOn', on);
  if (tagCommon.artist && tagCommon.artist.field) tagCommon.artist.field.style.display = on ? 'none' : '';
  if (tagCompil && tagCompil.aa) tagCompil.aa.style.display = on ? '' : 'none';
  if (tagCompil && tagCompil.label) tagCompil.label.textContent = on ? T('tag.tracksArtists') : tagCompil.labelOff;
  tagFiles.forEach(function(f){ if (f.artistIn) f.artistIn.style.display = on ? '' : 'none'; });
}

/* the album folder of these files (disc folders such as "CD2": their parent, as albums.albumDir in the tag service);
   null if they lie in several albums */
var TAG_DISC_RE = /^(cd|dis[ck]|disco|seite|side|vol(ume)?)[\s._-]*\d+\b/i;
function tagAlbumDir(files) {
  var dirs = {};
  files.forEach(function(f){
    var rel = histRel(f.uri || ''), d = rel.slice(0, rel.lastIndexOf('/'));
    if (TAG_DISC_RE.test(d.slice(d.lastIndexOf('/') + 1))) d = d.slice(0, d.lastIndexOf('/'));
    dirs[d] = 1;
  });
  var list = Object.keys(dirs);
  return list.length === 1 && list[0] && list[0].indexOf('/') > 0 ? list : null;
}

/* the folder of these files for the path line: their folder, disc folders ("CD2") as their parent, otherwise the common
   parent folder (at least drive and one folder); null if there is none */
function tagFilesDir(files) {
  var album = tagAlbumDir(files);
  if (album) return album[0];
  var dirs = files.map(function(f){ var rel = histRel(f.uri || ''); return rel.slice(0, rel.lastIndexOf('/')).split('/'); });
  var common = dirs[0] || [];
  dirs.forEach(function(d){ var n = 0; while (n < common.length && d[n] === common[n]) n++; common = common.slice(0, n); });
  return common.length >= 2 ? common.join('/') : null;
}

/* top of the editor: path of the folder (shortened at the front) and "File manager": that folder on the left, its parent
   on the right (e.g. to move tracks one level up); the back arrow there reopens this editor */
var tagLastOpen = null;
function tagPathBar(dir) {
  var bar = document.createElement('div'), p = document.createElement('div'), b = document.createElement('button');
  bar.className = 'tagPath';
  p.className = 'tagPathText'; p.textContent = '\u200e/mnt/' + dir + '\u200e';   /* LRM: the slashes stay in place despite rtl */ p.title = '/mnt/' + dir;
  b.className = 'tagBtn tagPathBtn'; b.textContent = T('tag.fileManager'); b.title = T('tag.fileManagerHint');
  b.addEventListener('click', function(){
    navChild(function(){ openFiles(dir, dir.slice(0, dir.lastIndexOf('/'))); });   /* back arrow and X: this editor again (read anew) */
  });
  bar.appendChild(p); bar.appendChild(b);
  return bar;
}

/* "Move album": into "Xplorio Trash" on the same drive (tag service POST /dupmove), like a duplicate in the library check */
var TAG_TRASH = 'Xplorio Trash';                         /* duplicates.TRASH in the tag service */
function tagTrashPath(dir) {
  var drive = libDrive(dir);
  return drive + '/' + TAG_TRASH + '/' + dir.slice(drive.length + 1);
}
function tagMoveSection(dirs) {
  var box = document.createElement('div'); box.className = 'tagMoveBox';
  var b = document.createElement('button'); b.className = 'tagBtn tagMoveBtn'; b.textContent = T('tag.move');
  var note = document.createElement('div'); note.className = 'tagMoveNote';
  note.textContent = T('tag.moveHint', {folder: TAG_TRASH});
  b.addEventListener('click', function(){
    var from = dirs.map(function(d){ return '/mnt/' + d; }).join(' + '), to = dirs.map(function(d){ return '/mnt/' + tagTrashPath(d); }).join(' + ');
    xpConfirm(T('check.dup.confirm', {dir: from, to: to})).then(function(yes){
      if (!yes) return;
      b.disabled = true;
      var token = (typeof sysSvcToken === 'function' && sysSvcToken()) || (typeof sysSvcMem === 'string' ? sysSvcMem : '');
      tagPostJson('/dupmove', {dirs: dirs, token: token}).then(function(r){
        if (r && r.ok) {
          overlayTags.classList.remove('on');
          showToast(T('check.dup.moved', {to: r.moved.map(function(m){ return '/mnt/' + m.to; }).join(' + ')}));
          if (typeof checkMovedElsewhere === 'function') checkMovedElsewhere(dirs);
          tagLeaveMoved(dirs);
          return;
        }
        b.disabled = false;
        note.textContent = r && r.error === 'auth' ? T('check.dup.auth') : r && r.error === 'pwneeded' ? T('mac.err.pwneeded') : T('check.dup.error', {error: (r && r.error) || '?'});
      }).catch(function(){ b.disabled = false; note.textContent = T('check.dup.error', {error: '?'}); });
    });
  });
  box.appendChild(b); box.appendChild(note);
  return box;
}
/* after moving: an open album page of that folder goes back one step, lists are drawn anew */
function tagLeaveMoved(dirs) {
  var top = browseStack.length && browseStack[browseStack.length - 1];
  var rel = top && top.kind === 'album' ? histRel(top.uri || '') : '';
  if (rel && overlayBrowse.classList.contains('on') && dirs.some(function(d){ return rel === d || rel.indexOf(d + '/') === 0; })) {
    browseStack.pop();
    if (browseStack.length) browseRender(true); else overlayBrowse.classList.remove('on');
  }
  tagRefreshView();
}

function tagCollect() {
  var common = {}, nm = tagCommon.comment && tagCommon.comment.mixed && tagCommon.comment.nomix;
  Object.keys(tagCommon).forEach(function(k){
    var c = tagCommon[k], v = c.input.value;
    if (c.input.getAttribute('data-dirty') !== '1') return;
    if (c.mixed && v === '') return;            /* do not accidentally clear "(various)" */
    common[k] = v;
  });
  var compil = tagCompil ? (tagCompil.box.checked ? '1' : '') : null;
  return tagFiles.filter(function(f){ return f.ok; }).map(function(f){
    var t = {title: f.titleIn.value, track: f.trackIn.value};
    Object.keys(common).forEach(function(k){ t[k] = common[k]; });
    if (compil !== null) t.compilation = compil;
    if (compil && f.artistIn) t.artist = f.artistIn.value;   /* compilation: the artist of each track */
    if (f.recDisc !== undefined && common.disc === undefined) t.disc = f.recDisc;   /* album recognised over several discs */
    if (nm && common.comment === undefined) t.comment = noMixAdd(f.tags.comment);   /* different comments: each keeps its own */
    return {uri: f.uri, tags: t};
  });
}

/* NoMix (tags/nomix.js): the track never goes into a mix. "--NoMix" is appended to the comment, after a space if there is one */
var NOMIX_RE = /\s*[-\u2013\u2014]*\s*nomix/ig;
function noMixHas(s) { return /nomix/i.test(String(s || '')); }
function noMixAdd(s) { s = String(s || ''); return noMixHas(s) ? s : (s.replace(/\s+$/, '') ? s.replace(/\s+$/, '') + ' --NoMix' : '--NoMix'); }
function noMixDel(s) { return String(s || '').replace(NOMIX_RE, '').trim(); }
/* button right of the comment field: appends "--NoMix" or takes it out again; with different comments (several files)
   it is appended to each one on saving, so the individual comments stay */
function tagNoMixButton(c) {
  var b = document.createElement('button');
  b.type = 'button';
  b.className = 'tagAa tagNoMix';
  b.textContent = 'NoMix';
  b.title = T('tag.nomixHint');
  var mixedPh = c.input.placeholder;
  function paint() {
    var on = c.mixed && c.input.value === '' ? !!c.nomix : noMixHas(c.input.value);
    b.classList.toggle('on', on);
    if (c.mixed) c.input.placeholder = c.nomix && c.input.value === '' ? T('tag.nomixMixed') : mixedPh;
  }
  b.addEventListener('click', function(e){
    e.preventDefault(); e.stopPropagation();
    if (c.mixed && c.input.value === '') c.nomix = !c.nomix;
    else {
      c.input.value = noMixHas(c.input.value) ? noMixDel(c.input.value) : noMixAdd(c.input.value);
      c.input.setAttribute('data-dirty', '1');
    }
    paint();
  });
  c.input.addEventListener('input', paint);
  paint();
  return b;
}

/* ---------- Cover ---------- */
var TAG_COVER_MAX = 1000;          /* longer side of a chosen image in pixels (larger ones are scaled down) */

function tagImageUrl(uri, src) {
  return TAGS + '/image?src=' + src + '&uri=' + encodeURIComponent(uri) + '&t=' + Date.now();
}

function bufToB64(buf) {
  var bytes = new Uint8Array(buf), out = '', CH = 0x8000;
  for (var i = 0; i < bytes.length; i += CH) out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(out);
}
function isJpeg(buf) { var b = new Uint8Array(buf, 0, 2); return b[0] === 0xff && b[1] === 0xd8; }

/* image (Blob) -> base64 JPEG; JPEGs up to TAG_COVER_MAX stay unchanged, everything else is re-encoded */
function tagPrepareImage(blob) {
  return new Promise(function(resolve, reject){
    var url = URL.createObjectURL(blob), img = new Image();
    img.onload = function(){
      URL.revokeObjectURL(url);
      var w = img.naturalWidth, h = img.naturalHeight, f = Math.min(1, TAG_COVER_MAX / Math.max(w, h));
      blob.arrayBuffer().then(function(buf){
        if (f === 1 && isJpeg(buf)) return resolve({b64: bufToB64(buf), w: w, h: h});
        var c = document.createElement('canvas');
        c.width = Math.round(w * f); c.height = Math.round(h * f);
        var g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);            /* PNG with transparency: white background */
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve({b64: c.toDataURL('image/jpeg', 0.9).split(',')[1], w: c.width, h: c.height});
      }, reject);
    };
    img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error(T('tag.imageUnreadable'))); };
    img.src = url;
  });
}

/* replacement cover drawn in the browser: calm random colour, album title large, album artist below (square JPEG) */
var TAG_GEN_SIZE = 1000;
function tagMakeCover(artist, album) {
  var c = document.createElement('canvas'), S = TAG_GEN_SIZE, g;
  c.width = c.height = S;
  g = c.getContext('2d');
  var hue = Math.floor(Math.random() * 360), sat = 18 + Math.random() * 17, light = 30 + Math.random() * 14;   /* muted, darkish */
  var grad = g.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, 'hsl(' + hue + ',' + sat + '%,' + (light + 6) + '%)');
  grad.addColorStop(1, 'hsl(' + ((hue + 25) % 360) + ',' + sat + '%,' + (light - 6) + '%)');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  var FONT = '-apple-system, "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif', pad = S * 0.1, maxW = S - 2 * pad;
  /* words into lines of at most maxW; the font shrinks until at most `lines` lines fit */
  function wrap(text, weight, size, min, lines) {
    var words = String(text || '').split(/\s+/).filter(Boolean), out;
    for (; size >= min; size -= 4) {
      g.font = weight + ' ' + size + 'px ' + FONT;
      out = []; var line = '';
      words.forEach(function(w){
        var t = line ? line + ' ' + w : w;
        if (line && g.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
      });
      if (line) out.push(line);
      if (out.length <= lines && out.every(function(l){ return g.measureText(l).width <= maxW; })) break;
    }
    if (out.length > lines) { out = out.slice(0, lines); out[lines - 1] += '…'; }
    return {lines: out, size: size, font: g.font};
  }
  var a = wrap(album || '?', '600', 110, 44, 4), b = artist ? wrap(artist, '400', 64, 32, 2) : {lines: [], size: 0};
  var gap = b.lines.length ? a.size * 0.6 : 0;
  var h = a.lines.length * a.size * 1.15 + gap + b.lines.length * b.size * 1.2, y = (S - h) / 2;
  g.textAlign = 'center'; g.textBaseline = 'top';
  g.fillStyle = 'rgba(255,255,255,0.94)'; g.font = a.font;
  a.lines.forEach(function(l){ g.fillText(l, S / 2, y); y += a.size * 1.15; });
  y += gap;
  g.fillStyle = 'rgba(255,255,255,0.72)'; if (b.font) g.font = b.font;
  b.lines.forEach(function(l){ g.fillText(l, S / 2, y); y += b.size * 1.2; });
  return {b64: c.toDataURL('image/jpeg', 0.9).split(',')[1], w: S, h: S};
}

function tagThumb(caption) {
  var box = document.createElement('div');
  box.className = 'tagThumb';
  var img = document.createElement('img');
  var cap = document.createElement('div');
  cap.className = 'tagThumbCap'; cap.textContent = caption;
  var none = document.createElement('div');
  none.className = 'tagThumbNone'; none.textContent = T('tag.cover.none');
  box.appendChild(img); box.appendChild(none); box.appendChild(cap);
  box.show = function(src, text){
    box.classList.remove('empty');
    img.onerror = function(){ box.classList.add('empty'); cap.textContent = caption; if (box.onEmpty) box.onEmpty(); };
    img.onload = function(){ if (text !== undefined) cap.textContent = text; else if (img.naturalWidth) cap.textContent = caption + ' · ' + img.naturalWidth + '×' + img.naturalHeight; };
    img.src = src;
  };
  return box;
}

/* area at the top of the editor: show embedded cover and folder.jpg, choose a new image, create folder.jpg,
   embed folder.jpg */
function tagCoverSection(good) {
  var uris = good.map(function(f){ return f.uri; }), first = uris[0], n = uris.length;
  var wrap = document.createElement('div');
  wrap.className = 'tagCover';
  var thumbs = document.createElement('div');
  thumbs.className = 'tagThumbs';
  var emb = tagThumb(T('tag.cover.embedded')), fol = tagThumb(T('tag.cover.inFolder'));   /* folder.jpg, cover.jpg, … as the player picks it */
  [emb, fol].forEach(function(b){                        /* tap: large, as in the file manager */
    var img = b.querySelector('img');
    img.style.cursor = 'zoom-in';
    img.addEventListener('click', function(ev){
      if (b.classList.contains('empty') || !img.src || typeof imgZoom !== 'function') return;
      ev.stopPropagation(); imgZoom(img.src, b.querySelector('.tagThumbCap').textContent);
    });
  });
  thumbs.appendChild(emb); thumbs.appendChild(fol);
  wrap.appendChild(thumbs);

  var btns = document.createElement('div');
  btns.className = 'tagCoverBtns';
  var file = document.createElement('input');
  file.type = 'file'; file.accept = 'image/*'; file.style.display = 'none';
  var pick = document.createElement('button'); pick.textContent = T('tag.cover.pick');
  var toFolder = document.createElement('button'); toFolder.textContent = T('tag.cover.toFolder');
  var fromFolder = document.createElement('button'); fromFolder.textContent = T('tag.cover.fromFolder'); fromFolder.title = T('tag.cover.fromFolderHint');
  var online = document.createElement('button'); online.textContent = T('tag.cover.online');
  var make = document.createElement('button'); make.textContent = T('tag.cover.generate'); make.title = T('tag.cover.generateHint');
  var strip = document.createElement('button'); strip.textContent = T('tag.cover.strip'); strip.title = T('tag.cover.stripHint');
  btns.appendChild(pick); btns.appendChild(online); btns.appendChild(make); btns.appendChild(toFolder); btns.appendChild(fromFolder); btns.appendChild(strip); btns.appendChild(file);
  wrap.appendChild(btns);
  var found = document.createElement('div');               /* suggestions from the online search */
  found.className = 'tagOnline'; found.style.display = 'none';
  wrap.appendChild(found);

  var opts = document.createElement('div');                 /* appears after choosing an image */
  opts.className = 'tagCoverOpts'; opts.style.display = 'none';
  function check(label, on) {
    var l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox'; c.checked = on;
    l.appendChild(c); l.appendChild(document.createTextNode(' ' + label));
    opts.appendChild(l);
    return c;
  }
  var cEmbed = check(T('tag.cover.embedIn', {n: n}), true);
  var cFolder = check(T('tag.cover.asFolder'), false);
  var why = document.createElement('div');                 /* why "into the folder" is ticked */
  why.className = 'tagCoverWhy'; why.style.display = 'none';
  opts.appendChild(why);
  var apply = document.createElement('button'); apply.className = 'tagCoverApply'; apply.textContent = T('tag.cover.apply');
  opts.appendChild(apply);
  wrap.appendChild(opts);

  var chosen = null, folderHides = null;          /* the folder's image the player shows instead of the embedded one (or null) */
  function refresh() {
    emb.show(tagImageUrl(first, 'embedded'));
    fol.show(tagImageUrl(first, 'folder'));
    folderHides = null;
    tagGetJson('/folderimage?uri=' + encodeURIComponent(first)).then(function(r){ folderHides = r && r.ok ? (r.hides || '') : null; })
      .catch(function(){ /* older service: guess from the picture below */ });
  }
  /* the files by folder, in their order: folder.jpg of each folder goes into its own files (album over CD1/CD2) */
  var byDir = {}, dirOrder = [];
  uris.forEach(function(u){
    var d = u.replace(/\/[^\/]*$/, '');
    if (!byDir[d]) { byDir[d] = []; dirOrder.push(d); }
    byDir[d].push(u);
  });
  emb.onEmpty = function(){ toFolder.disabled = true; };
  fol.onEmpty = function(){ if (dirOrder.length === 1) fromFolder.disabled = true; };
  refresh();

  pick.addEventListener('click', function(){ file.click(); });
  file.addEventListener('change', function(){
    if (!file.files || !file.files[0]) return;
    tagStatus.textContent = T('tag.cover.preparing');
    tagPrepareImage(file.files[0]).then(function(r){ useImage(r, T('tag.cover.new')); }).catch(function(e){ tagStatus.textContent = e.message; });
    file.value = '';
  });

  function useImage(r, label) {                            /* preview in the "Embedded" field, show options */
    chosen = r;
    emb.show('data:image/jpeg;base64,' + r.b64, label + ' · ' + r.w + '×' + r.h + ' · ' + Math.round(r.b64.length * 0.75 / 1024) + ' KB');
    /* the player would keep showing the old image: an image file in the folder comes before the embedded cover, and
       Volumio without its "embedded covers" setting reads only image files. Then the new one goes into the folder too */
    var folderHas = folderHides !== null ? !!folderHides : !fol.classList.contains('empty');   /* MPD alone: only cover.* */
    var off = typeof coverEmbeddedShown !== 'undefined' && !coverEmbeddedShown;
    cFolder.checked = folderHas || off;
    why.textContent = folderHas ? T('tag.cover.folderWins') : off ? T('tag.cover.embeddedOff') : '';
    why.style.display = why.textContent ? '' : 'none';
    opts.style.display = '';
    tagStatus.textContent = '';
  }

  /* Search covers online (iTunes, Last.fm, Cover Art Archive via the tag service): album artist (otherwise artist)
     and album as they currently are in the fields (change them briefly for searching, without saving); empty fields
     ("various") take the first track's value. Suggestions side by side, a tap puts the image into the preview. */
  /* album artist (otherwise artist) and album as they currently are in the fields; empty fields take the first track's value */
  function curNames() {
    var t = good[0].tags || {};
    function cur(k) { var c = tagCommon[k]; var v = c && c.input.value.trim(); return v || t[k] || ''; }
    return {artist: cur('albumartist') || cur('artist'), album: cur('album')};
  }
  /* replacement cover: each tap a new colour; saved like a chosen image (also as folder.jpg, preselected) */
  make.addEventListener('click', function(){
    var nm = curNames();
    if (!nm.album) { tagStatus.textContent = T('tag.cover.noAlbum'); return; }
    useImage(tagMakeCover(nm.artist, nm.album), T('tag.cover.generated'));
    cFolder.checked = true;
  });

  /* searchSeq: only the latest search may fill the list. An older answer, or an image of an older search that only
     arrives now, is dropped (it showed covers of another album); the cards of the old search stop loading */
  var searchSeq = 0;
  function clearFound() {
    while (found.firstChild) {
      var old = found.firstChild;
      old.onEmpty = null;
      var im = old.querySelector('img');
      if (im) { im.onload = im.onerror = null; im.removeAttribute('src'); }
      found.removeChild(old);
    }
    found.style.display = 'none';
  }
  online.addEventListener('click', function(){
    var nm = curNames(), artist = nm.artist, album = nm.album;
    if (!album) { tagStatus.textContent = T('tag.cover.noAlbum'); return; }
    var seq = ++searchSeq;
    function current() { return seq === searchSeq; }
    tagStatus.textContent = T('tag.cover.searching', {album: album});
    online.disabled = true;
    clearFound();
    tagGetJson('/coversearch?artist=' + encodeURIComponent(artist) + '&album=' + encodeURIComponent(album)).then(function(res){
      if (seq !== searchSeq) return;
      online.disabled = false;
      if (!res.ok) { tagStatus.textContent = res.error || T('tag.errorShort'); return; }
      var left = res.results.length, countText = null;     /* countText: status last set by count() */
      function count() {
        var k = found.children.length;
        if (!k) { found.style.display = 'none'; tagStatus.textContent = T('tag.cover.noneOnline'); }
        else tagStatus.textContent = T('tag.cover.suggestions', {n: k});
        countText = tagStatus.textContent;
      }
      function gone() { left--; if (tagStatus.textContent === countText) count(); }
      if (!left) { tagStatus.textContent = T('tag.cover.noneOnline'); return; }
      found.style.display = '';
      res.results.forEach(function(r){
        var src = TAGS + '/coverimage?id=' + encodeURIComponent(r.id);
        var card = tagThumb(r.source);
        card.classList.add('tagPick');
        card.onEmpty = function(){ if (!current()) return; if (card.parentNode) found.removeChild(card); gone(); };
        card.show(src);
        card.addEventListener('click', function(){
          tagStatus.textContent = T('tag.cover.preparing');
          fetch(src).then(function(x){ if (!x.ok) throw new Error(T('tag.imageNotLoadable')); return x.blob(); })
            .then(tagPrepareImage)
            .then(function(img){
              if (!current() || card.parentNode !== found) return;   /* new search started meanwhile */
              Array.prototype.forEach.call(found.children, function(c){ c.classList.toggle('on', c === card); });
              useImage(img, r.source);
            }).catch(function(e){ if (current()) tagStatus.textContent = e.message; });
        });
        found.appendChild(card);
      });
      count();
    }).catch(function(){ if (seq !== searchSeq) return; online.disabled = false; tagStatus.textContent = T('tag.serviceDown'); });
  });

  /* one /cover request; an existing folder.jpg is replaced only after asking -> res, or null when declined */
  function post(body) {
    return tagPost('/cover', body).then(function(res){
      if (res.ok || !res.exists) return res;
      return xpConfirm(T('tag.cover.exists', {n: res.exists.length})).then(function(yes){
        if (!yes) return null;
        body.overwrite = true;
        return tagPost('/cover', body);
      });
    });
  }
  /* more than TAG_PART_FIRST files: in parts under one batch (one Undo), sized by tagParts; folder.jpg once, with one
     file per folder */
  /* body.jobs [{uris, image}]: embed a different image per group of files (folder.jpg per folder), one Undo for all */
  function send(body, done) {
    tagStatus.textContent = T('tag.cover.writing');
    pick.disabled = toFolder.disabled = fromFolder.disabled = apply.disabled = true;
    var files = 0, dirs = 0, errs = [], batch = null;
    function handle(res) {
      if (!res) return;                                      /* folder.jpg kept: go on with embedding */
      if (!res.ok) throw new Error(res.error || T('tag.unknown'));
      files += (res.items || []).filter(function(r){ return r.ok && r.changed; }).length;
      dirs += (res.folders || []).filter(function(f){ return f.ok; }).length;
      errs = errs.concat((res.items || []).filter(function(r){ return !r.ok; }), (res.folders || []).filter(function(f){ return !f.ok; }));
      if (res.batch) batch = batch || res.batch;
    }
    var work, jobs = body.jobs || [{uris: body.uris, image: body.image}];
    if (body.uris.length <= TAG_PART_FIRST && jobs.length === 1) work = post({uris: body.uris, image: jobs[0].image, embed: body.embed, folder: body.folder}).then(handle);
    else {
      batch = Date.now().toString(36);
      var seen = {}, perDir = body.uris.filter(function(u){ var d = u.replace(/\/[^\/]*$/, ''); return seen[d] ? false : (seen[d] = 1); });
      work = (body.folder ? post({uris: perDir, image: body.image, embed: false, folder: true, batch: batch}).then(handle) : Promise.resolve())
        .then(function(){
          if (!body.embed) return;
          var offset = 0, all = body.uris.length;
          return jobs.reduce(function(prev, job){
            return prev.then(function(){
              return tagParts(job.uris, function(part, before){
                tagStatus.textContent = T('tag.cover.writingFiles', {done: langNum(offset + before), total: langNum(all)});
                return post({uris: part, image: job.image, embed: true, folder: false, batch: batch}).then(handle);
              }).then(function(){ offset += job.uris.length; });
            });
          }, Promise.resolve());
        });
    }
    function end() {
      pick.disabled = toFolder.disabled = fromFolder.disabled = apply.disabled = false;
      var parts2 = [];
      if (files) parts2.push(T('tag.cover.partFiles', {n: files}));
      if (dirs) parts2.push(T('tag.cover.partFolders', {n: dirs}));
      tagBatch = files || dirs ? batch : null;
      tagUndo.style.display = tagBatch ? '' : 'none';
      if (files || dirs) { if (done) done(); refresh(); tagRefreshView(); }
      return parts2;
    }
    work.then(function(){
      var p2 = end();
      tagStatus.textContent = (p2.length ? T('tag.cover.written', {parts: p2.join(', ')}) : T('tag.nothingChanged')) +
        (errs.length ? T('tag.errSuffix', {n: errs.length, error: errs[0].error}) : '');
    }).catch(function(e){
      end();
      tagStatus.textContent = e instanceof TypeError ? T('tag.serviceDown') : T('tag.error', {error: e.message});
    });
  }

  apply.addEventListener('click', function(){
    if (!chosen || (!cEmbed.checked && !cFolder.checked)) return;
    send({uris: uris, image: chosen.b64, embed: cEmbed.checked, folder: cFolder.checked},
         function(){ chosen = null; opts.style.display = 'none'; });
  });

  toFolder.addEventListener('click', function(){
    tagStatus.textContent = T('tag.cover.reading');
    fetch(tagImageUrl(first, 'embedded')).then(function(r){
      if (!r.ok) throw new Error(T('tag.cover.noEmbedded'));
      return r.blob();
    }).then(function(blob){
      return blob.arrayBuffer().then(function(buf){            /* take JPEG unchanged, otherwise convert */
        return isJpeg(buf) ? {b64: bufToB64(buf)} : tagPrepareImage(blob);
      });
    }).then(function(r){
      send({uris: uris, image: r.b64, embed: false, folder: true});
    }).catch(function(e){ tagStatus.textContent = e.message; });
  });

  /* the other way round: folder.jpg as embedded cover into the files; each folder's image into its own files,
     files in a folder without folder.jpg stay as they are. Large images are scaled down like a chosen image */
  fromFolder.addEventListener('click', function(){
    tagStatus.textContent = T('tag.cover.reading');
    fromFolder.disabled = true;
    dirOrder.reduce(function(prev, d){
      return prev.then(function(jobs){
        return fetch(tagImageUrl(byDir[d][0], 'folder')).then(function(r){
          if (!r.ok) return jobs;                                /* no folder.jpg here */
          return r.blob().then(tagPrepareImage).then(function(img){ jobs.push({uris: byDir[d], image: img.b64}); return jobs; });
        });
      });
    }, Promise.resolve([])).then(function(jobs){
      fromFolder.disabled = false;
      if (!jobs.length) { tagStatus.textContent = T('tag.cover.noFolder'); return; }
      var list = [];
      jobs.forEach(function(j){ list = list.concat(j.uris); });
      (list.length < n ? xpConfirm(T('tag.cover.fromFolderSome', {n: list.length, k: n - list.length})) : Promise.resolve(true)).then(function(yes){
        if (!yes) { tagStatus.textContent = ''; return; }
        send({uris: list, embed: true, folder: false, jobs: jobs});
      });
    }).catch(function(e){
      fromFolder.disabled = false;
      tagStatus.textContent = e instanceof TypeError ? T('tag.serviceDown') : e.message;
    });
  });

  /* all embedded images out of the files; the tag service saves each into the folder first (folder.jpg, back.jpg, …).
     DSF: MPD 0.20 drops all tags of a file whose tag block is larger than 1 MB, which big covers cause */
  strip.addEventListener('click', function(){
    xpConfirm(T('tag.cover.stripConfirm', {n: n})).then(function(yes){
      if (!yes) return;
      var batch = Date.now().toString(36), files = 0, saved = 0, errs = [];
      pick.disabled = toFolder.disabled = fromFolder.disabled = apply.disabled = strip.disabled = true;
      tagStatus.textContent = T('tag.cover.stripping');
      function next() {
        return tagParts(uris, function(part, before, total){
          if (total > part.length) tagStatus.textContent = T('tag.cover.strippingFiles', {done: langNum(before), total: langNum(total)});
          return tagPost('/cover', {uris: part, strip: true, batch: batch}).then(function(res){
            if (!res.ok) throw new Error(res.error || T('tag.unknown'));
            files += (res.items || []).filter(function(r){ return r.ok && r.changed; }).length;
            saved += (res.saved || []).length;
            errs = errs.concat((res.items || []).filter(function(r){ return !r.ok; }));
          });
        });
      }
      function end() {
        pick.disabled = toFolder.disabled = fromFolder.disabled = apply.disabled = strip.disabled = false;
        tagBatch = files ? batch : null;
        tagUndo.style.display = tagBatch ? '' : 'none';
        if (files) { refresh(); tagRefreshView(); }
      }
      next().then(function(){
        end();
        tagStatus.textContent = (files ? T('tag.cover.stripped', {n: files, k: saved}) : T('tag.cover.stripNone')) +
          (errs.length ? T('tag.errSuffix', {n: errs.length, error: errs[0].error}) : '');
      }).catch(function(e){
        end();
        tagStatus.textContent = e instanceof TypeError ? T('tag.serviceDown') : T('tag.error', {error: e.message});
      });
    });
  });

  return wrap;
}

/* ---------- Bulk editing (all tracks of an artist or an album) ---------- */
var TAG_BULK_FIELDS = [['artist', T('tag.field.artist')], ['albumartist', T('tag.field.albumartist')], ['album', T('tag.field.album')],
                       ['title', T('tag.field.title')], ['genre', T('tag.field.genre')], ['date', T('tag.field.year')], ['composer', T('tag.field.composer')],
                       ['language', T('tag.field.language')],               /* language of the lyrics: e.g. a whole artist at once */
                       ['comment', T('tag.field.comment')]];                 /* comment: e.g. NoMix (nomix.js) */
var TAG_BULK_ACTIONS = [['set', T('tag.bulk.set')], ['replace', T('tag.bulk.replace')], ['split', T('tag.bulk.split')]].concat(
  TEXT_FUNCS.map(function(f){ return [f[0], f[1]]; }));
var TAG_TRACK_ACTIONS = [['number', T('tag.bulk.number')], ['numberRandom', T('tag.bulk.numberRandom')]];
/* sources that are not tags: the file name, or the path with the file name (both without extension); only for splitting */
var TAG_FILE_FIELDS = [['@file', T('tag.bulk.fieldFile')], ['@path', T('tag.bulk.fieldPath')]];
var TAG_SPLIT_ACTIONS = [['split', T('tag.bulk.split')]];   /* field "Track number" (bulk editing from the album editor) */
var TAG_CHUNK = 100;                                 /* files per request to the tag service */
var TAG_WRITE_CHUNK = 20;                            /* files per write request: rewriting m4a on a NAS is slow, and
                                                        Safari gives up on a request that stays silent for about a minute */
var TAG_RETRY = [5000, 15000, 30000];                /* waits before repeating a request after a network error */

var artName = '', artFiles = [], artBad = [];         /* artFiles: [{uri, tags}]; artBad: unreadable [{uri, error}] */
var artSeq = 0;                                       /* discards answers for a previously opened editor */
var artUi = null;                                     /* input elements of the view */
var artChanges = [];                                  /* preview: [{from, to, tags:{field:value}, files:[f], check}] */
var artReload = null;                                 /* reloads the editor after undo */
var artUris = null;                                   /* bulk editing of given files (album editor): their order, for numbering */
var artPreset = null;                                 /* preset {field, value} (genre suggestion from the check) */
var TAG_LABELS = {title: T('tag.field.title'), track: T('tag.field.track')};
TAG_COMMON.forEach(function(fd){ TAG_LABELS[fd[0]] = fd[1]; });

function tagSelect(list, value) {
  var sel = document.createElement('select');
  sel.className = 'tagSel';
  list.forEach(function(x){
    var o = document.createElement('option');
    o.value = x[0]; o.textContent = x[1];
    sel.appendChild(o);
  });
  if (value) sel.value = value;
  return sel;
}

var TAG_GET_TIMEOUT = 45000;                         /* a hanging service does not leave the page spinning forever */
function tagGetJson(route) {
  /* after the time limit the request itself is dropped too, not only the wait for it (it would hold one of the browser's
     few connections to the player) */
  var ac = typeof AbortController === 'function' ? new AbortController() : null;
  var p = withTimeout(tagFetchRetry(TAGS + route, ac ? {signal: ac.signal} : undefined).then(tagJson), TAG_GET_TIMEOUT);
  if (ac) p.catch(function(e){ if (e && e.message === 'timeout') ac.abort(); });
  return p;
}

/* whenTags(fn): fn(health) as soon as the tag service answers. One shared request for all parts; without an answer
   retry later (5 s, 10 s, … up to 1 min) and when returning to the page, e.g. when the iPad loads faster than the
   player after a power cut */
var tagsHealth = null, tagsWaiters = [], tagsChecking = false, tagsRetry = null, tagsTries = 0;
/* the drive of a library path: INTERNAL, USB/<x>, NAS/<x>, or USB / NAS itself when the tag service reports the place as
   one drive (health.drives, Dateimanager lists; tags/drives.js: on the Mac USB is often one music folder) */
var libWholeDrives = [], libSplitDrives = [];          /* split: INTERNAL holding several music folders, each a drive */
function libDriveParts(parts) {
  if (parts[0] === 'INTERNAL') return libSplitDrives.indexOf('INTERNAL') >= 0 ? 2 : 1;
  return libWholeDrives.indexOf(parts[0]) >= 0 ? 1 : 2;
}
function libDrive(rel) { var p = String(rel).split('/'); return p.slice(0, libDriveParts(p)).join('/'); }
function libDrivesSet(list, split) {
  if (Array.isArray(list)) libWholeDrives = list.map(String);
  if (Array.isArray(split)) libSplitDrives = split.map(String);
}
function whenTags(fn) {
  if (tagsHealth) return fn(tagsHealth);
  tagsWaiters.push(fn);
  tagsCheck();
}
function tagsCheck() {
  if (tagsHealth || tagsChecking) return;
  tagsChecking = true; clearTimeout(tagsRetry);
  withTimeout(tagGetJson('/health'), 5000).then(function(r){
    tagsChecking = false;
    if (!r || !r.ok) throw new Error('kein Tag-Dienst');
    tagsHealth = r;
    libDrivesSet(r.drives, r.split);
    var list = tagsWaiters; tagsWaiters = [];
    list.forEach(function(f){ try { f(r); } catch (e) { console.error(e); } });
  }).catch(function(){
    tagsChecking = false;
    if (!tagsHealth) tagsRetry = setTimeout(tagsCheck, Math.min(60000, 5000 * Math.pow(2, tagsTries++)));
  });
}
document.addEventListener('visibilitychange', function(){ if (!document.hidden && !tagsHealth && tagsWaiters.length) { tagsTries = 0; tagsCheck(); } });
function tagPostJson(route, body) { return tagPost(route, body); }

/* writing many files (covers): in parts that each stay well below the 60 s after which Safari and the Mac app give up on a
   request ("Tag-Dienst nicht erreichbar", while the service goes on writing). Starts with TAG_PART_FIRST files, then sizes
   each part from the time per file so far (big 24/96 FLACs on USB 2: seconds per file; MP3s: a few ms) -> Promise.
   fn(part, done, total): done = files finished before this part */
var TAG_PART_MS = 20000, TAG_PART_FIRST = 1, TAG_PART_MAX = 100;   /* first part 1: a big FLAC takes 10-20 s with the paced writing */
function tagParts(list, fn) {
  var i = 0, ms = 0, n = 0;
  function size() {
    if (!n) return TAG_PART_FIRST;
    return Math.max(1, Math.min(TAG_PART_MAX, Math.floor(TAG_PART_MS / Math.max(ms / n, 1))));
  }
  function step() {
    if (i >= list.length) return Promise.resolve();
    var part = list.slice(i, i + size()), before = i, t0 = Date.now();
    i += part.length;
    return Promise.resolve(fn(part, before, list.length)).then(function(){ ms += Date.now() - t0; n += part.length; return step(); });
  }
  return step();
}

/* process a list in chunks one after another; fn(chunk) -> Promise */
function tagInChunks(list, size, fn) {
  var i = 0;
  function step() {
    if (i >= list.length) return Promise.resolve();
    var part = list.slice(i, i + size);
    i += part.length;
    return fn(part, i).then(step);
  }
  return step();
}

/* tagPost, but repeat it after a network error (screen locked, Wi-Fi gone, tag service restarting).
   Safe for /write: files already written come back as unchanged, and the change log keeps them under the same batch */
function tagPostRetry(route, body) {
  var n = 0;
  function attempt() {
    return tagPost(route, body).catch(function(e){
      if (!(e instanceof TypeError) || n >= TAG_RETRY.length) throw e;
      tagStatus.textContent = T('tag.retrying');
      return new Promise(function(ok){ setTimeout(ok, TAG_RETRY[n++]); }).then(attempt);
    }).then(function(res){ if (res && n) res.retried = true; return res; });
  }
  return attempt();
}

function tagBulkStart(heading) {
  tagMode = 'artist';
  var seq = ++artSeq;
  artFiles = []; artBad = []; artChanges = []; artUi = null;
  document.getElementById('tagTitle').textContent = heading;
  tagBatch = null; tagUndo.style.display = 'none'; tagSave.disabled = true; tagSave.textContent = T('tag.save');
  tagStatus.textContent = '';
  overlayTags.classList.add('on');
  return seq;
}

function tagBulkFail(seq, e) {
  if (e.message === 'abgebrochen' || seq !== artSeq) return;
  tagMsg(e instanceof TypeError ? T('tag.serviceDownPort', {port: (window.APP_CONFIG && window.APP_CONFIG.TAGS_PORT) || 8766})
                                : T('tag.error', {error: e.message}));
}

/* read the files' tags in chunks, then show bulk editing */
function tagBulkLoad(seq, uris) {
  return tagInChunks(uris, TAG_CHUNK * 2, function(part, done){
    if (seq !== artSeq) return Promise.reject(new Error('abgebrochen'));
    tagMsg(T('tag.readingProgress', {done: langNum(Math.min(done, uris.length)), total: langNum(uris.length)}), true);
    return tagPost('/read', {uris: part}).then(function(r){
      if (!r.ok) throw new Error(r.error || T('tag.readFailed'));
      r.items.forEach(function(it){
        if (it.ok) artFiles.push({uri: it.uri, tags: it.tags || {}}); else artBad.push({uri: it.uri, error: it.error || ''});
      });
    });
  }).then(function(){ if (seq === artSeq) artistRender(); });
}

/* all local tracks of an artist (pen in the artist view) */
function openArtistEditor(name) {
  var seq = tagBulkStart(name);
  artName = name; artUris = null;
  artReload = function(){ openArtistEditor(name); };
  tagMsg(T('tag.searchingTracks'), true);
  tagGetJson('/artist?name=' + encodeURIComponent(name)).then(function(res){
    if (!res.ok) throw new Error(res.error || T('tag.searchFailed'));
    if (!res.files.length) { tagMsg(T('tag.noArtistTracks')); return; }
    return tagBulkLoad(seq, res.files);
  }).catch(function(e){ tagBulkFail(seq, e); });
}

/* specific files, e.g. an album ("Bulk edit" button in the album editor);
   preset {field, value}: preset the field to "Set" with this value and show the preview right away */
function openBulkEditor(uris, heading, preset) {
  var seq = tagBulkStart(heading);
  artPreset = preset || null;
  artUris = uris.slice();
  artReload = function(){ openBulkEditor(uris, heading); };
  tagBulkLoad(seq, uris).catch(function(e){ tagBulkFail(seq, e); });
}

/* readable reason for a file the tag service could not read (its errors are short English texts) */
var TAG_EXT_RE = /\.(m4a|mp4|m4b|flac|mp3|dsf)$/i;   /* same list as EXT_RE in tags/tag-service.js */
function tagWhy(uri, error) {
  var ext = (String(uri).match(/\.([^.\/]+)$/) || [])[1];
  if (!TAG_EXT_RE.test(uri)) return T('tag.why.format', {ext: ext ? '.' + ext.toLowerCase() : '?'});
  if (error === 'file not found') return T('tag.why.missing');
  if (error === 'path not allowed') return T('tag.why.path');
  if (/permission denied|EACCES|EPERM/i.test(error)) return T('tag.why.perm');
  if (/timeout/i.test(error)) return T('tag.why.timeout');
  return T('tag.why.broken', {error: error || '?'});
}

/* collapsible list of the unreadable files with folder, file name and reason */
function tagBadList(bad) {
  var box = document.createElement('details');
  box.className = 'tagBad';
  var sum = document.createElement('summary');
  sum.textContent = T('tag.bulk.showUnreadable');
  box.appendChild(sum);
  bad.forEach(function(f){
    var row = document.createElement('div');
    row.className = 'tagRow err';
    var name = document.createElement('div');
    name.className = 'tagBadName';
    name.textContent = String(f.uri).split('/').slice(-2).join(' / ');
    name.title = f.uri;
    var why = document.createElement('div');
    why.textContent = tagWhy(f.uri, f.error);
    row.appendChild(name); row.appendChild(why);
    box.appendChild(row);
  });
  return box;
}

function artistRender() {
  tagBusy('');
  while (tagBody.firstChild) tagBody.removeChild(tagBody.firstChild);
  var albums = {};
  artFiles.forEach(function(f){ albums[(f.tags.album || '').toLowerCase()] = true; });
  var n = Object.keys(albums).length;
  var info = document.createElement('div');
  info.className = 'tagInfo';
  info.textContent = T('tag.bulk.info', {tracks: T('tag.bulk.tracks', {n: artFiles.length}), albums: T('tag.bulk.albums', {n: n})}) +
    (artBad.length ? T('tag.bulk.unreadable', {n: artBad.length}) : '');
  tagBody.appendChild(info);
  if (artBad.length) tagBody.appendChild(tagBadList(artBad));

  var ui = artUi = {
    field: tagSelect((artUris ? TAG_BULK_FIELDS.concat([['track', T('tag.bulk.fieldTrack')]]) : TAG_BULK_FIELDS).concat(TAG_FILE_FIELDS), artUi ? artUi.field.value : 'artist'),
    action: tagSelect(TAG_BULK_ACTIONS, artUi ? artUi.action.value : 'words'),
    value: tagInput(''), find: tagInput(''), repl: tagInput(''), pattern: tagInput(artUi ? artUi.pattern.value : '%TITLE% - %ARTIST%'),
    preview: document.createElement('button'),
    list: document.createElement('div')
  };
  if (!ui.field.value) ui.field.value = 'artist';          /* track number from the album editor, now elsewhere */
  ui.value.placeholder = T('tag.bulk.valuePh');
  ui.find.placeholder = T('tag.bulk.findPh');
  ui.repl.placeholder = T('tag.bulk.replPh');
  var genreMenu = tagGenreMenu(ui.value), langMenu = tagLangMenu(ui.value);
  var menus = document.createDocumentFragment(); menus.appendChild(genreMenu); menus.appendChild(langMenu);
  var fValue = tagField(T('tag.bulk.value'), ui.value, menus), fFind = tagField(T('tag.bulk.find'), ui.find), fRepl = tagField(T('tag.bulk.repl'), ui.repl);
  var fPattern = tagField(T('tag.bulk.pattern'), ui.pattern, tagPatternMenu(ui.pattern));
  var hint = document.createElement('div');
  hint.className = 'tagHint';
  hint.textContent = T('tag.bulk.patternHint');
  fPattern.appendChild(hint);
  var fField = tagField(T('tag.bulk.field'), ui.field);
  tagBody.appendChild(fField);
  tagBody.appendChild(tagField(T('tag.bulk.action'), ui.action));
  tagBody.appendChild(fValue); tagBody.appendChild(fFind); tagBody.appendChild(fRepl); tagBody.appendChild(fPattern);
  ui.preview.className = 'tagBtn'; ui.preview.textContent = T('tag.bulk.preview');
  tagBody.appendChild(ui.preview);
  ui.list.className = 'tagPreview';
  tagBody.appendChild(ui.list);

  /* the actions depend on the field: the track number (album editor only) can only be renumbered */
  function actions() {
    var list = ui.field.value === 'track' ? TAG_TRACK_ACTIONS : ui.field.value.charAt(0) === '@' ? TAG_SPLIT_ACTIONS : TAG_BULK_ACTIONS, keep = ui.action.value;
    if (ui.action.list === list) return;
    ui.action.list = list;
    while (ui.action.firstChild) ui.action.removeChild(ui.action.firstChild);
    list.forEach(function(x){ var o = document.createElement('option'); o.value = x[0]; o.textContent = x[1]; ui.action.appendChild(o); });
    ui.action.value = list.some(function(x){ return x[0] === keep; }) ? keep : list[0][0];
  }
  function sync() {
    actions();
    var a = ui.action.value;
    fValue.style.display = a === 'set' ? '' : 'none';
    genreMenu.style.display = ui.field.value === 'genre' ? '' : 'none';
    langMenu.style.display = ui.field.value === 'language' ? '' : 'none';
    fFind.style.display = fRepl.style.display = a === 'replace' ? '' : 'none';
    fPattern.style.display = a === 'split' ? '' : 'none';
    fField.firstChild.textContent = a === 'split' ? T('tag.bulk.fieldSplit') : T('tag.bulk.field');
    hint.textContent = T('tag.bulk.patternHint') + (ui.field.value === '@path' ? ' ' + T('tag.bulk.pathHint') : '');
    artChanges = []; ui.list.innerHTML = ''; tagSave.disabled = true; tagStatus.textContent = '';
  }
  ui.field.addEventListener('change', function(){ if (ui.field.value === 'language') ui.action.value = 'set'; });   /* before sync */
  [ui.field, ui.action].forEach(function(el){ el.addEventListener('change', sync); });
  [ui.value, ui.find, ui.repl, ui.pattern].forEach(function(el){ el.addEventListener('input', function(){
    if (artChanges.length) { artChanges = []; ui.list.innerHTML = ''; tagSave.disabled = true; tagStatus.textContent = ''; }
  }); });
  ui.preview.addEventListener('click', artistPreview);
  sync();
  if (artPreset) {
    ui.field.value = artPreset.field; ui.action.value = 'set'; sync();
    ui.value.value = artPreset.value || '';
    artPreset = null;
    if (ui.value.value) artistPreview(); else ui.value.focus();
  }
}

/* patterns saved with before (tag service GET/POST /patterns), as a menu next to the pattern field like "Main genre";
   own input is always possible and is remembered after saving */
var tagPatterns = null;
function tagPatternMenu(input) {
  var sel = document.createElement('select');
  sel.className = 'tagAa tagGenre';
  sel.title = T('tag.bulk.patternsHint');
  function fill(list) {
    while (sel.firstChild) sel.removeChild(sel.firstChild);
    [''].concat(list).forEach(function(p){
      var o = document.createElement('option'); o.value = p; o.textContent = p || T('tag.bulk.patterns'); sel.appendChild(o);
    });
    sel.disabled = !list.length;
  }
  fill(tagPatterns || []);
  tagGetJson('/patterns').then(function(r){ if (r && r.ok) { tagPatterns = r.patterns; fill(tagPatterns); } }).catch(function(){});
  sel.addEventListener('click', function(e){ e.stopPropagation(); });
  sel.addEventListener('change', function(){
    var p = sel.value;
    sel.value = '';
    if (!p) return;
    input.value = p;
    input.dispatchEvent(new Event('input'));
  });
  return sel;
}
function tagPatternRemember(pat) {
  if (!pat) return;
  tagPost('/patterns', {pattern: pat}).then(function(r){ if (r && r.ok) tagPatterns = r.patterns; }).catch(function(){});
}

/* new value of a field after the chosen action */
function artistNewValue(old) {
  var a = artUi.action.value;
  if (a === 'set') return artUi.value.value.trim();
  if (a === 'replace') return textReplace(old, artUi.find.value, artUi.repl.value);
  return textFunc(a)(old);
}

/* changed fields from split values -> {tags, label} or null */
function artistSplitTags(f, values) {
  var tags = {}, parts = [];
  Object.keys(values).forEach(function(k){
    if (values[k] === (f.tags[k] || '')) return;
    tags[k] = values[k];
    parts.push((TAG_LABELS[k] || k) + ': ' + (values[k] || T('tag.empty')));
  });
  return parts.length ? {tags: tags, label: parts.join(' · ')} : null;
}

/* changes to one file after the chosen action -> [{from, to, tags}] (empty: no change);
   when splitting, null if the pattern does not match; ambiguous: two mutually exclusive variants */
function artistChanges(f, field, pat) {
  var from = field.charAt(0) === '@' ? tagFileText(f.uri, field, pat) : f.tags[field] || '';
  if (pat) {
    var r = textSplit(from, pat);
    if (!r) return null;
    var a = artistSplitTags(f, r.tags);
    if (!r.ambiguous) return a ? [{from: from, to: a.label, tags: a.tags}] : [];
    var b = artistSplitTags(f, r.alt), out = [];
    if (a) out.push({from: from, to: a.label, tags: a.tags, ambiguous: 1});
    if (b) out.push({from: from, to: b.label, tags: b.tags, ambiguous: 2});
    return out;
  }
  var to = artistNewValue(from);
  if (to === from) return [];
  var t = {}; t[field] = to;
  return [{from: from, to: to, tags: t}];
}

/* file name without extension (@file), or path and file name (@path): only as many folders from the end as the pattern
   has "/" ("%ARTIST%/%ALBUM%/%TRACK% %TITLE%" -> "Artist/Album/01 Title"), so leading folders never need %DUMMY% */
function tagFileText(uri, field, pat) {
  var parts = String(uri || '').replace(/^music-library\//, '').split('/'), name = parts.pop().replace(/\.[^.]+$/, '');
  if (field === '@file') return name;
  var k = pat && pat.slashes ? Math.min(pat.slashes, parts.length) : parts.length;
  return parts.slice(parts.length - k).concat([name]).join('/');
}

/* numbering: the n-th track (from 0) gets "01" … "09", "10" … */
function artistNumber(f, n) {
  var from = f.tags.track || '', to = (n < 9 ? '0' : '') + (n + 1);
  return to === from ? [] : [{from: from, to: to, tags: {track: to}}];
}

/* compute changes and show them grouped (same change "old -> new" = one row) */
function artistPreview() {
  var field = artUi.field.value, action = artUi.action.value, groups = {}, order = [], pat = null, skipped = 0;
  if (action === 'replace' && !artUi.find.value) { tagStatus.textContent = T('tag.bulk.findMissing'); return; }
  if (action === 'split') {
    pat = textPattern(artUi.pattern.value);
    if (pat.error) { tagStatus.textContent = T('tag.bulk.patternError', {error: pat.error}); return; }
    pat.slashes = (artUi.pattern.value.match(/\//g) || []).length;        /* folders of the path the pattern covers */
  }
  var files = artFiles;
  if (action === 'number') {                              /* 01, 02 … in the order of the album editor */
    files = artFiles.slice().sort(function(a, b){ return artUris.indexOf(a.uri) - artUris.indexOf(b.uri); });
  } else if (action === 'numberRandom') {                 /* 01 … n in a random order (a folder of collected tracks); new on every preview */
    files = artFiles.slice();
    for (var k = files.length - 1; k > 0; k--) { var j = Math.floor(Math.random() * (k + 1)), x = files[k]; files[k] = files[j]; files[j] = x; }
  }
  files.forEach(function(f, n){
    var cs = action === 'number' || action === 'numberRandom' ? artistNumber(f, n) : artistChanges(f, field, pat);
    if (!cs) { skipped++; return; }
    cs.forEach(function(c){
      var key = c.ambiguous ? n + '\u0000' + c.ambiguous : c.from + '\u0000' + c.to;    /* do not merge variants */
      if (!groups[key]) { c.files = []; groups[key] = c; order.push(key); }
      groups[key].files.push(f);
    });
  });
  artChanges = order.map(function(k){ return groups[k]; });
  artChanges.forEach(function(g, k){ g.order = k; });
  if (action !== 'number' && action !== 'numberRandom') artChanges.sort(function(x, y){ return x.from.localeCompare(y.from) || x.order - y.order; });
  var list = artUi.list;
  list.innerHTML = '';
  if (skipped) list.appendChild(browseNote(T('tag.bulk.skipped', {n: skipped})));
  if (!artChanges.length) { list.appendChild(browseNote(T('tag.bulk.noChanges'))); tagSave.disabled = true; tagStatus.textContent = ''; return; }
  artChanges.forEach(function(g, k){
    var row = document.createElement('label');
    row.className = 'tagChange' + (g.ambiguous ? ' unsure' : '');
    g.check = document.createElement('input');
    g.check.type = 'checkbox'; g.check.checked = !g.ambiguous;      /* ambiguous: check only after review */
    g.check.addEventListener('change', function(){
      if (g.ambiguous && g.check.checked) {                      /* only one of the two variants */
        var other = artChanges[g.ambiguous === 1 ? k + 1 : k - 1];
        if (other && other.files[0] === g.files[0] && other.ambiguous) other.check.checked = false;
      }
      artistCount();
    });
    var txt = document.createElement('div');
    txt.className = 'tagChangeText';
    var a = document.createElement('div'); a.className = 'tagOld' + (field.charAt(0) === '@' ? ' tagSrc' : ''); a.textContent = g.from || T('tag.empty');   /* file name: stays */
    var b = document.createElement('div'); b.className = 'tagNew'; b.textContent = '→ ' + (g.to || T('tag.empty'));
    txt.appendChild(a); txt.appendChild(b);
    var sub = document.createElement('div');
    sub.className = 'tagChangeSub';
    sub.textContent = (g.ambiguous ? T('tag.bulk.ambiguous', {k: g.ambiguous}) : '') + (g.files.length > 1 ? T('tag.bulk.tracks', {n: g.files.length})
      : (field === 'title' || field.charAt(0) === '@' ? (g.files[0].tags.album || '') : (g.files[0].tags.title || '')));
    if (sub.textContent) txt.appendChild(sub);
    row.appendChild(g.check); row.appendChild(txt);
    list.appendChild(row);
    if (g.files.length > 1) artistAlbums(g, txt, list);
  });
  artistCount();
}

/* fold-out under a change: the albums it affects ("Album · Artist (5 tracks)"), each with a checkbox (unticked albums stay
   as they are, g.off) and its tracks on a tap */
function artistAlbums(g, txt, list) {
  var dirs = {}, order = [];
  g.files.forEach(function(f){
    var d = f.uri.replace(/\/[^\/]*$/, '');
    if (!dirs[d]) { dirs[d] = []; order.push(d); }
    dirs[d].push(f);
  });
  g.off = {};
  var box = document.createElement('div');
  box.className = 'tagAlbums';
  box.style.display = 'none';
  var tog = document.createElement('div');
  tog.className = 'tagAlbToggle';
  function label() { tog.textContent = (box.style.display === 'none' ? '\u25b8 ' : '\u25be ') + T('tag.bulk.albums', {n: order.length}); }
  tog.addEventListener('click', function(ev){
    ev.preventDefault(); ev.stopPropagation();          /* inside the <label>: not the change's checkbox */
    box.style.display = box.style.display === 'none' ? '' : 'none';
    label();
  });
  label();
  txt.appendChild(tog);
  order.sort(function(a, b){ return a.localeCompare(b); }).forEach(function(d){
    var fs = dirs[d], t = fs[0].tags || {};
    var row = document.createElement('div'); row.className = 'tagAlb';
    var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true;
    cb.addEventListener('change', function(){ if (cb.checked) delete g.off[d]; else g.off[d] = true; row.classList.toggle('off', !cb.checked); artistCount(); });
    var name = document.createElement('div'); name.className = 'tagAlbName';
    name.textContent = (t.album || d.replace(/^.*\//, '')) + ((t.albumartist || t.artist) ? ' · ' + (t.albumartist || t.artist) : '') +
                       ' (' + T('browse.trackCount', {n: fs.length}) + ')';
    var tracks = document.createElement('div'); tracks.className = 'tagAlbTracks'; tracks.style.display = 'none';
    fs.forEach(function(f){ tracks.appendChild(histEl('div', '', (f.tags && f.tags.title) || f.uri.replace(/^.*\//, ''))); });
    name.addEventListener('click', function(){ tracks.style.display = tracks.style.display === 'none' ? '' : 'none'; });
    var wrap = document.createElement('div'); wrap.className = 'tagAlbText';
    wrap.appendChild(name); wrap.appendChild(tracks);
    row.appendChild(cb); row.appendChild(wrap);
    box.appendChild(row);
  });
  list.appendChild(box);
}

function artistSelected() {
  var items = [];
  artChanges.forEach(function(g){
    if (!g.check.checked) return;
    g.files.forEach(function(f){
      if (g.off && g.off[f.uri.replace(/\/[^\/]*$/, '')]) return;     /* album unticked in the fold-out */
      items.push({uri: f.uri, tags: g.tags, file: f});
    });
  });
  return items;
}

function artistCount() {
  var n = artistSelected().length;
  tagSave.disabled = !n;
  tagStatus.textContent = n ? T('tag.bulk.willChange', {n: n}) : T('tag.bulk.noneSelected');
}

/* saving in chunks still running: leaving the page (reload, closing the tab) would stop it halfway, so the browser asks first.
   Closing the overlay is fine, saving goes on in the background */
var tagWriting = 0;
window.addEventListener('beforeunload', function(ev){
  if (!tagWriting) return;
  ev.preventDefault();
  ev.returnValue = '';
});

/* write in chunks (shared ID for undo), have MPD rescan only once at the end */
function artistSave() {
  var items = artistSelected();
  if (!items.length) return;
  var batch = Date.now().toString(36), changed = [], errs = [];
  var pat = artUi.action.value === 'split' ? artUi.pattern.value.trim() : '';   /* remembered once something was written */
  tagSave.disabled = true; artUi.preview.disabled = true;
  tagWriting++;
  tagInChunks(items, TAG_WRITE_CHUNK, function(part, done){
    tagStatus.textContent = T('tag.savingProgress', {done: langNum(Math.min(done, items.length)), total: langNum(items.length)});
    return tagPostRetry('/write', {items: part.map(function(it){ return {uri: it.uri, tags: it.tags}; }), batch: batch, scan: false})
      .then(function(res){
        if (!res.ok) throw new Error(res.error || T('tag.writeFailed'));
        res.items.forEach(function(r, k){
          var it = part[k];
          if (!r.ok) { errs.push(r.error); return; }
          if (!r.changed && res.retried) changed.push(it.uri);   /* may have been written by the lost first attempt */
          if (r.changed) { changed.push(it.uri); Object.keys(r.after || {}).forEach(function(f){ it.file.tags[f] = r.after[f]; }); }
        });
      });
  }).then(function(){
    return changed.length ? tagPost('/scan', {uris: changed}).catch(function(){ return {ok: false}; }) : {ok: true};
  }).then(function(scan){
    tagBatch = changed.length ? batch : null;
    tagUndo.style.display = tagBatch ? '' : 'none';
    if (changed.length) tagPatternRemember(pat);
    artistRender();
    tagStatus.textContent = (changed.length ? T('tag.filesChanged', {n: changed.length}) : T('tag.nothingChanged')) +
      (errs.length ? T('tag.errSuffix', {n: errs.length, error: errs[0]}) : '') +
      (changed.length && !(scan && scan.ok && scan.scan !== false) ? T('tag.rescanHint') : '');
    if (changed.length) tagRefreshView();
  }).catch(function(e){
    tagBatch = changed.length ? batch : null;            /* what was already written stays undoable */
    tagUndo.style.display = tagBatch ? '' : 'none';
    artUi.preview.disabled = false;
    tagStatus.textContent = (e instanceof TypeError ? T('tag.serviceDown') : T('tag.error', {error: e.message})) +
      (changed.length ? T('tag.alreadyChanged', {n: changed.length}) : '');
    if (changed.length) tagPost('/scan', {uris: changed}).catch(function(){});
  }).then(function(){ tagWriting--; });
}

/* large album (more than TAG_ALBUM_PARTS tracks): write in parts under one batch (one Undo), then let MPD rescan once */
var TAG_ALBUM_PARTS = 100;
function tagSaveParts(items) {
  var batch = Date.now().toString(36), changed = [], errs = [];
  tagSave.disabled = true;
  tagWriting++;
  tagInChunks(items, TAG_WRITE_CHUNK, function(part, done){
    tagStatus.textContent = T('tag.savingProgress', {done: langNum(Math.min(done, items.length)), total: langNum(items.length)});
    return tagPostRetry('/write', {items: part, batch: batch, scan: false}).then(function(res){
      if (!res.ok) throw new Error(res.error || T('tag.writeFailed'));
      res.items.forEach(function(r, k){
        if (!r.ok) errs.push(r.error); else if (r.changed || res.retried) changed.push(part[k].uri);
      });
    });
  }).then(function(){
    return changed.length ? tagPost('/scan', {uris: changed}).catch(function(){ return {ok: false}; }) : {ok: true};
  }).then(function(scan){
    tagBatch = changed.length ? batch : null;
    tagUndo.style.display = tagBatch ? '' : 'none';
    tagStatus.textContent = (changed.length ? T('tag.filesChanged', {n: changed.length}) : T('tag.nothingChanged')) +
      (errs.length ? T('tag.errSuffix', {n: errs.length, error: errs[0]}) : '') +
      (changed.length && !(scan && scan.ok && scan.scan !== false) ? T('tag.rescanHint') : '');
    if (changed.length) tagRefreshView();
  }).catch(function(e){
    tagBatch = changed.length ? batch : null;            /* what was already written stays undoable */
    tagUndo.style.display = tagBatch ? '' : 'none';
    tagStatus.textContent = (e instanceof TypeError ? T('tag.serviceDown') : T('tag.error', {error: e.message})) +
      (changed.length ? T('tag.alreadyChanged', {n: changed.length}) : '');
    if (changed.length) tagPost('/scan', {uris: changed}).catch(function(){});
  }).then(function(){ tagWriting--; tagSave.disabled = false; });
}

/* after changes, reload the view as soon as MPD has rescanned the files */
function tagRefreshView() {
  setTimeout(function(){
    if (overlayBrowse.classList.contains('on') && browseStack.length) browseRender(true);   /* stay at the position */
    if (overlayQueue.classList.contains('on')) loadQueue();
    if (overlaySearch.classList.contains('on') && searchQuery) doSearch(searchQuery);
    lastKey = null; lastLyrKey = null;               /* player: fetch info and lyrics again with the new tags */
  }, 4000);
}

tagSave.addEventListener('click', function(){
  if (tagMode === 'artist') return artistSave();
  var all = tagCollect();
  if (all.length > TAG_ALBUM_PARTS) return tagSaveParts(all);
  tagSave.disabled = true; tagStatus.textContent = T('tag.saving');
  tagPost('/write', {items: tagCollect()}).then(function(res){
    if (!res.ok) { tagStatus.textContent = T('tag.error', {error: res.error || T('tag.unknown')}); tagSave.disabled = false; return; }
    var changed = 0, errs = [];
    res.items.forEach(function(r){
      if (!r.ok) errs.push(r.error); else if (r.changed) changed++;
    });
    tagBatch = res.batch;
    tagUndo.style.display = tagBatch ? '' : 'none';
    tagStatus.textContent = (changed ? T('tag.filesChanged', {n: changed}) : T('tag.nothingChanged')) +
      (errs.length ? T('tag.errSuffix', {n: errs.length, error: errs[0]}) : '') +
      (changed && res.scan === false ? T('tag.rescanHintMpc') : '');
    tagSave.disabled = false;
    if (changed) tagRefreshView();
  }).catch(function(){ tagStatus.textContent = T('tag.serviceDown'); tagSave.disabled = false; });
});

tagUndo.addEventListener('click', function(){
  if (!tagBatch) return;
  tagUndo.style.display = 'none'; tagStatus.textContent = T('tag.undoing');
  tagPost('/undo', {batch: tagBatch}).then(function(res){
    showToast(res.ok ? T('tag.undone') : T('tag.undoFailed', {error: res.error || ''}));
    tagBatch = null;
    if (tagMode === 'artist' && artReload) artReload();    /* reload bulk editing with the old values */
    else overlayTags.classList.remove('on');
    tagRefreshView();
  }).catch(function(){ tagStatus.textContent = T('tag.serviceDown'); });
});

document.getElementById('closeTags').addEventListener('click', function(){ tagBusy(''); overlayTags.classList.remove('on'); });
