/* New covers show at once in the player (tags/coverfresh.js, POST /cover, GET /coverstamps, artUrl in web/js/core.js).
   Usage: node tests/coverfresh.test.js */
var fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), http = require('http'), assert = require('assert');
var cf = require('../tags/coverfresh.js');

var n = 0;
function t(name, fn) {
  try { fn(); console.log('ok   ' + name); n++; } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

t('folder image as Volumio picks it: cover.jpg before folder.jpg, then any image', function(){
  assert.strictEqual(cf.folderCover(['01.flac', 'folder.jpg', 'cover.jpg']), 'cover.jpg');
  assert.strictEqual(cf.folderCover(['01.flac', 'folder.jpg', 'back.jpg']), 'folder.jpg');
  assert.strictEqual(cf.folderCover(['01.flac', 'back.jpg']), 'back.jpg');
  assert.strictEqual(cf.folderCover(['01.flac', 'COVER.jpg']), 'COVER.jpg');
  assert.strictEqual(cf.folderCover(['01.flac', '._cover.jpg']), null);
  assert.strictEqual(cf.folderCover(['01.flac']), null);
});
t('new folder image replaces a cover.jpg, never back.jpg or a PNG', function(){
  assert.strictEqual(cf.coverTarget(['cover.jpg', 'folder.jpg']), 'cover.jpg');
  assert.strictEqual(cf.coverTarget(['back.jpg']), 'folder.jpg');
  assert.strictEqual(cf.coverTarget(['cover.png']), 'folder.jpg');
  assert.strictEqual(cf.coverTarget([]), 'folder.jpg');
});
t('MPD alone (Mac, Windows, Linux): only cover.* hides the embedded cover, folder.jpg does not', function(){
  assert.strictEqual(cf.hidingCover(['01.flac', 'folder.jpg'], true), null);
  assert.strictEqual(cf.hidingCover(['01.flac', 'folder.jpg', 'Cover.JPG'], true), 'Cover.JPG');
  assert.strictEqual(cf.hidingCover(['cover.jpg', 'cover.png'], true), 'cover.png');
  assert.strictEqual(cf.hidingCover(['01.flac', 'folder.jpg'], false), 'folder.jpg');
  assert.strictEqual(cf.folderCover(['01.flac', 'folder.jpg'], true), 'folder.jpg');   /* still shown in the editor */
  assert.strictEqual(cf.coverTarget(['folder.jpg', 'cover.jpg'], true), 'cover.jpg');
  assert.strictEqual(cf.coverTarget(['folder.jpg'], true), 'folder.jpg');
});
t('folders with their parent (album over CD1/CD2), no ..', function(){
  assert.deepStrictEqual(cf.withParents(['USB/A/CD1', 'USB/A/CD2', 'USB/A/CD1']), ['USB/A/CD1', 'USB/A', 'USB/A/CD2']);
  assert.deepStrictEqual(cf.withParents(['USB/../x']), []);
});

var root = fs.mkdtempSync(path.join(os.tmpdir(), 'coverfresh-'));
t('Volumio forgets its copies of the changed folders only', function(){
  var cache = path.join(root, 'albumart');
  var mine = path.join(cache, 'folder', 'mnt', 'USB', 'A', 'extralarge.jpeg');
  var meta = path.join(cache, 'metadata', 'mnt', 'USB', 'A', 'metadata.jpeg');
  var other = path.join(cache, 'folder', 'mnt', 'USB', 'B', 'extralarge.jpeg');
  [mine, meta, other].forEach(function(f){ fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, 'x'); });
  assert.strictEqual(cf.clearVolumio(['USB/A'], cache, '/mnt'), 2);
  assert.ok(!fs.existsSync(mine) && !fs.existsSync(meta) && fs.existsSync(other));
  assert.strictEqual(cf.clearVolumio(['USB/A'], path.join(root, 'nix'), '/mnt'), 0);
});
t('stamps are kept in a file, the oldest go', function(){
  var f = path.join(root, 'stamps.json'), s = new cf.Stamps(f);
  s.touch(['USB/A/CD1'], 1000);
  assert.strictEqual(s.of('USB/A/CD1'), 1000); assert.strictEqual(s.of('USB/A'), 1000);
  assert.strictEqual(new cf.Stamps(f).of('USB/A'), 1000);
  var many = [];
  for (var i = 0; i < 3005; i++) many.push('X/' + i);
  s.touch(many, 2000);
  assert.ok(Object.keys(s.all()).length <= 3000);
});

/* artUrl and coverBust from the interface */
var core = fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'core.js'), 'utf8');
var from = core.indexOf('var coverStamps = {}'), to = core.indexOf('function artUrl(');
var ctx = {};
vm.createContext(ctx);
vm.runInContext(core.slice(from, to), ctx);
t('interface: cover address of a changed folder gets the stamp', function(){
  ctx.coverStamps = {'USB/A': 36, 'USB/B': 72};
  assert.strictEqual(ctx.coverBust('/albumart?cacheid=1&web=x/y/large&path=%2FUSB%2FA%2F01.flac&metadata=true'),
                     '/albumart?cacheid=1&web=x/y/large&path=%2FUSB%2FA%2F01.flac&metadata=true&v=10');
  assert.strictEqual(ctx.coverBust('/albumart?path=%2Fmnt%2FUSB%2FA'), '/albumart?path=%2Fmnt%2FUSB%2FA&v=10');
  assert.strictEqual(ctx.coverBust('/mpd/art?file=USB%2FB%2F01.flac'), '/mpd/art?file=USB%2FB%2F01.flac&v=20');
  assert.strictEqual(ctx.coverBust('/albumart?path=%2Fmnt%2FUSB%2FA&v=1'), '/albumart?path=%2Fmnt%2FUSB%2FA&v=10');
  assert.strictEqual(ctx.coverBust('/albumart?path=%2Fmnt%2FUSB%2FC'), '/albumart?path=%2Fmnt%2FUSB%2FC');
  assert.strictEqual(ctx.coverBust('https://example.org/a.jpg?path=USB/A'), 'https://example.org/a.jpg?path=USB/A');
});

/* service: folder image into cover.jpg, stamps, Volumio's copies, undo */
var music = path.join(root, 'music');
fs.mkdirSync(path.join(music, 'USB', 'A'), {recursive: true});
fs.writeFileSync(path.join(music, 'USB', 'A', '01.flac'), '');
var oldCover = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, 1)]);
var newCover = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(300, 2)]);
fs.writeFileSync(path.join(music, 'USB', 'A', 'cover.jpg'), oldCover);
var cache = path.join(root, 'va');
var cached = path.join(cache, 'folder', music, 'USB', 'A', 'extralarge.jpeg');
fs.mkdirSync(path.dirname(cached), {recursive: true}); fs.writeFileSync(cached, 'old');
process.env.MUSIC_ROOT = music; process.env.TAGS_LOG = path.join(root, 'log', 'changes.jsonl');
process.env.VOLUMIO_ALBUMART = cache; process.env.MPC = 'true';
process.env.VOLUMIO_ALBUMART_CONF = path.join(root, 'albumart-config.json');
fs.writeFileSync(process.env.VOLUMIO_ALBUMART_CONF, JSON.stringify({metadataimage: {type: 'boolean', value: true}}));
var server = require('../tags/tag-service.js').server;
function call(port, method, route, body, cb) {
  var req = http.request({port: port, path: route, method: method, headers: {'X-Xplorio': '1'}}, function(res){
    var d = []; res.on('data', function(c){ d.push(c); }); res.on('end', function(){ cb(res.statusCode, Buffer.concat(d)); });
  });
  req.end(body ? JSON.stringify(body) : undefined);
}
server.listen(0, function(){
  var port = server.address().port;
  call(port, 'GET', '/image?uri=USB/A/01.flac&src=folder', null, function(c0, b0){
    t('service: the folder image shown is the cover.jpg', function(){ assert.strictEqual(c0, 200); assert.ok(b0.equals(oldCover)); });
    call(port, 'GET', '/folderimage?uri=USB/A/01.flac', null, function(cf0, bf0){
    t('service: /folderimage names the image that hides the embedded cover', function(){
      var r = JSON.parse(bf0); assert.strictEqual(r.hides, 'cover.jpg'); assert.strictEqual(r.target, 'cover.jpg');
    });
    call(port, 'POST', '/cover', {uris: ['USB/A/01.flac'], image: newCover.toString('base64'), folder: true, embed: false, overwrite: true}, function(c1, b1){
      var r1 = JSON.parse(b1);
      t('service: new folder image replaces cover.jpg (the one the player shows), no extra folder.jpg', function(){
        assert.ok(r1.ok && r1.batch); assert.strictEqual(r1.folders[0].file, 'cover.jpg');
        assert.ok(fs.readFileSync(path.join(music, 'USB', 'A', 'cover.jpg')).equals(newCover));
        assert.ok(!fs.existsSync(path.join(music, 'USB', 'A', 'folder.jpg')));
      });
      t('service: Volumio forgets its copy of the old cover', function(){ assert.ok(!fs.existsSync(cached)); });
      call(port, 'GET', '/coverstamps', null, function(c2, b2){
        var r2 = JSON.parse(b2);
        t('service: stamps name the changed folder and its parent; embedded covers on per Volumio setting', function(){
          assert.ok(r2.stamps['USB/A'] > 0 && r2.stamps['USB'] > 0); assert.strictEqual(r2.embedded, true);
        });
        var before = r2.stamps['USB/A'];
        setTimeout(function(){
          call(port, 'POST', '/undo', {batch: r1.batch}, function(c3, b3){
            t('service: undo puts the old cover.jpg back and changes the stamp', function(){
              assert.ok(JSON.parse(b3).ok);
              assert.ok(fs.readFileSync(path.join(music, 'USB', 'A', 'cover.jpg')).equals(oldCover));
            });
            call(port, 'GET', '/coverstamps', null, function(c4, b4){
              t('service: stamp newer after undo', function(){ assert.ok(JSON.parse(b4).stamps['USB/A'] > before); });
              server.close();
              console.log(n + ' tests');
              process.exit(process.exitCode || 0);
            });
          });
        }, 5);
      });
    });
    });
  });
});
