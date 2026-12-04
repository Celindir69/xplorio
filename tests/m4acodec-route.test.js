/* GET /m4acodec in the tag service: codec of an m4a read on the player itself, for the quality badge on the Mac, Linux and
   Windows (no /music/… there for the browser's own probe). Run: node tests/m4acodec-route.test.js */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function u32(v) { var b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; }
function box(type, payload) { payload = payload || Buffer.alloc(0); return Buffer.concat([u32(payload.length + 8), Buffer.from(type, 'latin1'), payload]); }
function entry(kind, bits, rate) {
  var f = Buffer.alloc(28); f.writeUInt16BE(1, 6); f.writeUInt16BE(2, 16); f.writeUInt16BE(16, 18); f.writeUInt32BE(rate * 65536 >>> 0, 24);
  var c = Buffer.alloc(24); c.writeUInt32BE(4096, 0); c[5] = bits; c[9] = 2; c.writeUInt32BE(rate, 20);
  var inner = kind === 'alac' ? Buffer.concat([f, box('alac', Buffer.concat([u32(0), c]))]) : Buffer.concat([f, box('esds', Buffer.alloc(30))]);
  return box('stsd', Buffer.concat([u32(0), u32(1), box(kind === 'alac' ? 'alac' : 'mp4a', inner)]));
}
function m4a(kind, bits, rate) {
  var hdlr = box('hdlr', Buffer.concat([u32(0), u32(0), Buffer.from('soun', 'latin1'), Buffer.alloc(13)]));
  var trak = box('trak', box('mdia', Buffer.concat([hdlr, box('minf', box('stbl', entry(kind, bits, rate)))])));
  return Buffer.concat([box('ftyp', Buffer.from('M4A \0\0\0\0', 'latin1')), box('moov', trak), box('mdat', Buffer.alloc(500, 7))]);
}
var root = fs.mkdtempSync(path.join(os.tmpdir(), 'm4ac-')), music = path.join(root, 'music'), data = path.join(root, 'data');
fs.mkdirSync(path.join(music, 'USB', 'Air'), {recursive: true}); fs.mkdirSync(data);
fs.writeFileSync(path.join(music, 'USB', 'Air', '01 La Femme d\'argent.m4a'), m4a('aac', 0, 44100));
fs.writeFileSync(path.join(music, 'USB', 'Air', '02.m4a'), m4a('alac', 24, 96000));
process.env.MUSIC_ROOT = music;
process.env.APP_CONFIG_DIR = path.join(root, 'no-config');
process.env.TAGS_LOG = path.join(data, 'changes.jsonl');
var svc = require('../tags/tag-service.js').server;
svc.listen(0, function(){
  var port = svc.address().port;
  function get(uri, cb) {
    http.get({port: port, path: '/m4acodec?uri=' + encodeURIComponent(uri)}, function(res){
      var d = []; res.on('data', function(c){ d.push(c); }); res.on('end', function(){ cb(res.statusCode, JSON.parse(Buffer.concat(d).toString())); });
    });
  }
  get('music-library/USB/Air/01 La Femme d\'argent.m4a', function(s1, aac){
    get('USB/Air/02.m4a', function(s2, alac){
      get('music-library/USB/Air/missing.m4a', function(s3, miss){
        get('music-library/../etc/passwd.m4a', function(s4, bad){
          t('AAC (lossy m4a) -> codec aac', function(){ assert.strictEqual(s1, 200); assert.strictEqual(aac.codec, 'aac'); });
          t('ALAC 24/96 -> codec alac with bit depth and rate', function(){ assert.strictEqual(s2, 200); assert.deepStrictEqual(alac, {ok: true, codec: 'alac', bits: 24, rate: 96000}); });
          t('missing file, path outside the library: no codec', function(){ assert.strictEqual(miss.codec, null); assert.strictEqual(bad.codec, null); });
          svc.close();
          console.log(n + ' checks');
          process.exit(0);
        });
      });
    });
  });
});
