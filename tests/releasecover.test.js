/* cover of a recognised release for the import: POST /releasecover saves the Cover Art Archive's front cover as the
   folder's image file (only when the album has none), GET /releasecover shows it; Cover Art Archive faked */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), url = require('url');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var MBID = '0a1b2c3d-1111-2222-3333-444455556666', NOCOVER = '0a1b2c3d-1111-2222-3333-777788889999';
var JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
var asked = [];
var fake = http.createServer(function(req, res){
  var u = url.parse(req.url, true);
  asked.push(u.pathname);
  if (u.pathname === '/release/' + MBID + '/front-1200' || u.pathname === '/release/' + MBID + '/front-250') { res.writeHead(200); return res.end(JPEG); }
  res.writeHead(404); res.end();
});
fake.listen(0, function(){
  process.env.CAA_URL = 'http://127.0.0.1:' + fake.address().port;
  var root = fs.mkdtempSync(path.join(os.tmpdir(), 'rcv-')), music = path.join(root, 'music'), data = path.join(root, 'data');
  ['', 'USB', 'USB/A', 'USB/B', 'USB/C'].forEach(function(d){ fs.mkdirSync(path.join(music, d)); });
  fs.mkdirSync(data);
  ['A', 'B', 'C'].forEach(function(d){ fs.writeFileSync(path.join(music, 'USB', d, '01.flac'), 'x'); });
  fs.writeFileSync(path.join(music, 'USB', 'B', 'cover.jpg'), JPEG);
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
    var folderJpg = path.join(music, 'USB', 'A', 'folder.jpg');
    post('/releasecover', {uris: ['USB/A/01.flac'], release: MBID, batch: 'imp0001'}, function(c, r){
      t('album without a cover: front cover saved as folder.jpg', function(){
        assert.strictEqual(c, 200); assert.strictEqual(r.cover, 'saved');
        assert.ok(fs.readFileSync(folderJpg).equals(JPEG));
      });
      post('/releasecover', {uris: ['USB/A/01.flac'], release: MBID}, function(c2, r2){
        t('second time: already has one, nothing changed', function(){ assert.strictEqual(r2.cover, 'had'); });
        post('/releasecover', {uris: ['USB/B/01.flac'], release: MBID}, function(c3, r3){
          t('image file already in the folder: left alone', function(){
            assert.strictEqual(r3.cover, 'had'); assert.ok(!fs.existsSync(path.join(music, 'USB', 'B', 'folder.jpg')));
          });
          post('/releasecover', {uris: ['USB/C/01.flac'], release: NOCOVER}, function(c4, r4){
            t('no cover at the archive: none', function(){
              assert.strictEqual(r4.cover, 'none'); assert.deepStrictEqual(fs.readdirSync(path.join(music, 'USB', 'C')), ['01.flac']);
            });
            post('/releasecover', {uris: ['USB/C/01.flac'], release: '../../etc'}, function(c5){
              t('only MusicBrainz ids', function(){ assert.strictEqual(c5, 400); });
              post('/undo', {batch: 'imp0001'}, function(c6){
                t('undo of the import batch takes the cover back', function(){ assert.strictEqual(c6, 200); assert.ok(!fs.existsSync(folderJpg)); });
                get('/releasecover?size=250&release=' + MBID, function(res, b){
                  t('preview image', function(){ assert.strictEqual(res.statusCode, 200); assert.ok(b.equals(JPEG)); assert.ok(asked.indexOf('/release/' + MBID + '/front-250') >= 0); });
                  get('/releasecover?release=nope', function(res2){
                    t('preview: invalid id refused', function(){ assert.strictEqual(res2.statusCode, 400); });
                    svc.close(); fake.close();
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
});
