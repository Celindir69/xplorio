/* Mac installer (tools/mac/install.sh): which package manager it takes, what it installs, and the whole run with
   make-app.sh. Runs on any system: stand-ins for brew, port, mpd, mpc and node, the macOS version from XPLORIO_MACOS,
   XPLORIO_DRYRUN shows the steps instead of running them, XPLORIO_NO_SWIFT builds the app without swiftc. */
var assert = require('assert');
var cp = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var ROOT = path.join(__dirname, '..');
var SCRIPT = path.join(ROOT, 'tools', 'mac', 'install.sh');

/* have: {mpd, mpc, brew, port: true, node: major version}; env: extra; args: script arguments */
function run(have, env, args, script) {
  var d = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-macinst-')), bin = path.join(d, 'bin');
  fs.mkdirSync(bin);
  ['mpd', 'mpc', 'brew', 'port'].forEach(function(c){
    if (have[c]) fs.writeFileSync(path.join(bin, c), '#!/bin/sh\nexit 0\n', {mode: 0o755});
  });
  if (have.node) fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\nprintf ' + have.node + '\n', {mode: 0o755});
  var e = Object.assign({}, process.env, {PATH: bin + ':/usr/bin:/bin', HOME: path.join(d, 'home'), XPLORIO_NO_SWIFT: '1',
                                          XPLORIO_DRYRUN: '1', XPLORIO_MACOS: '15.5', XPLORIO_ARM: '1', XPLORIO_ALLOW_ROOT: '1', XPLORIO_PM_PATH: ''}, env || {});
  fs.mkdirSync(e.HOME);
  var r = cp.spawnSync('bash', [script || SCRIPT, '--yes'].concat(args || []), {env: e, encoding: 'utf8', input: ''});
  r.out = r.stdout + r.stderr;
  r.dir = d;
  return r;
}

t('script is valid bash', function(){
  assert.strictEqual(cp.spawnSync('bash', ['-n', SCRIPT]).status, 0);
});

t('everything there: installs nothing, goes on to make-app.sh', function(){
  var r = run({mpd: 1, mpc: 1, node: 22});
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(!/Es fehlen/.test(r.out) && !/\+ (brew|sudo port)/.test(r.out), r.out);
  assert.ok(/make-app\.sh/.test(r.out));
});

t('only Homebrew there: installs the missing ones with brew', function(){
  var r = run({brew: 1, node: 22}, {XPLORIO_ARM: '0', XPLORIO_MACOS: '13.7'});
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(/Es fehlen: mpd mpc$/m.test(r.out), r.out);
  assert.ok(/^\+ brew install +mpd mpc$/m.test(r.out), r.out);
  assert.ok(!/port/.test(r.out.replace(/Hinweis.*$/gm, '')), r.out);
});

t('only MacPorts there: mpd and mpc with port, Node.js as nodejs22', function(){
  var r = run({port: 1, mpc: 1, node: 16});
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(/Es fehlen: mpd node$/m.test(r.out), r.out);
  assert.ok(/^\+ sudo port -N install +mpd$/m.test(r.out), r.out);
  assert.ok(/^\+ sudo port -N install nodejs22$/m.test(r.out), r.out);
  assert.ok(!/brew install/.test(r.out), r.out);
});

t('both there: --yes takes the fitting one, --brew / --port choose', function(){
  var a = run({brew: 1, port: 1}, {XPLORIO_ARM: '1', XPLORIO_MACOS: '26.1'});
  assert.ok(/^\+ brew install +mpd mpc node$/m.test(a.out), a.out);
  var b = run({brew: 1, port: 1}, {XPLORIO_ARM: '0', XPLORIO_MACOS: '15.5'});
  assert.ok(/^\+ sudo port -N install +mpd mpc$/m.test(b.out), b.out);
  var c = run({brew: 1, port: 1}, {XPLORIO_ARM: '1', XPLORIO_MACOS: '26.1'}, ['--port']);
  assert.ok(/sudo port -N install/.test(c.out) && !/brew install/.test(c.out), c.out);
});

t('neither there: Homebrew on Apple silicon with macOS 15 or newer', function(){
  var r = run({}, {XPLORIO_ARM: '1', XPLORIO_MACOS: '15.1'});
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(/passt Homebrew/.test(r.out), r.out);
  assert.ok(/Homebrew\/install\/HEAD\/install\.sh/.test(r.out), r.out);
  assert.ok(/^\+ brew install +mpd mpc node$/m.test(r.out), r.out);
});

t('neither there: MacPorts on an Intel Mac and on old macOS', function(){
  [['0', '15.5', '15-Sequoia'], ['1', '14.6', '14-Sonoma'], ['0', '10.13.6', '10.13-HighSierra']].forEach(function(v){
    var r = run({}, {XPLORIO_ARM: v[0], XPLORIO_MACOS: v[1]});
    assert.strictEqual(r.status, 0, v + r.out);
    assert.ok(/passt MacPorts/.test(r.out), v + r.out);
    assert.ok(r.out.indexOf('MacPorts-…-' + v[2] + '.pkg') >= 0, v + r.out);
    assert.ok(/Installiere MacPorts/.test(r.out) && !/brew install/.test(r.out), v + r.out);
  });
});

t('a whole run from the Xplorio folder: builds the app with the music folder from --music', function(){
  var d = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-macinst-')), music = path.join(d, 'Musik');
  fs.mkdirSync(music);
  var sup = path.join(d, 'Application Support', 'Xplorio'), apps = path.join(d, 'apps');
  var r = run({mpd: 1, mpc: 1, node: 22}, {XPLORIO_DRYRUN: '', XPLORIO_SUPPORT: sup, XPLORIO_APPS: apps}, ['--music', music]);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(/Nehme Xplorio aus/.test(r.out), r.out);
  assert.ok(fs.existsSync(path.join(apps, 'Xplorio.app', 'Contents', 'Resources', 'xplorio', 'xplorio.html')));
  var c = fs.readFileSync(path.join(sup, 'xplorio.conf'), 'utf8');
  var root = /MUSIC_ROOT="(.*)"/.exec(c)[1];
  assert.strictEqual(fs.realpathSync(path.join(root, 'USB')), fs.realpathSync(music));
});

t('loaded from GitHub (a Zip): builds the app and notes the version for the update', function(){
  var d = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-macinst-')), music = path.join(d, 'Musik');
  fs.mkdirSync(music);
  // the Zip as GitHub sends it: one folder, the commit in the comment
  var zip = path.join(d, 'x.zip'), sha = 'abcdef0123456789abcdef0123456789abcdef01';
  var py = 'import os,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],"w")\nfor b,ds,fs in os.walk(sys.argv[2]):\n' +
           '  ds[:]=[x for x in ds if x not in (".git","node_modules")]\n' +
           '  for f in fs:\n    p=os.path.join(b,f); z.write(p,os.path.join("xplorio-main",os.path.relpath(p,sys.argv[2])))\n' +
           'z.comment=sys.argv[3].encode(); z.close()\n';
  var pr = cp.spawnSync('python3', ['-I', '-c', py, zip, ROOT, sha], {encoding: 'utf8'});
  if (pr.status !== 0) { console.log('skip zip test (no python3)'); return; }
  var copy = path.join(d, 'xplorio-mac.sh');
  fs.copyFileSync(SCRIPT, copy);
  var sup = path.join(d, 'Application Support', 'Xplorio'), apps = path.join(d, 'apps');
  var e = {XPLORIO_DRYRUN: '', XPLORIO_SUPPORT: sup, XPLORIO_APPS: apps, XPLORIO_ZIP_URL: 'file://' + zip};
  var r = run({mpd: 1, mpc: 1, node: 22}, e, ['--music', music, '--branch', 'test'], copy);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(/Lade Xplorio \(test\)/.test(r.out), r.out);
  assert.ok(fs.existsSync(path.join(apps, 'Xplorio.app', 'Contents', 'Resources', 'xplorio', 'mac', 'xplorio-update.sh')));
  var u = JSON.parse(fs.readFileSync(path.join(sup, 'update.json'), 'utf8'));
  assert.strictEqual(u.sha, sha); assert.strictEqual(u.branch, 'test'); assert.strictEqual(u.ok, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(sup, 'update-settings.json'), 'utf8')).branch, 'test');
});

t('not as root, and not on Linux', function(){
  var r = cp.spawnSync('bash', [SCRIPT, '--yes'], {env: Object.assign({}, process.env, {XPLORIO_MACOS: ''}), encoding: 'utf8'});
  if (os.platform() !== 'darwin') assert.ok(r.status === 1 && /für den Mac|normaler Benutzer/.test(r.stderr), r.stderr);
});

console.log(n + ' tests passed');
