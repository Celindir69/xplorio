/* library overview through the tag service: GET /libstats (overview, album and track list) and the dice POST /randommix {lib} */
var assert = require('assert'), http = require('http'), net = require('net'), fs = require('fs'), path = require('path'), os = require('os');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

/* fake MPD: two albums */
var tree = {'': 'directory: USB\n', 'USB': 'directory: USB/A\ndirectory: USB/B\n',
  'USB/A': 'file: USB/A/1.flac\nArtist: Anna\nAlbum: Blau\nTitle: Eins\nGenre: Jazz\nDate: 1959\nTime: 200\nfile: USB/A/2.flac\nArtist: Anna\nAlbum: Blau\nTitle: Zwei\nGenre: Jazz\nDate: 1959\nTime: 100\n',
  'USB/B': 'file: USB/B/1.mp3\nArtist: Bert\nAlbum: Laut\nTitle: Drei\nGenre: Rock\nDate: 1991\nTime: 240\n'};
var mpd = net.createServer(function(c){
  c.write('OK MPD 0.19.0\n');
  var b = '';
  c.on('data', function(d){
    b += d;
    var i;
    while ((i = b.indexOf('\n')) >= 0) {
      var l = b.slice(0, i); b = b.slice(i + 1);
      if (l === 'stats') { c.write('songs: 3\ndb_update: 42\nOK\n'); continue; }
      var m = /^lsinfo "(.*)"$/.exec(l);
      if (!m) { c.write('OK\n'); continue; }
      c.write((tree[m[1]] || '') + 'OK\n');
    }
  });
});
mpd.listen(0, function(){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libst-'));
  process.env.TAGS_LOG = path.join(dir, 'changes.jsonl');
  process.env.APP_CONFIG_DIR = dir;
  process.env.MPD_PORT = String(mpd.address().port);
  var svc = require('../tags/tag-service.js').server;
  svc.listen(0, function(){
    var port = svc.address().port;
    function get(p, cb) {
      http.get({port: port, path: p}, function(res){
        var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(res.statusCode, JSON.parse(d)); });
      });
    }
    function post(p, body, cb) {
      var req = http.request({port: port, path: p, method: 'POST', headers: {'Content-Type': 'text/plain', 'X-Xplorio': '1'}}, function(res){
        var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(JSON.parse(d)); });
      });
      req.end(JSON.stringify(body));
    }
    function f(o) { return encodeURIComponent(JSON.stringify(o)); }
    get('/libstats', function(c0, r0){
      t('first time: album list is still being built', function(){ assert.strictEqual(r0.ok, false); assert.strictEqual(r0.building, true); });
      setTimeout(function(){
        get('/libstats', function(c1, r1){
          t('overview of the whole library: totals, genres by albums, decades', function(){
            assert.strictEqual(r1.ok, true);
            assert.deepStrictEqual(r1.total, {tracks: 3, albums: 2, artists: 2, sec: 540});
            assert.deepStrictEqual(r1.dims.ge, [['Jazz', 2, 1], ['Rock', 1, 1]]);
            assert.deepStrictEqual(r1.dims.dec, [[1950, 2, 1], [1990, 1, 1]]);
            assert.deepStrictEqual(r1.dims.q, [['cd', 2, 1], ['lossy', 1, 1]]);
            assert.strictEqual(r1.audio, false);
          });
          get('/libstats?f=' + f({ge: 'Jazz'}) + '&list=albums', function(c2, r2){
            t('albums behind a bar', function(){
              assert.strictEqual(r2.total, 1);
              assert.strictEqual(r2.albums[0].dir, 'USB/A'); assert.strictEqual(r2.albums[0].al, 'Blau'); assert.strictEqual(r2.albums[0].nm, 2);
            });
            get('/libstats?f=' + f({dec: 1990}) + '&list=tracks', function(c3, r3){
              t('tracks behind a bar', function(){
                assert.deepStrictEqual(r3.tracks, [{f: 'USB/B/1.mp3', ar: 'Bert', ti: 'Drei', al: 'Laut', d: 240}]);
              });
              get('/libstats?f=%7Boops', function(c4){
                t('invalid filter: 400', function(){ assert.strictEqual(c4, 400); });
                post('/randommix', {lib: {ge: 'Jazz'}}, function(r5){
                  t('dice of the view: only tracks of the filter', function(){
                    assert.strictEqual(r5.ok, true);
                    assert.deepStrictEqual(r5.items.map(function(x){ return x.ti; }).sort(), ['Eins', 'Zwei']);
                  });
                  post('/randommix', {lib: {}}, function(r6){
                    t('dice of the whole library', function(){ assert.strictEqual(r6.items.length, 3); });
                    console.log(n + ' checks');
                    svc.close(); mpd.close();
                    process.exit(0);
                  });
                });
              });
            });
          });
        });
      }, 400);
    });
  });
});
