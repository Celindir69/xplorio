/* Dateimanager (menu): two folder panes over INTERNAL, USB and NAS. Tick files and folders, then copy or move them into the
   folder open in the other pane, make folders,
   put things into "Xplorio Trash", delete empty folders. Only with the password of the System page (tag service
   POST /files, tags/fileops.js); without one nothing is shown.
   Classic script, shared global scope; load order see xplorio.html (after trash.js: trashToken, trashSize, trashSvg). */
var overlayFiles = document.getElementById('overlayFiles');
var filesBody = document.getElementById('filesBody');
var FILES_UP = 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z';
var FILES_NEWDIR = 'M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-1 8h-3v3h-2v-3h-3v-2h3V9h2v3h3v2z';
var FILES_DRIVE = 'M20 13H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zM7 19c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM20 3H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1zM7 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z';
var FILES_DOC = 'M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm-1 7V3.5L18.5 9H13z';
var FILES_PEN = 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z';
var filesSeq = 0;
var filesPanes = [{path: '', sel: {}}, {path: '', sel: {}}];   /* folder and ticked names per pane, kept while the page is open */
var filesActive = 0;                                         /* the pane whose ticks the buttons act on */
var filesJobTimer = null;

function filesPost(body) { body.token = trashToken(); return tagPostJson('/files', body); }
function filesName(rel) { var p = String(rel).split('/'); return p[p.length - 1]; }
function filesShown(rel) { return '/mnt/' + rel; }
function filesClear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

/* where the password is set: the plugin's page on Volumio, the settings page on the Mac */
function filesNoPwKey() { return 'files.nopw'; }   /* without Volumio: files.nopwMpd (i18n.js) */
function filesError(r) {
  var e = (r && r.error) || '?';
  if (e === 'auth') return T('check.dup.auth');
  if (e === 'pwneeded') return T('mac.err.pwneeded');
  if (e === 'nopw') return T(filesNoPwKey());
  if (e === 'check running') return T('trash.checkRunning');
  if (e === 'busy') return T('files.busy');
  if (e === 'exists') return T('files.exists');
  if (e === 'not empty') return T('files.notEmpty');
  if (e === 'bad name') return T('files.badName');
  if (e === 'nothing to do') return T('files.nothing');
  if (/^into itself/.test(e)) return T('files.intoItself');
  return T('trash.error', {error: e});
}

/* openFiles(): from the menu, the panes as last left. openFiles(left, right, back): these two folders (library check:
   album split over folders), the back arrow then calls back() instead of opening the menu */
var filesBackTo = null;
function openFiles(left, right, back, backTitle) {
  closeAllOverlays();
  filesBackTo = typeof back === 'function' ? back : null;
  if (typeof left === 'string') {
    filesPanes[0] = {path: left, sel: {}}; filesPanes[1] = {path: right || '', sel: {}}; filesActive = 0;
  }
  var b = document.getElementById('filesBack');
  if (b) b.title = filesBackTo ? backTitle || T('files.backToCheck') : T('html.backToMenu');
  overlayFiles.classList.add('on');
  filesStart();
}

/* first the password: the job query fails with auth without a valid login */
function filesStart() {
  var seq = ++filesSeq;
  filesClear(filesBody);
  filesBody.appendChild(browseNote(T('hist.loading')));
  filesPost({op: 'job'}).then(function(r){
    if (seq !== filesSeq) return;
    filesClear(filesBody);
    if (r && r.error === 'auth') return filesBody.appendChild(filesLogin());
    if (!r || !r.ok) return filesBody.appendChild(browseNote(filesError(r)));
    filesRender(r.job);
  }).catch(function(){
    if (seq !== filesSeq) return;
    filesClear(filesBody);
    filesBody.appendChild(browseNote(T('trash.offline')));
  });
}

function filesLogin() {
  var f = histEl('form', 'fmLogin');
  f.appendChild(histEl('div', 'ckInfo', T('files.loginHint')));
  var row = histEl('div', 'fmLoginRow');
  var inp = histEl('input', 'tagIn');
  inp.type = 'password'; inp.autocomplete = 'current-password'; inp.placeholder = T('sys.svc.password');
  var ok = histEl('button', 'ckBtn', T('sys.svc.login'));
  ok.type = 'submit';
  row.appendChild(inp); row.appendChild(ok);
  f.appendChild(row);
  var err = histEl('div', 'ckDupMsg', '');
  f.appendChild(err);
  f.addEventListener('submit', function(ev){
    ev.preventDefault();
    if (!inp.value || ok.disabled) return;
    ok.disabled = true;
    tagPostJson('/servicelogin', {password: inp.value}).then(function(r){
      ok.disabled = false; inp.value = '';
      if (r && r.ok) { sysSvcMem = sysSvcToken(r.token); return filesStart(); }
      err.textContent = r && r.error === 'unset' ? T(filesNoPwKey()) : r && r.error === 'locked' ? T('sys.svc.locked', {s: r.wait})
        : r && r.error === 'wrong' ? T('sys.svc.wrong') + (r.wait ? ' ' + T('sys.svc.locked', {s: r.wait}) : '') : T('sys.svc.error');
    }).catch(function(){ ok.disabled = false; err.textContent = T('sys.svc.error'); });
  });
  setTimeout(function(){ inp.focus(); }, 350);
  return f;
}

/* ---------- layout: job line, two panes, action bar ---------- */

var filesEls = null;
function filesRender(job) {
  filesClear(filesBody);
  var e = filesEls = {};
  e.job = histEl('div', 'fmJob');
  e.msg = histEl('div', 'ckDupMsg fmMsg');
  e.msg.style.display = 'none';
  var panes = histEl('div', 'fmPanes');
  e.panes = [0, 1].map(function(i){ var p = filesPaneEl(i); panes.appendChild(p.el); return p; });
  e.bar = histEl('div', 'fmBar');
  filesBody.appendChild(e.job);
  filesBody.appendChild(e.msg);
  filesBody.appendChild(panes);
  filesBody.appendChild(e.bar);
  filesBody.appendChild(histEl('div', 'ckCatHint', T('files.hint')));
  filesShowJob(job);
  filesLoad(0); filesLoad(1);
}

function filesNote(text) {
  if (!filesEls) return;
  filesEls.msg.textContent = text || '';
  filesEls.msg.style.display = text ? '' : 'none';
}

function filesPaneEl(i) {
  var p = {el: histEl('div', 'fmPane' + (i ? '' : ' fmLeft')), seq: 0, data: null};   /* the left pane has its index on the left */
  var head = histEl('div', 'fmHead');
  p.up = histEl('button', 'fmTool');
  p.up.title = T('files.up'); p.up.setAttribute('aria-label', T('files.up'));
  p.up.innerHTML = trashSvg(FILES_UP);
  p.up.addEventListener('click', function(){ var cur = filesPanes[i].path; filesOpen(i, filesParent(cur)); });
  p.crumbs = histEl('div', 'fmCrumbs');
  p.mk = histEl('button', 'fmTool');
  p.mk.title = T('files.newDir'); p.mk.setAttribute('aria-label', T('files.newDir'));
  p.mk.innerHTML = trashSvg(FILES_NEWDIR);
  p.mk.addEventListener('click', function(){ filesMkdir(i); });
  p.all = histEl('input', 'fmCheck fmAll');                     /* ticks all entries of the open folder, or none */
  p.all.type = 'checkbox';
  p.all.title = T('files.all'); p.all.setAttribute('aria-label', T('files.all'));
  p.all.addEventListener('click', function(ev){ ev.stopPropagation(); filesTickAll(i, p.all.checked); });
  head.appendChild(p.all); head.appendChild(p.up); head.appendChild(p.crumbs); head.appendChild(p.mk);
  p.list = histEl('div', 'fmList');
  p.idx = histEl('div', 'fmIdx');                              /* # 0-9 A … Z at the outer edge, for long lists */
  var wrap = histEl('div', 'fmListWrap');
  wrap.appendChild(p.list); wrap.appendChild(p.idx);
  p.el.appendChild(head); p.el.appendChild(wrap);
  filesIndexEvents(p);
  p.el.addEventListener('click', function(){ if (filesActive !== i && !filesCount(i)) { filesActive = i; filesPaint(); } });
  return p;
}

/* "USB/S/Beatles" -> "USB/S"; a drive -> '' (the list of drives). USB or NAS can be one drive (libDrive, tagedit.js) */
function filesParent(rel) {
  var parts = String(rel).split('/'), n = libDriveParts(parts);
  return parts.length <= n ? '' : parts.slice(0, -1).join('/');
}

function filesDrive(rel) { return libDrive(rel); }

function filesOpen(i, rel) {
  filesPanes[i].path = rel; filesPanes[i].sel = {};
  filesLoad(i);
}

function filesLoad(i) {
  var p = filesEls.panes[i], seq = ++p.seq, rel = filesPanes[i].path;
  filesClear(p.list);
  p.list.appendChild(browseNote(T('hist.loading')));
  filesCrumbs(i);
  filesPost({op: 'list', path: rel}).then(function(r){
    if (seq !== p.seq || !filesEls || filesEls.panes[i] !== p) return;
    if (r && r.ok && r.whole) { libDrivesSet(r.whole); filesCrumbs(i); }   /* which places are one drive, before the head is drawn again */
    if (r && !r.ok && rel && r.error === 'not found') return filesOpen(i, filesParent(rel));   /* gone meanwhile: one up */
    if (r && r.error === 'auth') { filesClear(filesBody); filesEls = null; return filesBody.appendChild(filesLogin()); }
    p.data = r && r.ok ? r : null;
    filesList(i, r);
  }).catch(function(){
    if (seq !== p.seq) return;
    filesClear(p.list);
    p.list.appendChild(browseNote(T('trash.offline')));
  });
}

function filesCrumbs(i) {
  var p = filesEls.panes[i], rel = filesPanes[i].path;
  filesClear(p.crumbs);
  p.up.disabled = !rel;
  var root = histEl('span', 'fmCrumb', T('files.drives'));
  root.addEventListener('click', function(){ filesOpen(i, ''); });
  p.crumbs.appendChild(root);
  if (!rel) return;
  var parts = rel.split('/'), n = libDriveParts(parts);
  for (var k = n; k <= parts.length; k++) {
    (function(to, label){
      p.crumbs.appendChild(histEl('span', 'fmSep', '›'));
      var c = histEl('span', 'fmCrumb', label);
      c.addEventListener('click', function(){ filesOpen(i, to); });
      p.crumbs.appendChild(c);
    })(parts.slice(0, k).join('/'), k === n ? parts.slice(0, n).join('/') : parts[k - 1]);
  }
  filesCrumbsFit(p);
}
/* too long for the head: shorten the parts from the left to three characters + "…" (the drive keeps "USB/"),
   the last part stays (cut at the end only if it alone is too long); the full name shows on hover. No scrollbar */
function filesShort(label) {
  var m = /^((?:USB|NAS)\/)?(.*)$/.exec(label), rest = m[2];
  return (m[1] || '') + (rest.length > 4 ? rest.slice(0, 3) + '…' : rest);
}
function filesCrumbsFit(p) {
  var cs = p.crumbs.querySelectorAll('.fmCrumb');
  function over() { return p.crumbs.scrollWidth > p.crumbs.clientWidth + 1; }
  Array.prototype.forEach.call(p.crumbs.children, function(c){ c.style.display = ''; });
  Array.prototype.forEach.call(cs, function(c){ if (c.dataset.full) c.textContent = c.dataset.full; c.dataset.full = c.textContent; c.title = ''; });
  var k;
  for (k = 0; k < cs.length - 1 && over(); k++) { cs[k].textContent = filesShort(cs[k].dataset.full); cs[k].title = cs[k].dataset.full; }
  /* still too long (narrow window): the parts before the last one become "…", then leave the head from the left,
     so that the folder that is open stays readable */
  for (k = 0; k < cs.length - 1 && over(); k++) cs[k].textContent = '…';
  for (k = 0; k < cs.length - 1 && over(); k++) {
    cs[k].style.display = 'none';
    if (cs[k].nextSibling) cs[k].nextSibling.style.display = 'none';
  }
  var last = cs[cs.length - 1];
  if (last && p.crumbs.scrollWidth > p.crumbs.clientWidth + 1) last.title = last.dataset.full;
}

function filesList(i, r) {
  var p = filesEls.panes[i], rel = filesPanes[i].path;
  filesClear(p.list);
  if (!r || !r.ok) { p.list.appendChild(browseNote(filesError(r))); return filesPaint(); }
  if (!rel) {
    r.drives.forEach(function(d){ p.list.appendChild(filesRow(i, {name: d.name, path: d.path, kind: 'drive'})); });
    if (!r.drives.length) p.list.appendChild(browseNote(T('files.noDrives')));
    return filesPaint();
  }
  if (r.hidden) p.list.appendChild(filesHiddenHere(i, rel, r.hidden));
  r.dirs.forEach(function(d){ p.list.appendChild(filesRow(i, {name: d.name, path: rel + '/' + d.name, kind: 'dir', hidden: d.hidden})); });
  r.files.forEach(function(f){ p.list.appendChild(filesRow(i, {name: f.name, path: rel + '/' + f.name, kind: 'file', bytes: f.bytes, audio: f.audio, image: f.image, al: f.al, aa: f.aa, hidden: f.hidden})); });
  if (!r.dirs.length && !r.files.length) p.list.appendChild(histEl('div', 'sHint fmEmpty', T('files.emptyDir')));
  if (r.more) p.list.appendChild(histEl('div', 'sHint', T('files.more')));
  filesPaint();
}

function filesRow(i, it) {
  var row = histEl('div', 'fmRow fm-' + it.kind);
  row.dataset.name = it.name;
  if (it.kind !== 'drive') {
    var box = histEl('input', 'fmCheck');
    box.type = 'checkbox';
    box.checked = !!filesPanes[i].sel[it.name];
    box.setAttribute('aria-label', it.name);
    box.addEventListener('click', function(ev){ ev.stopPropagation(); filesTick(i, it.name, box.checked); });
    row.appendChild(box);
  }
  var icon = histEl('div', 'fmIcon');
  icon.innerHTML = trashSvg(it.kind === 'drive' ? FILES_DRIVE : it.kind === 'dir' ? TRASH_DIR : it.audio ? TRASH_FILE : FILES_DOC);
  if (it.image) filesThumb(icon, it);
  row.appendChild(icon);
  var nm = histEl('div', 'fmName', it.name);
  if (it.al || it.aa) nm.appendChild(histEl('div', 'fmMeta', [it.al, it.aa].filter(Boolean).join(' – ')));   /* from MPD */
  if (it.hidden) {                                             /* left out of the library (.mpdignore): grey, with the reason */
    row.classList.add('fmHidden');
    nm.appendChild(histEl('div', 'fmMeta fmHidNote', it.hidden.own ? T('files.hidden')
      : T('files.hiddenBy', {p: it.hidden.pattern, dir: filesShown(it.hidden.dir)})));
  }
  row.appendChild(nm);
  if (it.kind === 'file') row.appendChild(histEl('div', 'fmSize', trashSize(it.bytes)));
  if (it.kind === 'file' && TAG_EXT_RE.test(it.name)) {        /* pencil: tag editor on top, the file manager stays open behind it */
    var pen = histEl('button', 'fmTool fmPen');
    pen.title = T('files.editTags'); pen.setAttribute('aria-label', T('files.editTags'));
    pen.innerHTML = trashSvg(FILES_PEN);
    pen.addEventListener('click', function(ev){ ev.stopPropagation(); filesEditTags([it.path]); });
    row.appendChild(pen);
  }
  /* tap: a folder opens, a file is ticked */
  row.addEventListener('click', function(){
    if (it.kind === 'file') { filesTick(i, it.name, !filesPanes[i].sel[it.name]); return; }
    filesOpen(i, it.path);
  });
  return row;
}

/* the open folder is (or lies inside) a folder hidden from the library: a line on top, with a way to it */
function filesHiddenHere(i, rel, h) {
  var box = histEl('div', 'fmHidHere');
  var self = h.path === rel;
  box.appendChild(histEl('div', '', self ? T('files.hiddenSelf') : T('files.hiddenInside', {name: filesName(h.path)})));
  if (h.own || !self) {
    var go = histEl('button', 'ckBtn fmHidGo', T('files.hiddenGo'));
    go.addEventListener('click', function(ev){
      ev.stopPropagation();
      filesOpen(i, filesParent(h.path));
      filesPanes[i].sel[filesName(h.path)] = true;                  /* ticked there: "Einblenden" is one tap away */
      filesActive = i;
    });
    box.appendChild(go);
  }
  return box;
}

/* ---------- index at the outer edge (left pane left, right pane right): # (other), 0-9, A … Z; only when the list does not fit ---------- */

var FILES_INDEX = ['#', '0-9'].concat('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
/* the group of a name: first letter without accents (Ä -> A), digits, else # */
function filesGroup(name) {
  var c = String(name).charAt(0);
  try { c = c.normalize('NFD').charAt(0); } catch (e) { /* old browser */ }
  c = c.toUpperCase();
  if (/[0-9]/.test(c)) return '0-9';
  return /[A-Z]/.test(c) ? c : '#';
}
function filesIndex(p) {
  var rows = p.list.querySelectorAll('.fmRow'), first = {};
  Array.prototype.forEach.call(rows, function(row){ var g = filesGroup(row.dataset.name); if (!first[g]) first[g] = row; });
  p.first = first;
  var long = rows.length > 1 && p.list.scrollHeight > p.list.clientHeight + 4;
  p.list.classList.toggle('fmHasIdx', long);
  p.idx.style.display = long ? '' : 'none';
  filesClear(p.idx);
  if (!long) return;
  FILES_INDEX.forEach(function(g){
    var el = histEl('div', 'fmIdxKey' + (first[g] ? '' : ' off'), g === '0-9' ? '0–9' : g);
    el.dataset.g = g;
    p.idx.appendChild(el);
  });
}
/* jump to the first entry of a group; an empty group: the next one that has entries */
function filesJump(p, g) {
  var k = FILES_INDEX.indexOf(g);
  while (k >= 0 && k < FILES_INDEX.length && !(p.first && p.first[FILES_INDEX[k]])) k++;
  var row = k >= 0 && k < FILES_INDEX.length ? p.first[FILES_INDEX[k]] : null;
  if (row) p.list.scrollTop = row.offsetTop - 4;
}
/* tap on a key, or slide along the bar (touch too) */
function filesIndexEvents(p) {
  var on = false;
  function at(ev) {
    var el = document.elementFromPoint(ev.clientX, ev.clientY);
    if (el && el.dataset && el.dataset.g && p.idx.contains(el)) filesJump(p, el.dataset.g);
  }
  p.idx.addEventListener('pointerdown', function(ev){
    on = true; ev.preventDefault(); ev.stopPropagation();
    try { p.idx.setPointerCapture(ev.pointerId); } catch (e) { /* not supported */ }
    at(ev);
  });
  p.idx.addEventListener('pointermove', function(ev){ if (on) at(ev); });
  ['pointerup', 'pointercancel'].forEach(function(t){ p.idx.addEventListener(t, function(){ on = false; }); });
  p.idx.addEventListener('click', function(ev){ ev.stopPropagation(); });
}
window.addEventListener('resize', function(){ if (filesEls) filesEls.panes.forEach(function(p){ filesIndex(p); filesCrumbsFit(p); }); });

/* ---------- ticks ---------- */

function filesTick(i, name, on) {
  if (filesActive !== i) { filesPanes[filesActive].sel = {}; filesActive = i; }   /* ticks in one pane only */
  if (on) filesPanes[i].sel[name] = true; else delete filesPanes[i].sel[name];
  filesPaint();
}
function filesTickAll(i, on) {
  if (filesActive !== i) { filesPanes[filesActive].sel = {}; filesActive = i; }
  filesPanes[i].sel = {};
  if (on) Array.prototype.forEach.call(filesEls.panes[i].list.querySelectorAll('.fmRow'), function(row){
    if (row.querySelector('.fmCheck')) filesPanes[i].sel[row.dataset.name] = true;
  });
  filesPaint();
}
function filesCount(i) { return Object.keys(filesPanes[i].sel).length; }
function filesItems(i) {
  var base = filesPanes[i].path;
  return Object.keys(filesPanes[i].sel).map(function(n){ return base + '/' + n; });
}

/* checkboxes, the active pane and the action bar after every change */
function filesPaint() {
  if (!filesEls) return;
  [0, 1].forEach(function(i){
    var p = filesEls.panes[i];
    p.el.classList.toggle('fmActive', i === filesActive);
    filesIndex(p);
    p.mk.disabled = !filesPanes[i].path;
    var n = p.list.querySelectorAll('.fmCheck').length, k = filesCount(i);
    p.all.disabled = !n;
    p.all.checked = !!n && k >= n;
    p.all.indeterminate = k > 0 && k < n;
    Array.prototype.forEach.call(p.list.querySelectorAll('.fmRow'), function(row){
      var on = !!filesPanes[i].sel[row.dataset.name], box = row.querySelector('.fmCheck');
      row.classList.toggle('fmSel', on);
      if (box) box.checked = on;
    });
  });
  filesBar();
}

function filesBar() {
  var bar = filesEls.bar, i = filesActive, n = filesCount(i), other = 1 - i, dest = filesPanes[other].path, busy = filesBusy();
  filesClear(bar);
  if (!n) {
    var info = histEl('div', 'fmBarInfo');
    info.appendChild(histEl('span', 'fmHintWide', T('files.tickHint')));
    info.appendChild(histEl('span', 'fmHintNarrow', T('files.tickHintNarrow')));
    bar.appendChild(info);
    return;
  }
  bar.appendChild(histEl('div', 'fmBarInfo', T('files.ticked', {n: n})));
  var target = dest ? filesName(dest) : '';
  [['copy', 'files.copyTo'], ['move', 'files.moveTo']].forEach(function(x){
    var b = histEl('button', 'ckBtn', dest ? T(x[1], {dir: target}) : T(x[1] + 'None'));
    b.title = dest ? filesShown(dest) : T('files.pickTarget');
    b.disabled = !dest || busy;
    b.addEventListener('click', function(){ filesTransfer(x[0], filesItems(i), dest); });
    bar.appendChild(b);
  });
  if (n === 1) {
    var rn = histEl('button', 'ckBtn', T('files.rename'));
    rn.disabled = busy;
    rn.addEventListener('click', function(){ filesRename(i); });
    bar.appendChild(rn);
  }
  var dirsOnly = filesEls.panes[i].data && Object.keys(filesPanes[i].sel).every(function(nm){
    return filesEls.panes[i].data.dirs.some(function(d){ return d.name === nm; });
  });
  if (dirsOnly) {
    var rm = histEl('button', 'ckBtn', T('files.rmdir'));
    rm.disabled = busy;
    rm.addEventListener('click', function(){ filesRmdir(i); });
    bar.appendChild(rm);
  }
  /* library: hide what is shown, show again what Xplorio hid (its own line); nothing inside a hidden folder */
  var data = filesEls.panes[i].data, ent = filesSelEntries(i);
  if (data && !data.hidden) {
    var canHide = ent.filter(function(e){ return !e.hidden; }), canShow = ent.filter(function(e){ return e.hidden && e.hidden.own; });
    if (canHide.length) {
      var hb = histEl('button', 'ckBtn', T('files.hide'));
      hb.disabled = busy;
      hb.addEventListener('click', function(){ filesHide(i, canHide.map(function(e){ return filesPanes[i].path + '/' + e.name; })); });
      bar.appendChild(hb);
    }
    if (canShow.length) {
      var sb = histEl('button', 'ckBtn', T('files.unhide'));
      sb.disabled = busy;
      sb.addEventListener('click', function(){ filesUnhide(i, canShow.map(function(e){ return filesPanes[i].path + '/' + e.name; })); });
      bar.appendChild(sb);
    }
  }
  var tagItems = filesItems(i).filter(function(f){ return TAG_EXT_RE.test(f); });
  if (tagItems.length && tagItems.length === n) {                 /* only audio files ticked: their tags together */
    var ed = histEl('button', 'ckBtn', T('files.editTags'));
    ed.addEventListener('click', function(){ filesEditTags(tagItems); });
    bar.appendChild(ed);
  }
  var tr = histEl('button', 'ckBtn ckDupPlay trDel');
  tr.title = T('files.toTrash'); tr.setAttribute('aria-label', T('files.toTrash'));
  tr.innerHTML = trashSvg(TRASH_ICON);
  tr.disabled = busy;
  tr.addEventListener('click', function(){ filesTrash(i); });
  bar.appendChild(tr);
  var none = histEl('button', 'ckBtn fmNone', T('files.untick'));
  none.addEventListener('click', function(){ filesPanes[i].sel = {}; filesPaint(); });
  bar.appendChild(none);
}

/* the ticked entries of a pane as listed ({name, hidden, …}) */
function filesSelEntries(i) {
  var d = filesEls.panes[i].data, sel = filesPanes[i].sel;
  if (!d || !d.dirs) return [];
  return d.dirs.concat(d.files).filter(function(e){ return sel[e.name]; });
}

/* ---------- actions ---------- */

function filesTransfer(mode, items, dest) {
  if (!items.length || !dest) return;
  var what = items.length === 1 ? '„' + filesName(items[0]) + '“' : T('files.entries', {n: items.length});
  var cross = mode === 'move' && items.some(function(it){ return filesDrive(it) !== filesDrive(dest); });
  xpConfirm(T(mode === 'copy' ? 'files.confirmCopy' : 'files.confirmMove', {what: what, dir: filesShown(dest)}) +
            (cross ? '\n\n' + T('files.crossHint') : '')).then(function(yes){
    if (!yes) return;
    filesNote('');
    filesPost({op: mode, items: items, dest: dest}).then(function(r){
      if (!r || !r.ok) return filesNote(filesError(r));
      filesPanes[0].sel = {}; filesPanes[1].sel = {};
      filesMine = r.job && r.job.id;                        /* a move within a drive is often done before the answer comes */
      filesShowJob(r.job);
    }).catch(function(){ filesNote(filesError(null)); });
  });
}

function filesMkdir(i) {
  var dest = filesPanes[i].path;
  if (!dest) return;
  xpPrompt(T('files.newDirName', {dir: filesShown(dest)}), '').then(function(name){
    if (name === null) return;
    name = name.trim();
    if (!name) return;
    filesPost({op: 'mkdir', dest: dest, name: name}).then(function(r){
      if (!r || !r.ok) return filesNote(filesError(r));
      filesNote('');
      filesLoad(i);
    }).catch(function(){ filesNote(filesError(null)); });
  });
}

function filesRename(i) {
  var it = filesItems(i)[0];
  if (!it) return;
  var old = filesName(it);
  xpPrompt(T('files.renameTo', {name: old}), old).then(function(name){
    if (name === null) return;
    name = name.trim();
    if (!name || name === old) return;
    filesPost({op: 'rename', path: it, name: name}).then(function(r){
      if (!r || !r.ok) return filesNote(filesError(r));
      filesNote('');
      filesPanes[i].sel = {}; filesPanes[i].sel[name] = true;        /* stays ticked under its new name */
      filesReload();
    }).catch(function(){ filesNote(filesError(null)); });
  });
}

function filesTrash(i) {
  var items = filesItems(i);
  if (!items.length) return;
  var what = items.length === 1 ? '„' + filesName(items[0]) + '“' : T('files.entries', {n: items.length});
  xpConfirm(T('files.confirmTrash', {what: what})).then(function(yes){
    if (!yes) return;
    filesPost({op: 'trash', items: items}).then(function(r){
      filesPanes[i].sel = {};
      filesNote(r && r.ok ? T('files.trashed', {n: r.moved.length}) : filesError(r));
      filesReload();
    }).catch(function(){ filesNote(filesError(null)); });
  });
}

/* hide from the library: the names into the folder's .mpdignore; MPD then reads the folder again (a whole drive when the
   entries lie directly on it) */
function filesHide(i, items) {
  if (!items.length) return;
  var what = items.length === 1 ? '„' + filesName(items[0]) + '“' : T('files.entries', {n: items.length});
  var dir = filesPanes[i].path, onDrive = filesDrive(dir) === dir;
  xpConfirm(T('files.confirmHide', {what: what, file: filesShown(dir) + '/.mpdignore'}) + (onDrive ? '\n\n' + T('files.hideDrive') : '')).then(function(yes){
    if (!yes) return;
    filesPost({op: 'hide', items: items}).then(function(r){
      if (!r || !r.ok) return filesNote(filesError(r));
      filesPanes[i].sel = {};
      filesNote(T('files.hiddenDone', {n: r.done.length + r.skipped.length}));
      filesIgnoredDirty = true;
      filesReload();
    }).catch(function(){ filesNote(filesError(null)); });
  });
}
function filesUnhide(i, items) {
  if (!items.length) return;
  filesPost({op: 'unhide', items: items}).then(function(r){
    if (!r || !r.ok) return filesNote(filesError(r));
    filesPanes[i].sel = {};
    var text = r.done.length ? T('files.shownDone', {n: r.done.length}) : '';
    if (r.still.length) text += (text ? ' ' : '') + T('files.stillHidden', {names: r.still.map(function(s){ return filesName(s.path) + ' („' + s.pattern + '“)'; }).join(', ')});
    filesNote(text);
    filesIgnoredDirty = true;
    filesReload();
  }).catch(function(){ filesNote(filesError(null)); });
}

function filesRmdir(i) {
  var items = filesItems(i), bad = [], k = 0;
  (function next() {
    if (k >= items.length) {
      filesPanes[i].sel = {};
      filesNote(bad.length ? T('files.notEmptyList', {names: bad.join(', ')}) : T('files.removed', {n: items.length}));
      return filesReload();
    }
    var it = items[k++];
    filesPost({op: 'rmdir', path: it}).then(function(r){ if (!r || !r.ok) bad.push(filesName(it) + (r && r.file ? ' (' + r.file + ')' : '')); next(); })
      .catch(function(){ bad.push(filesName(it)); next(); });
  })();
}

/* tag editor (tagedit.js) over the file manager; when it closes, both panes are read again (folder.jpg, names) */
function filesEditTags(paths) {
  openTagEditor(paths.map(function(f){ return {uri: 'music-library/' + f, title: filesName(f)}; }),
                paths.length === 1 ? filesName(paths[0]) : T('files.entries', {n: paths.length}));
}
if (window.MutationObserver) new MutationObserver(function(){
  if (!overlayTags.classList.contains('on') && overlayFiles.classList.contains('on')) filesReload();
}).observe(overlayTags, {attributes: true, attributeFilter: ['class']});

/* ---------- images: small preview instead of the icon, tap on it shows it large ---------- */

var filesImgCache = {};                                   /* path|bytes -> object URL, while the page is open */
var filesImgQueue = [], filesImgBusy = false;
var filesImgSeen = window.IntersectionObserver ? new IntersectionObserver(function(list){
  list.forEach(function(e){ if (e.isIntersecting) { filesImgSeen.unobserve(e.target); filesImgWant(e.target); } });
}) : null;
function filesImgUrl(it) {
  var key = it.path + '|' + it.bytes;
  if (filesImgCache[key]) return Promise.resolve(filesImgCache[key]);
  return filesPost({op: 'image', path: it.path}).then(function(r){
    if (!r || !r.ok) throw new Error((r && r.error) || 'no image');
    var bin = atob(r.data), buf = new Uint8Array(bin.length);
    for (var k = 0; k < bin.length; k++) buf[k] = bin.charCodeAt(k);
    return (filesImgCache[key] = URL.createObjectURL(new Blob([buf], {type: r.mime})));
  });
}
/* one image at a time (the player has little memory), only those scrolled into view */
function filesImgWant(icon) { filesImgQueue.push(icon); filesImgNext(); }
function filesImgNext() {
  if (filesImgBusy || !filesImgQueue.length) return;
  var icon = filesImgQueue.shift();
  if (!document.body.contains(icon)) return filesImgNext();
  filesImgBusy = true;
  filesImgUrl(icon.fmItem).then(function(u){
    var img = histEl('img', 'fmThumb');
    img.alt = ''; img.src = u;
    filesClear(icon); icon.appendChild(img);
  }).catch(function(){ /* keeps the file icon */ }).then(function(){ filesImgBusy = false; filesImgNext(); });
}
function filesThumb(icon, it) {
  icon.fmItem = it;
  icon.classList.add('fmImgIcon');
  icon.title = T('files.preview');
  icon.addEventListener('click', function(ev){ ev.stopPropagation(); filesPreview(it); });
  if (filesImgSeen) filesImgSeen.observe(icon); else filesImgWant(icon);
}
/* any image large, as in the file manager: tap or Escape closes; caption with the real size in pixels */
function imgZoom(src, name) {
  var box = histEl('div', 'fmLightbox'), img = histEl('img', 'fmLightImg'), cap = histEl('div', 'fmLightCap', name || '');
  img.alt = name || '';
  function close() { document.removeEventListener('keydown', key); if (box.parentNode) box.parentNode.removeChild(box); }
  function key(ev) { if (ev.key === 'Escape') close(); }
  img.onload = function(){ cap.textContent = (name ? name + ' · ' : '') + img.naturalWidth + ' × ' + img.naturalHeight; };
  img.onerror = close;
  box.addEventListener('click', function(ev){ ev.stopPropagation(); close(); });
  document.addEventListener('keydown', key);
  img.src = src;
  box.appendChild(img); box.appendChild(cap);
  document.body.appendChild(box);
}
function filesPreview(it) {
  var box = histEl('div', 'fmLightbox');
  var img = histEl('img', 'fmLightImg'), cap = histEl('div', 'fmLightCap', it.name + ' · ' + trashSize(it.bytes));
  img.alt = it.name;
  box.appendChild(browseNote(T('hist.loading')));
  function close() { document.removeEventListener('keydown', key); if (box.parentNode) box.parentNode.removeChild(box); }
  function key(ev) { if (ev.key === 'Escape') close(); }
  box.addEventListener('click', close);
  document.addEventListener('keydown', key);
  document.body.appendChild(box);
  filesImgUrl(it).then(function(u){
    img.onload = function(){ cap.textContent = it.name + ' · ' + img.naturalWidth + ' × ' + img.naturalHeight + ' · ' + trashSize(it.bytes); };
    img.src = u;
    filesClear(box); box.appendChild(img); box.appendChild(cap);
  }).catch(function(e){ filesClear(box); box.appendChild(browseNote(filesError({error: e.message}))); });
}

function filesReload() { if (filesEls) { filesLoad(0); filesLoad(1); } }

/* ---------- the running job: progress, cancel, result ---------- */

var filesLastJob = null;
var filesMine = 0;                                         /* id of the job started here: its end is always shown and reloads */
function filesBusy() { return !!(filesLastJob && filesLastJob.state === 'running'); }
function filesShowJob(job) {
  var was = filesLastJob;
  filesLastJob = job;
  clearTimeout(filesJobTimer);
  if (!filesEls) return;
  var box = filesEls.job;
  filesClear(box);
  if (!job) { box.style.display = 'none'; return; }
  box.style.display = '';
  var verb = T(job.op === 'copy' ? 'files.copying' : 'files.moving');
  if (job.state === 'running') {
    var pct = job.bytes ? Math.round(job.bytesDone / job.bytes * 100) : 0;
    box.appendChild(histEl('div', 'fmJobText', T('files.progress', {what: verb, done: job.filesDone, n: job.files,
      size: trashSize(job.bytesDone), total: trashSize(job.bytes), dir: filesShown(job.dest)})));
    var barEl = histEl('div', 'fmProg'), fill = histEl('div', 'fmProgFill');
    fill.style.width = pct + '%';
    barEl.appendChild(fill);
    box.appendChild(barEl);
    if (job.current) box.appendChild(histEl('div', 'sSub fmCur', job.current));
    var stop = histEl('button', 'ckBtn', T('files.cancel'));
    stop.addEventListener('click', function(){ stop.disabled = true; filesPost({op: 'cancel'}).catch(function(){}); });
    box.appendChild(stop);
    filesJobTimer = setTimeout(filesPoll, 1000);
  } else if ((was && was.id === job.id && was.state === 'running') || job.id === filesMine) {
    filesMine = 0;
    filesJobResult(job);                                      /* just ended: say what happened, reload */
    filesReload();
  } else box.style.display = 'none';                         /* an old job: nothing to say */
  filesPaint();
}
function filesJobResult(job) {
  var box = filesEls.job;
  var text = T(job.op === 'copy' ? 'files.copied' : 'files.moved', {n: job.done.length, dir: filesShown(job.dest)});
  if (job.state === 'cancelled') text += ' ' + T('files.cancelled');
  box.appendChild(histEl('div', 'fmJobText', text));
  job.errors.forEach(function(e){ box.appendChild(histEl('div', 'ckDupMsg', filesName(e.from) + ': ' + tagNoWrite({error: e.error}).error)); });
  if (job.op === 'move' && job.done.some(function(d){ return d.trashed; })) box.appendChild(histEl('div', 'sSub', T('files.originals')));
  var ok = histEl('button', 'ckBtn', T('files.ok'));
  ok.addEventListener('click', function(){ box.style.display = 'none'; });
  box.appendChild(ok);
}
function filesPoll() {
  if (!overlayFiles.classList.contains('on') || !filesEls) return;
  filesPost({op: 'job'}).then(function(r){ if (r && r.ok) filesShowJob(r.job); else filesJobTimer = setTimeout(filesPoll, 3000); })
    .catch(function(){ filesJobTimer = setTimeout(filesPoll, 3000); });
}

function filesClose() { filesSeq++; clearTimeout(filesJobTimer); filesEls = null; }
document.getElementById('closeFiles').addEventListener('click', function(){ filesClose(); closeAllOverlays(); });
document.getElementById('filesBack').addEventListener('click', function(){ var to = filesBackTo; filesClose(); if (to) to(); else openMenu(); });

/* ---------- overview "Ausgeblendet": every .mpdignore below the drives with its lines (System › Laufwerke on Volumio,
   Mac settings › Musikordner). A line Xplorio's trash needs stays; any other can be removed here. A tap on the folder
   opens it in the file manager. back(): where the file manager's back arrow leads ---------- */
var filesIgnoredDirty = false;                             /* hidden or shown in the file manager: ask for a fresh list */
function filesIgnoredBox(back, backTitle) {
  var box = histEl('div', 'fmIgn');
  box.appendChild(histEl('div', 'syK msLabel', T('ign.title')));
  box.appendChild(histEl('div', 'syNote', T('ign.note')));
  var list = histEl('div', 'fmIgnList'), msg = histEl('div', 'syNote', '');
  box.appendChild(list); box.appendChild(msg);
  var seq = 0;
  function load(fresh) {
    var my = ++seq;
    filesClear(list);
    list.appendChild(histEl('div', 'syNote', T('ign.searching')));
    filesPost({op: 'ignored', fresh: !!(fresh || filesIgnoredDirty)}).then(function(r){
      if (my !== seq) return;
      filesIgnoredDirty = false;
      filesClear(list);
      if (r && (r.error === 'auth' || r.error === 'nopw')) {
        list.appendChild(histEl('div', 'syNote', r.error === 'nopw' ? T(filesNoPwKey()) : T('ign.login')));
        list.appendChild(open(T('files.title'), ''));
        return;
      }
      if (!r || !r.ok) { list.appendChild(histEl('div', 'syNote syWarn', filesError(r))); return; }
      var any = false;
      r.files.forEach(function(f){
        var lines = f.lines.filter(function(l){ return !l.trash && !l.mac; });
        if (!lines.length) return;                          /* only the trash's line or "._*": nothing the user hid */
        any = true;
        var head = histEl('div', 'msItem fmIgnDir');
        var tx = histEl('div', 'msItemText');
        tx.appendChild(histEl('div', 'msItemName', filesShown(f.dir)));
        tx.appendChild(histEl('div', 'msItemSub', T('ign.count', {n: lines.length})));
        head.appendChild(tx);
        head.appendChild(open(T('ign.open'), f.dir));
        list.appendChild(head);
        lines.forEach(function(l){
          var row = histEl('div', 'msItem fmIgnLine');
          var pt = histEl('div', 'msItemText');
          var glob = /[*[]/.test(l.pattern);                 /* "?" alone: mostly a name Xplorio wrote with [ ] or * in it */
          pt.appendChild(histEl('div', 'fmIgnPat' + (glob ? ' fmIgnGlob' : ''), l.pattern));
          if (glob) pt.appendChild(histEl('div', 'msItemSub', T('ign.pattern')));
          row.appendChild(pt);
          var b = histEl('div', 'mxChip mxSmall msBtn', T('ign.show'));
          b.addEventListener('click', function(){
            if (b.classList.contains('off')) return;
            b.classList.add('off');
            filesPost({op: 'unignore', dir: f.dir, pattern: l.pattern}).then(function(x){
              msg.textContent = x && x.ok ? T('ign.removed', {p: l.pattern, dir: filesShown(f.dir)}) : filesError(x);
              msg.classList.toggle('syWarn', !(x && x.ok));
              load(true);
            }).catch(function(){ b.classList.remove('off'); msg.textContent = filesError(null); });
          });
          row.appendChild(b);
          list.appendChild(row);
        });
      });
      if (!any) list.appendChild(histEl('div', 'syNote', T('ign.none')));
      if (r.partial) list.appendChild(histEl('div', 'syNote syWarn', T('ign.partial')));
      var again = histEl('div', 'pbRow msAddRow');
      again.appendChild(histEl('div', 'mxChip mxSmall msBtn', T('ign.refresh')));
      again.firstChild.addEventListener('click', function(){ msg.textContent = ''; load(true); });
      again.appendChild(open(T('files.title'), ''));
      list.appendChild(again);
    }).catch(function(){
      if (my !== seq) return;
      filesClear(list);
      list.appendChild(histEl('div', 'syNote syWarn', T('trash.offline')));
    });
  }
  /* button: the file manager at this folder (left), back to the page it came from */
  function open(label, dir) {
    var b = histEl('div', 'mxChip mxSmall msBtn', label);
    b.addEventListener('click', function(){
      if (dir) openFiles(dir, filesPanes[1].path, back, backTitle); else openFiles(undefined, undefined, back, backTitle);
    });
    return b;
  }
  load(false);
  return box;
}
