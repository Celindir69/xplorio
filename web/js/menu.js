/* Menu behind the gear at the top right: tools that do not belong to the search.
   Classic script, shared global scope; loaded after check.js, history.js, system.js, trash.js, files.js, playback.js, macsettings.js and volumio.js (help.js after it, openHelp only on tap).
   More entries: one line in MENU_ITEMS (needsTags: only when the tag service is running). */
var overlayMenu = document.getElementById('overlayMenu');
var menuBody    = document.getElementById('menuBody');
var menuTags    = false;          /* tag service reachable */

var MENU_ITEMS = [
  {id: 'quit', needsTags: true, linuxOnly: true, action: true, title: T('menu.quit'), sub: T('menu.quitSub'), open: function(){ xplorioQuit(); },
   icon: 'M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42A6.92 6.92 0 0 1 19 12a7 7 0 1 1-11.42-5.42L6.17 5.17A8.93 8.93 0 0 0 3 12a9 9 0 0 0 18 0c0-2.74-1.23-5.18-3.17-6.83z'},
  {id: 'welcome', needsTags: true, title: T('menu.welcome'), sub: T('menu.welcomeSub'), open: function(){ openWelcome(false); },
   icon: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm-1-6h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zm12.1 12.1l1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1z'},
  {id: 'history', needsTags: true, title: T('menu.history'), sub: T('menu.historySub'), open: function(){ openHistory(); },
   icon: 'M13 3a9 9 0 0 0-9 9H1l3.9 3.9.1.1L9 12H6a7 7 0 1 1 2.05 4.95l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8z'},
  {id: 'check', needsTags: true, title: T('menu.check'), sub: T('menu.checkSub'), open: function(){ openCheck(); },
   icon: 'M2 5h11v2H2zm0 4h11v2H2zm0 4h7v2H2zm15.3 1.3l-2.8-2.8-1.4 1.4 4.2 4.2 6.7-6.7-1.4-1.4z'},
  {id: 'update', needsTags: true, title: T('check.db.button'), action: true, open: function(){ libUpdStart(); },
   icon: 'M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z'},
  {id: 'system', needsTags: true, title: T('menu.system'), sub: T('menu.systemSub'), open: function(){ openSystem(); },
   icon: 'M3 13h4l3-8 4 14 3-6h4v2h-2.8L14 22 10 9.4 8.4 15H3z'},
  {id: 'playback', needsTags: !ROTEL_ON, title: T('menu.playback'), sub: T('menu.playbackSub'), open: function(){ openPlayback(); },
   icon: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z'},
  {id: 'art', needsTags: true, evenodd: true, title: T('art.title'), sub: T('menu.artSub'), open: function(){ openArt(); },
   icon: 'M12.5 3C6.7 3 2 6.9 2 11.6c0 3.1 2.3 5.1 4.9 5.1 1.7 0 2.6.8 2.6 2.1 0 1.4 1 2.2 2.6 2.2C17.9 21 22 17 22 11.8 22 6.8 17.8 3 12.5 3zM5.05 10.6a1.55 1.55 0 1 0 3.1 0 1.55 1.55 0 1 0-3.1 0zM8.65 7.1a1.55 1.55 0 1 0 3.1 0 1.55 1.55 0 1 0-3.1 0zM13.45 6.9a1.55 1.55 0 1 0 3.1 0 1.55 1.55 0 1 0-3.1 0zM16.65 10.4a1.55 1.55 0 1 0 3.1 0 1.55 1.55 0 1 0-3.1 0zM13.2 15.4a2 2 0 1 0 4 0 2 2 0 1 0-4 0z'},
  {id: 'macsettings', needsTags: true, mpdOnly: true, title: T('mac.title'), sub: T('mac.menuSub'), open: function(){ openMacSettings(); },
   icon: 'M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7 7 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.84a.5.5 0 0 0-.49.42l-.36 2.54a7.3 7.3 0 0 0-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.67 8.48a.5.5 0 0 0 .12.61l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32c.13.22.39.3.6.22l2.39-.96c.5.38 1.05.7 1.63.94l.36 2.54c.05.24.25.42.49.42h3.84c.24 0 .45-.18.49-.42l.36-2.54a7.3 7.3 0 0 0 1.63-.94l2.39.96c.22.08.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.61zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z'},
  {id: 'volumio', volumioOnly: true, title: T('menu.volumio'), sub: T('menu.volumioSub'), open: function(){ openVolumio(); },
   icon: 'M3 4h4.2l4.8 11.3L16.8 4H21l-7 16h-4L3 4z'},
  {id: 'files', needsTags: true, title: T('files.title'), sub: T('files.menuSub'), open: function(){ openFiles(); },
   icon: 'M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2zm4 13v-3h-4v-2h4V9l4 4-4 4z'},
  {id: 'trash', needsTags: true, title: T('trash.title'), sub: T('trash.menuSub'), open: function(){ openTrash(); },
   icon: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zm2.46-7.12l1.41-1.41L12 12.59l2.12-2.12 1.41 1.41L13.41 14l2.12 2.12-1.41 1.41L12 15.41l-2.12 2.12-1.41-1.41L10.59 14l-2.13-2.12zM15.5 4l-1-1h-5l-1 1H5v2h14V4z'},
  {id: 'help', title: T('menu.help'), sub: T('menu.helpSub'), open: function(){ openHelp(); },
   icon: 'M11 18h2v-2h-2v2zm1-16C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm0-14a4 4 0 0 0-4 4h2a2 2 0 1 1 4 0c0 2-3 1.75-3 5h2c0-2.25 3-2.5 3-5a4 4 0 0 0-4-4z'}
];
var MENU_CHEVRON = 'M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z';

function menuSvg(d, cls, evenodd) {
  var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  if (cls) svg.setAttribute('class', cls);
  p.setAttribute('d', d);
  if (evenodd) p.setAttribute('fill-rule', 'evenodd');     /* icons with holes (the palette's paint spots) */
  svg.appendChild(p);
  return svg;
}

function menuRender() {
  while (menuBody.firstChild) menuBody.removeChild(menuBody.firstChild);
  var listEl = document.createElement('div'); listEl.className = 'menuList';
  menuBody.appendChild(listEl);
  MENU_ITEMS.forEach(function(it){
    if (it.needsTags && !menuTags) return;
    if (it.mpdOnly && player.kind !== 'mpd') return;               /* Mac settings: only without Volumio */
    if (it.volumioOnly && player.kind === 'mpd') return;
    if (it.linuxOnly && !(typeof tagsHealth !== 'undefined' && tagsHealth && tagsHealth.linux)) return;   /* Xplorio4Linux only */
    var row = document.createElement('div'); row.className = 'menuRow';
    var icon = document.createElement('div'); icon.className = 'menuIcon'; icon.appendChild(menuSvg(it.icon, '', it.evenodd));
    var text = document.createElement('div'); text.className = 'menuText';
    var ti = document.createElement('div'); ti.className = 'menuTitle'; ti.textContent = it.title;
    var sub = document.createElement('div'); sub.className = 'menuSub'; sub.textContent = it.sub || '';
    text.appendChild(ti); text.appendChild(sub);
    row.appendChild(icon); row.appendChild(text);
    if (!it.action) row.appendChild(menuSvg(MENU_CHEVRON, 'menuChev'));
    row.addEventListener('click', function(){ if (!row.classList.contains('busy')) it.open(); });
    if (it.id === 'trash' && typeof trashSummary === 'function') tagGetJson('/trash').then(function(r){ sub.textContent = trashSummary(r); }).catch(function(){});
    if (it.id === 'system' && typeof sysWarnUnread === 'function' && sysWarnUnread().length) {
      sub.textContent = T('warn.menu', {n: sysWarnUnread().length}); row.classList.add('warn');
    }
    if (it.id === 'update') libUpdWatch('menu', function(st){ sub.textContent = libUpdText(st, true); row.classList.toggle('busy', st === 'running'); });
    listEl.appendChild(row);
  });
  menuBody.appendChild(menuAbout());
}

/* Bottom of the menu: logo, name, claim; version (web/version.json, written by make-plugin or xplorio-deploy), copyright, license */
var MENU_REPO = 'https://github.com/Celindir69/xplorio';
/* third-party components and services: name, text (i18n) */
var MENU_THIRD = [
  ['mutagen', 'about.3.mutagen'],
  ['Volumio, socket.io', 'about.3.volumio'],
  ['Essentia', 'about.3.essentia'],
  ['MusicBrainz, ListenBrainz, Cover Art Archive, Deezer, Discogs, Wikipedia, iTunes, LRCLIB, radio-browser.info, Last.fm', 'about.3.services']
];
var menuVersion = null;          /* loaded once: {branch, commit, date} or {} */
function menuAbout() {
  var box = document.createElement('div'); box.className = 'menuAbout';
  var logo = document.createElement('img'); logo.className = 'menuLogo'; logo.src = 'web/icons/icon-180.png'; logo.alt = '';
  var name = document.createElement('div'); name.className = 'menuName'; name.textContent = 'Xplorio';
  var claim = document.createElement('div'); claim.className = 'menuClaim'; claim.textContent = T('about.claim');
  var ver = document.createElement('div'); ver.className = 'menuFine';
  var copy = document.createElement('div'); copy.className = 'menuFine'; copy.textContent = '© 2026 Celindir69';
  var lic = document.createElement('a'); lic.className = 'menuFine menuLink'; lic.href = MENU_REPO + '/blob/main/LICENSE';
  lic.target = '_blank'; lic.rel = 'noopener'; lic.textContent = T('about.license');
  var more = document.createElement('div'); more.className = 'menuFine menuLink'; more.textContent = T('about.thirdParty');
  var list = document.createElement('div'); list.className = 'menuThird';
  MENU_THIRD.map(function(x){ return x[1] === 'about.3.volumio' && player.kind === 'mpd' ? ['MPD', 'about.3.mpd'] : x; }).forEach(function(x){
    var row = document.createElement('div');
    var b = document.createElement('b'); b.textContent = x[0];
    row.appendChild(b); row.appendChild(document.createTextNode(' · ' + T(x[1])));
    list.appendChild(row);
  });
  more.addEventListener('click', function(){
    box.classList.toggle('third');
    if (box.classList.contains('third')) list.scrollIntoView({behavior: 'smooth', block: 'end'});   /* would otherwise expand below the edge */
  });
  [logo, name, claim, ver, copy, lic, more, list].forEach(function(el){ box.appendChild(el); });
  function show(v) {
    var parts = [];
    if (v.date) parts.push(langDate(Date.parse(v.date + 'T12:00:00')));
    if (v.branch && v.branch !== 'main') parts.push(v.branch);
    if (v.commit) parts.push(v.commit.slice(0, 7));
    ver.textContent = parts.length ? T('about.version', {v: parts.join(' · ')}) : T('about.dev');
  }
  if (menuVersion) show(menuVersion);
  else fetch('web/version.json?t=' + Date.now()).then(function(r){ return r.ok ? r.json() : {}; })
    .catch(function(){ return {}; }).then(function(v){ menuVersion = v || {}; show(menuVersion); });
  return box;
}

/* Xplorio4Linux: quit Xplorio (MPD, tag service, web server; POST /power {action: quit}) or switch the computer off or
   restart it (reboot, poweroff: the sudo/doas rule of install.sh --power), then a page that says so. With a password set
   (or from another device without one), or without the rule, the System page asks or tells why */
function xplorioQuit() {
  xpDialog(T('quit.ask'), {ok: T('sys.power.do.quit'),
    more: [{label: T('sys.power.pc.reboot'), value: 'reboot'}, {label: T('sys.power.pc.poweroff'), value: 'poweroff'}]}).then(function(v){
    if (!v) return;
    var action = v === true ? 'quit' : v;
    var token = (typeof sysSvcToken === 'function' && sysSvcToken()) || (typeof sysSvcMem !== 'undefined' && sysSvcMem) || '';
    tagPostJson('/power', {action: action, token: token}).then(function(r){
      if (r && r.ok) return xplorioQuitDone(action);
      closeAllOverlays();
      openSystem();                                        /* login there (or why not), then the buttons in the row "Xplorio" */
    }).catch(function(){ xplorioQuitDone(action); });      /* already gone */
  });
}
/* the page after quitting: action quit (default), reboot or poweroff */
function xplorioQuitDone(action) {
  var pc = action === 'reboot' || action === 'poweroff';
  closeAllOverlays();
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
    'gap:14px;padding:24px;text-align:center;background:var(--page);color:var(--fg)';
  var logo = document.createElement('img'); logo.src = 'web/icons/icon-180.png'; logo.alt = ''; logo.style.cssText = 'width:72px;height:72px;border-radius:16px';
  var h = document.createElement('div'); h.textContent = T(pc ? 'quit.pc.' + action : 'quit.done'); h.style.cssText = 'font-size:22px;font-weight:600';
  var p = document.createElement('div'); p.textContent = T(pc ? 'quit.pcClose.' + action : 'quit.close'); p.style.cssText = 'max-width:420px;opacity:.75;line-height:1.4';
  [logo, h, p].forEach(function(el){ box.appendChild(el); });
  document.body.appendChild(box);
  try { window.close(); } catch (e) { /* only windows a script opened */ }
}

function openMenu() {
  closeAllOverlays();
  menuRender();
  overlayMenu.classList.add('on');
}

document.getElementById('btnMenu').addEventListener('click', function(){
  if (overlayMenu.classList.contains('on')) closeAllOverlays(); else openMenu();
});
document.getElementById('closeMenu').addEventListener('click', closeAllOverlays);

/* entries needing the tag service only when it is running */
whenTags(function(){ menuTags = true; if (overlayMenu.classList.contains('on')) menuRender(); });
