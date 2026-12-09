/* Queue (list, move, remove, clear)
   Rows as in every list (listrows.js): ✕ and swipe to the left take a track out (with Undo), the handle moves it.
   Classic script, shared global scope; load order see xplorio.html (after listrows.js). */
/* ---------- Queue ---------- */
var lastTouchAt = 0;          /* time of the last touch input: do not handle the following "click" events twice */
var finePointer = !!(window.matchMedia && window.matchMedia('(hover:hover) and (pointer:fine)').matches);   /* mouse/trackpad */

var queueSeq = 0;              /* only draw the answer to the latest request (older ones would come with outdated positions) */
/* Tap on a track: play it; if the amp is on a different input, just say so (starting into the void
   would make Volumio skip through the tracks) */
function queuePlayAt(i) {
  var inp = typeof rotelInput === 'function' ? rotelInput() : null;
  if (inp) { showToast(T('audio.otherInput', {name: inp.name})); return; }
  if (typeof amPlayMode === 'function' && amPlayMode()) { showToast(T('amexport.mode')); return; }   /* the queue at home stays untouched */
  player.playAt(i);
}
/* a queue entry as the player takes it back */
function queueItem(t) {
  return {uri: t.uri, service: t.service || 'mpd', type: t.type || (t.service === 'webradio' ? 'webradio' : 'song'),
          title: t.name || t.title || '', artist: t.artist || '', album: t.album || '', albumart: t.albumart || null};
}
/* ✕ or swipe: track i out; Undo appends it again and moves it back to where it was */
function queueRemove(i) {
  var t = queueData[i];
  player.remove(i);
  setTimeout(loadQueue, 300);
  if (!t) return;
  listUndo(T('list.removed', {name: t.name || t.title || ''}), function(){
    player.add([queueItem(t)]);
    setTimeout(function(){
      player.queue().then(function(j){
        var q = (j && j.queue) || [], last = -1;
        q.forEach(function(x, k){ if (x.uri === t.uri) last = k; });
        if (last >= 0 && last !== i && i < q.length) player.move(last, i);
        setTimeout(function(){ loadQueue(); poll(); }, 400);
      }).catch(function(){ loadQueue(); });
    }, 500);
  });
}
/* clear everything; Undo puts the list back and, if it was playing, the track that played at the same spot */
function queueClear() {
  if (!queueData.length) return showToast(T('queue.empty'));
  var items = queueData.map(queueItem), pos = curPos, sec = Math.floor((window.currentSeekMs || 0) / 1000), was = playing;
  player.clear();
  setTimeout(function(){ loadQueue(); poll(); }, 400);
  listUndo(T('queue.cleared', {n: items.length}), function(){
    player.add(items);
    setTimeout(function(){
      if (was && pos >= 0) player.playAt(pos, sec);
      setTimeout(function(){ loadQueue(); poll(); }, 400);
    }, 800);
  });
}
function loadQueue() {
  var seq = ++queueSeq;
  player.queue().then(function(j){
    if (seq !== queueSeq) return;
    if (listDrag) { setTimeout(loadQueue, 500); return; }     /* do not rebuild under the finger */
    queueData = (j && j.queue) ? j.queue : [];
    var clr = document.querySelector('.qClearBtn');
    if (clr) clr.classList.toggle('off', !queueData.length);   /* empty: nothing to clear */
    while (queueList.firstChild) queueList.removeChild(queueList.firstChild);

    var qRows = [];
    queueData.forEach(function(t, i){
      var row = document.createElement('div');
      row.className = 'qRow' + (i === curPos ? ' cur' : '');
      row.dataset.qi = i;

      var num = document.createElement('div');
      num.className = 'qNum';
      num.textContent = i === curPos ? '▶' : (i + 1);

      var img = document.createElement('img');
      img.className = 'qCover';
      img.loading = 'lazy';                              /* long lists: images only when visible */
      img.decoding = 'async';
      if (t.albumart) img.src = artUrl(t.albumart);

      var meta = document.createElement('div');
      meta.className = 'qMeta';
      var ti = document.createElement('div');
      ti.className = 'qTitle'; ti.textContent = t.name || t.title || '';
      var ar = document.createElement('div');
      ar.className = 'qArtist'; ar.textContent = t.artist || '';
      meta.appendChild(ti); meta.appendChild(ar);

      row.appendChild(num); row.appendChild(img);
      row.appendChild(meta);
      var pen = tagTrackButton(t);                        /* local file: edit tags */
      if (pen) row.appendChild(pen);
      listRemovable(row, T('queue.remove'), function(){ queueRemove(i); });
      if (i !== curPos) {
        listHandle(row, {index: i, title: T('pl.moveTrack'), rows: function(){ return qRows; }, move: function(from, to){
          player.move(from, to);
          setTimeout(function(){ loadQueue(); poll(); }, 400);
        }});
      } else row.appendChild(document.createElement('div')).className = 'listHandle listHandleOff';   /* the current track stays put */
      qRows.push(row);
      if (typeof plHold === 'function') plHold(row, {uri: t.uri, service: t.service || 'mpd', title: t.name || t.title || '', artist: t.artist || '', album: t.album || ''});

      var touch = {x: 0, y: 0};
      row.addEventListener('touchstart', function(e){
        lastTouchAt = Date.now();
        touch.x = e.changedTouches[0].clientX;
        touch.y = e.changedTouches[0].clientY;
      }, {passive:true});
      row.addEventListener('touchend', function(e){
        if (listDrag || listSwipeBusy(row)) return;
        /* only count as a tap if there was hardly any movement */
        if (Math.abs(e.changedTouches[0].clientX - touch.x) > 10 || Math.abs(e.changedTouches[0].clientY - touch.y) > 10) return;
        if (typeof plHoldAt !== 'undefined' && Date.now() - plHoldAt < 800) return;   /* long press: to a playlist (playlists.js) */
        e.stopPropagation();
        queuePlayAt(i);
      }, {passive:false});
      /* mouse/trackpad: clicking the row plays it */
      row.addEventListener('click', function(){
        if (Date.now() - lastTouchAt < 800) return;      /* tap was already handled via touchend */
        if (typeof plHoldAt !== 'undefined' && Date.now() - plHoldAt < 800) return;
        if (listDrag) return;
        queuePlayAt(i);
      });

      queueList.appendChild(row);
    });
    if (typeof rateQueue === 'function') rateQueue(queueData, qRows);   /* thumbs per track (rating.js) */

    if (queueData.length) {
      var hint = document.createElement('div');
      hint.className = 'qHint';
      hint.textContent = finePointer ? T('queue.hintMouse') : T(listCompact() ? 'queue.hintPhone' : 'queue.hintTouch');
      queueList.insertBefore(hint, queueList.firstChild);   /* at the top, as in the other lists; otherwise never visible in long lists */
    }
    if (!queueData.length) {                           /* empty: a hint and a way to search instead of a blank area */
      queueList.appendChild(browseNote(T('queue.empty')));
      var go = document.createElement('button');
      go.className = 'ckBtn qEmptyBtn'; go.textContent = T('queue.emptySearch');
      go.addEventListener('click', function(){ btnSearch.click(); });
      queueList.appendChild(go);
    }
    var cur = queueList.querySelector('.cur');
    if (cur) cur.scrollIntoView({block:'center', behavior:'smooth'});
  }).catch(function(){
    if (seq !== queueSeq) return;
    while (queueList.firstChild) queueList.removeChild(queueList.firstChild);
    queueList.appendChild(browseNote(T('queue.error')));
  });
}

/* ---------- Header: clear the queue (with Undo) ---------- */
/* a list with ✕: takes everything out of the list (✕ as in every row); no trash can, the music stays (listrows.js) */
var QUEUE_CLEAR_SVG = '<svg viewBox="0 0 24 24"><path d="M14 10H3v2h11v-2zm0-4H3v2h11V6zM3 16h7v-2H3v2zm11.41 6L17 19.41 19.59 22 21 20.59 18.41 18 21 15.41 19.59 14 17 16.59 14.41 14 13 15.41 15.59 18 13 20.59 14.41 22z"/></svg>';
(function(){
  var head = document.querySelector('#overlayQueue .overlayHead'), close = document.getElementById('closeQueue');
  if (!head) return;
  var btn = document.createElement('div');
  btn.className = 'overlayClose qClearBtn';
  btn.title = T('queue.clear');
  btn.setAttribute('role', 'button');
  btn.setAttribute('aria-label', T('queue.clear'));
  btn.innerHTML = QUEUE_CLEAR_SVG;
  head.insertBefore(btn, close || null);
  btn.addEventListener('click', queueClear);
})();
