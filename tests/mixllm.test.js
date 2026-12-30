/* Mood Mix from a description with a local language model (tags/mixllm.js): request, checking the answer, merging with
   the word list, and the fallbacks (not reachable, too slow, model missing, nonsense) against a fake Ollama */
var assert = require('assert'), http = require('http');
var ml = require('../tags/mixllm.js'), mt = require('../tags/mixtext.js');
var n = 0, queue = [];
function t(name, fn) { queue.push([name, fn]); }
function run() {
  var x = queue.shift();
  if (!x) { console.log(n + ' tests ok'); process.exit(0); }
  var finished = false;
  x[1](function(){ if (finished) return; finished = true; n++; console.log('ok   ' + x[0]); run(); });
}

var VOCAB = {genres: ['Jazz', 'Rock', 'Klassik'], styles: ['ambient', 'bossa nova'], ds: ['Krautrock', 'Hard Bop'], bpm: false};

t('address: name or IP, port optional', function(done){
  assert.deepStrictEqual(ml.address('macbook.local'), {host: 'macbook.local', port: 11434});
  assert.deepStrictEqual(ml.address(' 192.168.1.20:8080 '), {host: '192.168.1.20', port: 8080});
  assert.strictEqual(ml.address('a b'), null);
  assert.strictEqual(ml.address('host:99999'), null);
  assert.strictEqual(ml.address(''), null);
  done();
});

t('request: only text and vocabulary, answer as JSON schema', function(done){
  var r = ml.request('ruhiger Jazz in Paris', VOCAB, '');
  assert.strictEqual(r.model, 'qwen2.5:3b');
  assert.strictEqual(r.stream, false);
  assert.deepStrictEqual(r.format.properties.genres.items.enum, ['Jazz', 'Klassik', 'Rock']);
  assert.deepStrictEqual(r.format.properties.styles.items.enum, ['ambient', 'bossa nova']);
  assert.deepStrictEqual(r.format.properties.moods.items.enum, ml.MOODS);
  assert.strictEqual(r.messages[r.messages.length - 1].content, 'ruhiger Jazz in Paris');
  assert.strictEqual(r.options.temperature, 0);
  /* examples: a genre with a decade sets no mood and no energy */
  var ex = JSON.parse(r.messages[2].content);
  assert.strictEqual(r.messages[1].content, 'Rock der 70er Jahre');
  assert.deepStrictEqual([ex.moods, ex.energy_min, ex.energy_max, ex.genres, ex.styles, ex.year_min], [[], 1, 5, ['Rock'], [], 1970]);
  var none = ml.request('x', {genres: [], styles: []}, 'llama3.2:3b');
  assert.strictEqual(none.model, 'llama3.2:3b');
  assert.ok(!none.format.properties.genres && !none.format.properties.styles && !none.format.properties.discogs_styles);
  assert.deepStrictEqual(r.format.properties.discogs_styles.items.enum, ['Hard Bop', 'Krautrock']);
  assert.deepStrictEqual(ml.sanitize({discogs_styles: ['krautrock', 'Jungle']}, VOCAB).ds, ['krautrock']);   /* an empty enum is no valid schema */
  done();
});

t('styles from the model only if the text names them', function(done){
  var st = ['classical', 'progressive rock', 'bossa nova', 'ambient'];
  assert.deepStrictEqual(ml.namedStyles(st, 'Studiorock der 70er Jahre'), []);           /* the test that gave "classical" */
  assert.deepStrictEqual(ml.namedStyles(st, 'Prog aus den 70ern, Bossa Nova und etwas Ambient'), ['progressive rock', 'bossa nova', 'ambient']);
  done();
});

t('the word list\'s hits go along with the text, only those', function(done){
  var v = {genres: ['Rock'], styles: ['progressive rock'], ds: []};
  var q = 'progressive rock aus den 70er und 80er Jahren in Paris';
  var r = ml.request(q, v, '', mt.parse(q, v));
  assert.strictEqual(r.messages[r.messages.length - 1].content, q + '\n\n(Already recognized, keep exactly: styles progressive rock; years 1970 to 1989. Still to interpret: Paris.)');
  assert.strictEqual(ml.hints(mt.parse('Paris', v)), '');
  assert.strictEqual(ml.request('x', v, '').messages[9].content, 'x');
  done();
});

t('the word list understood every word: no model asked', function(done){
  var asked = false, words = mt.parse('ruhiger Jazz', VOCAB);
  ml.describe({host: '127.0.0.1:1', lookup: function(){ asked = true; }}, 'ruhiger Jazz', VOCAB, words, function(r){
    assert.strictEqual(asked, false);
    assert.strictEqual(r.via, 'words');
    assert.strictEqual(r.complete, true);
    done();
  });
});

t('moods and energy the word list named stay, the model fills in the rest', function(done){
  var v = {genres: ['Rock'], styles: ['progressive rock'], ds: []};
  var q = 'ruhiger progressive rock aus den 70er und 80er Jahren in Paris';
  var r = ml.merge(mt.parse(q, v), ml.sanitize({moods: ['epic'], energy_min: 4, energy_max: 5, genres: ['Rock'], styles: []}, v));
  assert.deepStrictEqual([r.crit.moods, r.crit.emin, r.crit.emax], [['relaxed', 'calm'], 1, 2]);
  assert.deepStrictEqual(r.crit.styles, ['progressive rock']);                  /* the style named in the text stays */
  assert.deepStrictEqual([r.crit.ymin, r.crit.ymax], [1970, 1989]);
  var s2 = ml.merge(mt.parse('Abend in Paris', v), ml.sanitize({moods: ['romantic'], energy_min: 2, energy_max: 3}, v));
  assert.deepStrictEqual([s2.crit.moods, s2.crit.emin, s2.crit.emax], [['romantic'], 2, 3]);   /* a situation is only a guess */
  done();
});

t('genres: the word list wins, the model only with a genre the text names', function(done){
  var v = {genres: ['Rock', 'Stage & Screen', 'Classical'], styles: [], ds: []};
  var q = 'Studiorock aus den 70er und 80er Jahren';
  var r = ml.merge(mt.parse(q, v), ml.sanitize({moods: [], energy_min: 1, energy_max: 5, genres: ['Stage & Screen'], year_min: 1970, year_max: 1989}, v));
  assert.deepStrictEqual(r.crit.genres, ['rock']);                              /* the test that gave "Stage & Screen" */
  assert.deepStrictEqual(ml.namedGenres(['stage & screen', 'rock'], q), ['rock']);
  assert.deepStrictEqual(ml.namedGenres(['classical'], 'etwas Klassik'), ['classical']);
  assert.deepStrictEqual(ml.namedGenres(['classical'], 'für einen Abend am Kamin'), []);
  done();
});

t('sanitize: only known values, ranges clamped', function(done){
  var s = ml.sanitize({moods: ['Relaxed', 'joyous', 'relaxed', 'calm', 'dark', 'sad'], energy_min: 4, energy_max: 2, genres: ['jazz', 'Metal'],
    styles: ['Bossa Nova'], year_min: 1999, year_max: 1990, tracks: 3, discovery: 'hidden'}, VOCAB);
  assert.deepStrictEqual(s, {moods: ['relaxed', 'calm', 'dark'], emin: 2, emax: 4, genres: ['jazz'], styles: ['bossa nova'], ds: [], fx: [], ymin: 1990, ymax: 1999, n: 0, disc: 1});
  assert.deepStrictEqual(ml.sanitize({energy_min: 9}, VOCAB), {moods: [], emin: 1, emax: 5, genres: [], styles: [], ds: [], fx: [], ymin: 0, ymax: 0, n: 0, disc: 0.5});
  assert.strictEqual(ml.sanitize('text', VOCAB), null);
  done();
});

t('merge: mood, energy, genre from the model; years, length, discovery from the word list where found', function(done){
  var words = mt.parse('verregneter Sonntag in Paris, 80er, eine Stunde, kein Metal', VOCAB);
  var s = ml.sanitize({moods: ['melancholic', 'reflective'], energy_min: 1, energy_max: 3, genres: [], styles: ['ambient'], year_min: 1970, year_max: 1979, tracks: 40, discovery: 'favorites'}, VOCAB);
  var r = ml.merge(words, s);
  assert.deepStrictEqual(r.crit.moods, ['melancholic', 'reflective']);
  assert.deepStrictEqual([r.crit.emin, r.crit.emax, r.crit.ymin, r.crit.ymax, r.crit.n, r.crit.disc], [1, 3, 1980, 1989, 13, 0]);
  assert.deepStrictEqual(r.crit.styles, ['ambient']);
  assert.strictEqual(r.via, 'llm');
  assert.deepStrictEqual(r.unknown, []);                          /* the model read Paris too */
  assert.deepStrictEqual(r.skipped, []);                          /* Metal is not in the library */
  var empty = ml.merge(mt.parse('irgendwas', VOCAB), ml.sanitize({moods: [], energy_min: 1, energy_max: 5}, VOCAB));
  assert.deepStrictEqual(empty.found, []);                        /* nothing understood stays nothing understood */
  done();
});

/* fake Ollama: answers as told by mode */
var mode = 'ok', seen = null;
var srv = http.createServer(function(req, res){
  var b = '';
  req.on('data', function(d){ b += d; });
  req.on('end', function(){
    seen = {path: req.url, body: JSON.parse(b)};
    if (mode === 'slow') return;                                  /* never answers */
    if (mode === 'model') { res.writeHead(404); return res.end('{"error":"model not found"}'); }
    if (mode === 'junk') { res.writeHead(200); return res.end(JSON.stringify({message: {content: 'Gern! Hier ist dein Mix'}})); }
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({message: {role: 'assistant', content: JSON.stringify({moods: ['calm'], energy_min: 1, energy_max: 2, genres: ['Jazz'], styles: [], year_min: 0, year_max: 0, tracks: 0, discovery: 'balanced'})}}));
  });
});

t('describe with a fake Ollama: the model\'s criteria', function(done){
  srv.listen(0, '127.0.0.1', function(){
    var host = '127.0.0.1:' + srv.address().port;
    mode = 'ok';
    ml.describe({host: host, model: 'qwen2.5:3b'}, 'ein Abend am Kamin in Paris', VOCAB, mt.parse('ein Abend am Kamin in Paris', VOCAB), function(r){
      assert.strictEqual(seen.path, '/api/chat');
      assert.strictEqual(seen.body.model, 'qwen2.5:3b');
      assert.strictEqual(seen.body.messages[seen.body.messages.length - 1].content, 'ein Abend am Kamin in Paris');   /* situations are no fixed hits */
      assert.strictEqual(r.via, 'llm');
      assert.strictEqual(r.model, 'qwen2.5:3b');
      assert.deepStrictEqual([r.crit.moods, r.crit.genres, r.crit.emin, r.crit.emax], [['calm'], [], 1, 2]);   /* Jazz: not in the text */
      done();
    });
  });
});

function fallback(m, want, timeoutMs) {
  return function(done){
    mode = m;
    var words = mt.parse('ruhiger Jazz in Paris', VOCAB);
    ml.describe({host: '127.0.0.1:' + srv.address().port, timeoutMs: timeoutMs}, 'ruhiger Jazz in Paris', VOCAB, words, function(r){
      assert.strictEqual(r.via, 'words');
      assert.strictEqual(r.llmError, want);
      assert.deepStrictEqual(r.crit.genres, ['jazz']);            /* the word list answered */
      done();
    });
  };
}
t('model missing -> word list', fallback('model', 'model'));
t('nonsense answer -> word list', fallback('junk', 'bad'));
t('too slow -> word list', fallback('slow', 'timeout', 300));

t('not reachable -> word list; without host only the word list', function(done){
  var words = mt.parse('ruhiger Jazz in Paris', VOCAB);
  ml.describe(null, 'ruhiger Jazz in Paris', VOCAB, words, function(r){
    assert.strictEqual(r.via, 'words');
    assert.strictEqual(r.llmError, undefined);
    var s2 = http.createServer();
    s2.listen(0, '127.0.0.1', function(){
      var port = s2.address().port;
      s2.close(function(){
        ml.describe({host: '127.0.0.1:' + port}, 'ruhiger Jazz in Paris', VOCAB, mt.parse('ruhiger Jazz in Paris', VOCAB), function(r2){
          assert.strictEqual(r2.llmError, 'refused');            /* computer there, Ollama not listening */
          done();
        });
      });
    });
  });
});

t('name with an IPv6 address first: IPv4 is tried first, a dead address is skipped', function(done){
  mode = 'ok';
  var port = srv.address().port, asked = [];
  var lookup = function(h, o, cb){ asked.push(h); cb(null, [{address: '::1', family: 6}, {address: '127.0.0.3', family: 4}, {address: '127.0.0.1', family: 4}]); };
  ml.describe({host: 'MacBook-Pro.local:' + port, lookup: lookup}, 'ruhiger Jazz in Paris', VOCAB, mt.parse('ruhiger Jazz in Paris', VOCAB), function(r){
    assert.deepStrictEqual(asked, ['MacBook-Pro.local']);
    assert.strictEqual(r.via, 'llm');                                /* 127.0.0.3 refused, 127.0.0.1 answered */
    assert.strictEqual(seen.path, '/api/chat');
    done();
  });
});

t('.local name the system cannot resolve: avahi on Linux, else "name"', function(done){
  var port = srv.address().port;
  var noDns = function(h, o, cb){ var e = new Error('x'); e.code = 'ENOTFOUND'; cb(e); };
  var avahi = function(cmd, args, o, cb){ assert.strictEqual(cmd, 'avahi-resolve-host-name'); cb(null, args[1] + '\t127.0.0.1\n'); };
  var noAvahi = function(cmd, args, o, cb){ cb(new Error('missing')); };
  var linux = process.platform !== 'darwin' && process.platform !== 'win32';
  ml.describe({host: 'mbp.local:' + port, lookup: noDns, execFile: avahi}, 'ruhiger Jazz in Paris', VOCAB, mt.parse('ruhiger Jazz in Paris', VOCAB), function(r){
    assert.strictEqual(r.via, linux ? 'llm' : 'words');
    ml.describe({host: 'mbp.local:' + port, lookup: noDns, execFile: noAvahi}, 'ruhiger Jazz in Paris', VOCAB, mt.parse('ruhiger Jazz in Paris', VOCAB), function(r2){
      assert.strictEqual(r2.llmError, 'name');
      ml.describe({host: 'a b'}, 'ruhiger Jazz in Paris', VOCAB, mt.parse('ruhiger Jazz in Paris', VOCAB), function(r3){
        assert.strictEqual(r3.llmError, 'name');
        done();
      });
    });
  });
});

t('features (audio analysis): word list exact, the model only from the list of the library', function(done){
  var V = {genres: ['Jazz'], styles: [], ds: [], fx: ['i:piano', 'i:saxophone', 'v:female', 'bg']};
  var w = mt.parse('Jazz mit Saxophon', V);
  assert.deepStrictEqual(w.crit.fx, ['i:saxophone']);
  var r = ml.request('ruhige Stücke mit Frauenstimme', V);
  assert.ok(r.format.properties.features.items.enum.indexOf('v:female') >= 0);
  var m = ml.merge(mt.parse('irgendwas Schönes von einer Sängerin', {genres: [], styles: [], ds: [], fx: []}), ml.sanitize({moods: [], energy_min: 1, energy_max: 5, features: ['v:female', 'i:harp']}, V));
  assert.deepStrictEqual(m.crit.fx, ['v:female']);                                       /* i:harp is not in the library */
  done();
});

t('merge: what the word list leaves out the model cannot bring back', function(done){
  var words = mt.parse('ruhig, ohne Klassik', VOCAB);
  var r = ml.merge(words, ml.sanitize({moods: ['calm', 'relaxed'], energy_min: 1, energy_max: 2, genres: ['Klassik', 'Jazz'], styles: []}, VOCAB));
  assert.deepStrictEqual(r.crit.xg, ['klassik']);
  assert.ok(r.crit.genres.indexOf('klassik') < 0);
  done();
});

run();
