/* channels of DSD files from the header (tags/dsdprobe.js) and in the album versions */
var assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
var dsd = require('../tags/dsdprobe.js'), duplicates = require('../tags/duplicates.js'), n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

function dsf(ch) {                                         /* "DSD " chunk 28 bytes + "fmt " chunk 52 bytes */
  var b = Buffer.alloc(92);
  b.write('DSD ', 0, 'latin1'); b.writeUInt32LE(28, 4);
  b.write('fmt ', 28, 'latin1'); b.writeUInt32LE(52, 32); b.writeUInt32LE(1, 40); b.writeUInt32LE(0, 44);
  b.writeUInt32LE(ch === 6 ? 7 : 2, 48); b.writeUInt32LE(ch, 52); b.writeUInt32LE(2822400, 56); b.writeUInt32LE(1, 60);
  return b;
}
function dff(ch) {
  var chnl = Buffer.alloc(12 + 2 + ch * 4);
  chnl.write('CHNL', 0, 'latin1'); chnl.writeUInt32BE(2 + ch * 4, 8); chnl.writeUInt16BE(ch, 12);
  var fs_ = Buffer.alloc(16); fs_.write('FS  ', 0, 'latin1'); fs_.writeUInt32BE(4, 8); fs_.writeUInt32BE(2822400, 12);
  var prop = Buffer.concat([Buffer.from('PROP', 'latin1'), Buffer.alloc(8), Buffer.from('SND ', 'latin1'), fs_, chnl]);
  var ver = Buffer.alloc(16); ver.write('FVER', 0, 'latin1'); ver.writeUInt32BE(4, 8);
  return Buffer.concat([Buffer.from('FRM8', 'latin1'), Buffer.alloc(8), Buffer.from('DSD ', 'latin1'), ver, prop]);
}

t('header: DSF and DFF, stereo and 5.1; anything else 0', function(){
  assert.strictEqual(dsd.channelsOf(dsf(2)), 2);
  assert.strictEqual(dsd.channelsOf(dsf(6)), 6);
  assert.strictEqual(dsd.channelsOf(dff(2)), 2);
  assert.strictEqual(dsd.channelsOf(dff(6)), 6);
  assert.strictEqual(dsd.channelsOf(Buffer.from('fLaC0000000000000000', 'latin1')), 0);
  assert.strictEqual(dsd.channelsOf(Buffer.alloc(0)), 0);
});

var root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsd-'));
['USB/SACD-2Ch/Chaos', 'USB/SACD-5.1Ch/Chaos/6ch'].forEach(function(d){ fs.mkdirSync(path.join(root, d), {recursive: true}); });
fs.writeFileSync(path.join(root, 'USB/SACD-2Ch/Chaos/01.dsf'), dsf(2));
fs.writeFileSync(path.join(root, 'USB/SACD-5.1Ch/Chaos/6ch/01.dsf'), dsf(6));
var songs = [
  {file: 'USB/SACD-2Ch/Chaos/01.dsf', album: 'Chaos', albumartist: 'Al', format: '', time: '300'},
  {file: 'USB/SACD-2Ch/Chaos/02.dsf', album: 'Chaos', albumartist: 'Al', format: '', time: '300'},
  {file: 'USB/SACD-5.1Ch/Chaos/6ch/01.dsf', album: 'Chaos', albumartist: 'Al', format: '', time: '300'},
  {file: 'USB/X/01.dsf', album: 'X', albumartist: 'B', format: 'dsd64:2', time: '300'},
  {file: 'USB/Gone/01.dsf', album: 'Gone', albumartist: 'B', format: '', time: '300'}
];
dsd.fixChannels(songs, root, function(){
  t('without MPD format: one file per folder read, all songs of the folder get it; with format or unreadable: untouched', function(){
    assert.deepStrictEqual(songs.map(function(s){ return s.channels; }), [2, 2, 6, undefined, undefined]);
  });
  t('the two SACD versions differ: 2.0 and 5.1', function(){
    var v = duplicates.find(songs, function(x){ return x.toLowerCase(); })[0].versions;
    assert.deepStrictEqual(v.map(function(x){ return [x.dirs[0], x.ch]; }).sort(), [['USB/SACD-2Ch/Chaos', 2], ['USB/SACD-5.1Ch/Chaos/6ch', 6]]);
  });
  console.log(n + ' checks');
});
