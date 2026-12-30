/* Mood Mix from a description, optionally with a local language model (Ollama on a Mac or PC in the home network):
   only the text and the vocabulary (moods, the library's genres and styles) go to the model, never the album list;
   the answer is a fixed JSON format, every value is checked here. Without a model, if it is not reachable or too slow,
   the word list (mixtext.js) answers alone. Nothing goes to the internet. Node 8, ES5 only. */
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
function request(text, vocab, model) {
  var genres = names(vocab && vocab.genres), styles = names(vocab && vocab.styles);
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
  var sys = [
    'You turn a wish for music (any language) into filter settings for the listener\'s own music library. Answer with JSON only.',
    'moods: 1 to 3 moods from this list that fit the wish best, strongest first: ' + MOODS.join(', ') + '.',
    'energy_min and energy_max: 1 = very calm … 5 = very energetic. Use 1 and 5 if the wish says nothing about energy.',
    genres.length ? 'genres: only if the wish names or clearly means a genre, and only from this list, else []: ' + genres.join(' | ') + '.' : '',
    styles.length ? 'styles: only if the wish names or clearly means a style, and only from this list, else []: ' + styles.join(' | ') + '.' : '',
    'year_min and year_max: only if the wish names a time (e.g. 80s = 1980 to 1989), else 0.',
    'tracks: only if the wish names a length (one hour = about 13 tracks), else 0.',
    'discovery: "favorites" for well-known or favourite music, "hidden" for rarely played or unknown music, else "balanced".'
  ].filter(Boolean).join('\n');
  return {model: model || DEFAULT_MODEL, stream: false, keep_alive: '30m', format: {type: 'object', properties: props, required: ['moods', 'energy_min', 'energy_max']},
          options: {temperature: 0.2}, messages: [{role: 'system', content: sys}, {role: 'user', content: String(text).slice(0, 300)}]};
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
  if (llm.moods.length || !c.moods.length) c.moods = llm.moods;
  c.emin = llm.emin; c.emax = llm.emax;
  c.genres = llm.genres; c.styles = llm.styles;
  if (!found.year) { c.ymin = llm.ymin; c.ymax = llm.ymax; }
  if (!found.length && llm.n) c.n = llm.n;
  if (!found.discovery) c.disc = llm.disc;
  var any = c.moods.length || c.genres.length || c.styles.length || c.emin > 1 || c.emax < 5 || c.ymin || c.ymax;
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
  var body = JSON.stringify(request(text, vocab, opts.model));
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

/* the whole step: word list, then the model if one is set -> cb(result with via 'words'|'llm' and llmError) */
function describe(opts, text, vocab, words, cb) {
  if (!opts || !opts.host) { words.via = 'words'; return cb(words); }
  ask(opts, text, vocab, function(err, o){
    var s = !err && sanitize(o, vocab);
    if (!s) { words.via = 'words'; words.llmError = err || 'bad'; words.model = opts.model || DEFAULT_MODEL; return cb(words); }
    var r = merge(words, s);
    r.model = opts.model || DEFAULT_MODEL;
    cb(r);
  });
}

module.exports = {describe: describe, ask: ask, request: request, sanitize: sanitize, merge: merge, address: address, MOODS: MOODS, DEFAULT_MODEL: DEFAULT_MODEL};
