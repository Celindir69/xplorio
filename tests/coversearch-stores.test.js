/* online cover search: German store first with the US store as fallback, one more try after Apple's rate limit (403),
   Deezer, and no long wait for MusicBrainz once the other sources found something */
var assert = require('assert'), http = require('http'), url = require('url');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var asked = [], limited = 0;
var fake = http.createServer(function(req, res){
  var u = url.parse(req.url, true), base = 'http://127.0.0.1:' + fake.address().port;
  asked.push(req.url);
  function json(o) { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify(o)); }
  if (u.pathname === '/search') {
    if (/Limit/.test(u.query.term) && limited++ === 0) { res.writeHead(403); return res.end(); }
    if (/Amerika/.test(u.query.term) && u.query.country !== 'us') return json({results: []});
    return json({results: [{artistName: 'Patricia Kaas', collectionName: u.query.term.replace(/^Patricia Kaas /, ''), artworkUrl100: base + '/a/100x100bb.jpg'}]});
  }
  if (u.pathname === '/search/album') {
    if (/artist:/.test(u.query.q)) return json({data: []});                  /* exact search misses, the plain one finds it */
    return json({data: [{title: 'Sexe fort', artist: {name: 'Patricia Kaas'}, cover_xl: base + '/dz/xl.jpg', cover_big: base + '/dz/big.jpg'}]});
  }
  json({});
});
fake.listen(0, function(){
  var base = 'http://127.0.0.1:' + fake.address().port;
  process.env.ITUNES_URL = process.env.DEEZER_URL = process.env.LASTFM_URL = process.env.MB_URL = process.env.CAA_URL = base;
  process.env.COVER_RETRY_MS = '10';
  var cs = require('../tags/coversearch.js');
  function never() { /* MusicBrainz paused */ }
  var start = Date.now();
  cs.search({artist: 'Patricia Kaas', album: 'Sexe Fort', waitMs: 5000, graceMs: 50, mbJson: never}, function(list){
    t('German store first, case of the title does not matter', function(){
      assert.ok(/country=de/.test(asked.filter(function(a){ return /^\/search\?/.test(a); })[0]));
      assert.strictEqual(list[0].source, 'iTunes');
    });
    t('Deezer: plain words after the exact search, the 1000 px cover', function(){
      assert.deepStrictEqual(list[1], {source: 'Deezer', url: base + '/dz/xl.jpg'});
    });
    t('MusicBrainz busy: answer after the grace time, not the full wait', function(){ assert.ok(Date.now() - start < 2000); });
    asked = [];
    cs.search({artist: 'Patricia Kaas', album: 'Amerika', mbJson: function(u, cb){ cb(null, {}); }}, function(list2){
      t('no match in the German store: the US store', function(){
        var it = asked.filter(function(a){ return /^\/search\?/.test(a); });
        assert.ok(/country=de/.test(it[0]) && /country=us/.test(it[1]));
        assert.strictEqual(list2[0].source, 'iTunes');
      });
      cs.search({artist: 'Patricia Kaas', album: 'Limit', mbJson: function(u, cb){ cb(null, {}); }}, function(list3){
        t("Apple's rate limit (403): one more try", function(){
          assert.strictEqual(limited, 2); assert.strictEqual(list3[0].source, 'iTunes');
        });
        var s4 = Date.now();
        cs.search({artist: 'X', album: 'Y', waitMs: 300, graceMs: 0, mbJson: never}, function(){
          t('nothing found: no grace, the full wait for MusicBrainz', function(){ assert.ok(Date.now() - s4 >= 290); });
          fake.close();
          console.log(n + ' checks');
        });
      });
    });
  });
});
