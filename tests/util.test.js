/* tags/util.js: the small helpers shared by the tag service's modules */
var assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
var u = require('../tags/util.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'util-'));
t('mkdirs: makes every part, again without error; strict throws where a file is in the way', function(){
  u.mkdirs(path.join(dir, 'a', 'b', 'c'));
  u.mkdirs(path.join(dir, 'a', 'b', 'c'));
  assert.ok(u.isDir(path.join(dir, 'a', 'b', 'c')));
  fs.writeFileSync(path.join(dir, 'f'), '');
  u.mkdirs(path.join(dir, 'f', 'x'));                     /* lenient: quiet */
  assert.throws(function(){ u.mkdirs(path.join(dir, 'f', 'x'), true); });
});
t('children sorted, [] when missing; exists sees a broken link, isDir does not', function(){
  fs.writeFileSync(path.join(dir, 'a', 'z'), ''); fs.writeFileSync(path.join(dir, 'a', 'm'), '');
  assert.deepStrictEqual(u.children(path.join(dir, 'a')), ['b', 'm', 'z']);
  assert.deepStrictEqual(u.children(path.join(dir, 'nix')), []);
  fs.symlinkSync(path.join(dir, 'weg'), path.join(dir, 'kaputt'));
  assert.strictEqual(u.exists(path.join(dir, 'kaputt')), true);
  assert.strictEqual(u.isDir(path.join(dir, 'kaputt')), false);
  assert.ok(u.lstat(path.join(dir, 'kaputt')).isSymbolicLink());
  assert.strictEqual(u.lstat(path.join(dir, 'nix')), null);
});
t('rmrf: removes a tree, a link but not what it points to', function(){
  fs.mkdirSync(path.join(dir, 'ziel')); fs.writeFileSync(path.join(dir, 'ziel', 'bleibt'), '');
  fs.symlinkSync(path.join(dir, 'ziel'), path.join(dir, 'a', 'link'));
  u.rmrf(path.join(dir, 'a'));
  assert.ok(!u.exists(path.join(dir, 'a')));
  assert.ok(fs.existsSync(path.join(dir, 'ziel', 'bleibt')));
  u.rmrf(path.join(dir, 'nix'));                          /* missing: nothing happens */
});
t('mpdQuote escapes \\ and "; decode gives broken text back', function(){
  assert.strictEqual(u.mpdQuote('a "b" \\c'), '"a \\"b\\" \\\\c"');
  assert.strictEqual(u.mpdQuote(5), '"5"');
  assert.strictEqual(u.decode('%C3%84rzte'), 'Ärzte');
  assert.strictEqual(u.decode('100%'), '100%');
});
console.log(n + ' checks');
