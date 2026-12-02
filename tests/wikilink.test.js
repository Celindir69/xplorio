/* Wikipedia article chosen by hand per artist: GET/POST /wikilink in the tag service */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-'));
process.env.TAGS_LOG = path.join(dir, 'data', 'changes.jsonl');
process.env.APP_CONFIG_DIR = dir;
/* fake Wikipedia: summary with a photo, and the photo itself */
var JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), wikiHits = [];
var wiki = http.createServer(function(q, r){
  wikiHits.push(q.url);
  if (/\/api\/rest_v1\/page\/summary\/Airbag_\(norwegische_Band\)$/.test(decodeURIComponent(q.url))) {
    r.writeHead(200, {'Content-Type': 'application/json'});
    return r.end(JSON.stringify({type: 'standard', originalimage: {source: 'http://127.0.0.1:' + wiki.address().port + '/img/Airbag.jpg', width: 800}}));
  }
  if (q.url === '/img/Airbag.jpg') { r.writeHead(200, {'Content-Type': 'image/jpeg'}); return r.end(JPEG); }
  r.writeHead(404); r.end();
});
var svc = require('../tags/tag-service.js').server;
var FILE = path.join(dir, 'data', 'wiki-links.json');
var URL1 = 'https://de.wikipedia.org/wiki/Airbag_(norwegische_Band)';
wiki.listen(0, '127.0.0.1', function(){
process.env.WIKI_URL = 'http://127.0.0.1:' + wiki.address().port;
svc.listen(0, function(){
  function req(method, p, body, cb) {
    var r = http.request({port: svc.address().port, path: p, method: method, headers: {'X-Xplorio': '1'}}, function(res){
      var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(res.statusCode, JSON.parse(d)); });
    });
    r.end(body ? JSON.stringify(body) : undefined);
  }
  function raw(p, cb) {
    http.get({port: svc.address().port, path: p, headers: {'X-Xplorio': '1'}}, function(res){
      var d = []; res.on('data', function(c){ d.push(c); }); res.on('end', function(){ cb(res.statusCode, Buffer.concat(d)); });
    });
  }
  req('GET', '/wikilink?artist=Airbag', null, function(c0, j0){
    t('no entry: empty link', function(){ assert.strictEqual(c0, 200); assert.strictEqual(j0.url, ''); });
    req('POST', '/wikilink', {artist: 'Airbag', url: URL1}, function(c1){
      req('GET', '/wikilink?artist=' + encodeURIComponent(' airbag '), null, function(c2, j2){
        t('saved and read back regardless of case, file created', function(){
          assert.strictEqual(c1, 200); assert.strictEqual(j2.url, URL1);
          assert.strictEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')).airbag, URL1);
        });
        raw('/artistimage?name=Airbag&w=x1', function(ci, bi){
        t('artist photo from the chosen article instead of Deezer', function(){
          assert.strictEqual(ci, 200); assert.ok(bi.equals(JPEG));
          assert.ok(wikiHits.some(function(h){ return /summary/.test(h); }) && wikiHits.indexOf('/img/Airbag.jpg') >= 0);
        });
        req('POST', '/wikilink', {artist: 'Airbag', url: 'https://evil.example/wiki/x'}, function(c3){
          req('POST', '/wikilink', {artist: '', url: URL1}, function(c4){
            t('only Wikipedia links, only with an artist', function(){
              assert.strictEqual(c3, 400); assert.strictEqual(c4, 400);
              assert.strictEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')).airbag, URL1);
            });
            req('POST', '/wikilink', {artist: 'AIRBAG', url: ''}, function(c5){
              t('empty link removes the entry', function(){
                assert.strictEqual(c5, 200);
                assert.deepStrictEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')), {});
              });
              console.log(n + ' tests');
              svc.close(); wiki.close();
            });
          });
        });
        });
      });
    });
  });
});
});
