/* Classic playlists without Volumio (PLAYER 'mpd'): the tag service keeps them as MPD playlists (tags/mpdlists.js).
   - "to playlist" next to "add to queue" in every play row (album, artist, playlist, mixes, …; playRow in browse.js),
     a long press (right click) on a track row and a button in the queue's header open a sheet: the own playlists,
     below a field for a new one
   - "New playlist" at the top of the playlist list
   - a playlist's page: trash can and handle per track (take out, move; as in the queue), pen: rename, delete
   With Volumio the playlists are managed in Volumio's UI (pl.manageHint), so none of this shows there.
   Smart playlists (rules, smartlist.js) are filled by their rules: never offered for editing by hand.
   Classic script, shared global scope; load order see xplorio.html (after browse.js, library.js, smartlist.js). */
var PL_ADD_SVG = '<svg viewBox="0 0 24 24"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-1 9h-4v4h-2v-4H9V9h4V5h2v4h4v2z"/></svg>';
var PL_NEW_SVG = '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>';
var PL_ROW_SVG = '<svg viewBox="0 0 24 24"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/></svg>';
var PL_HOLD_MS = 550;

function plOn() { return typeof player !== 'undefined' && player.kind === 'mpd' && typeof player.plAdd === 'function'; }

/* a track as the tag service takes it (only own files: a streaming service's addresses do not last) */
function plSong(t) {
  if (!t || !t.uri || (typeof isLocalTrack === 'function' && !isLocalTrack(t))) return null;
  return {uri: t.uri, service: 'mpd', type: 'song', title: t.title || t.name || '', artist: t.artist || '', album: t.album || ''};
}
function plErrText(r) {
  var e = (r && r.error) || 'mpd';
  return T(['name', 'exists', 'smart', 'nothing', 'full', 'items'].indexOf(e) >= 0 ? 'pl.err.' + e : 'pl.err.mpd');
}
/* the artist tile of a changed playlist is drawn anew (library.js keeps it a day) */
function plTileForget(name) {
  try {
    var all = JSON.parse(localStorage.getItem('plTiles') || '{}');
    delete all['playlists/' + name];
    localStorage.setItem('plTiles', JSON.stringify(all));
  } catch (e) { /* ignore */ }
}
function plListRefresh() {
  var pr = typeof playlistResults !== 'undefined' && playlistResults;
  if (pr && document.body.contains(pr) && typeof loadPlaylists === 'function' && pr.querySelector('.plRow, .plHint')) loadPlaylists();
}

/* ---------- Sheet ---------- */
/* o: {title, sub, pick: true (list of the own playlists), field: start value or undefined (no field), placeholder,
   okLabel, danger: true (red OK), act(name) -> Promise of the tag service's answer; ok closes the sheet, else its
   error stays visible} */
var plSheet = null, plSheetSeq = 0;
function plEl(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function plSheetClose() {
  if (!plSheet) return;
  plSheet.classList.remove('on');
  plSheetSeq++;
  var a = document.activeElement;
  if (a && plSheet.contains(a) && a.blur) a.blur();
}
function plSheetOpen(o) {
  if (!plSheet) {
    plSheet = plEl('div'); plSheet.id = 'plSheet';
    plSheet.addEventListener('click', function(ev){ if (ev.target === plSheet) plSheetClose(); });
    document.addEventListener('keydown', function(ev){ if (ev.key === 'Escape' && plSheet.classList.contains('on')) plSheetClose(); });
    document.body.appendChild(plSheet);
  }
  var seq = ++plSheetSeq, busy = false;
  while (plSheet.firstChild) plSheet.removeChild(plSheet.firstChild);
  var box = plEl('div', 'plShBox');
  box.appendChild(plEl('div', 'plShTitle', o.title));
  var sub = plEl('div', 'plShSub', o.sub || '');
  box.appendChild(sub);
  var msg = plEl('div', 'plShMsg');
  function fail(r) { busy = false; box.classList.remove('busy'); msg.textContent = plErrText(r); }
  function run(name) {
    if (busy) return;
    busy = true; box.classList.add('busy'); msg.textContent = '';
    o.act(name).then(function(r){
      if (seq !== plSheetSeq) return;
      if (r && r.ok) { plSheetClose(); return; }
      fail(r);
    }).catch(function(){ if (seq === plSheetSeq) fail(null); });
  }
  if (o.pick) {
    var list = plEl('div', 'plShList');
    list.appendChild(plEl('div', 'plShNote', T('pl.loading')));
    box.appendChild(list);
    player.plList().then(function(r){
      if (seq !== plSheetSeq) return;
      while (list.firstChild) list.removeChild(list.firstChild);
      var own = (r && r.ok ? r.lists : []).filter(function(x){ return !x.smart; });
      if (!(r && r.ok)) list.appendChild(plEl('div', 'plShNote', T('pl.err.mpd')));
      else if (!own.length) list.appendChild(plEl('div', 'plShNote', T('pl.noneYet')));
      own.forEach(function(x){
        var row = plEl('div', 'plShRow');
        row.setAttribute('role', 'button');
        var ic = plEl('span', 'plShIcon'); ic.innerHTML = PL_ROW_SVG;
        row.appendChild(ic); row.appendChild(plEl('span', 'plShName', x.name));
        row.addEventListener('click', function(){ run(x.name); });
        list.appendChild(row);
      });
    }).catch(function(){
      if (seq !== plSheetSeq) return;
      while (list.firstChild) list.removeChild(list.firstChild);
      list.appendChild(plEl('div', 'plShNote', T('pl.err.mpd')));
    });
  }
  var input = null;
  if (o.field !== undefined) {
    var form = plEl('form', 'plShNew');
    input = plEl('input', 'plShInput');
    input.value = o.field; input.maxLength = 120; input.placeholder = o.placeholder || T('pl.newName');
    input.setAttribute('autocomplete', 'off'); input.setAttribute('autocorrect', 'off'); input.spellcheck = false;
    var ok = plEl('button', 'plShBtn ok', o.okLabel || T('pl.create'));
    ok.type = 'submit';
    form.appendChild(input); form.appendChild(ok);
    form.addEventListener('submit', function(ev){
      ev.preventDefault();
      var v = input.value.replace(/\s+/g, ' ').trim();
      if (!v) { input.focus(); return; }
      run(v);
    });
    box.appendChild(form);
  }
  box.appendChild(msg);
  var btns = plEl('div', 'plShBtns');
  var cancel = plEl('button', 'plShBtn', T('pl.cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', plSheetClose);
  btns.appendChild(cancel);
  if (o.field === undefined && !o.pick) {                  /* only a question: OK next to Cancel */
    var yes = plEl('button', 'plShBtn ok' + (o.danger ? ' danger' : ''), o.okLabel);
    yes.type = 'button';
    yes.addEventListener('click', function(){ run(''); });
    btns.appendChild(yes);
  }
  box.appendChild(btns);
  plSheet.appendChild(box);
  plSheet.classList.add('on');
  /* a new name: focus at once (not when choosing from the list: the keyboard would cover it on a phone) */
  if (input && !o.pick) setTimeout(function(){ input.focus(); input.select(); }, 50);
}

/* ---------- Add to a playlist ---------- */
/* items: songs, folders, albums, artists … (as for the queue); n: number of tracks for the line below the title (0: unknown) */
function plAddTo(items, n, what) {
  if (!plOn() || !items || !items.length) return;
  plSheetOpen({
    title: T('pl.addTitle'),
    sub: what || (n ? T('pl.trackCount', {n: n}) : ''),
    pick: true, field: '', okLabel: T('pl.create'),
    act: function(name){
      return player.plAdd(name, items).then(function(r){
        if (r && r.ok) {
          plTileForget(r.name);
          showToast(T('pl.added', {n: r.added, name: r.name}) + (r.skipped ? ' · ' + T('pl.skipped', {n: r.skipped}) : ''));
          plListRefresh();
        }
        return r;
      });
    }
  });
}
/* round button for the play row (playRow in browse.js puts it before "add to queue"); null with Volumio */
function playlistAddButton(items, n) {
  if (!plOn()) return null;
  var b = plEl('button', 'mxIcon plAddBtn');
  b.title = T('pl.addTo');
  b.setAttribute('aria-label', T('pl.addTo'));
  b.innerHTML = PL_ADD_SVG;
  b.addEventListener('click', function(ev){
    ev.stopPropagation();
    var list = typeof items === 'function' ? items() : items;
    plAddTo(list, n);
  });
  return b;
}
/* long press (touch) or right click (mouse) on a track row: this track to a playlist. item: entry or function -> entry.
   After the long press the tap that follows is swallowed, so the row does not start playing as well. */
var plHoldAt = 0;
function plHold(row, item) {
  if (!plOn() || !row) return;
  var timer = null, x0 = 0, y0 = 0, held = false;
  function open() {
    if (Date.now() - plHoldAt < 800) return;               /* Android: long press and right click come both */
    var it = plSong(typeof item === 'function' ? item() : item);
    if (!it) return;
    plHoldAt = Date.now(); held = true;
    try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) { /* not there */ }
    plAddTo([it], 1, it.title + (it.artist ? ' · ' + it.artist : ''));
  }
  function stop() { if (timer) { clearTimeout(timer); timer = null; } }
  row.classList.add('plHoldable');
  row.addEventListener('touchstart', function(ev){
    stop(); held = false;
    if (ev.touches.length !== 1) return;
    x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY;
    timer = setTimeout(function(){ timer = null; open(); }, PL_HOLD_MS);
  }, {passive: true});
  row.addEventListener('touchmove', function(ev){
    if (timer && (Math.abs(ev.touches[0].clientX - x0) > 10 || Math.abs(ev.touches[0].clientY - y0) > 10)) stop();
  }, {passive: true});
  row.addEventListener('touchend', function(ev){ stop(); if (held) { held = false; ev.preventDefault(); } }, {passive: false});
  row.addEventListener('touchcancel', stop, {passive: true});
  row.addEventListener('contextmenu', function(ev){ ev.preventDefault(); stop(); open(); });
  row.addEventListener('click', function(ev){                /* the click after the long press (mouse emulation) */
    if (Date.now() - plHoldAt < 800) { ev.stopImmediatePropagation(); ev.preventDefault(); }
  }, true);
}

/* ---------- Playlist list: new playlist ---------- */
function plNewRow(container) {
  if (!plOn() || !container) return;
  var row = plEl('div', 'plRow plNewRow');
  row.setAttribute('role', 'button');
  var icon = plEl('div', 'plIcon'); icon.innerHTML = PL_NEW_SVG;
  row.appendChild(icon); row.appendChild(plEl('div', 'plName', T('pl.new')));
  row.addEventListener('click', plNew);
  var first = container.querySelector('.plRow, .plHint');
  container.insertBefore(row, first || null);
}
function plNew() {
  plSheetOpen({
    title: T('pl.new'), sub: T('pl.newSub'), field: '', okLabel: T('pl.create'),
    act: function(name){
      return player.plCreate(name).then(function(r){
        if (r && r.ok) {
          plListRefresh();
          if (typeof openBrowse === 'function') openBrowse({kind: 'playlist', name: r.name, uri: 'playlists/' + r.name, service: 'mpd'});
        }
        return r;
      });
    }
  });
}

/* ---------- Queue: everything to a playlist ---------- */
(function(){
  if (!plOn()) return;
  var head = document.querySelector('#overlayQueue .overlayHead'), close = document.getElementById('closeQueue');
  if (!head) return;
  var btn = plEl('div', 'overlayClose plQueueBtn');
  btn.title = T('pl.queueSave');
  btn.setAttribute('role', 'button');
  btn.setAttribute('aria-label', T('pl.queueSave'));
  btn.innerHTML = PL_ADD_SVG;
  head.insertBefore(btn, close || null);
  btn.addEventListener('click', function(){
    var items = (typeof queueData !== 'undefined' && queueData || []).map(plSong).filter(Boolean);
    if (!items.length) return showToast(T('pl.queueEmpty'));
    plAddTo(items, items.length, T('pl.queueWhat', {n: items.length}));
  });
})();

/* ---------- A playlist's page: rename, delete, take tracks out ---------- */
/* called by browsePlaylist (browse.js) once the page is drawn: e its entry, tracks and rows in the same order, play the
   play row (null with an empty playlist); alive() false: page drawn anew in the meantime */
var plEditing = '', plEditScroll = 0;
function plEditTools(e, tracks, rows, play, alive) {
  if (!plOn() || !e || (e.service && e.service !== 'mpd') || !/^playlists\//.test(e.uri || '')) return;
  var name = e.name || e.uri.slice(10);
  player.plList().then(function(r){
    if (!alive() || !(r && r.ok)) return;
    var me = r.lists.filter(function(x){ return x.name === name; })[0];
    if (!me || me.smart) return;
    var body = typeof browseBody !== 'undefined' ? browseBody : null;
    var bar = plEl('div', 'plEditBar');
    var ren = plEl('button', 'plShBtn', T('pl.rename'));
    var del = plEl('button', 'plShBtn danger', T('pl.delete'));
    ren.type = del.type = 'button';
    bar.appendChild(ren); bar.appendChild(del);
    ren.addEventListener('click', function(){ plRename(e, name); });
    del.addEventListener('click', function(){ plDelete(name); });
    function again() {                                     /* positions anew (MPD counts from the start) */
      plTileForget(name);
      plEditScroll = body ? body.scrollTop : 0;
      if (typeof browseRender === 'function') browseRender();
    }
    /* per track, as in the queue: trash can takes it out, the handle moves it (mouse, pen and touch: pointer events) */
    var drag = null;
    function dragEnd(commit) {
      if (!drag) return;
      var d = drag; drag = null;
      d.row.style.transform = '';
      d.row.classList.remove('dragging');
      rows.forEach(function(r){ r.classList.remove('plDropAbove', 'plDropBelow'); });
      setTimeout(function(){ d.handle.plJustDragged = false; }, 0);
      if (!commit || d.to === d.from) return;
      player.plMove(name, d.from, d.to, tracks[d.from].uri).then(function(res){
        if (!(res && res.ok)) showToast(plErrText(res));
        again();
      }).catch(function(){ showToast(T('pl.err.mpd')); again(); });
    }
    rows.forEach(function(row, i){
      var x = plEl('div', 'qTrash plTrackDel');
      x.title = T('pl.removeTrack');
      x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
      x.addEventListener('click', function(ev){
        ev.stopPropagation();
        if (x.classList.contains('busy')) return;
        x.classList.add('busy');
        player.plRemove(name, i, tracks[i].uri).then(function(res){
          if (!(res && res.ok)) { x.classList.remove('busy'); return showToast(plErrText(res)); }
          again();
        }).catch(function(){ x.classList.remove('busy'); showToast(T('pl.err.mpd')); });
      });
      ['touchstart', 'touchend'].forEach(function(t){ x.addEventListener(t, function(ev){ ev.stopPropagation(); }, {passive: true}); });
      row.appendChild(x);
      var h = plEl('div', 'qHandle plHandle');
      h.title = T('pl.moveTrack');
      h.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 3H7v2h2V3zm0 4H7v2h2V7zm0 4H7v2h2v-2zm0 4H7v2h2v-2zm4-12h-2v2h2V3zm0 4h-2v2h2V7zm0 4h-2v2h2v-2zm0 4h-2v2h2v-2z"/></svg>';
      ['touchstart', 'touchmove', 'touchend'].forEach(function(t){ h.addEventListener(t, function(ev){ ev.stopPropagation(); }, {passive: true}); });
      h.addEventListener('click', function(ev){ ev.stopPropagation(); });
      h.addEventListener('contextmenu', function(ev){ ev.preventDefault(); ev.stopPropagation(); });
      h.addEventListener('pointerdown', function(ev){
        if (ev.button > 0 || drag) return;
        ev.preventDefault(); ev.stopPropagation();
        if (h.setPointerCapture) try { h.setPointerCapture(ev.pointerId); } catch (e) { /* gone */ }
        drag = {from: i, to: i, y0: ev.clientY, rowH: row.getBoundingClientRect().height, row: row, handle: h, id: ev.pointerId};
        row.classList.add('dragging');
      });
      h.addEventListener('pointermove', function(ev){
        if (!drag || drag.handle !== h || drag.id !== ev.pointerId) return;
        ev.preventDefault();
        var dy = ev.clientY - drag.y0;
        row.style.transform = 'translateY(' + dy + 'px)';
        var to = Math.max(0, Math.min(rows.length - 1, Math.round(drag.from + dy / drag.rowH)));
        if (to === drag.to) return;
        drag.to = to;
        rows.forEach(function(r){ r.classList.remove('plDropAbove', 'plDropBelow'); });
        if (to !== drag.from) rows[to].classList.add(to < drag.from ? 'plDropAbove' : 'plDropBelow');
      });
      h.addEventListener('pointerup', function(ev){ if (drag && drag.handle === h) { ev.stopPropagation(); dragEnd(true); } });
      h.addEventListener('pointercancel', function(){ if (drag && drag.handle === h) dragEnd(false); });
      row.appendChild(h);
    });
    var hint = body && body.querySelector('.listHint');
    if (hint && rows.length) hint.textContent += '  ·  ' + T('pl.hintOwn');
    var anchor = play || (body && body.firstChild);
    if (play) {
      var pen = typeof tagPenButton === 'function'
        ? tagPenButton('browseEditBtn plEditBtn', T('pl.edit'), function(){ toggle(); })
        : plEl('button', 'mxIcon plEditBtn', '✎');
      if (!pen.title) pen.title = T('pl.edit');
      var qb = play.querySelector('.plAddBtn') || play.querySelector('.mxIcon');
      play.insertBefore(pen, qb || null);
    }
    if (body) body.insertBefore(bar, anchor ? anchor.nextSibling : null);
    function toggle(on) {
      plEditing = (on === undefined ? plEditing !== e.uri : on) ? e.uri : '';
      if (body) body.classList.toggle('plEditing', plEditing === e.uri);
    }
    toggle(plEditing === e.uri || !play);                  /* empty playlist: rename and delete right away */
    if (plEditScroll && body) { body.scrollTop = plEditScroll; plEditScroll = 0; }
  }).catch(function(){});
}
function plRename(e, name) {
  plSheetOpen({
    title: T('pl.rename'), field: name, okLabel: T('pl.renameOk'),
    act: function(to){
      return player.plRename(name, to).then(function(r){
        if (r && r.ok) {
          plTileForget(name);
          if (plEditing === e.uri) plEditing = 'playlists/' + r.name;
          e.name = r.name; e.uri = 'playlists/' + r.name;
          if (typeof browseRender === 'function') browseRender();
          plListRefresh();
        }
        return r;
      });
    }
  });
}
function plDelete(name) {
  plSheetOpen({
    title: T('pl.deleteAsk', {name: name}), sub: T('pl.deleteSub'), okLabel: T('pl.delete'), danger: true,
    act: function(){
      return player.plDelete(name).then(function(r){
        if (r && r.ok) {
          plTileForget(name);
          plEditing = '';
          showToast(T('pl.deleted', {name: name}));
          if (typeof browseStack !== 'undefined' && browseStack.length > 1) { browseStack.pop(); browseRender(); }
          else if (typeof browseBack !== 'undefined' && browseBack.style.display !== 'none') browseBack.click();
          else if (typeof closeAllOverlays === 'function') closeAllOverlays();
          plListRefresh();
        }
        return r;
      });
    }
  });
}

if (typeof module !== 'undefined') module.exports = {plSong: plSong, plErrText: plErrText};
