/* Mood Mix from a description, optionally with a local language model (Ollama on a Mac or PC in the home network):
   only the text and the vocabulary (moods, the library's genres and styles) go to the model, never the album list;
   the answer is a fixed JSON format, every value is checked here. Without a model, if it is not reachable or too slow,
   the word list (mixtext.js) answers alone. Nothing goes to the internet. Node 8, ES5 only. */
var mixtext = require('./mixtext.js'), norm = mixtext.norm;
var http = require('http'), dns = require('dns'), net = require('net'), cp = require('child_process');

var MOODS = ['relaxed', 'calm', 'dreamy', 'uplifting', 'melancholic', 'dark', 'reflective', 'happy', 'romantic',
             'atmospheric', 'emotional', 'epic', 'intense', 'aggressive', 'sensual', 'sad'];
var DEFAULT_PORT = 11434;
var DEFAULT_MODEL = 'qwen2.5:3b';
var TIMEOUT_MS = 30000;            /* the first request also loads the model into memory */
var MAX_NAMES = 200;               /* genres and styles offered to the model at most */

/* "macbook.local", "192.168.1.20:11434" -> {host, port}; null if not an address */
function address(s) {
  var m = /^([A-Za-z0-9.\-]{1,253})(?::(\d{1,5}))?$/.exec(String(s || '').trim());
  if (!m) return null;
  var port = m[2] ? parseInt(m[2], 10) : DEFAULT_PORT;
  return port > 0 && port < 65536 ? {host: m[1], port: port} : null;
}

function names(list) {
  var seen = {}, out = [];
  (list || []).forEach(function(n){ var k = String(n).toLowerCase(); if (n && !seen[k]) { seen[k] = 1; out.push(String(n)); } });
  return out.sort().slice(0, MAX_NAMES);
}

/* the request to Ollama's /api/chat: instructions, lists and the JSON schema of the answer */
function request(text, vocab, model, words) {
  var genres = names(vocab && vocab.genres), styles = names(vocab && vocab.styles), ds = names(vocab && vocab.ds), fx = names(vocab && vocab.fx);
  var props = {
    moods: {type: 'array', items: {type: 'string', enum: MOODS}, maxItems: 3},
    energy_min: {type: 'integer', minimum: 1, maximum: 5},
    energy_max: {type: 'integer', minimum: 1, maximum: 5},
    year_min: {type: 'integer'},
    year_max: {type: 'integer'},
    tracks: {type: 'integer'},
    discovery: {type: 'string', enum: ['favorites', 'balanced', 'hidden']}
  };
  if (genres.length) props.genres = {type: 'array', items: {type: 'string', enum: genres}, maxItems: 8};
  if (styles.length) props.styles = {type: 'array', items: {type: 'string', enum: styles}, maxItems: 4};
  if (ds.length) props.discogs_styles = {type: 'array', items: {type: 'string', enum: ds}, maxItems: 6};
  if (fx.length) props.features = {type: 'array', items: {type: 'string', enum: fx}, maxItems: 3};
  var sys = [
    'You turn a wish for music (any language) into filter settings for the listener\'s own music library. Answer with JSON only.',
    'Set only what the wish asks for. Everything the wish does not mention stays open: moods [], energy 1 to 5, genres [], styles [], years 0, tracks 0.',
    'moods: only if the wish describes a feeling, an atmosphere, a situation or a time of day; then 1 to 3 from this list, strongest first: ' + MOODS.join(', ') + '. A genre or a decade alone is no mood: then [].',
    'energy_min and energy_max: 1 = very calm … 5 = very energetic; only if the wish says how calm or lively, else 1 and 5.',
    genres.length ? 'genres: only if the wish names or clearly means a genre, and only names from this list, else []: ' + genres.join(' | ') + '.' : '',
    styles.length ? 'styles: almost always []; only if the wish names one of these styles itself: ' + styles.join(' | ') + '.' : '',
    ds.length ? 'discogs_styles: Discogs styles of the library; only if the wish names a subgenre (e.g. Krautrock, Hard Bop, Deep House), else []: ' + ds.join(' | ') + '.' : '',
    fx.length ? 'features: what the audio analysis heard; only if the wish asks for it, else []. i: an instrument (i:piano, i:saxophone …), ' +
      'v:female or v:male voice, v:vocal or v:instr (instrumental), s:acoustic or s:electronic sound, c:bright or c:dark timbre, ' +
      'bg background music, fg music to listen to closely, main catchy and mainstream, niche unusual, t: a theme. Available: ' + fx.join(' | ') + '.' : '',
    'year_min and year_max: only if the wish names a time (e.g. 80s = 1980 to 1989), else 0.',
    'tracks: only if the wish names a length (one hour = about 13 tracks), else 0.',
    'discovery: "favorites" for well-known or favourite music, "hidden" for rarely played or unknown music, else "balanced".'
  ].filter(Boolean).join('\n');
  /* a few examples: small models otherwise fill every field (a decade turned into "calm, relaxed") */
  function pick(list, word) { for (var i = 0; i < list.length; i++) if (list[i].toLowerCase() === word) return [list[i]]; return []; }
  function ans(o) {
    return JSON.stringify({moods: o.m || [], energy_min: o.a || 1, energy_max: o.b || 5, genres: o.g || [], styles: [], discogs_styles: [], year_min: o.y1 || 0, year_max: o.y2 || 0,
      tracks: o.n || 0, discovery: o.d || 'balanced'});
  }
  var shots = [
    ['Rock der 70er Jahre', ans({g: pick(genres, 'rock'), y1: 1970, y2: 1979})],
    ['jazz for a rainy sunday', ans({m: ['melancholic', 'reflective', 'calm'], a: 1, b: 3, g: pick(genres, 'jazz')})],
    ['Party, eine Stunde', ans({m: ['happy', 'uplifting'], a: 4, b: 5, n: 13})],
    ['lange nicht gehörte Sachen', ans({d: 'hidden'})]
  ];
  var msgs = [{role: 'system', content: sys}];
  shots.forEach(function(x){ msgs.push({role: 'user', content: x[0]}, {role: 'assistant', content: x[1]}); });
  msgs.push({role: 'user', content: String(text).slice(0, 300) + hints(words)});
  return {model: model || DEFAULT_MODEL, stream: false, keep_alive: '30m', format: {type: 'object', properties: props, required: ['moods', 'energy_min', 'energy_max']},
          options: {temperature: 0, num_ctx: 8192}, messages: msgs};   /* the lists need more than Ollama's default context */
}

/* what the word list already recognized in this text, for the model: it is fixed, the model only reads the rest */
function hints(words) {
  if (!words || !words.found || !words.found.length) return '';
  var c = words.crit, k = {}, out = [];
  words.found.forEach(function(f){ k[f.k] = true; });
  if (k.mood) out.push('moods ' + c.moods.join(', '));
  if (k.mood || k.energy) out.push('energy ' + c.emin + ' to ' + c.emax);
  if (c.genres.length) out.push('genres ' + c.genres.join(', '));
  if (c.styles.length) out.push('styles ' + c.styles.join(', '));
  if (c.ds && c.ds.length) out.push('discogs_styles ' + c.ds.join(', '));
  if (c.dsp && c.dsp.length) out.push('preferred discogs_styles ' + c.dsp.join(', '));
  if (c.fx && c.fx.length) out.push('features ' + c.fx.join(', '));
  if (k.year) out.push('years ' + (c.ymin || 'open') + ' to ' + (c.ymax || 'open'));
  if (k.length) out.push('tracks ' + c.n);
  if (k.discovery) out.push('discovery ' + (c.disc === 0 ? 'favorites' : c.disc === 1 ? 'hidden' : 'balanced'));
  if (!out.length) return '';
  return '\n\n(Already recognized, keep exactly: ' + out.join('; ') + '.' +
    (words.unknown && words.unknown.length ? ' Still to interpret: ' + words.unknown.join(', ') + '.' : '') + ')';
}

/* styles from the model only if the text names them (the style's first word in a word of the text, "Prog" for "progressive"):
   small models like to add a style the text does not ask for, and a style narrows the mix a lot */
function namedStyles(styles, text) {
  var words = norm(text).split(' ').filter(function(w){ return w.length >= 4; });
  return styles.filter(function(st){
    var sw = norm(st).split(' ')[0];                 /* the telling word: "progressive" rock, "bossa" nova, "smooth" jazz */
    return sw.length >= 3 && words.some(function(w){ return w.indexOf(sw) >= 0 || sw.indexOf(w) === 0; });
  });
}

/* the model's answer -> the parts of the Mood Mix criteria it set (only valid values; genres lowercase like moodmix) */
function sanitize(o, vocab) {
  var out = {};
  if (!o || typeof o !== 'object') return null;
  function lookup(list, want) {
    var by = {};
    (list || []).forEach(function(n){ by[String(n).toLowerCase()] = n; });
    var res = [];
    (Array.isArray(want) ? want : []).forEach(function(w){ var n = by[String(w).toLowerCase()]; if (n && res.indexOf(n) < 0) res.push(n); });
    return res;
  }
  var moods = (Array.isArray(o.moods) ? o.moods : []).map(function(m){ return String(m).toLowerCase(); })
    .filter(function(m, i, a){ return MOODS.indexOf(m) >= 0 && a.indexOf(m) === i; }).slice(0, 3);
  out.moods = moods;
  var a = parseInt(o.energy_min, 10), b = parseInt(o.energy_max, 10);
  a = a >= 1 && a <= 5 ? a : 1; b = b >= 1 && b <= 5 ? b : 5;
  if (a > b) { var x = a; a = b; b = x; }
  out.emin = a; out.emax = b;
  out.genres = lookup(vocab && vocab.genres, o.genres).map(function(g){ return g.toLowerCase(); });
  out.styles = lookup(vocab && vocab.styles, o.styles);
  out.ds = lookup(vocab && vocab.ds, o.discogs_styles).map(function(g){ return g.toLowerCase(); });
  out.fx = lookup(vocab && vocab.fx, o.features);
  var y1 = parseInt(o.year_min, 10), y2 = parseInt(o.year_max, 10);
  out.ymin = y1 >= 1900 && y1 <= 2099 ? y1 : 0; out.ymax = y2 >= 1900 && y2 <= 2099 ? y2 : 0;
  if (out.ymin && out.ymax && out.ymin > out.ymax) { var z = out.ymin; out.ymin = out.ymax; out.ymax = z; }
  var n = parseInt(o.tracks, 10);
  out.n = n >= 5 && n <= 200 ? n : 0;
  out.disc = o.discovery === 'favorites' ? 0 : o.discovery === 'hidden' ? 1 : 0.5;
  return out;
}

/* word list result (mixtext.parse) + model's answer -> one result. Mood, energy, genre and style from the model (it
   understands whole sentences); years, length, tempo and discovery from the word list where it found them (exact) */
function merge(words, llm) {
  var c = JSON.parse(JSON.stringify(words.crit)), found = {};
  words.found.forEach(function(f){ found[f.k] = true; });
  /* what the word list recognized by name stays; the model fills in the rest (a situation like "abends" is only a guess
     of the word list, there the model may decide) */
  if (!found.mood) c.moods = llm.moods.length ? llm.moods : c.moods;
  if (!found.mood && !found.energy) { c.emin = llm.emin; c.emax = llm.emax; }
  /* genres and styles: what the word list found by name is exact and wins; the model only fills in where it found none,
     and then only what the text names (a small model mixes them up: "Studiorock" became "Stage & Screen") */
  if (!c.genres.length) c.genres = llm.genres;
  if (!c.styles.length) c.styles = llm.styles;
  (llm.ds || []).forEach(function(d){ if (c.ds.indexOf(d) < 0) c.ds.push(d); });   /* the word list's Discogs styles stay (exact names) */
  c.fx = c.fx || [];
  (llm.fx || []).forEach(function(f){ if (c.fx.indexOf(f) < 0) c.fx.push(f); });
  if (!found.year) { c.ymin = llm.ymin; c.ymax = llm.ymax; }
  if (!found.length && llm.n) c.n = llm.n;
  if (!found.discovery) c.disc = llm.disc;
  /* what the word list leaves out ("ohne Klassik") the model must not bring back: a small model often names it */
  function drop(k, x) { if (c[x] && c[x].length) c[k] = c[k].filter(function(v){ return c[x].indexOf(v) < 0; }); }
  drop('genres', 'xg'); drop('styles', 'xs'); drop('ds', 'xds'); drop('fx', 'xfx'); drop('moods', 'xm');
  var any = c.moods.length || c.genres.length || c.styles.length || c.ds.length || c.fx.length || c.emin > 1 || c.emax < 5 || c.ymin || c.ymax ||
            ['xg', 'xs', 'xds', 'xfx', 'xm'].some(function(k){ return c[k] && c[k].length; });
  /* the model decides what it understood; the word list's notes (e.g. "kein Metal" cannot be excluded) stay */
  return {crit: c, found: any ? [{k: 'llm', t: ''}] : words.found, skipped: words.skipped.filter(function(s){ return s.why === 'neg'; }), unknown: [], via: 'llm'};
}

/* name -> addresses, IPv4 first: Ollama with "expose to the network" listens on 0.0.0.0 (IPv4 only), while a .local name
   often resolves to an IPv6 link-local address first (curl then tries the next one, Node not always). Where the system
   cannot resolve .local names (Linux without nss-mdns), avahi asks the network -> cb(err 'name', [addresses]) */
function resolve(host, o, cb) {
  if (net.isIP(host)) return cb(null, [host]);
  (o.lookup || dns.lookup)(host, {all: true}, function(err, list){
    var ips = (list || []).map(function(x){ return typeof x === 'string' ? {address: x, family: net.isIP(x)} : x; });
    ips.sort(function(x, y){ return (x.family === 4 ? 0 : 1) - (y.family === 4 ? 0 : 1); });
    ips = ips.map(function(x){ return x.address; });
    if (ips.length) return cb(null, ips);
    if (!/\.local$/i.test(host) || process.platform === 'darwin' || process.platform === 'win32') return cb('name');
    (o.execFile || cp.execFile)('avahi-resolve-host-name', ['-4', host], {timeout: 4000}, function(e, out){
      var m = /\s(\d{1,3}(?:\.\d{1,3}){3})\s*$/.exec(String(out || ''));
      cb(m ? null : 'name', m ? [m[1]] : []);
    });
  });
}

/* POST to Ollama -> cb(err ('name'|'refused'|'unreachable'|'timeout'|'model'|'bad'), parsed answer); tries each address
   of the name in turn until one answers */
function ask(opts, text, vocab, cb) {
  var a = address(opts.host), done = false, req = null;
  if (!a) return cb('name');
  function end(err, v) { if (done) return; done = true; clearTimeout(timer); cb(err, v); }
  var timer = setTimeout(function(){ if (req) req.abort(); end('timeout'); }, opts.timeoutMs || TIMEOUT_MS);
  var body = JSON.stringify(request(text, vocab, opts.model, opts.words));
  resolve(a.host, opts, function(err, ips){
    if (done) return;
    if (err || !ips.length) return end('name');
    var lastErr = 'unreachable';
    (function next(i){
      if (done) return;
      if (i >= ips.length) return end(lastErr);
      var answered = false;
      req = (opts.http || http).request({host: ips[i], port: a.port, path: '/api/chat', method: 'POST',
        headers: {'Host': a.host + ':' + a.port, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)}}, function(res){
        answered = true;
        var chunks = [], size = 0;
        res.on('data', function(d){ size += d.length; if (size < 1e6) chunks.push(d); });
        res.on('end', function(){
          var j = null;
          try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { /* below */ }
          if (res.statusCode === 404) return end('model');
          if (res.statusCode !== 200 || !j || !j.message) return end('bad');
          var o = null;
          try { o = JSON.parse(String(j.message.content || '')); } catch (e) { /* below */ }
          if (!o || typeof o !== 'object') return end('bad');
          end(null, o);
        });
        res.on('error', function(){ end('unreachable'); });
      });
      req.on('error', function(e){
        if (answered || done) return end('unreachable');
        if (e && e.code === 'ECONNREFUSED') lastErr = 'refused';   /* the computer answers, Ollama not (not shared with the network) */
        next(i + 1);                                         /* this address does not answer: the next one */
      });
      req.end(body);
    })(0);
  });
}

/* genres from the model only if the text names them: the genre's name or one of the word list's names for it
   ("Klassik" for Classical, "Hip Hop" for Hip-Hop), also at the end of a compound ("Studiorock") */
function namedGenres(genres, text) {
  return genres.filter(function(g){
    var r = mixtext.parse(text, {genres: [g], styles: [], ds: []});
    return r.crit.genres.length > 0;
  });
}

/* the whole step: word list, then the model if one is set -> cb(result with via 'words'|'llm' and llmError) */
function describe(opts, text, vocab, words, cb) {
  if (!opts || !opts.host) { words.via = 'words'; return cb(words); }
  /* the word list understood every word: the model could only add guesses (and costs seconds) */
  if (words.found.length && !words.unknown.length) { words.via = 'words'; words.complete = true; return cb(words); }
  ask({host: opts.host, model: opts.model, timeoutMs: opts.timeoutMs, http: opts.http, lookup: opts.lookup, execFile: opts.execFile, words: words}, text, vocab, function(err, o){
    var s = !err && sanitize(o, vocab);
    if (!s) { words.via = 'words'; words.llmError = err || 'bad'; words.model = opts.model || DEFAULT_MODEL; return cb(words); }
    s.styles = namedStyles(s.styles, text);
    s.ds = namedStyles(s.ds, text);
    s.genres = namedGenres(s.genres, text);
    var r = merge(words, s);
    r.model = opts.model || DEFAULT_MODEL;
    cb(r);
  });
}

module.exports = {hints: hints, namedStyles: namedStyles, namedGenres: namedGenres, describe: describe, ask: ask, request: request, sanitize: sanitize, merge: merge, address: address, MOODS: MOODS, DEFAULT_MODEL: DEFAULT_MODEL};
