/* List rows, the same in every list (queue, own playlist, radio stations, mixes, smart playlist editor):
   - ✕ (listRemoveBtn): takes the entry out of this list; the music, the station, the folder itself stay. Visible on
     every device, dimmed, red under the mouse. Always the last button before the handle.
   - swipe to the left (listSwipe, touch): a red ✕ comes out at the end of the row, a tap on it takes the entry out;
     on phones thumb and pen come out with it (hidden in the row there). A swipe back or a tap elsewhere closes it
   - handle (listHandle): always at the very end of the row, moves the entry (pointer events: mouse, pen and touch);
     a line above or below the row it lands on
   - listUndo: "Removed · Undo" at the bottom for lists that are stored (instead of a question first)
   The trash can stays for what really goes away (a whole playlist, files): always with a question first.
   Classic script, shared global scope; load order see xplorio.html (after core.js: ICON_CLOSE). */
var LIST_HANDLE_SVG = '<svg viewBox="0 0 24 24"><path d="M9 3H7v2h2V3zm0 4H7v2h2V7zm0 4H7v2h2v-2zm0 4H7v2h2v-2zm4-12h-2v2h2V3zm0 4h-2v2h2V7zm0 4h-2v2h2v-2zm0 4h-2v2h2v-2z"/></svg>';
var listDrag = null;          /* a row is being moved right now (the queue is not drawn anew under the finger) */
var listOpen = null;          /* the row whose swipe area is out */

function listStop(el, types) {
  types.forEach(function(t){ el.addEventListener(t, function(ev){ ev.stopPropagation(); }, {passive: true}); });
}

/* ✕ at the end of a row; fn(button) takes the entry out */
function listRemoveBtn(title, fn) {
  var b = document.createElement('div');
  b.className = 'listDel';
  b.title = title;
  b.setAttribute('role', 'button');
  b.setAttribute('aria-label', title);
  b.innerHTML = ICON_CLOSE;
  b.addEventListener('click', function(ev){
    ev.stopPropagation();
    if (b.classList.contains('busy')) return;
    fn(b);
  });
  listStop(b, ['touchstart', 'touchmove', 'touchend']);     /* a tap on ✕ neither plays the row nor swipes it */
  b.addEventListener('contextmenu', function(ev){ ev.stopPropagation(); });
  return b;
}

/* ---------- swipe to the left ---------- */
function listSwipeSet(row, px, animate) {
  row.classList.toggle('listSwiping', !animate);
  row.style.setProperty('--sw', px + 'px');
}
function listSwipeClose(row) {
  if (!row) return;
  row.classList.remove('listSwiped');
  listSwipeSet(row, 0, true);
  if (listOpen === row) listOpen = null;
}
/* Small touch screens (phones): the row keeps only number, cover, title, a thumb that is set and the handle; thumb,
   pen and ✕ come out together with the swipe (like the mail app). Larger screens and the mouse show them in the row. */
var listCompactMQ = window.matchMedia ? window.matchMedia('(hover:none) and (pointer:coarse) and (max-width:600px)') : null;
function listCompact() { return !!(listCompactMQ && listCompactMQ.matches); }
/* a button in the swipe area that stands for one in the row (hidden there on phones): a tap taps the original */
function listTrayProxy(orig, cls) {
  var b = document.createElement('div');
  b.className = 'listTrayBtn ' + cls + (orig.classList.contains('on') ? ' on' : '');
  b.title = orig.title || '';
  b.setAttribute('role', 'button');
  b.setAttribute('aria-label', orig.title || '');
  b.innerHTML = orig.innerHTML;
  b.addEventListener('click', function(ev){
    ev.stopPropagation();
    orig.click();
    b.innerHTML = orig.innerHTML;                          /* the thumb's new state, the area stays open */
    b.classList.toggle('on', orig.classList.contains('on'));
    if (cls !== 'listTrayRate' && listOpen) listSwipeClose(listOpen);
  });
  listStop(b, ['touchstart', 'touchmove', 'touchend']);
  return b;
}
/* row: the row (gets the swipe area as its last child); title as on the ✕; fn() takes the entry out */
function listSwipe(row, title, fn) {
  var tray = document.createElement('div');
  tray.className = 'listSwipeTray';
  var del = document.createElement('div');
  del.className = 'listSwipeDel';
  del.setAttribute('role', 'button');
  del.setAttribute('aria-label', title);
  del.innerHTML = ICON_CLOSE;
  del.addEventListener('click', function(ev){
    ev.stopPropagation();
    listSwipeClose(row);
    fn();
  });
  listStop(del, ['touchstart', 'touchmove', 'touchend']);
  tray.appendChild(del);
  row.classList.add('listSwipeRow');
  row.appendChild(tray);
  function fill() {                                        /* thumbs come later (rating.js): looked up on each swipe */
    while (tray.firstChild !== del) tray.removeChild(tray.firstChild);
    if (!listCompact()) return;
    var th = row.querySelector(':scope > .rateThumb'), pen = row.querySelector(':scope > .tagEditMini');
    if (th) tray.insertBefore(listTrayProxy(th, 'listTrayRate'), del);
    if (pen) tray.insertBefore(listTrayProxy(pen, 'listTrayPen'), del);
  }
  var s = {x: 0, y: 0, mode: null, base: 0, at: 0, w: 0};
  row.listSwipe = s;
  row.addEventListener('touchstart', function(ev){
    if (ev.touches.length !== 1) { s.mode = 'none'; return; }
    s.x = ev.touches[0].clientX; s.y = ev.touches[0].clientY;
    s.mode = null;
    s.wasOpen = row.classList.contains('listSwiped');
    s.w = tray.getBoundingClientRect().width || 80;
    s.base = s.wasOpen ? -s.w : 0;
  }, {passive: true});
  row.addEventListener('touchmove', function(ev){
    if (s.mode === 'none' || s.mode === 'scroll' || listDrag) return;
    var dx = ev.touches[0].clientX - s.x, dy = ev.touches[0].clientY - s.y;
    if (s.mode === null) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        s.mode = 'swipe';
        if (!s.wasOpen) { fill(); s.w = tray.getBoundingClientRect().width || 80; }
        if (listOpen && listOpen !== row) listSwipeClose(listOpen);
      } else if (Math.abs(dy) > 8) { s.mode = 'scroll'; return; }
      else return;
    }
    ev.preventDefault();
    listSwipeSet(row, Math.max(-s.w, Math.min(0, s.base + dx)), false);
  }, {passive: false});
  function end(ev) {
    if (s.mode !== 'swipe') return;
    s.at = Date.now();
    var t = ev.changedTouches && ev.changedTouches[0], dx = t ? t.clientX - s.x : 0;
    var open = ev.type === 'touchend' && s.base + dx < -s.w / 2;
    row.classList.toggle('listSwiped', open);
    listSwipeSet(row, open ? -s.w : 0, true);
    if (open) listOpen = row; else if (listOpen === row) listOpen = null;
  }
  row.addEventListener('touchend', end, {passive: true});
  row.addEventListener('touchcancel', end, {passive: true});
}
/* true: this touch or tap on the row belongs to a swipe (or closes an open one) and must not play the row */
function listSwipeBusy(row) {
  var s = row && row.listSwipe;
  if (!s) return false;
  return s.mode === 'swipe' || s.wasOpen || Date.now() - s.at < 400;
}
/* a touch anywhere else closes the open area; a click on the open row only closes it */
document.addEventListener('touchstart', function(ev){
  if (listOpen && !listOpen.contains(ev.target)) listSwipeClose(listOpen);
}, {passive: true, capture: true});
document.addEventListener('click', function(ev){
  if (!ev.isTrusted) return;                               /* a button of the swipe area taps its original in the row */
  var row = ev.target && ev.target.closest ? ev.target.closest('.listSwipeRow') : null;
  if (!row || ev.target.closest('.listSwipeTray')) return;
  if (listSwipeBusy(row)) {
    ev.stopPropagation(); ev.preventDefault();
    if (row.classList.contains('listSwiped') && Date.now() - row.listSwipe.at > 400) listSwipeClose(row);
  }
}, true);

/* ---------- handle ---------- */
/* row with handle at its end. o: {index, rows() -> the rows in list order, move(from, to), title} */
function listHandle(row, o) {
  var h = document.createElement('div');
  h.className = 'listHandle';
  h.title = o.title || '';
  h.innerHTML = LIST_HANDLE_SVG;
  listStop(h, ['touchstart', 'touchmove', 'touchend']);     /* no swipe, no long press, no tap from the handle */
  h.addEventListener('click', function(ev){ ev.stopPropagation(); });
  h.addEventListener('contextmenu', function(ev){ ev.preventDefault(); ev.stopPropagation(); });
  function marks(rows, to, from) {
    rows.forEach(function(r){ r.classList.remove('listDropAbove', 'listDropBelow'); });
    if (to !== from && rows[to]) rows[to].classList.add(to < from ? 'listDropAbove' : 'listDropBelow');
  }
  function end(commit) {
    var d = listDrag;
    if (!d || d.handle !== h) return;
    setTimeout(function(){ if (listDrag === d) listDrag = null; }, 0);   /* the click that follows does not play the row */
    row.style.transform = '';
    row.classList.remove('dragging');
    marks(d.rows, -1, -2);
    if (commit && d.to !== d.from) o.move(d.from, d.to);
  }
  h.addEventListener('pointerdown', function(ev){
    if (ev.button > 0 || listDrag) return;
    ev.preventDefault(); ev.stopPropagation();
    if (listOpen) listSwipeClose(listOpen);
    if (h.setPointerCapture) try { h.setPointerCapture(ev.pointerId); } catch (e) { /* gone */ }
    listDrag = {from: o.index, to: o.index, y0: ev.clientY, rowH: row.getBoundingClientRect().height || 1, handle: h,
                id: ev.pointerId, rows: o.rows()};
    row.classList.add('dragging');
  });
  h.addEventListener('pointermove', function(ev){
    var d = listDrag;
    if (!d || d.handle !== h || d.id !== ev.pointerId) return;
    ev.preventDefault();
    var dy = ev.clientY - d.y0;
    row.style.transform = 'translateY(' + dy + 'px)';
    var to = Math.max(0, Math.min(d.rows.length - 1, Math.round(d.from + dy / d.rowH)));
    if (to === d.to) return;
    d.to = to;
    marks(d.rows, to, d.from);
  });
  h.addEventListener('pointerup', function(ev){ if (listDrag && listDrag.handle === h) { ev.stopPropagation(); end(true); } });
  h.addEventListener('pointercancel', function(){ end(false); });
  h.addEventListener('lostpointercapture', function(){ end(false); });
  row.appendChild(h);
  return h;
}

/* ---------- undo ---------- */
/* "<text> · Undo" at the bottom for a few seconds; undo() puts the entry back */
var listUndoTimer = null;
function listUndo(text, undo) {
  var el = document.getElementById('toast');
  if (!el) return;
  while (el.firstChild) el.removeChild(el.firstChild);
  var tx = document.createElement('span');
  tx.className = 'toastText'; tx.textContent = text;
  el.appendChild(tx);
  var b = document.createElement('button');
  b.type = 'button'; b.className = 'toastUndo'; b.textContent = T('list.undo');
  b.addEventListener('click', function(ev){
    ev.stopPropagation();
    el.classList.remove('on', 'act');
    clearTimeout(listUndoTimer);
    undo();
  });
  el.appendChild(b);
  el.classList.remove('busy');
  el.classList.add('on', 'act');
  if (typeof toastTimer !== 'undefined') clearTimeout(toastTimer);
  clearTimeout(listUndoTimer);
  listUndoTimer = setTimeout(function(){ el.classList.remove('on', 'act'); }, 6000);
}

/* the three together for a row that can be taken out: ✕ and swipe; returns the ✕ */
function listRemovable(row, title, fn) {
  var b = listRemoveBtn(title, fn);
  row.appendChild(b);
  listSwipe(row, title, function(){ fn(b); });
  return b;
}

if (typeof module !== 'undefined') module.exports = {listSwipeBusy: listSwipeBusy};
