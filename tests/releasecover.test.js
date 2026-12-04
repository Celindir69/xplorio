/* cover of a recognised release for the import: POST /releasecover saves the Cover Art Archive's front cover as the
   folder's image file and embeds it; an existing larger or equal cover stays (and is embedded where none is);
   GET /releasecover shows it. Cover Art Archive faked, FLAC files real (mutagen) */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), url = require('url');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function jpeg(w, h, fill) {                               /* SOF0 header with the size, enough for imageDims */
  var b = Buffer.alloc(300, fill || 0);
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xc0; b.writeUInt16BE(17, 4); b[6] = 8;
  b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9);
  return b;
}
function flac() {                                         /* fLaC + STREAMINFO only */
  var si = Buffer.alloc(34, 0);
  si.writeUInt16BE(4096, 0); si.writeUInt16BE(4096, 2);
  Buffer.from([0x0a, 0xc4, 0x42, 0xf0]).copy(si, 10);
  return Buffer.concat([Buffer.from('fLaC', 'latin1'), Buffer.from([0x80, 0, 0, 34]), si]);
}
var MBID = '0a1b2c3d-1111-2222-3333-444455556666', NOCOVER = '0a1b2c3d-1111-2222-3333-777788889999';
var FOUND = jpeg(1200, 1200, 7);
var asked = [];
var fake = http.createServer(function(req, res){
  var u = url.parse(req.url, true);
  asked.push(u.pathname);
  if (u.pathname === '/release/' + MBID + '/front-1200' || u.pathname === '/release/' + MBID + '/front-250') { res.writeHead(200); return res.end(FOUND); }
  res.writeHead(404); res.end();
});
fake.listen(0, function(){
  process.env.CAA_URL = 'http://127.0.0.1:' + fake.address().port;
  var root = fs.mkdtempSync(path.join(os.tmpdir(), 'rcv-')), music = path.join(root, 'music'), data = path.join(root, 'data');
  ['', 'USB', 'USB/A', 'USB/B', 'USB/C', 'USB/D'].forEach(function(d){ fs.mkdirSync(path.join(music, d)); });
  fs.mkdirSync(data);
  ['A', 'B', 'C', 'D'].forEach(function(d){ fs.writeFileSync(path.join(music, 'USB', d, '01.flac'), flac()); fs.writeFileSync(path.join(music, 'USB', d, '02.flac'), flac()); });
  var SMALL = jpeg(300, 300, 1), BIG = jpeg(1500, 1500, 2);
  fs.writeFileSync(path.join(music, 'USB', 'B', 'cover.jpg'), SMALL);
  fs.writeFileSync(path.join(music, 'USB', 'C', 'cover.jpg'), BIG);
  process.env.MUSIC_ROOT = music;
  process.env.DATA_DIR = data;
  process.env.APP_CONFIG_DIR = path.join(root, 'no-config');
  process.env.TAGS_LOG = path.join(data, 'changes.jsonl');
  var svc = require('../tags/tag-service.js').server;
  svc.listen(0, function(){
    var port = svc.address().port;
    function get(p, cb) {
      http.get({port: port, path: p}, function(res){
        var d = []; res.on('data', function(c){ d.push(c); }); res.on('end', function(){ cb(res, Buffer.concat(d)); });
      });
    }
    function post(p, body, cb) {
      var req = http.request({port: port, path: p, method: 'POST', headers: {'Content-Type': 'text/plain', 'X-Xplorio': '1'}}, function(res){
        var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(res.statusCode, JSON.parse(d)); });
      });
      req.end(JSON.stringify(body));
    }
    function embedded(uri, cb) { get('/image?src=embedded&uri=' + encodeURIComponent(uri), function(res, b){ cb(res.statusCode === 200 ? b : null); }); }
    function uris(d) { return ['USB/' + d + '/01.flac', 'USB/' + d + '/02.flac']; }
    var steps = [
      function(next){
        post('/releasecover', {uris: uris('A'), release: MBID, batch: 'imp0001'}, function(c, r){
          t('album without a cover: saved as folder.jpg', function(){
            assert.strictEqual(c, 200); assert.strictEqual(r.cover, 'saved');
            assert.ok(fs.readFileSync(path.join(music, 'USB/A/folder.jpg')).equals(FOUND));
          });
          embedded('USB/A/02.flac', function(b){ t('… and embedded into every file', function(){ assert.ok(b && b.equals(FOUND)); }); next(); });
        });
      },
      function(next){
        post('/releasecover', {uris: uris('A'), release: MBID}, function(c, r){
          t('second time: same size, kept', function(){ assert.strictEqual(r.cover, 'had'); }); next();
        });
      },
      function(next){
        post('/releasecover', {uris: uris('B'), release: MBID, batch: 'imp0002'}, function(c, r){
          t('smaller cover.jpg: replaced by the larger one found', function(){
            assert.strictEqual(r.cover, 'replaced');
            assert.ok(fs.readFileSync(path.join(music, 'USB/B/cover.jpg')).equals(FOUND));
            assert.ok(!fs.existsSync(path.join(music, 'USB/B/folder.jpg')));
          });
          embedded('USB/B/01.flac', function(b){ t('… and embedded', function(){ assert.ok(b && b.equals(FOUND)); }); next(); });
        });
      },
      function(next){
        post('/releasecover', {uris: uris('C'), release: MBID}, function(c, r){
          t('larger cover.jpg: kept, embedded where none was', function(){
            assert.strictEqual(r.cover, 'embedded');
            assert.ok(fs.readFileSync(path.join(music, 'USB/C/cover.jpg')).equals(BIG));
          });
          embedded('USB/C/02.flac', function(b){
            t('… the existing image is the embedded one', function(){ assert.ok(b && b.equals(BIG)); });
            post('/releasecover', {uris: uris('C'), release: MBID}, function(c2, r2){
              t('then: nothing more to do', function(){ assert.strictEqual(r2.cover, 'had'); }); next();
            });
          });
        });
      },
      function(next){
        post('/releasecover', {uris: uris('D'), release: NOCOVER}, function(c, r){
          t('no cover at the archive and none there: none', function(){
            assert.strictEqual(r.cover, 'none'); assert.deepStrictEqual(fs.readdirSync(path.join(music, 'USB', 'D')).sort(), ['01.flac', '02.flac']);
          });
          next();
        });
      },
      function(next){
        post('/releasecover', {uris: uris('D'), release: '../../etc'}, function(c){
          t('only MusicBrainz ids', function(){ assert.strictEqual(c, 400); }); next();
        });
      },
      function(next){
        post('/undo', {batch: 'imp0002'}, function(c){
          t('undo of the import batch: the old cover.jpg is back', function(){ assert.strictEqual(c, 200); assert.ok(fs.readFileSync(path.join(music, 'USB/B/cover.jpg')).equals(SMALL)); });
          embedded('USB/B/01.flac', function(b){ t('… and nothing embedded any more', function(){ assert.strictEqual(b, null); }); next(); });
        });
      },
      function(next){
        get('/releasecover?size=250&release=' + MBID, function(res, b){
          t('preview image', function(){ assert.strictEqual(res.statusCode, 200); assert.ok(b.equals(FOUND)); assert.ok(asked.indexOf('/release/' + MBID + '/front-250') >= 0); });
          get('/releasecover?release=nope', function(res2){
            t('preview: invalid id refused', function(){ assert.strictEqual(res2.statusCode, 400); }); next();
          });
        });
      }
    ];
    (function run(i){
      if (i >= steps.length) { svc.close(); fake.close(); console.log(n + ' checks'); return process.exit(0); }
      steps[i](function(){ run(i + 1); });
    })(0);
  });
});
