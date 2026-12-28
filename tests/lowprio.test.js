/* Low priority for background work (tags/lowprio.js): Mac taskpolicy + nice, Linux nice + ionice, Windows below normal */
var assert = require('assert');
var lp = require('../tags/lowprio.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function has(list) { return function(f){ return list.indexOf(f) >= 0; }; }

t('Mac: taskpolicy -b (background class) and nice, nice alone without taskpolicy', function(){
  assert.deepStrictEqual(lp.wrap('py', ['a', 'b'], {platform: 'darwin', exists: has(['/usr/sbin/taskpolicy'])}),
    ['/usr/sbin/taskpolicy', ['-b', 'nice', '-n', '15', 'py', 'a', 'b']]);
  assert.deepStrictEqual(lp.wrap('py', ['a'], {platform: 'darwin', exists: has([])}), ['nice', ['-n', '15', 'py', 'a']]);
});

t('Linux: nice and ionice -c3 (disk only when idle), nice alone without ionice', function(){
  assert.deepStrictEqual(lp.wrap('rsgain', ['easy'], {platform: 'linux', exists: has(['/usr/bin/ionice'])}),
    ['nice', ['-n', '15', '/usr/bin/ionice', '-c3', 'rsgain', 'easy']]);
  assert.deepStrictEqual(lp.wrap('rsgain', ['easy'], {platform: 'linux', exists: has([])}), ['nice', ['-n', '15', 'rsgain', 'easy']]);
});

t('Windows: command unchanged, lower() sets below normal for the started process', function(){
  assert.deepStrictEqual(lp.wrap('rsgain.exe', ['easy'], {platform: 'win32'}), ['rsgain.exe', ['easy']]);
  var got = [];
  assert.strictEqual(lp.lower(42, {platform: 'win32', setPriority: function(pid, p){ got.push([pid, p]); }}), true);
  assert.deepStrictEqual(got, [[42, 10]]);
  assert.strictEqual(lp.lower(42, {platform: 'darwin', setPriority: function(){ throw new Error('not here'); }}), false);
  assert.strictEqual(lp.lower(0, {platform: 'win32', setPriority: function(){}}), false);
  assert.strictEqual(lp.lower(42, {platform: 'win32', setPriority: function(){ throw new Error('gone'); }}), false);
});

t('Windows: higher() puts MPD to above normal, elsewhere nothing', function(){
  var got = [];
  assert.strictEqual(lp.higher(7, {platform: 'win32', setPriority: function(pid, p){ got.push([pid, p]); }}), true);
  assert.deepStrictEqual(got, [[7, -7]]);
  assert.strictEqual(lp.higher(7, {platform: 'linux', setPriority: function(){}}), false);
});

t('whenIdle: waits while hold() says busy, asks again after holdMs; without hold at once', function(){
  var ran = 0, asks = 0;
  lp.whenIdle({}, function(){ ran++; });
  lp.whenIdle(null, function(){ ran++; });
  assert.strictEqual(ran, 2);
  var opts = {holdMs: 1, hold: function(cb){ asks++; cb(asks < 3); }};
  lp.whenIdle(opts, function(){ ran++; });
  assert.strictEqual(ran, 2);                                      /* not yet: music plays */
  setTimeout(function(){                                           /* its own timer is unref'd */
    assert.strictEqual(ran, 3);
    assert.strictEqual(asks, 3);                                   /* playing twice, then idle */
    console.log('ok   whenIdle: went on after playback stopped');
  }, 100);
});

console.log(n + ' tests passed');
