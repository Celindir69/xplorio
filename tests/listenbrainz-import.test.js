/* ListenBrainz import (tags/listenbrainz.js importAll): pages back in time, duplicates skipped, own scrobbles not doubled,
   later uploads with old dates found on the next run, retry when busy, errors shown */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function waitFor(cond, cb) { (function poll(){ if (cond()) return cb(); setTimeout(poll, 10); })(); }

var GOOD = '0a1b2c3d-4e5f-6789-abcd-ef0123456789';
var listens = [], gets = [], busy = 0, broken = false;
function L(ts, ar, ti, al, ms) {
  var md = {artist_name: ar, track_name: ti, additional_info: ms ? {duration_ms: ms} : {}};
  if (al) md.release_name = al;
  return {listened_at: ts, track_metadata: md};
}
var fake = http.createServer(function(req, res){
  function json(code, o, h) { var hd = {'Content-Type': 'application/json'}; Object.keys(h || {}).forEach(function(k){ hd[k] = h[k]; }); res.writeHead(code, hd); res.end(JSON.stringify(o)); }
  var q = req.url.split('?'), p = {};
  (q[1] || '').split('&').forEach(function(kv){ var a = kv.split('='); if (a[0]) p[a[0]] = decodeURIComponent(a[1] || ''); });
  if (q[0] === '/1/validate-token') return json(200, {valid: p.token === GOOD, user_name: 'christian'});
  if (q[0] === '/1/user/christian/listen-count') return json(200, {payload: {count: listens.length}});
  if (q[0] === '/1/user/christian/listens') {
    gets.push(p);
    if (busy) { busy--; return json(429, {error: 'rate limit'}, {'X-RateLimit-Reset-In': '0'}); }
    if (broken) return json(404, {error: 'Cannot find user'});
    var max = +p.max_ts, count = Math.min(+p.count, 3);       /* small pages so paging is tested */
    var page = listens.filter(function(l){ return l.listened_at < max; })
      .sort(function(a, b){ return b.listened_at - a.listened_at; }).slice(0, count);
    return json(200, {payload: {count: page.length, listens: page, user_id: 'christian'}});
  }
  json(404, {});
});

fake.listen(0, function(){
  process.env.LISTENBRAINZ_URL = 'http://127.0.0.1:' + fake.address().port;
  process.env.LISTENBRAINZ_IMPORT_PAUSE = '5';
  var lb = require('../tags/listenbrainz.js'), plays = require('../tags/plays.js');
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lbi-'));
  var store = new plays.Store(path.join(dir, 'plays.jsonl'));
  var s = new lb.Sync(path.join(dir, 'listenbrainz.json'), function(){ return GOOD; }, store);

  t('listen -> history entry (seconds, album, source)', function(){
    assert.deepStrictEqual(lb.entry(L(1600000000, ' Björk ', 'Hyperballad', 'Post', 321400)),
                           {t: 1600000000, ar: 'Björk', ti: 'Hyperballad', s: 'listenbrainz', al: 'Post', d: 321});
    assert.strictEqual(lb.entry(L(1600000000, '', 'Ohne Künstler')), null);
    assert.strictEqual(lb.entry({listened_at: 0, track_metadata: {artist_name: 'A', track_name: 'B'}}), null);
  });
  t('without a checked token the import does not start', function(){ assert.strictEqual(s.importAll(), false); });

  /* own play already in the history (scrobbled by Xplorio, comes back from ListenBrainz) */
  store.add([{t: 1600000600, ar: 'Portishead', ti: 'Roads', al: 'Dummy', u: 'NAS/Portishead/Dummy/05.flac', s: 'mpd', d: 305}]);
  listens = [L(1600000000, 'Björk', 'Hyperballad', 'Post', 321400), L(1600000600, 'Portishead', 'Roads', 'Dummy'),
             L(1600001200, 'Air', 'La Femme d\'Argent'), L(1600001800, 'Air', 'Sexy Boy'),
             L(1600001800, 'Moby', 'Porcelain'), L(1600002400, 'Massive Attack', 'Teardrop')];
  busy = 1;
  s.check(function(){
    assert.strictEqual(s.importAll(), true);
    t('running: progress with the total', function(){ assert.ok(s.status().importing); });
    waitFor(function(){ return !s.importRun; }, function(){
      var all = store.load();
      t('everything read over several pages, busy answer retried', function(){
        assert.strictEqual(s.importError, null);
        assert.ok(gets.length >= 3);
        assert.strictEqual(gets[0].count, '1000');
        assert.strictEqual(all.length, 6);
      });
      t('own scrobble not doubled, the local entry (with file) stays', function(){
        var roads = all.filter(function(e){ return e.ti === 'Roads'; });
        assert.strictEqual(roads.length, 1); assert.strictEqual(roads[0].s, 'mpd');
      });
      t('two plays in the same second across pages: both there, once', function(){
        assert.strictEqual(all.filter(function(e){ return e.t === 1600001800; }).length, 2);
      });
      t('result kept: last import with the number of new plays', function(){
        var st = s.status();
        assert.strictEqual(st.importing, null);
        assert.strictEqual(st.lastImport.added, 5);
        assert.strictEqual(st.lastImport.read >= 6, true);
      });
      /* later: an Apple Music export with old dates was uploaded; a new run finds it, nothing else is doubled */
      listens.push(L(1500000000, 'Radiohead', 'Airbag', 'OK Computer'));
      s.importAll();
      waitFor(function(){ return !s.importRun; }, function(){
        t('second run: old plays uploaded later are found, nothing doubled', function(){
          assert.strictEqual(store.load().length, 7);
          assert.strictEqual(s.status().lastImport.added, 1);
          assert.strictEqual(store.load()[0].ti, 'Airbag');
        });
        var again = new lb.Sync(path.join(dir, 'listenbrainz.json'), function(){ return GOOD; }, store);
        t('last import survives a restart', function(){ assert.strictEqual(again.status().lastImport.added, 1); });
        broken = true;
        s.importAll();
        waitFor(function(){ return !s.importRun; }, function(){
          t('error from ListenBrainz: shown, import ends', function(){ assert.ok(/Cannot find user/.test(s.status().importError)); });
          fake.close();
          console.log(n + ' checks passed');
        });
      });
    });
  }, true);
});
