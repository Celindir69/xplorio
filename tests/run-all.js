/* Runs all *.test.js in this folder, several at once (each in its own process, own temp folders and ports).
   Usage: node tests/run-all.js            (as many at once as the computer has cores, at most 4)
          node tests/run-all.js --serial   (one after another, as before) */
var fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
var files = fs.readdirSync(__dirname).filter(function(f){ return /\.test\.js$/.test(f); }).sort();
var serial = process.argv.indexOf('--serial') >= 0;
var at = serial ? 1 : Math.max(1, Math.min(4, (os.cpus() || []).length));
var results = {}, failed = [], next = 0, running = 0, shown = 0;

/* results in alphabetical order, as soon as all before them are done */
function show() {
  while (shown < files.length && results[files[shown]]) {
    var f = files[shown], r = results[f];
    console.log((r.ok ? 'ok    ' : 'FAIL  ') + f + '  (' + r.good + ' ok' + (r.bad ? ', ' + r.bad + ' failed' : '') + ')');
    if (!r.ok) { failed.push(f); console.log(r.out); }
    shown++;
  }
  if (shown === files.length) {
    console.log(failed.length ? '\n' + failed.length + ' file(s) with failures' : '\nall tests passed');
    process.exit(failed.length ? 1 : 0);
  }
}
function start() {
  while (running < at && next < files.length) run(files[next++]);
}
function run(f) {
  running++;
  var out = '', c = cp.spawn(process.execPath, [path.join(__dirname, f)]);
  c.stdout.on('data', function(d){ out += d; });
  c.stderr.on('data', function(d){ out += d; });
  c.on('close', function(code){
    running--;
    results[f] = {ok: code === 0, out: out, good: (out.match(/^ok /gm) || []).length, bad: (out.match(/^FAIL /gm) || []).length};
    show();
    start();
  });
}
if (!files.length) show();
start();
