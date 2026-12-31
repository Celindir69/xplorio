/* "Playback" page (gear menu): crossfade and volume leveling (ReplayGain) directly in MPD, plus Volumio's
   normalization for viewing (change it in Volumio) and a note about the AutoDJ plugin's automatic mode.
   Values from the tag service (GET/POST /playback, tags/playback.js). With Rotel (APP_CONFIG.ROTEL) also a remote control
   for the amplifier: controls according to the Rotel bridge's device profile (GET /profile, rotel/rotel-bridge.js).
   On the Mac (PLAYER 'mpd') the audio output at the top and endless playback (AutoDJ) as well: both cards come from
   macsettings.js (msAudioCard, msAdjCard), loaded by msPlaybackOpen.
   Classic script, shared global scope; see xplorio.html for load order. */
var overlayPlayback = document.getElementById('overlayPlayback');
var pbBody = document.getElementById('pbBody');
var pbData = null, pbSeq = 0, pbMsg = '', pbOffline = false, pbPreampBusy = false;
var pbAmp = null, pbAmpProf = null, pbAmpState = null, pbAmpTimer = null, pbAmpDrag = false;
var PB_RG = ['off', 'track', 'album', 'auto', 'mix'];

function pbLastXfade(v) {                                  /* last selected seconds, for "On" */
  try {
    if (v) localStorage.setItem('xplorio.crossfade', String(v));
    return parseInt(localStorage.getItem('xplorio.crossfade'), 10) || 5;
  } catch (e) { return v || 5; }
}

/* amp: straight to the amplifier card (remote control icon in the player) */
function openPlayback(amp) {
  closeAllOverlays();
  overlayPlayback.classList.add('on');
  pbSeq++; pbMsg = ''; pbOffline = false; pbData = null;
  while (pbBody.firstChild) pbBody.removeChild(pbBody.firstChild);
  pbBody.appendChild(browseNote(T('hist.loading')));
  if (pbMac()) msPlaybackOpen();
  pbLoad(amp);
  if (rotelUsed()) pbAmpStart();
}
function pbMac() { return player.kind === 'mpd' && typeof msPlaybackOpen === 'function'; }
/* the audio output or AutoDJ answered: draw again once the page's own values are there */
function pbRefresh() { if (overlayPlayback.classList.contains('on') && (pbData || pbOffline)) pbRender(); }
function pbLoad(amp) {
  var seq = pbSeq;
  tagGetJson('/playback').then(function(r){
    if (seq !== pbSeq) return;
    if (!r || !r.ok) throw new Error('keine Daten');
    pbData = r;
  }).catch(function(){ pbOffline = true; }).then(function(){
    if (seq !== pbSeq) return;
    pbRender();
    if (amp && pbAmp) setTimeout(function(){ if (seq === pbSeq) pbAmp.scrollIntoView({block: 'start', behavior: 'smooth'}); }, 350);   /* after fading in */
  });
}
function pbSet(body) {
  var seq = pbSeq;
  pbMsg = '';
  return tagPostJson('/playback', body).then(function(r){
    if (seq !== pbSeq) return;
    pbPreampBusy = false;
    if (r && r.ok) pbData = r;
    else if (r && (r.error === 'auth' || r.error === 'pwneeded') && typeof msErrKey === 'function') pbMsg = T(msErrKey(r.error));
    else pbMsg = T(r && r.error === 'restart' ? 'pb.rgMissingFail' : 'pb.error');
    if (body.replaygain !== undefined && typeof rgRefresh === 'function') rgRefresh();
    if (typeof spState !== 'undefined') spState.at = 0;           /* signal path: ask again at the next poll */
    pbRender();
  }).catch(function(){ if (seq === pbSeq) { pbPreampBusy = false; pbMsg = T('pb.error'); pbRender(); } });
}

/* again: the selected entry sends again too (amplifier, in case the display does not match the device) */
function pbChips(list, cur, fn, again) {
  var box = histEl('div', 'mxChips pbChips');
  list.forEach(function(it){
    var c = histEl('div', 'mxChip mxSmall' + (it[0] === cur ? ' on' : ''), it[1]);
    c.addEventListener('click', function(){ if (again || it[0] !== cur) fn(it[0]); });
    box.appendChild(c);
  });
  return box;
}

/* drawing again keeps the scroll position (the page would jump to the top while it is empty for a moment) */
function pbRender() {
  var keep = [], el = pbBody;
  for (; el && el.nodeType === 1; el = el.parentNode) if (el.scrollTop) keep.push([el, el.scrollTop]);
  var h = pbBody.offsetHeight;
  if (h) pbBody.style.minHeight = h + 'px';
  try { pbDraw(); } finally {
    pbBody.style.minHeight = '';
    keep.forEach(function(k){ k[0].scrollTop = k[1]; });
  }
}
function pbDraw() {
  var d = pbData;
  while (pbBody.firstChild) pbBody.removeChild(pbBody.firstChild);
  var grid = histEl('div', 'syGridBox');
  pbBody.appendChild(grid);
  if (!d) {                                                /* without tag service: only the remote control */
    grid.appendChild(histEl('div', 'syNote pbFoot', T('pb.offline')));
    if (rotelUsed()) grid.appendChild(pbAmpCard());
    return;
  }
  /* Mac: the audio output first (switched often, e.g. USB DAC and HDMI); the expert settings stay folded in it */
  if (pbMac()) grid.appendChild(msAudioCard());

  /* crossfade: off/on/automatic and seconds (automatic: off inside an album, on for mixes; the tag service switches) */
  var xf = sysCard(T('pb.xfade'), 'syWide'), auto = !!d.crossfadeAuto, on = auto || d.crossfade > 0;
  var secs = auto && d.crossfadeSeconds ? d.crossfadeSeconds : d.crossfade > 0 ? d.crossfade : pbLastXfade();
  var row = histEl('div', 'pbRow');
  row.appendChild(pbChips([['off', T('pb.off')], ['on', T('pb.on')], ['auto', T('pb.rg.auto')]], auto ? 'auto' : on ? 'on' : 'off', function(v){
    if (v === 'auto') pbSet({crossfade: secs, crossfadeAuto: true});
    else pbSet({crossfade: v === 'on' ? secs : 0});
  }));
  var inp = histEl('input', 'pbNum');
  inp.type = 'number'; inp.min = 1; inp.max = 60; inp.step = 1; inp.inputMode = 'numeric';
  inp.value = secs;
  inp.setAttribute('aria-label', T('pb.seconds'));
  inp.addEventListener('change', function(){
    var v = String(inp.value).trim();
    if (!/^\d+$/.test(v) || +v < 1 || +v > 60) { pbMsg = T('pb.xfadeBad'); return pbRender(); }
    pbLastXfade(+v);
    if (auto) pbSet({crossfade: +v, crossfadeAuto: true});
    else if (on) pbSet({crossfade: +v}); else { pbMsg = ''; pbRender(); }
  });
  inp.addEventListener('keydown', function(ev){ if (ev.key === 'Enter') inp.blur(); });
  row.appendChild(inp);
  row.appendChild(histEl('span', 'sySub', T('pb.seconds')));
  xf.appendChild(row);
  if (pbMsg === T('pb.xfadeBad')) xf.appendChild(histEl('div', 'syNote syWarn', pbMsg));   /* right at the input field */
  xf.appendChild(histEl('div', 'syNote', T(auto ? 'pb.xfadeAutoNote' : 'pb.xfadeNote')));
  grid.appendChild(xf);

  /* ReplayGain */
  var rg = sysCard(T('pb.rg'), 'syWide');
  rg.appendChild(pbChips(PB_RG.map(function(m){ return [m, T('pb.rg.' + m)]; }), d.replaygain, function(m){ pbSet({replaygain: m}); }));
  rg.appendChild(histEl('div', 'syNote', T('pb.rgNote.' + (PB_RG.indexOf(d.replaygain) >= 0 ? d.replaygain : 'off'))));
  if (d.missingPreamp === undefined) rg.appendChild(histEl('div', 'syNote', T('pb.rgTags')));
  else if (d.preampByHand) {                               /* Volumio: the line is in Volumio's template by hand */
    rg.appendChild(histEl('div', 'sySub pbSubHead', T('pb.rgMissing')));
    rg.appendChild(histEl('div', 'syNote', T('pb.rgMissingByHand', {n: String(d.missingPreamp).replace('-', '−')})));
  } else {                                                 /* Mac, or Volumio with the plugin: gain for radio, streaming and untagged files */
    rg.appendChild(histEl('div', 'sySub pbSubHead', T('pb.rgMissing')));
    rg.appendChild(pbChips((d.missingPreamps || [0]).map(function(v){ return [v, v ? T('pb.db', {n: String(v).replace('-', '−')}) : T('pb.rgMissing0')]; }),
      d.missingPreamp, function(v){
        if (pbPreampBusy) return;
        pbPreampBusy = true; pbRender();
        pbSet({missingPreamp: v, token: typeof msToken === 'function' ? msToken() : ''});   /* MPD restarts: takes a few seconds */
      }));
    rg.appendChild(histEl('div', 'syNote', T('pb.rgMissingNote')));
    if (pbPreampBusy) rg.appendChild(histEl('div', 'syNote', T('pb.rgMissingBusy')));
  }
  grid.appendChild(rg);

  if (rotelUsed()) grid.appendChild(pbAmpCard());

  /* Mac: endless playback (AutoDJ of the tag service) */
  if (pbMac()) grid.appendChild(msAdjCard());

  /* on the go (headphones button on "only this device", trip.js): live stream or whole tracks, per device */
  if (typeof tripQ === 'function' && typeof remoteIcon !== 'undefined' && remoteIcon && remoteIcon.style.display !== 'none') {
    var tr = sysCard(T('pb.trip'), 'syWide'), tq = tripQ();
    tr.appendChild(pbChips([['', T('pb.tripLive')], ['orig', T('pb.tripOrig')], ['320', '320 kbit/s'], ['192', '192 kbit/s'], ['128', '128 kbit/s']], tq,
      function(v){ tripSetQ(v); pbRender(); if (typeof poll === 'function') poll(); }));
    tr.appendChild(histEl('div', 'syNote', T(tq ? 'pb.tripNote' : 'pb.tripLiveNote')));
    if (tq && tq !== 'orig' && typeof tripFf !== 'undefined' && !tripFf) tr.appendChild(histEl('div', 'syNote syWarn', T('pb.tripNoFf')));
    grid.appendChild(tr);
  }

  /* Volumio's normalization: display only, change it in Volumio */
  if (player.kind !== 'mpd') {
    var nm = sysCard(T('pb.norm'), 'syWide');
    var kv = histEl('div', 'syKv');
    kv.appendChild(histEl('span', 'syK', T('pb.normState')));
    kv.appendChild(histEl('span', 'syV', d.normalization === true ? T('pb.on') : d.normalization === false ? T('pb.off') : T('sys.none')));
    nm.appendChild(kv);
    nm.appendChild(histEl('div', 'syNote', T('pb.normNote')));
    var link = histEl('div', 'sHint listLink pbLink', T('pb.normLink'));
    link.addEventListener('click', function(){ openVolumio(); showVolumioPage(2); });
    nm.appendChild(link);
    grid.appendChild(nm);
  }

  /* AutoDJ plugin (state from its endpoint, autodj.js): better turn off its automatic mode when set here; the tag service's has none */
  if (autodj.avail && player.kind !== 'mpd') {
    var ad = sysCard(T('pb.autodj'), 'syWide'), auto = [], known = autodj.replayGain !== null && autodj.crossfade !== null;
    if (autodj.replayGain) auto.push(T('pb.autodjRg'));
    if (autodj.crossfade) auto.push(T('pb.autodjXf', {s: autodj.crossfade}));
    ad.appendChild(histEl('div', 'syNote', T('pb.autodjNote')));
    if (known) ad.appendChild(histEl('div', 'syNote' + (auto.length ? ' syWarn' : ''),
      auto.length ? T('pb.autodjOn', {list: auto.join(', ')}) : T('pb.autodjOff')));
    grid.appendChild(ad);
  }

  var err = pbMsg && pbMsg !== T('pb.xfadeBad') ? pbMsg : '';
  var foot = histEl('div', 'syNote pbFoot' + (err ? ' syWarn' : ''), err || T('pb.runtime'));
  grid.appendChild(foot);
}

/* ---------- Remote control for the Rotel ---------- */
function pbNorm(x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }   /* pcusb = pc_usb */
function pbAmpStart() {
  var seq = pbSeq;
  clearTimeout(pbAmpTimer);
  fetch(ROTEL + '/profile').then(function(r){ return r.json(); }).then(function(j){
    if (seq !== pbSeq) return;
    pbAmpProf = j && j.profile || null;
    pbAmpShow(j && j.state);
  }).catch(function(){ if (seq === pbSeq) { pbAmpProf = null; pbAmpShow(null); } });
  (function poll(){
    pbAmpTimer = setTimeout(function(){
      if (seq !== pbSeq || !overlayPlayback.classList.contains('on')) return;
      if (document.hidden || pbAmpDrag) return poll();
      fetch(ROTEL + '/state').then(function(r){ return r.json(); })
        .then(function(j){ if (seq === pbSeq) pbAmpShow(j && j.state); })
        .catch(function(){ if (seq === pbSeq) pbAmpShow(null); })
        .then(poll);
    }, 2000);
  })();
}
function pbAmpShow(st) {
  pbAmpState = st || null;
  if (st && typeof showRotel === 'function') showRotel(st);          /* update the player display right away */
  pbAmpPaint();
}
function pbAmpCmd(c) {
  if (!c) return;
  var seq = pbSeq;
  fetch(ROTEL + '/cmd?c=' + encodeURIComponent(c)).then(function(r){ return r.json(); })
    .then(function(j){ if (seq === pbSeq && j && j.state) pbAmpShow(j.state); })
    .catch(function(){});
  setTimeout(function(){                                   /* fetch the amplifier's feedback */
    if (seq !== pbSeq) return;
    fetch(ROTEL + '/state').then(function(r){ return r.json(); }).then(function(j){ if (seq === pbSeq) pbAmpShow(j && j.state); }).catch(function(){});
  }, 450);
}
function pbAmpCard() {
  if (!pbAmp) pbAmp = sysCard(T('pb.amp'), 'syWide pbAmp');
  pbAmpPaint();
  return pbAmp;
}
function pbSigned(v) { return v > 0 ? '+' + v : String(v); }
function pbAmpPaint() {
  var card = pbAmp, p = pbAmpProf, st = pbAmpState;
  if (!card || pbAmpDrag) return;
  while (card.childNodes.length > 1) card.removeChild(card.lastChild);   /* heading stays */
  if (!st) return card.appendChild(histEl('div', 'syNote', T('pb.ampOffline', {amp: ampName()})));
  if (!st.connected) return card.appendChild(histEl('div', 'syNote', T('controls.rotel.notLinked', {amp: ampName()})));
  function line(label, el) {
    var r = histEl('div', 'pbAmpRow');
    r.appendChild(histEl('span', 'pbAmpLabel', label));
    var box = histEl('div', 'pbAmpCtl');
    (Array.isArray(el) ? el : [el]).forEach(function(x){ box.appendChild(x); });
    r.appendChild(box);
    card.appendChild(r);
  }
  function chip(text, on, fn, cls) {
    var c = histEl('div', 'mxChip mxSmall' + (on ? ' on' : '') + (cls ? ' ' + cls : ''), text);
    c.addEventListener('click', fn);
    return c;
  }
  var power = st.power !== false;
  line(T('pb.ampPower'), pbChips([['off', T('pb.ampStandby')], ['on', T('pb.on')]], power ? 'on' : 'off', function(){ btnRotelPower.click(); setTimeout(pbAmpStart, 600); }));
  if (!power) return;

  /* volume and mute */
  var max = p && p.maxVol || +vSlider.max || 70, vol = typeof st.volume === 'number' ? st.volume : 0;
  var sl = histEl('input', 'pbVol'), val = histEl('span', 'pbAmpVal', String(vol));
  sl.type = 'range'; sl.min = 0; sl.max = max; sl.step = 1; sl.value = Math.min(vol, max);
  function fill() { var pc = sl.value / max * 100; sl.style.background = 'linear-gradient(to right, var(--accent, var(--fg)) ' + pc + '%, rgba(var(--fg-rgb),.25) ' + pc + '%)'; val.textContent = sl.value; }
  fill();
  sl.addEventListener('input', function(){ pbAmpDrag = true; fill(); });
  sl.addEventListener('change', function(){
    fetch(ROTEL + '/vol?v=' + sl.value).then(function(r){ return r.json(); })
      .then(function(j){ pbAmpDrag = false; if (j && j.state) pbAmpShow(j.state); })
      .catch(function(){ pbAmpDrag = false; });
  });
  line(T('pb.ampVol'), [sl, val, chip(T('pb.ampMute'), !!st.mute, function(){ pbAmpCmd(st.mute ? 'mute_off' : 'mute_on'); })]);

  if (!p) return card.appendChild(histEl('div', 'syNote', T('pb.ampOld', {amp: ampName()})));

  /* input */
  if (p.sources && p.sources.length) {
    var src = histEl('div', 'mxChips pbChips');
    p.sources.forEach(function(x){
      src.appendChild(chip(x.name, pbNorm(st.source) === pbNorm(x.cmd), function(){ pbAmpCmd(x.cmd); }));
    });
    line(T('pb.ampSource'), src);
  }

  /* sound: bypass, bass, treble; balance */
  if (p.bypass) line(T('pb.ampBypass'), [pbChips([['off', T('pb.off')], ['on', T('pb.on')]], st.bypass ? 'on' : 'off', function(v){ pbAmpCmd(p.cmd.bypass[v === 'on' ? 0 : 1]); }, true)]
    .concat(st.bypass && (p.cmd.bass || p.cmd.treble) ? [histEl('span', 'pbAmpHint', T('pb.ampBypassNote'))] : []));
  function stepper(key, label, fmt) {
    var cmd = p.cmd[key], v = st[key];
    if (!cmd) return;
    line(label, [chip('−', false, function(){ pbAmpCmd(cmd[1]); }, 'pbStep'),
                 histEl('span', 'pbAmpVal pbWide', typeof v === 'number' ? fmt(v) : '–'),
                 chip('+', false, function(){ pbAmpCmd(cmd[0]); }, 'pbStep'),
                 chip(T('pb.ampZero'), false, function(){ pbAmpCmd(cmd[2]); }, 'mxMore')]);
  }
  stepper('bass', T('pb.ampBass'), pbSigned);
  stepper('treble', T('pb.ampTreble'), pbSigned);
  if (p.cmd.balance) {
    var b = p.cmd.balance, bv = st.balance;
    line(T('pb.ampBalance'), [chip('L', false, function(){ pbAmpCmd(b[1]); }, 'pbStep'),
                              histEl('span', 'pbAmpVal pbWide', typeof bv !== 'number' ? '–' : bv === 0 ? '0' : (bv < 0 ? 'L ' : 'R ') + Math.abs(bv)),
                              chip('R', false, function(){ pbAmpCmd(b[0]); }, 'pbStep'),
                              chip(T('pb.ampCenter'), false, function(){ pbAmpCmd(b[2]); }, 'mxMore')]);
  }

  /* speakers A and B */
  var spk = [];
  if (p.cmd.speakerA) spk.push(chip('A', !!st.speakerA, function(){ pbAmpCmd(p.cmd.speakerA[st.speakerA ? 1 : 0]); }));
  if (p.cmd.speakerB) spk.push(chip('B', !!st.speakerB, function(){ pbAmpCmd(p.cmd.speakerB[st.speakerB ? 1 : 0]); }));
  if (spk.length) line(T('pb.ampSpeakers'), spk);
}

/* remote control icon at the top right of the player, Rotel only */
var btnRemote = document.getElementById('btnRemote');
if (ROTEL_ON) { btnRemote.style.display = rotelUsed() ? '' : 'none'; btnRemote.addEventListener('click', function(){ openPlayback(true); }); }

document.getElementById('closePlayback').addEventListener('click', function(){ pbSeq++; navClose(); });
document.getElementById('playbackBack').addEventListener('click', function(){ pbSeq++; navBackOrMenu(); });
