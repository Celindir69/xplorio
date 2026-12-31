/* Tests the tag service: path resolution (protection against ../ and foreign folders) and, if python3 or python is present,
   writing/reading/deleting tags on a small DSF file generated here.
   Usage: node tests/tags.test.js */
var fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), assert = require('assert');

var root = fs.mkdtempSync(path.join(os.tmpdir(), 'tags-test-'));
fs.mkdirSync(path.join(root, 'USB')); fs.mkdirSync(path.join(root, 'USB', 'Ärzte'));
fs.writeFileSync(path.join(root, 'USB', 'Ärzte', 'a.flac'), '');
fs.writeFileSync(path.join(root, 'USB', 'notes.txt'), '');
fs.mkdirSync(path.join(root, 'elsewhere')); fs.writeFileSync(path.join(root, 'elsewhere', 'x.mp3'), '');
/* USB/<x> is a drive of its own (drives.js), so the link that leads out lies inside a drive: USB/Ärzte/link */
fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'USB', 'Ärzte', 'link'));
process.env.MUSIC_ROOT = root;
var svc = require('../tags/tag-service.js');

var n = 0;
function t(name, fn) {
  try { fn(); console.log('ok   ' + name); n++; } catch (e) { console.log('FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

t('USB path is resolved', function(){
  var p = svc.resolveUri('USB/Ärzte/a.flac');
  assert.strictEqual(p.full, path.join(root, 'USB', 'Ärzte', 'a.flac'));
  assert.strictEqual(p.rel, 'USB/Ärzte/a.flac');
});
t('prefixes music-library/ and mnt/ are removed', function(){
  assert.strictEqual(svc.resolveUri('music-library/USB/Ärzte/a.flac').rel, 'USB/Ärzte/a.flac');
  assert.strictEqual(svc.resolveUri('/mnt/USB/Ärzte/a.flac').rel, 'USB/Ärzte/a.flac');
});
t('.. is rejected', function(){
  assert.strictEqual(svc.resolveUri('USB/../../etc/x.mp3'), null);
  assert.strictEqual(svc.resolveUri('USB/Ärzte/../a.flac'), null);
});
t('foreign folder, wrong extension, TIDAL, empty are rejected', function(){
  assert.strictEqual(svc.resolveUri('etc/x.mp3'), null);
  assert.strictEqual(svc.resolveUri('USB/notes.txt'), null);
  assert.strictEqual(svc.resolveUri('tidal://song/1'), null);
  assert.strictEqual(svc.resolveUri(''), null);
  assert.strictEqual(svc.resolveUri(null), null);
  assert.strictEqual(svc.resolveUri('USB/a\0.mp3'), null);
});
t('symlink out of the drive is rejected', function(){
  assert.strictEqual(svc.resolveUri('USB/Ärzte/link/x.mp3'), null);
});
t('missing file is reported as missing', function(){
  assert.strictEqual(svc.resolveUri('USB/nix.flac').missing, true);
});
t('rescan: common parent folder from 3 levels, otherwise individual folders', function(){
  assert.deepStrictEqual(svc.scanDirs(['USB/M/Künstler/A1/1.flac', 'USB/M/Künstler/A1/2.flac']), ['USB/M/Künstler/A1']);
  assert.deepStrictEqual(svc.scanDirs(['USB/M/Künstler/A1/1.flac', 'USB/M/Künstler/A2/1.flac']), ['USB/M/Künstler']);
  assert.deepStrictEqual(svc.scanDirs(['USB/M/K1/A/1.flac', 'USB/M/K2/A/1.flac']), ['USB/M/K1/A', 'USB/M/K2/A']);
  assert.deepStrictEqual(svc.scanDirs(['USB/M/X/a.flac', 'INTERNAL/b.flac']), ['USB/M/X', 'INTERNAL']);
});
t('rescan: many folders (genre across many albums) result in one scan', function(){
  assert.deepStrictEqual(svc.scanDirs(['USB/A/1/a.flac', 'USB/B/1/a.flac', 'USB/C/1/a.flac', 'USB/D/1/a.flac']), ['USB']);
  assert.deepStrictEqual(svc.scanDirs(['USB/A/1/a.flac', 'USB/B/1/a.flac', 'NAS/C/1/a.flac', 'NAS/D/1/a.flac']), ['']);
});

t('cover writing is paced: pause from the bytes written, minus the time the write took, within limits', function(){
  assert.strictEqual(svc.writeGap(10 * 1024 * 1024, 0), 2000);            /* 10 MB at 5 MB/s */
  assert.strictEqual(svc.writeGap(10 * 1024 * 1024, 1500), 500);
  assert.strictEqual(svc.writeGap(70000, 0), 250);                         /* small in-place write: the minimum */
  assert.strictEqual(svc.writeGap(500 * 1024 * 1024, 0), 15000);           /* at most 15 s */
  assert.strictEqual(svc.writeGap(undefined, 0), 250);
});

/* tags.py with a self-built DSF file */
var py = ['python3', 'python'].filter(function(c){ return cp.spawnSync(c, ['--version']).status === 0; })[0];
if (!py) { console.log('ok   (tags.py skipped: no Python found)'); }
else {
  var dsf = path.join(root, 'USB', 't.dsf');
  var mk = 'import struct\nblk=4096\nfmt=struct.pack("<4sQIIIIIIQII",b"fmt ",52,1,0,2,1,2822400,1,blk*8,blk,0)\n' +
    'dat=b"data"+struct.pack("<Q",12+blk)+b"\\x69"*blk\ntotal=28+len(fmt)+len(dat)\n' +
    'open(%s,"wb").write(struct.pack("<4sQQQ",b"DSD ",28,total,0)+fmt+dat)\n';
  cp.spawnSync(py, ['-c', mk.replace('%s', JSON.stringify(dsf))]);
  function run(job) {
    var r = cp.spawnSync(py, [path.join(__dirname, '..', 'tags', 'tags.py')], {input: JSON.stringify(job), encoding: 'utf8'});
    return JSON.parse(r.stdout);
  }
  t('tags.py: read empty DSF', function(){
    var r = run({op: 'read', path: dsf});
    assert.ok(r.ok); assert.strictEqual(r.format, 'dsf'); assert.strictEqual(r.tags.title, '');
  });
  t('tags.py: write, umlauts, before/after', function(){
    var r = run({op: 'write', path: dsf, tags: {title: 'Tëst', track: '3/12', artist: 'Ärzte'}});
    assert.ok(r.ok && r.changed); assert.strictEqual(r.before.title, ''); assert.strictEqual(r.after.title, 'Tëst');
    assert.strictEqual(run({op: 'read', path: dsf}).tags.track, '3/12');
  });
  t('tags.py: language of the lyrics (ID3 TLAN)', function(){
    var r = run({op: 'write', path: dsf, tags: {language: 'deu'}});
    assert.ok(r.ok && r.changed); assert.strictEqual(run({op: 'read', path: dsf}).tags.language, 'deu');
    run({op: 'write', path: dsf, tags: {language: ''}});
    assert.strictEqual(run({op: 'read', path: dsf}).tags.language, '');
  });
  t('tags.py: unchanged fields are skipped', function(){
    var r = run({op: 'write', path: dsf, tags: {title: 'Tëst'}});
    assert.ok(r.ok); assert.strictEqual(r.changed, false);
  });
  t('tags.py: empty value deletes the field', function(){
    run({op: 'write', path: dsf, tags: {title: ''}});
    assert.strictEqual(run({op: 'read', path: dsf}).tags.title, '');
  });
  t('tags.py: null and lists are not written as text', function(){
    var r = run({op: 'write', path: dsf, tags: {title: null, artist: ['a'], album: true}});
    assert.ok(r.ok); assert.strictEqual(r.changed, false);
    assert.strictEqual(run({op: 'read', path: dsf}).tags.title, '');
  });
  t('tags.py: write, read and delete comment', function(){
    var r = run({op: 'write', path: dsf, tags: {comment: 'Live in Köln\nzweite Zeile'}});
    assert.ok(r.ok && r.changed); assert.strictEqual(r.before.comment, '');
    assert.strictEqual(run({op: 'read', path: dsf}).tags.comment, 'Live in Köln\nzweite Zeile');
    run({op: 'write', path: dsf, tags: {comment: ''}});
    assert.strictEqual(run({op: 'read', path: dsf}).tags.comment, '');
  });
  t('tags.py: compilation flag (ID3 TCMP) set, normalized and removed', function(){
    assert.strictEqual(run({op: 'read', path: dsf}).tags.compilation, '');
    var r = run({op: 'write', path: dsf, tags: {compilation: '1'}});
    assert.ok(r.ok && r.changed); assert.strictEqual(r.before.compilation, ''); assert.strictEqual(r.after.compilation, '1');
    assert.strictEqual(run({op: 'write', path: dsf, tags: {compilation: 'true'}}).changed, false);   /* same meaning */
    run({op: 'write', path: dsf, tags: {compilation: ''}});
    assert.strictEqual(run({op: 'read', path: dsf}).tags.compilation, '');
  });
  t('tags.py: album artist and date under a name MPD does not read (hidden)', function(){
    var mk2 = 'import sys\nsys.path.insert(0,%v)\nfrom mutagen.dsf import DSF\nfrom mutagen.id3 import TXXX,TDOR,TPE2\n' +
      'a=DSF(%f)\na.tags.add(TXXX(encoding=3,desc="ALBUM ARTIST",text=["Velvet Static"]))\na.tags.add(TDOR(encoding=3,text=["1999"]))\na.save()\n';
    cp.spawnSync(py, ['-c', mk2.replace('%v', JSON.stringify(path.join(__dirname, '..', 'tags', 'vendor'))).replace('%f', JSON.stringify(dsf))]);
    assert.deepStrictEqual(run({op: 'hidden', path: dsf}).found, {albumartist: ['TXXX:ALBUM ARTIST', 'Velvet Static'], date: ['TDOR', '1999']});
    run({op: 'write', path: dsf, tags: {albumartist: 'Velvet Static'}});                       /* usual field set: not hidden any more */
    assert.deepStrictEqual(run({op: 'hidden', path: dsf}).found, {date: ['TDOR', '1999']});
    /* FLAC: STREAMINFO only, then Vorbis comments "ALBUM ARTIST" and YEAR */
    var fl = path.join(root, 'USB', 'h.flac');
    var mk3 = 'import struct\nsi=struct.pack(">H H",4096,4096)+b"\\0"*6+bytes([0x0a,0xc4,0x42,0xf0,0,0,0,0])+b"\\0"*16\n' +
      'open(%f,"wb").write(b"fLaC"+bytes([0x80,0,0,34])+si)\nimport sys\nsys.path.insert(0,%v)\nfrom mutagen.flac import FLAC\n' +
      'a=FLAC(%f)\na.add_tags()\na.tags["ALBUM ARTIST"]="Aurora Kite"\na.tags["YEAR"]="2004"\na.tags["ORIGINALDATE"]="1977"\na.save()\n';
    cp.spawnSync(py, ['-c', mk3.replace(/%f/g, JSON.stringify(fl)).replace('%v', JSON.stringify(path.join(__dirname, '..', 'tags', 'vendor')))]);
    assert.deepStrictEqual(run({op: 'hidden', path: fl}).found, {albumartist: ['ALBUM ARTIST', 'Aurora Kite'], date: ['YEAR', '2004']});
  });
  var hk = {albumArtist: [{dir: 'USB', missing: true, files: [{uri: 'USB/t.dsf'}]}]}, puts = [];
  svc.hiddenKeys([{file: 'USB/t.dsf', album: 'Glass Hours', artist: 'Lumen Drift', albumartist: '', date: '', title: 'One', 'last-modified': 'x'},
                  {file: 'USB/h.flac', album: 'Paper Skies', artist: 'Aurora Kite', albumartist: '', date: '2004', title: 'Two', 'last-modified': 'y'}],
    hk, {get: function(){ return null; }, put: function(a, f, lm, k, v){ puts.push([f, k]); }}, function(){
      t('check: values under another name, per folder, only where MPD has none (date of h.flac is known, its album artist not asked)', function(){
        assert.deepStrictEqual(hk.hiddenKeys.map(function(a){ return [a.dir, a.count, a.found, a.fixes]; }), [['USB', 1,
          [{field: 'date', key: 'TDOR', value: '1999', n: 1}], [{uri: 'USB/t.dsf', tags: {date: '1999'}}]]]);
        assert.deepStrictEqual(puts, [['USB/t.dsf', 'hidden']]);       /* album artist was set above: only the date is left */
      });
    });
  t('tags.py: unsupported extension and missing file', function(){
    assert.strictEqual(run({op: 'read', path: path.join(root, 'USB', 'notes.txt')}).ok, false);
    assert.strictEqual(run({op: 'read', path: path.join(root, 'USB', 'nix.flac')}).ok, false);
  });

  t('tags.py: bitrate of lossy files (MP3 CBR, MP3 VBR with Xing header), FLAC refused', function(){
    /* MPEG-1 Layer III, 44.1 kHz, joint stereo: frames of 417 bytes at 128 kbps; VBR: an Xing frame first, then 40 frames (flags: frames, bytes, quality) */
    var mk4 = 'import struct\ndef fr(idx,size,body=b""):\n  return bytes([0xff,0xfb,(idx<<4),0x44])+body+b"\\0"*(size-4-len(body))\n' +
      'cbr=b"".join(fr(9,417) for _ in range(60))\nopen(%c,"wb").write(cbr)\n' +
      'frames=[fr(9,417)]*20+[fr(14,1044)]*20\nn=len(frames)\nbody=sum(len(f) for f in frames)\n' +
      'xing=fr(9,417,b"\\0"*32+b"Xing"+struct.pack(">IIII",11,n,body,78))\nopen(%v,"wb").write(xing+b"".join(frames))\n';
    var cbr = path.join(root, 'USB', 'c.mp3'), vbr = path.join(root, 'USB', 'v.mp3');
    cp.spawnSync(py, ['-c', mk4.replace('%c', JSON.stringify(cbr)).replace('%v', JSON.stringify(vbr))]);
    assert.deepStrictEqual(run({op: 'bitrate', path: cbr}), {ok: true, kbps: 128, vbr: false});
    var v = run({op: 'bitrate', path: vbr});
    assert.ok(v.ok && v.vbr, JSON.stringify(v)); assert.ok(v.kbps > 180 && v.kbps < 240, JSON.stringify(v));   /* half 128, half 320 */
    assert.strictEqual(run({op: 'bitrate', path: path.join(root, 'USB', 'Ärzte', 'a.flac')}).ok, false);
    assert.strictEqual(run({op: 'bitrate', path: path.join(root, 'USB', 'nix.mp3')}).ok, false);
  });
  t('tags.py: ReplayGain values from TXXX (any case), none without tags', function(){
    assert.deepStrictEqual(run({op: 'replaygain', path: dsf}), {ok: true, track: null, album: null, mqa: null});
    var set = 'import sys\nsys.path.insert(0, %v)\nfrom mutagen.dsf import DSF\nfrom mutagen.id3 import TXXX\n' +
      'a = DSF(%s)\na.tags.add(TXXX(encoding=3, desc="replaygain_track_gain", text=["-6.53 dB"]))\n' +
      'a.tags.add(TXXX(encoding=3, desc="REPLAYGAIN_ALBUM_GAIN", text=["+1.20 dB"]))\na.save()\n';
    cp.spawnSync(py, ['-c', set.replace('%v', JSON.stringify(path.join(__dirname, '..', 'tags', 'vendor'))).replace('%s', JSON.stringify(dsf))]);
    assert.deepStrictEqual(run({op: 'replaygain', path: dsf}), {ok: true, track: -6.53, album: 1.2, mqa: null});
  });

  /* cover: small JPEG (only header and filler bytes; mutagen does not check the content) */
  var jpgA = path.join(root, 'a.jpg'), jpgB = path.join(root, 'b.jpg');
  fs.writeFileSync(jpgA, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]));
  fs.writeFileSync(jpgB, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 2)]));
  var bak = path.join(root, 'bak', 'x');
  t('tags.py: without cover, cover_get returns no image', function(){
    var r = run({op: 'cover_get', path: dsf});
    assert.ok(r.ok); assert.strictEqual(r.data, undefined);
    assert.strictEqual(run({op: 'cover_has', path: dsf}).has, false);
  });
  t('tags.py: embed cover and read it back', function(){
    var r = run({op: 'cover_set', path: dsf, image: jpgA, mime: 'image/jpeg', backup: bak});
    assert.ok(r.ok && r.changed); assert.strictEqual(r.backup, null);
    var g = run({op: 'cover_get', path: dsf});
    assert.strictEqual(g.mime, 'image/jpeg');
    assert.ok(Buffer.from(g.data, 'base64').equals(fs.readFileSync(jpgA)));
    assert.strictEqual(run({op: 'cover_has', path: dsf}).has, true);
  });
  t('tags.py: same image changes nothing', function(){
    assert.strictEqual(run({op: 'cover_set', path: dsf, image: jpgA, backup: bak}).changed, false);
  });
  t('tags.py: replacing backs up the old cover, text tags are kept', function(){
    run({op: 'write', path: dsf, tags: {title: 'With Cover'}});
    var r = run({op: 'cover_set', path: dsf, image: jpgB, backup: bak});
    assert.ok(r.changed); assert.strictEqual(r.backup, bak + '.jpg');
    assert.ok(fs.readFileSync(r.backup).equals(fs.readFileSync(jpgA)));
    assert.ok(Buffer.from(run({op: 'cover_get', path: dsf}).data, 'base64').equals(fs.readFileSync(jpgB)));
    assert.strictEqual(run({op: 'read', path: dsf}).tags.title, 'With Cover');
  });
  t('tags.py: without image the cover is removed', function(){
    assert.ok(run({op: 'cover_set', path: dsf}).changed);
    assert.strictEqual(run({op: 'cover_get', path: dsf}).data, undefined);
  });
  /* a larger cover rewrites the whole FLAC: tags.py reports the bytes written, so the service paces the next file */
  t('tags.py: cover_set reports the bytes the drive takes (whole FLAC when it grows, little in place)', function(){
    var flac = path.join(root, 'USB', 'big.flac');
    var mkf = 'import struct\nsi=struct.pack(">HH",4096,4096)+b"\\0"*6+struct.pack(">Q",(44100<<44)|(1<<41)|(15<<36))+b"\\0"*16\n' +
      'open(%s,"wb").write(b"fLaC"+struct.pack(">I",(0x80<<24)|34)+si+b"\\xff"*300000)\n';
    cp.spawnSync(py, ['-c', mkf.replace('%s', JSON.stringify(flac))]);
    var big = path.join(root, 'big.jpg');
    fs.writeFileSync(big, Buffer.concat([fs.readFileSync(jpgA), Buffer.alloc(50000, 7)]));
    var r = run({op: 'cover_set', path: flac, image: big, mime: 'image/jpeg'});
    assert.ok(r.ok && r.changed, JSON.stringify(r));
    assert.strictEqual(r.bytes, fs.statSync(flac).size);                    /* file grew: all of it was rewritten */
    var same = path.join(root, 'same.jpg');                                  /* same size, other content: fits in place */
    var b = fs.readFileSync(big); b[b.length - 1] = 9; fs.writeFileSync(same, b);
    var size = fs.statSync(flac).size, r2 = run({op: 'cover_set', path: flac, image: same, mime: 'image/jpeg'});
    assert.ok(r2.changed); assert.strictEqual(fs.statSync(flac).size, size);
    assert.ok(r2.bytes < 100000, String(r2.bytes));
  });
  /* all embedded images out (DSF: MPD 0.20 ignores tags whose ID3 block is over 1 MB): saved into the folder first */
  function withImages(file) {
    var set = 'import sys\nsys.path.insert(0, %v)\nfrom mutagen.dsf import DSF\nfrom mutagen.id3 import APIC\n' +
      'a = DSF(%s)\na.tags.delall("APIC")\na.tags.add(APIC(encoding=3, mime="image/jpeg", type=3, desc=u"", data=open(%a,"rb").read()))\n' +
      'a.tags.add(APIC(encoding=3, mime="image/jpeg", type=4, desc=u"Back", data=open(%b,"rb").read()))\na.save()\n';
    cp.spawnSync(py, ['-c', set.replace('%v', JSON.stringify(path.join(__dirname, '..', 'tags', 'vendor'))).replace('%s', JSON.stringify(file))
      .replace('%a', JSON.stringify(jpgA)).replace('%b', JSON.stringify(jpgB))]);
  }
  t('tags.py: images_strip saves all images into the folder, removes them, images_restore puts them back', function(){
    var dir = path.join(root, 'strip'), f = path.join(dir, 's.dsf'), f2 = path.join(dir, 's2.dsf');
    fs.mkdirSync(dir); fs.writeFileSync(f, fs.readFileSync(dsf)); withImages(f); fs.writeFileSync(f2, fs.readFileSync(f));
    fs.writeFileSync(path.join(dir, 'folder.jpg'), 'another image');
    var r = run({op: 'images_strip', path: f, backup: path.join(root, 'bak', 'strip')});
    assert.ok(r.ok && r.changed); assert.strictEqual(r.images, 2);
    assert.deepStrictEqual(r.saved.map(function(x){ return path.basename(x); }), ['cover.jpg', 'back.jpg']);   /* folder.jpg taken */
    assert.ok(fs.readFileSync(path.join(dir, 'cover.jpg')).equals(fs.readFileSync(jpgA)));
    assert.strictEqual(fs.readFileSync(path.join(dir, 'folder.jpg'), 'utf8'), 'another image');           /* not overwritten */
    assert.strictEqual(run({op: 'cover_get', path: f}).data, undefined);
    assert.strictEqual(run({op: 'read', path: f}).tags.title, 'With Cover');                               /* text tags stay */
    assert.deepStrictEqual(run({op: 'images_strip', path: f2, backup: path.join(root, 'bak', 'strip2')}).saved, []);   /* same images: once */
    assert.strictEqual(run({op: 'images_strip', path: f, backup: path.join(root, 'bak', 'strip3')}).changed, false);
    assert.ok(run({op: 'images_restore', path: f, manifest: r.manifest}).ok);
    assert.ok(Buffer.from(run({op: 'cover_get', path: f}).data, 'base64').equals(fs.readFileSync(jpgA)));
  });
  t('tags.py: several jobs in one call, one error does not affect the others', function(){
    var r = run({op: 'batch', jobs: [{op: 'read', path: dsf}, {op: 'read', path: path.join(root, 'USB', 'nix.dsf')}, 'broken',
                                     {op: 'write', path: dsf, tags: {genre: 'Batch'}}]});
    assert.ok(r.ok); assert.strictEqual(r.results.length, 4);
    assert.strictEqual(r.results[0].tags.title, 'With Cover');
    assert.strictEqual(r.results[1].ok, false); assert.strictEqual(r.results[2].ok, false);
    assert.ok(r.results[3].changed);
    assert.strictEqual(run({op: 'read', path: dsf}).tags.genre, 'Batch');
  });

  /* service over HTTP: write folder.jpg, confirmation for an existing file, undo */
  var http = require('http');
  process.env.TAGS_LOG = path.join(root, 'log', 'changes.jsonl');
  function post(port, route, body, cb) {
    var req = http.request({port: port, path: route, method: 'POST', headers: {'X-Xplorio': '1'}}, function(res){
      var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){ cb(JSON.parse(d)); });
    });
    req.end(JSON.stringify(body));
  }
  var asyncTests = function(done){
    delete require.cache[require.resolve('../tags/tag-service.js')];
    process.env.PYTHON = py; process.env.MPC = 'true';
    var s2 = require('../tags/tag-service.js').server;
    s2.listen(0, function(){
      var port = s2.address().port, img = fs.readFileSync(jpgA).toString('base64');
      var folderJpg = path.join(root, 'USB', 'folder.jpg');
      post(port, '/cover', {uris: ['USB/t.dsf'], image: img, folder: true, embed: true}, function(r1){
        t('service: embed cover and create folder.jpg', function(){
          assert.ok(r1.ok && r1.batch); assert.ok(fs.existsSync(folderJpg));
          assert.strictEqual(r1.items[0].changed, true);
        });
        post(port, '/cover', {uris: ['USB/t.dsf'], image: fs.readFileSync(jpgB).toString('base64'), folder: true}, function(r2){
          t('service: existing folder.jpg only with overwrite', function(){
            assert.strictEqual(r2.ok, false); assert.deepStrictEqual(r2.exists, ['USB']);
          });
          post(port, '/cover', {uris: ['USB/t.dsf'], image: 'not-a-jpeg', folder: true}, function(r3){
            t('service: non-JPEG is rejected', function(){ assert.strictEqual(r3.ok, false); });
            var other = path.join(root, 'fremd.jpg');
            fs.writeFileSync(other, 'do not overwrite');
            fs.renameSync(folderJpg, folderJpg + '.echt'); fs.symlinkSync(other, folderJpg);
            post(port, '/cover', {uris: ['USB/t.dsf'], image: fs.readFileSync(jpgB).toString('base64'), folder: true, overwrite: true}, function(r5){
            t('service: folder.jpg as a link is not overwritten', function(){
              assert.strictEqual(r5.folders[0].ok, false);
              assert.strictEqual(fs.readFileSync(other, 'utf8'), 'do not overwrite');
            });
            fs.unlinkSync(folderJpg); fs.renameSync(folderJpg + '.echt', folderJpg);
            post(port, '/undo', {batch: r1.batch}, function(r4){
              t('service: undo removes folder.jpg and embedded cover', function(){
                assert.ok(r4.ok); assert.ok(!fs.existsSync(folderJpg));
                assert.strictEqual(run({op: 'cover_get', path: dsf}).data, undefined);
              });
              var dsf2 = path.join(root, 'USB', 't2.dsf');
              fs.writeFileSync(dsf2, fs.readFileSync(dsf));
              var b = 'stapel1', vorher = run({op: 'read', path: dsf}).tags.artist;
              post(port, '/write', {items: [{uri: 'USB/t.dsf', tags: {artist: 'New'}}], batch: b, scan: false}, function(w1){
                post(port, '/write', {items: [{uri: 'USB/t2.dsf', tags: {artist: 'New'}}], batch: b, scan: false}, function(w2){
                  t('service: writing in parts with a shared ID', function(){
                    assert.strictEqual(w1.batch, b); assert.strictEqual(w2.batch, b);
                    assert.strictEqual(w1.scan, null);
                    assert.strictEqual(run({op: 'read', path: dsf2}).tags.artist, 'New');
                  });
                  post(port, '/write', {items: [{uri: 'USB/t.dsf', tags: {}}], batch: '../x'}, function(w3){
                    t('service: invalid ID is rejected', function(){ assert.strictEqual(w3.ok, false); });
                    post(port, '/undo', {batch: b}, function(u){
                      t('service: undo restores all parts', function(){
                        assert.ok(u.ok);
                        assert.notStrictEqual(vorher, 'New');
                        assert.strictEqual(run({op: 'read', path: dsf}).tags.artist, vorher);
                        assert.strictEqual(run({op: 'read', path: dsf2}).tags.artist, vorher);
                      });
                      post(port, '/scan', {uris: ['USB/t.dsf', 'USB/t2.dsf']}, function(sc){
                        t('service: /scan rescans', function(){ assert.ok(sc.ok); assert.strictEqual(sc.scan, true); });
                        post(port, '/scan', {hold: true}, function(h1){
                          post(port, '/scan', {uris: ['USB/t.dsf']}, function(){
                            post(port, '/scan', {hold: false}, function(h2){
                              t('service: hold back scans (library check open) and scan on release', function(){
                                assert.strictEqual(h1.hold, true);
                                assert.strictEqual(h2.hold, false); assert.ok(h2.pending >= 1);
                              });
                              post(port, '/scan', {all: true}, function(all){
                              t('service: scan the whole library (button in the library check)', function(){ assert.ok(all.ok && all.scan); });
                              var ckFile = path.join(root, 'log', 'check.json');
                              fs.mkdirSync(path.dirname(ckFile), {recursive: true});
                              fs.writeFileSync(ckFile, JSON.stringify({at: 1, noCover: []}));
                              post(port, '/checkdone', {key: 'noCover|USB/A'}, function(d1){
                                post(port, '/checkdone', {}, function(d2){
                                  t('service: handled check entries are remembered until the next check', function(){
                                    assert.ok(d1.ok); assert.strictEqual(d2.ok, false);
                                    var ck = JSON.parse(fs.readFileSync(path.join(root, 'log', 'check-done.json'), 'utf8'));
                                    assert.deepStrictEqual(ck.done, {'noCover|USB/A': 1}); assert.strictEqual(ck.at, 1);
                                    assert.strictEqual(JSON.parse(fs.readFileSync(ckFile, 'utf8')).done, undefined);   /* result unchanged */
                                  });
                                  post(port, '/genreok', {dir: 'USB/A', tag: 'Rock', ok: true}, function(g1){
                                  post(port, '/genreok', {dir: 'USB/B', tag: 'Pop', ok: true}, function(g2){
                                  post(port, '/genreok', {dir: 'USB/B', tag: 'Pop', ok: false}, function(g3){
                                  post(port, '/genreok', {tag: 'Pop', ok: true}, function(g4){
                                    t('service: genre contradictions marked "fits" are remembered, and can be taken back', function(){
                                      assert.ok(g1.ok && g2.ok && g3.ok); assert.strictEqual(g4.ok, false);
                                      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, 'log', 'genre-ok.json'), 'utf8')), {'USB/A': 'Rock'});
                                    });
                                    var sdir = path.join(root, 'USB', 'Strip'), sf = path.join(sdir, 's.dsf');
                                    fs.mkdirSync(sdir); fs.writeFileSync(sf, fs.readFileSync(dsf)); withImages(sf);
                                    post(port, '/cover', {uris: ['USB/Strip/s.dsf'], strip: true}, function(st){
                                      t('service: strip images, saved into the folder', function(){
                                        assert.ok(st.ok && st.batch); assert.deepStrictEqual(st.saved, ['USB/Strip/folder.jpg', 'USB/Strip/back.jpg']);
                                        assert.strictEqual(run({op: 'cover_get', path: sf}).data, undefined);
                                      });
                                      post(port, '/undo', {batch: st.batch}, function(su){
                                        t('service: undo puts the images back and removes the saved files', function(){
                                          assert.ok(su.ok); assert.ok(!fs.existsSync(path.join(sdir, 'folder.jpg')));
                                          assert.ok(Buffer.from(run({op: 'cover_get', path: sf}).data, 'base64').equals(fs.readFileSync(jpgA)));
                                        });
                                        s2.close();
                                        artistTracks(done);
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
        });
      });
    });
  };
}
/* GET /artist?tracks=1 with a fake mpc: all search hits with title and album */
function artistTracks(done) {
  var http = require('http'), os = require('os');
  var fake = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mpc-')), 'mpc');
  fs.writeFileSync(fake, '#!/bin/sh\n[ "$4" = artist ] && printf \'USB/C/01.flac\\tSpliff\\tVarious Artists\\tCarbonara\\tNDW Hits\\nUSB/C/02.flac\\tSpliff feat. Nina\\t\\tDas Blech\\tNDW Hits\\n\'\nexit 0\n');
  fs.chmodSync(fake, 493);
  delete require.cache[require.resolve('../tags/tag-service.js')];
  process.env.MPC = fake;
  var s3 = require('../tags/tag-service.js').server;
  s3.listen(0, function(){
    http.get({port: s3.address().port, path: '/artist?tracks=1&name=Spliff'}, function(res){
      var d = ''; res.on('data', function(c){ d += c; }); res.on('end', function(){
        var r = JSON.parse(d);
        t('service: /artist?tracks=1 returns title and album', function(){
          assert.ok(r.ok); assert.strictEqual(r.tracks.length, 2);
          assert.deepStrictEqual(r.tracks[0], {file: 'USB/C/01.flac', artist: 'Spliff', albumartist: 'Various Artists', title: 'Carbonara', album: 'NDW Hits'});
          assert.strictEqual(r.tracks[1].artist, 'Spliff feat. Nina');
        });
        s3.close(); done();
      });
    });
  });
}
if (typeof asyncTests === 'function') asyncTests(function(){ console.log(n + ' tests'); });
else console.log(n + ' tests');
