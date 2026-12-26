/* covers of albums outside the library (imported history): GET /albumcover, iTunes, else Deezer, stored on the player */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), url = require('url');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
var calls = [];
var fake = http.createServer(function(req, res){
  var u = url.parse(req.url, true), base = 'http://127.0.0.1:' + fake.address().port;
  calls.push(u.pathname + '?' + (u.query.term || u.query.q || ''));
  function json(o) { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify(o)); }
  if (u.pathname === '/search') {
    if (/Sirens/.test(u.query.term)) return json({results: [
      {artistName: 'Sirens Tribute', collectionName: 'Sirens', artworkUrl100: base + '/img/falsch/100x100bb.jpg'},
      {artistName: 'Hundreds', collectionName: 'Sirens (Deluxe Edition)', artworkUrl100: base + '/img/sirens/100x100bb.jpg'}]});
    if (/^Singles$/.test(u.query.term)) return json({results: [
      {artistName: 'Various Artists', collectionName: 'Singles (Original Motion Picture Soundtrack)', artworkUrl100: base + '/img/singles/100x100bb.jpg'}]});
    return json({results: []});
  }
  if (u.pathname === '/search/album') {
    if (/MTV Unplugged/.test(u.query.q)) return json({data: [{title: 'MTV Unplugged', artist: {name: 'Pearl Jam'}, cover_big: base + '/img/pj.jpg'}]});
    return json({data: []});
  }
  if (u.pathname === '/img/sirens/600x600bb.jpg' || u.pathname === '/img/singles/600x600bb.jpg' || u.pathname === '/img/pj.jpg') { res.writeHead(200); return res.end(JPG); }
  res.writeHead(404); res.end();
});

fake.listen(0, function(){
  var base = 'http://127.0.0.1:' + fake.address().port;
  process.env.ITUNES_URL = base; process.env.DEEZER_URL = base; process.env.RADIOBROWSER_URL = base;
  process.env.RADIO_ALLOW_LOCAL = '1';
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albumcover-'));
  process.env.TAGS_LOG = path.join(dir, 'changes.jsonl');
  process.env.APP_CONFIG_DIR = dir;
  var svc = require('../tags/tag-service.js').server;
  svc.listen(0, function(){
    function get(p, cb) {
      http.get({port: svc.address().port, path: p}, function(res){
        var d = []; res.on('data', function(c){ d.push(c); }); res.on('end', function(){ cb(res, Buffer.concat(d)); });
      });
    }
    get('/albumcover?artist=HUNDREDS&album=Sirens', function(r1, b1){
      t('iTunes: same artist (case ignored), bracketed addition ignored, not the tribute', function(){
        assert.strictEqual(r1.statusCode, 200); assert.ok(b1.equals(JPG)); assert.strictEqual(r1.headers['content-type'], 'image/jpeg');
      });
      get('/albumcover?artist=Pearl%20Jam&album=MTV%20Unplugged', function(r2){
        t('no iTunes hit: Deezer', function(){ assert.strictEqual(r2.statusCode, 200); });
        get('/albumcover?artist=Verschiedene&album=Singles', function(r3){
          t('compilation: searched as Various Artists', function(){ assert.strictEqual(r3.statusCode, 200); });
          get('/albumcover?artist=Niemand&album=Nichts', function(r4){
            var before = calls.length;
            get('/albumcover?artist=niemand&album=nichts', function(r5){
              t('nothing found: 404, remembered', function(){
                assert.strictEqual(r4.statusCode, 404); assert.strictEqual(r5.statusCode, 404); assert.strictEqual(calls.length, before);
              });
              var before2 = calls.length;
              get('/albumcover?artist=Hundreds&album=Sirens', function(r6){
                t('second time from the player', function(){ assert.strictEqual(r6.statusCode, 200); assert.strictEqual(calls.length, before2); });
                get('/albumcover?artist=Hundreds', function(r7){
                  t('without album: 400', function(){ assert.strictEqual(r7.statusCode, 400); });
                  console.log(n + ' checks');
                  process.exit(0);
                });
              });
            });
          });
        });
      });
    });
  });
});
