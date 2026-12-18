/* Opening/closing overlays and playback buttons
   Classic script, shared global scope; load order see xplorio.html. */
/* ---------- Overlays ---------- */
function closeAllOverlays() {
  if (!navKeeping && navStack.length) { navStack = []; navMarkBack(true); }   /* closing everything ends every way back */
  overlayLyrics.classList.remove('on');
  overlayInfo.classList.remove('on');
  overlayQueue.classList.remove('on');
  overlayPlaylists.classList.remove('on');
  overlaySearch.classList.remove('on');
  var ob = document.getElementById('overlayBrowse');
  if (ob) ob.classList.remove('on');
  var om = document.getElementById('overlayMenu');
  if (om) om.classList.remove('on');
  var ov = document.getElementById('overlayVolumio');
  if (ov) ov.classList.remove('on');
  var oc = document.getElementById('overlayCheck');
  if (oc) oc.classList.remove('on');
  if (typeof checkRelease === 'function') checkRelease();      /* held-back MPD scans now (check.js) */
  var oh = document.getElementById('overlayHistory');
  if (oh) oh.classList.remove('on');
  var osy = document.getElementById('overlaySystem');
  if (osy) osy.classList.remove('on');
  var otr = document.getElementById('overlayTrash');
  if (otr) otr.classList.remove('on');
  var ofl = document.getElementById('overlayFiles');
  if (ofl) ofl.classList.remove('on');
  var opb = document.getElementById('overlayPlayback');
  if (opb) opb.classList.remove('on');
  var oar = document.getElementById('overlayArt');
  if (oar && oar.classList.contains('on')) { oar.classList.remove('on'); if (typeof artClosed === 'function') artClosed(); }
  var ohl = document.getElementById('overlayHelp');
  if (ohl) ohl.classList.remove('on');
  var ow = document.getElementById('overlayWelcome');
  if (ow) ow.classList.remove('on');
  var ot = document.getElementById('overlayTags');
  if (ot) ot.classList.remove('on');
  var osm = document.getElementById('overlaySmart');
  if (osm) osm.classList.remove('on');
  var oms = document.getElementById('overlayMacSettings');
  if (oms) oms.classList.remove('on');
  if (window.closeVolumioFrame) closeVolumioFrame();
}
/* ---------- Layers: a page opened from a page of the gear menu (library check -> file manager -> tag editor …) ----------
   navChild(open) remembers what is shown now and then opens the next page; its back arrow and its X lead back there
   (navBack), layer by layer, with the page below as it was left (scrolled, folded, ticked). Only with nothing below do the
   back arrow open the menu and the X close everything. */
var NAV_PAGES = ['overlayCheck', 'overlayHistory', 'overlaySystem', 'overlayTrash', 'overlayFiles', 'overlayPlayback', 'overlayArt', 'overlayMacSettings',
                 'overlayHelp', 'overlayWelcome', 'overlayVolumio', 'overlayTags', 'overlayBrowse'];
/* when a page comes back: read again what may have changed meanwhile (the layer above moved or renamed files) */
var NAV_RETURN = {
  overlayCheck: function(){ if (typeof checkHold === 'function') checkHold(); if (typeof checkLoad === 'function') checkLoad(); },
  overlayTags: function(){ if (typeof tagLastOpen !== 'undefined' && tagLastOpen) openTagEditor(tagLastOpen[0], tagLastOpen[1], tagLastOpen[2]); },
  overlayFiles: function(saved){
    if (saved) { filesPanes[0] = saved.panes[0]; filesPanes[1] = saved.panes[1]; filesActive = saved.active; }   /* its folders, not the layer's */
    if (typeof filesStart === 'function') filesStart();
  },
  overlayTrash: function(){ if (typeof trashLoad === 'function') trashLoad(); }
};
/* what a page keeps outside its DOM and a layer above may change (the file manager opened again at other folders) */
var NAV_SAVE = {
  overlayFiles: function(){ return {panes: JSON.parse(JSON.stringify(filesPanes)), active: filesActive}; }
};
var navStack = [], navKeeping = false;
function navShownIds() {
  return [].filter.call(document.querySelectorAll('.overlay.on, #overlayWelcome.on'), function(o){ return o.id; }).map(function(o){ return o.id; });
}
function navOnPage() { return navShownIds().some(function(id){ return NAV_PAGES.indexOf(id) >= 0; }); }
/* title of the page below, for the back arrow's tooltip ("Zurück zu „Bibliothek prüfen“") */
function navBelowTitle() {
  var top = navStack[navStack.length - 1];
  if (!top) return '';
  for (var i = top.ids.length - 1; i >= 0; i--) {
    var h = document.querySelector('#' + top.ids[i] + ' .overlayHead h2');
    if (h && h.textContent.trim()) return h.textContent.trim();
  }
  return '';
}
function navBackTitle() { var t = navBelowTitle(); return t ? T('nav.backTo', {page: t}) : T('html.backToMenu'); }
function navChild(open) {
  if (!navOnPage()) return open();
  var ids = navShownIds(), scroll = {}, saved = {};
  ids.forEach(function(id){
    var b = document.querySelector('#' + id + ' .overlayBody');
    if (b) scroll[id] = b.scrollTop;
    if (NAV_SAVE[id]) saved[id] = NAV_SAVE[id]();
  });
  navStack.push({ids: ids, scroll: scroll, saved: saved});
  navKeeping = true;
  try { open(); } finally { navKeeping = false; }
  navMarkBack();
}
/* back one layer -> true; nothing below -> false (the caller opens the menu or closes everything) */
function navBack() {
  var s = navStack.pop();
  if (!s) return false;
  navKeeping = true;
  try { closeAllOverlays(); } finally { navKeeping = false; }
  s.ids.forEach(function(id){
    var o = document.getElementById(id);
    if (!o) return;
    o.classList.add('on');
    var b = o.querySelector('.overlayBody');
    if (b && s.scroll[id] !== undefined) b.scrollTop = s.scroll[id];
  });
  s.ids.forEach(function(id){ if (NAV_RETURN[id]) { try { NAV_RETURN[id](s.saved[id]); } catch (e) { console.error(e); } } });
  navMarkBack();
  return true;
}
/* the back arrows of the pages shown say where they lead */
function navMarkBack(all) {   /* all: every page's arrow back to "Zurück zum Menü" */
  var title = navStack.length ? navBackTitle() : T('html.backToMenu');
  (all ? NAV_PAGES : navShownIds()).forEach(function(id){
    var b = document.querySelector('#' + id + ' .overlayHead > [id$="Back"]');
    if (b && id !== 'overlayBrowse') b.title = title;
  });
}
/* a page drawing itself anew (after a login, an upload): the way back stays */
function closeAllOverlaysFor(el) {
  if (!el.classList.contains('on')) return closeAllOverlays();
  navKeeping = true;
  try { closeAllOverlays(); } finally { navKeeping = false; }
}
/* X and back arrow of a page: one layer back, else (X) everything closed or (arrow) the menu */
function navClose() { if (!navBack()) closeAllOverlays(); }
function navBackOrMenu() { if (!navBack()) openMenu(); }

function toggleOverlay(overlay) {
  var isOpen = overlay.classList.contains('on');
  closeAllOverlays();
  if (!isOpen) overlay.classList.add('on');
}

/* Tapping a free spot next to the overlay closes it. Not on controls (they switch the overlay as before),
   not in the tag and smart playlist editors (unsaved changes) and not for the fixed panels of the stage view. */
function overlayFreeTap(t) {
  var open = [].filter.call(document.querySelectorAll('.overlay.on'), function(o){
    return !(document.documentElement.classList.contains('stage') && (o.id === 'overlayInfo' || o.id === 'overlayLyrics'));
  });
  if (!open.length || open.some(function(o){ return o.id === 'overlayTags' || o.id === 'overlaySmart'; })) return false;
  return !(t && t.closest && t.closest('.overlay, .topBtn, #meta, #seekWrap, #ctrl, #volWrap, #actions, #toast, button, a, input, iframe'));
}
var overlayDownFree = false;                       /* press and release both free: dragging out of the overlay does not count */
document.addEventListener('pointerdown', function(e){ overlayDownFree = overlayFreeTap(e.target); }, true);
document.addEventListener('click', function(e){
  if (overlayDownFree && document.documentElement.contains(e.target) && overlayFreeTap(e.target)) navClose();
  overlayDownFree = false;
});

btnLyrics.addEventListener('click', function(){
  if (!btnLyrics.classList.contains('has-content')) return;
  toggleOverlay(overlayLyrics);
});
document.getElementById('closeLyrics').addEventListener('click', closeAllOverlays);

btnInfo.addEventListener('click', function(){
  if (!btnInfo.classList.contains('has-content')) return;
  toggleOverlay(overlayInfo);
});

document.getElementById('closeInfo').addEventListener('click', closeAllOverlays);

btnQueue.addEventListener('click', function(){
  var isOpen = overlayQueue.classList.contains('on');
  closeAllOverlays();
  if (!isOpen) { overlayQueue.classList.add('on'); loadQueue(); }
});
document.getElementById('closeQueue').addEventListener('click', closeAllOverlays);

btnPlaylists.addEventListener('click', function(){
  var isOpen = overlayPlaylists.classList.contains('on');
  closeAllOverlays();
  if (!isOpen) {
    overlayPlaylists.classList.add('on');
    plShowTab(plTabActive);
  }
});
document.getElementById('closePlaylists').addEventListener('click', closeAllOverlays);

btnSearch.addEventListener('click', function(){
  var isOpen = overlaySearch.classList.contains('on');
  closeAllOverlays();
  if (!isOpen) {
    overlaySearch.classList.add('on');
    setTimeout(function(){ searchInput.focus(); }, 400);
  }
});
document.getElementById('closeSearch').addEventListener('click', closeAllOverlays);

var swipeStartY = 0, swipeStartX = 0;
var swipeFromTop = false;

document.addEventListener('touchstart', function(e){
  swipeStartY = e.changedTouches[0].clientY;
  swipeStartX = e.changedTouches[0].clientX;
  swipeFromTop = false;
  var el = e.target;
  while (el && el !== document.body) {
    if (el.classList &&
        (el.classList.contains('overlayHandle') ||
         el.classList.contains('overlayHead'))) {
      swipeFromTop = true;
      break;
    }
    el = el.parentElement;
  }
}, {passive:true});

document.addEventListener('touchend', function(e){
  if (listDrag) return;
  if (!swipeFromTop) return;
  var dy = e.changedTouches[0].clientY - swipeStartY;
  var dx = e.changedTouches[0].clientX - swipeStartX;
  var land = window.matchMedia('(orientation:landscape)').matches;   /* landscape: sidebar, swipe right */
  if (!(land ? dx > 80 && dx > Math.abs(dy) * 1.5 : dy > 80)) return;
  if (overlayTags.classList.contains('on')) return overlayTags.classList.remove('on');   /* like the X: only the editor, the page below stays */
  if (overlaySmart.classList.contains('on')) return overlaySmart.classList.remove('on');
  navClose();
}, {passive:true});

/* ---------- Playback ---------- */
function cmd(c) {
  if ((c === 'next' || c === 'prev') && curRadio && radioStep(c === 'next' ? 1 : -1)) return;
  player.cmd(c);
}
/* radio: back and forward go through the own station list (the queue holds just the one station) */
function radioStep(dir) {
  if (typeof radioPlay !== 'function') return false;
  var now = curUri, name = typeof radioStationName === 'function' ? radioStationName({uri: curUri, artist: mArtist.textContent, title: ''}) : '';
  player.browse('radio/favourites').then(function(j){
    var items = typeof radioSort === 'function' ? radioSort(browseItems(j)) : browseItems(j), n = items.length, i = -1, k;
    if (!n) return player.cmd(dir > 0 ? 'next' : 'prev');
    items.some(function(it, x){ if (radioUriKey(it.uri) === radioUriKey(now)) { i = x; return true; } return false; });
    if (i < 0 && name) items.some(function(it, x){ if ((it.title || it.name) === name) { i = x; return true; } return false; });
    k = i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n;
    radioPlay(items[k]);
    showToast(items[k].title || items[k].name || '');
  }).catch(function(){ player.cmd(dir > 0 ? 'next' : 'prev'); });
  return true;
}
document.getElementById('cPrev').addEventListener('click', function(){ cmd('prev'); });
document.getElementById('cPlay').addEventListener('click', function(){
  if (queuedForInput) { queuedForInput = false; player.playAt(0); return; }   /* chosen while on another input (core.js) */
  cmd('toggle');
});
document.getElementById('cNext').addEventListener('click', function(){ cmd('next'); });

document.getElementById('seekBar').addEventListener('click', function(e){
  if (!curDur) return;
  var rect = this.getBoundingClientRect();
  var pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  seekBase = pct * curDur * 1000; seekStamp = Date.now();
  paintTime();
  player.seek(Math.floor(pct * curDur));
});

document.addEventListener('visibilitychange', function(){
  if (!document.hidden) { lastKey = ''; lastLyrKey = ''; poll(); }
});

/* short message at the bottom */
var toastTimer = null;
function showToast(text, busy) {                /* busy: with a spinner, stays until the next message */
  var el = document.getElementById('toast');
  el.textContent = text;
  el.classList.remove('act');                      /* an Undo toast (listrows.js) gives way */
  if (typeof listUndoTimer !== 'undefined') clearTimeout(listUndoTimer);
  el.classList.add('on');
  el.classList.toggle('busy', !!busy);
  clearTimeout(toastTimer);
  if (!busy) toastTimer = setTimeout(function(){ el.classList.remove('on'); }, 3500);
}

/* body.ovOn: an overlay is open; body.ovMain: one other than lyrics and info (for the CSS rules on the gear;
   replaces :has(), which Safari before 15.4 does not support) */
(function(){
  var list = document.querySelectorAll('.overlay');
  function sync() {
    var on = false, main = false;
    for (var i = 0; i < list.length; i++) {
      if (!list[i].classList.contains('on')) continue;
      on = true;
      if (list[i].id !== 'overlayLyrics' && list[i].id !== 'overlayInfo') main = true;
    }
    document.body.classList.toggle('ovOn', on);
    document.body.classList.toggle('ovMain', main);
  }
  if (window.MutationObserver) {
    var mo = new MutationObserver(sync);
    for (var i = 0; i < list.length; i++) mo.observe(list[i], {attributes: true, attributeFilter: ['class']});
  }
  sync();
})();

/* Esc (desktop, iPad with keyboard): close the tag editor, one level back in the album/artist view, else close all */
document.addEventListener('keydown', function(e){
  if (e.key !== 'Escape' && e.key !== 'Esc') return;
  if (overlayTags && overlayTags.classList.contains('on')) { overlayTags.classList.remove('on'); return; }
  if (overlaySmart.classList.contains('on')) { overlaySmart.classList.remove('on'); return; }
  if (overlayBrowse.classList.contains('on') && browseStack.length > 1) { browseBack.click(); return; }
  closeAllOverlays();
});

/* Questions in Xplorio's own look instead of the browser's confirm/prompt/alert (those show the page address as a heading,
   ignore light/dark mode and look different on every device). Promise-based:
   xpConfirm(text, okLabel?) -> true/false, xpPrompt(text, value) -> text or null, xpAlert(text) -> undefined.
   opts.body: an element below the text (e.g. a list to choose from); opts.ready(okButton) once the card is built;
   opts.more: [{label, value}] further buttons between Cancel and OK, each resolves with its value.
   Enter = OK, Escape or a tap beside the card = Cancel. */
var xpDlg = null;
function xpDialog(text, opts) {
  opts = opts || {};
  if (xpDlg) xpDlg.close(opts.input ? null : false);               /* a new question replaces an open one */
  return new Promise(function(resolve){
    var back = document.createElement('div'); back.className = 'xpDlgBack';
    var card = document.createElement('div'); card.className = 'xpDlg';
    card.setAttribute('role', opts.alert ? 'alertdialog' : 'dialog'); card.setAttribute('aria-modal', 'true');
    var msg = document.createElement('div'); msg.className = 'xpDlgText'; msg.textContent = text;
    card.appendChild(msg);
    if (opts.body) card.appendChild(opts.body);
    var inp = null;
    if (opts.input) {
      inp = document.createElement('input'); inp.className = 'tagIn xpDlgIn'; inp.type = 'text';
      inp.value = opts.value || ''; inp.autocapitalize = 'off'; inp.autocomplete = 'off'; inp.spellcheck = false;
      card.appendChild(inp);
    }
    var btns = document.createElement('div'); btns.className = 'xpDlgBtns';
    var done = false;
    function close(v) {
      if (done) return;
      done = true; xpDlg = null;
      document.removeEventListener('keydown', key, true);
      back.classList.remove('on');
      setTimeout(function(){ if (back.parentNode) back.parentNode.removeChild(back); }, 200);
      resolve(v);
    }
    function ok() { if (!okBtn.disabled) close(inp ? inp.value : opts.alert ? undefined : true); }
    function cancel() { close(inp ? null : opts.alert ? undefined : false); }
    function button(label, cls, fn) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'xpDlgBtn ' + cls; b.textContent = label;
      b.addEventListener('click', function(ev){ ev.stopPropagation(); fn(); });
      btns.appendChild(b);
      return b;
    }
    if (!opts.alert) button(T('dlg.cancel'), 'cancel', cancel);
    (opts.more || []).forEach(function(m){ button(m.label, 'cancel', function(){ close(m.value); }); });
    var okBtn = button(opts.ok || T('dlg.ok'), 'ok', ok);
    card.appendChild(btns);
    back.appendChild(card);
    /* taps stay inside the card: the document's handlers (closing an overlay on a tap beside it) do not see them */
    ['click', 'touchstart', 'touchend', 'pointerdown', 'mousedown'].forEach(function(t){
      back.addEventListener(t, function(ev){ ev.stopPropagation(); }, false);
    });
    back.addEventListener('click', function(ev){ if (ev.target === back) cancel(); });
    function key(ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); ok(); }
    }
    document.addEventListener('keydown', key, true);
    document.body.appendChild(back);
    xpDlg = {close: close};
    if (opts.ready) opts.ready(okBtn);
    void back.offsetWidth;                                          /* start the fade-in */
    back.classList.add('on');
    if (inp) { inp.focus(); inp.select(); } else okBtn.focus();
  });
}
function xpConfirm(text, okLabel) { return xpDialog(text, {ok: okLabel}); }
function xpPrompt(text, value) { return xpDialog(text, {input: true, value: value}); }
function xpAlert(text) { return xpDialog(text, {alert: true}); }
