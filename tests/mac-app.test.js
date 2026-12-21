/* Mac program (tools/mac/make-app.sh, xplorio-services.sh): bundle layout, settings, taking over the test setup.
   Runs the script without swiftc (XPLORIO_NO_SWIFT) and with a stand-in for mpd. */
var assert = require('assert');
var cp = require('child_process');
var fs = require('fs');
var os = require('os');
var path = require('path');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
var ROOT = path.join(__dirname, '..');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-mac-')); }
function make(dir, env) {
  var bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, {recursive: true});
  fs.writeFileSync(path.join(bin, 'mpd'), '#!/bin/sh\nexit 0\n', {mode: 0o755});
  var e = Object.assign({}, process.env, {HOME: path.join(dir, 'home'), PATH: bin + ':' + process.env.PATH, XPLORIO_NO_SWIFT: '1',
                                          XPLORIO_APPS: path.join(dir, 'apps'), XPLORIO_SUPPORT: path.join(dir, 'Application Support', 'Xplorio')}, env || {});
  fs.mkdirSync(e.HOME, {recursive: true});
  var r = cp.spawnSync('bash', [path.join(ROOT, 'tools', 'mac', 'make-app.sh')], {env: e, encoding: 'utf8'});
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  e.out = r.stdout;
  return e;
}
function conf(e) {
  var o = {};
  fs.readFileSync(path.join(e.XPLORIO_SUPPORT, 'xplorio.conf'), 'utf8').split('\n').forEach(function(l){
    var m = /^(\w+)="(.*)"$/.exec(l);
    if (m) o[m[1]] = m[2];
  });
  return o;
}

t('scripts are valid bash', function(){
  ['make-app.sh', 'xplorio-services.sh', 'xplorio-update.sh'].forEach(function(f){
    assert.strictEqual(cp.spawnSync('bash', ['-n', path.join(ROOT, 'tools', 'mac', f)]).status, 0, f);
  });
});

t('new setup: music folder as USB, MPD settings, program with the interface and settings links', function(){
  var d = tmp(), music = path.join(d, 'Musik');
  fs.mkdirSync(music);
  var e = make(d, {XPLORIO_MUSIC: music});
  var c = conf(e);
  assert.strictEqual(c.MPD_PORT, '6600');
  assert.strictEqual(fs.realpathSync(path.join(c.MUSIC_ROOT, 'USB')), fs.realpathSync(music));
  var mc = fs.readFileSync(c.MPD_CONF, 'utf8');
  assert.ok(mc.indexOf('music_directory "' + c.MUSIC_ROOT + '"') >= 0);
  assert.ok(/bind_to_address "127\.0\.0\.1"/.test(mc));
  assert.ok(/playlist_directory ".*mpd\/playlists"/.test(mc));
  var app = path.join(e.XPLORIO_APPS, 'Xplorio.app', 'Contents');
  assert.ok(/<key>CFBundleExecutable<\/key><string>Xplorio<\/string>/.test(fs.readFileSync(path.join(app, 'Info.plist'), 'utf8')));
  assert.ok(fs.existsSync(path.join(app, 'MacOS', 'Xplorio')));
  ['xplorio.html', 'web/js/player.js', 'tags/mpdplayer.js', 'server/xplorio-server.js', 'mac/xplorio-services.sh', 'mac/xplorio-update.sh', 'rotel/rotel-bridge.js', 'essentia/analyse.py'].forEach(function(f){
    assert.ok(fs.existsSync(path.join(app, 'Resources', 'xplorio', f)), f);
  });
  assert.ok(/PLAYER = 'mpd'/.test(fs.readFileSync(path.join(app, 'Resources', 'xplorio', 'web', 'config.local.js'), 'utf8')));
  assert.strictEqual(fs.realpathSync(path.join(app, 'Resources', 'xplorio.conf')), fs.realpathSync(path.join(e.XPLORIO_SUPPORT, 'xplorio.conf')));
});

t('rebuild keeps the folder Xplorio.app (a login item stays valid) and renews an existing autostart with the app path', function(){
  var d = tmp(), music = path.join(d, 'Musik');
  fs.mkdirSync(music);
  var agent = path.join(d, 'home', 'Library', 'LaunchAgents', 'local.xplorio.autostart.plist');
  var e = make(d, {XPLORIO_MUSIC: music, XPLORIO_LAUNCH_AGENT: agent});
  var appDir = path.join(e.XPLORIO_APPS, 'Xplorio.app'), ino = fs.statSync(appDir).ino;
  fs.writeFileSync(path.join(appDir, 'Contents', 'alt.txt'), 'alt');
  assert.ok(!fs.existsSync(agent));                                            /* no autostart unless switched on */
  fs.mkdirSync(path.dirname(agent), {recursive: true});
  fs.writeFileSync(agent, 'alt');
  make(d, {XPLORIO_MUSIC: music, XPLORIO_LAUNCH_AGENT: agent});
  assert.strictEqual(fs.statSync(appDir).ino, ino);
  assert.ok(!fs.existsSync(path.join(appDir, 'Contents', 'alt.txt')));          /* the contents are new */
  assert.ok(!fs.existsSync(path.join(appDir, 'Contents.alt')));
  assert.ok(fs.existsSync(path.join(appDir, 'Contents', 'MacOS', 'Xplorio')));
  var pl = fs.readFileSync(agent, 'utf8');
  assert.ok(pl.indexOf('<string>/usr/bin/open</string><string>' + appDir + '</string>') >= 0, pl);
  assert.ok(/<key>RunAtLoad<\/key><true\/>/.test(pl));
});

t('folder that already has INTERNAL/USB/NAS is used as it is', function(){
  var d = tmp(), music = path.join(d, 'Musik');
  fs.mkdirSync(path.join(music, 'INTERNAL'), {recursive: true});
  assert.strictEqual(conf(make(d, {XPLORIO_MUSIC: music})).MUSIC_ROOT, music);
});

t('test setup in ~/xplorio-mpd is taken over (library, port, history); own settings stay on a rebuild', function(){
  var d = tmp(), home = path.join(d, 'home'), x = path.join(home, 'xplorio-mpd');
  fs.mkdirSync(path.join(x, 'xplorio-daten'), {recursive: true});
  fs.writeFileSync(path.join(x, 'mpd.conf'), 'music_directory "/Users/a/xplorio-mpd/musik"\nport            "6611"\n');
  var e = make(d);
  var c = conf(e);
  assert.strictEqual(c.MPD_CONF, path.join(x, 'mpd.conf'));
  assert.strictEqual(c.MUSIC_ROOT, '/Users/a/xplorio-mpd/musik');
  assert.strictEqual(c.MPD_PORT, '6611');
  assert.strictEqual(c.TAGS_DATA, path.join(x, 'xplorio-daten'));
  assert.strictEqual((fs.readFileSync(path.join(x, 'mpd.conf'), 'utf8').match(/playlist_directory/g) || []).length, 1);
  var cl = path.join(e.XPLORIO_SUPPORT, 'config.local.js');
  fs.appendFileSync(cl, "window.APP_CONFIG.LANGUAGE = 'de';\n");
  make(d);
  assert.strictEqual((fs.readFileSync(path.join(x, 'mpd.conf'), 'utf8').match(/playlist_directory/g) || []).length, 1);   /* only once */
  var mc = fs.readFileSync(path.join(x, 'mpd.conf'), 'utf8');
  assert.strictEqual((mc.match(/type       "fifo"/g) || []).length, 1);                        /* VU meter output, only once */
  assert.ok(/name       "VU"[\s\S]*format     "44100:16:2"[\s\S]*enabled    "no"/.test(mc));
  var s = fs.readFileSync(cl, 'utf8');
  assert.ok(/LANGUAGE = 'de'/.test(s));
  assert.strictEqual((s.match(/PLAYER/g) || []).length, 1);
});

t('another program named Xplorio (Safari web app) is pointed out; the place of the new one is written down', function() {
  var d = tmp();
  var m = path.join(d, 'musik'); fs.mkdirSync(m);
  var web = path.join(d, 'home', 'Applications', 'Xplorio.app');
  fs.mkdirSync(web, {recursive: true});
  var pf = path.join(d, 'app-path');
  var e = make(d, {XPLORIO_MUSIC: m, XPLORIO_APP_PATH_FILE: pf});
  assert.ok(e.out.indexOf('anderes Programm') >= 0 && e.out.indexOf(web) >= 0, e.out);
  assert.strictEqual(fs.readFileSync(pf, 'utf8').trim(), path.join(d, 'apps', 'Xplorio.app'));
  fs.rmSync(web, {recursive: true});
  e = make(d);
  assert.ok(e.out.indexOf('anderes Programm') < 0, e.out);   /* only its own Xplorio.app: no warning */
});

console.log(n + ' tests passed');
