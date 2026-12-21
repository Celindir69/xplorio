/* Own lists without Volumio (tags/mpdlists.js): favourite tracks as an MPD playlist, favourite radio stations */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var ml = require('../tags/mpdlists.js');
var n = 0, pending = 0;
function ta(name, fn) { pending++; fn(function(){ n++; console.log('ok   ' + name); if (!--pending) console.log(n + ' tests passed'); }); }

function fakeMpd() {
  var pls = {};
  var m = function(cmds, cb){
    var err = null, res = cmds.map(function(c){
      var x;
      if ((x = /^listplaylist(info)? "(.*)"$/.exec(c))) {
        if (!pls[x[2]]) { err = new Error('No such playlist'); return []; }
        return [].concat.apply([], pls[x[2]].map(function(f){ return x[1] ? ['file: ' + f, 'Title: T ' + f] : ['file: ' + f]; }));
      }
      if ((x = /^playlistadd "(.*)" "(.*)"$/.exec(c))) { (pls[x[1]] = pls[x[1]] || []).push(x[2]); return []; }
      if ((x = /^playlistdelete "(.*)" (\d+)$/.exec(c))) { pls[x[1]].splice(+x[2], 1); return []; }
      if (c === 'listplaylists') return Object.keys(pls).map(function(k){ return 'playlist: ' + k; });
      if ((x = /^playlistclear "(.*)"$/.exec(c))) { pls[x[1]] = []; return []; }
      if ((x = /^rm "(.*)"$/.exec(c))) { if (!pls[x[1]]) err = new Error('No such playlist'); delete pls[x[1]]; return []; }
      if ((x = /^rename "(.*)" "(.*)"$/.exec(c))) { pls[x[2]] = pls[x[1]]; delete pls[x[1]]; return []; }
      return [];
    });
    setImmediate(function(){ cb(err, res); });
  };
  m.pls = pls;
  return m;
}
function items(r) { return r.navigation.lists[0].items; }

ta('favourite tracks: add once, list like Volumio\'s favourites, remove', function(done){
  var mpd = fakeMpd(), l = new ml.Lists({mpd: mpd, radioFile: '/nonexistent/x.json'});
  l.favourites(function(e0, r0){
    assert.deepStrictEqual(items(r0), []);                                     /* no playlist yet */
    l.favAdd('music-library/USB/A/1.flac', function(e){
      assert.ifError(e);
      l.favAdd('mnt/USB/A/1.flac', function(){                                 /* the same file: not twice */
        l.favAdd('http://radio/x', function(e2){
          assert.ok(e2);
          assert.deepStrictEqual(mpd.pls[ml.FAV], ['USB/A/1.flac']);
          l.favourites(function(e3, r){
            assert.strictEqual(items(r)[0].uri, 'music-library/USB/A/1.flac');
            assert.strictEqual(items(r)[0].title, 'T USB/A/1.flac');
            l.favRemove('music-library/USB/A/1.flac', function(){
              assert.deepStrictEqual(mpd.pls[ml.FAV], []);
              done();
            });
          });
        });
      });
    });
  });
});

ta('radio stations: add (http only, no duplicates), list as web radio, remove', function(done){
  var f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-radio-')), 'r.json');
  var l = new ml.Lists({mpd: fakeMpd(), radioFile: f});
  assert.strictEqual(l.radioAdd({title: 'X', uri: 'file:///etc/passwd'}).error, 'uri');
  assert.ok(l.radioAdd({title: 'SWR3', uri: 'http://swr3/live', albumart: 'javascript:x'}).ok);
  assert.ok(l.radioAdd({title: 'SWR3 neu', uri: 'http://swr3/live'}).ok);
  var it = items(l.radio());
  assert.deepStrictEqual(it, [{service: 'webradio', type: 'webradio', title: 'SWR3 neu', name: 'SWR3 neu', uri: 'http://swr3/live', albumart: ''}]);
  l.radioRemove('http://swr3/live');
  assert.deepStrictEqual(items(l.radio()), []);
  done();
});

ta('radio stations: next and previous station, round the end, none for other addresses', function(done){
  var f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-radio-')), 'r.json');
  var l = new ml.Lists({mpd: fakeMpd(), radioFile: f});
  l.radioAdd({title: 'C', uri: 'http://c/live'}); l.radioAdd({title: 'B', uri: 'http://b/live'}); l.radioAdd({title: 'A', uri: 'http://a/live'});
  assert.strictEqual(l.radioNext('http://a/live', 1).title, 'B');
  assert.strictEqual(l.radioNext('HTTPS://B/live/', 1).title, 'C');
  assert.strictEqual(l.radioNext('http://c/live', 1).title, 'A');
  assert.strictEqual(l.radioNext('http://a/live', -1).title, 'C');
  assert.strictEqual(l.radioNext('http://other/live', 1), null);
  assert.strictEqual(l.radioNext('Music/x.flac', 1), null);
  done();
});

ta('radio stations: own order, new ones on top, back to a position (Undo), move with the handle', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-radio-')), f = path.join(dir, 'r.json');
  function titles(l) { return items(l.radio()).map(function(x){ return x.title; }); }
  /* a file from before: shown alphabetically until now, so sorted that way once, then the own order stays */
  fs.writeFileSync(f, JSON.stringify([{title: 'WDR 2', uri: 'http://wdr2'}, {title: 'Bayern 3', uri: 'http://b3'}, {title: 'SWR3', uri: 'http://swr3'}]));
  var l = new ml.Lists({mpd: fakeMpd(), radioFile: f});
  assert.deepStrictEqual(titles(l), ['Bayern 3', 'SWR3', 'WDR 2']);
  assert.ok(fs.existsSync(f + '.order'));
  assert.ok(l.radioAdd({title: 'Antenne', uri: 'http://antenne'}).ok);
  assert.deepStrictEqual(titles(l), ['Antenne', 'Bayern 3', 'SWR3', 'WDR 2']);   /* new on top, not sorted in */
  assert.deepStrictEqual(l.radioMove(0, 3, 'http://antenne'), {ok: true});
  assert.deepStrictEqual(titles(l), ['Bayern 3', 'SWR3', 'WDR 2', 'Antenne']);
  assert.strictEqual(l.radioMove(0, 1, 'http://swr3').error, 'changed');            /* list changed elsewhere */
  assert.strictEqual(l.radioMove(0, 9, 'http://b3').error, 'pos');
  l.radioRemove('http://swr3');
  assert.ok(l.radioAdd({title: 'SWR3', uri: 'http://swr3', pos: 1}).ok);             /* Undo: where it was */
  assert.deepStrictEqual(titles(l), ['Bayern 3', 'SWR3', 'WDR 2', 'Antenne']);
  var l2 = new ml.Lists({mpd: fakeMpd(), radioFile: f});                             /* a new start does not sort again */
  assert.deepStrictEqual(titles(l2), ['Bayern 3', 'SWR3', 'WDR 2', 'Antenne']);
  done();
});

ta('classic playlists: names, create, add (other playlists too), smart ones untouched, remove, rename, delete', function(done){
  var mpd = fakeMpd(), l = new ml.Lists({mpd: mpd, radioFile: '/nonexistent/x.json', isSmart: function(n){ return n === 'Rock 80er'; }});
  ['', ' ', 'a/b', 'a\\b', 'x:y', 'what?', '.hidden', ml.FAV, new Array(122).join('x')].forEach(function(bad){ assert.strictEqual(ml.plName(bad), '', bad); });
  assert.strictEqual(ml.plName('  Sommer   2026 '), 'Sommer 2026');
  function api(b) { return new Promise(function(res){ assert.ok(l.plApi(b, res)); }); }
  assert.strictEqual(l.plApi({action: 'play'}, function(){}), false);
  mpd.pls['Rock 80er'] = ['X/1.flac']; mpd.pls[ml.FAV] = ['X/2.flac'];
  api({action: 'plCreate', name: 'Leer'}).then(function(r){
    assert.ok(r.ok);
    assert.deepStrictEqual(mpd.pls.Leer, []);
    return api({action: 'plCreate', name: 'Leer'});
  }).then(function(r){
    assert.strictEqual(r.error, 'exists');
    return api({action: 'plAdd', name: 'Mix', items: [{uri: 'music-library/A/1.flac', service: 'mpd', type: 'song'},
                                                      {uri: 'mnt/A/2.flac', service: 'mpd', type: 'song'}]});
  }).then(function(r){
    assert.deepStrictEqual(r, {ok: true, name: 'Mix', added: 2, skipped: 0});
    assert.deepStrictEqual(mpd.pls.Mix, ['A/1.flac', 'A/2.flac']);
    return api({action: 'plAdd', name: 'Mix', items: [{uri: 'playlists/Rock 80er', service: 'mpd'}]});
  }).then(function(r){
    assert.strictEqual(r.added, 1);
    assert.deepStrictEqual(mpd.pls.Mix, ['A/1.flac', 'A/2.flac', 'X/1.flac']);
    return api({action: 'plAdd', name: 'Rock 80er', items: [{uri: 'music-library/A/1.flac', service: 'mpd', type: 'song'}]});
  }).then(function(r){
    assert.strictEqual(r.error, 'smart');
    return api({action: 'plList'});
  }).then(function(r){
    assert.deepStrictEqual(r.lists, [{name: 'Leer', smart: false}, {name: 'Mix', smart: false}, {name: 'Rock 80er', smart: true}]);
    return api({action: 'plRemove', name: 'Mix', pos: 0, uri: 'music-library/A/2.flac'});   /* moved meanwhile: by the file */
  }).then(function(r){
    assert.ok(r.ok);
    assert.deepStrictEqual(mpd.pls.Mix, ['A/1.flac', 'X/1.flac']);
    return api({action: 'plRemove', name: 'Mix', pos: 0, uri: 'music-library/A/9.flac'});
  }).then(function(r){
    assert.strictEqual(r.error, 'gone');
    return api({action: 'plRename', name: 'Mix', to: 'Leer'});
  }).then(function(r){
    assert.strictEqual(r.error, 'exists');
    return api({action: 'plRename', name: 'Mix', to: 'Sommer'});
  }).then(function(r){
    assert.ok(r.ok && mpd.pls.Sommer && !mpd.pls.Mix);
    return api({action: 'plDelete', name: 'Rock 80er'});
  }).then(function(r){
    assert.strictEqual(r.error, 'smart');
    return api({action: 'plDelete', name: 'Sommer'});
  }).then(function(r){
    assert.ok(r.ok && !mpd.pls.Sommer);
    done();
  }).catch(function(e){ console.error(e); process.exit(1); });
});

ta('classic playlists: move a track (position checked against the file)', function(done){
  var mpd = fakeMpd(), l = new ml.Lists({mpd: mpd, radioFile: '/nonexistent/x.json'});
  var orig = mpd;
  mpd = function(cmds, cb){
    var m;
    if (cmds.length === 1 && (m = /^playlistmove "(.*)" (\d+) (\d+)$/.exec(cmds[0]))) {
      var a = orig.pls[m[1]], x = a.splice(+m[2], 1)[0]; a.splice(+m[3], 0, x);
      return setImmediate(function(){ cb(null, [[]]); });
    }
    orig(cmds, cb);
  };
  l.o.mpd = mpd;
  orig.pls.Mix = ['A/1.flac', 'A/2.flac', 'A/3.flac'];
  l.plApi({action: 'plMove', name: 'Mix', from: 0, to: 2, uri: 'music-library/A/1.flac'}, function(r){
    assert.ok(r.ok);
    assert.deepStrictEqual(orig.pls.Mix, ['A/2.flac', 'A/3.flac', 'A/1.flac']);
    l.plApi({action: 'plMove', name: 'Mix', from: 0, to: 1, uri: 'music-library/A/9.flac'}, function(r2){
      assert.strictEqual(r2.error, 'gone');
      done();
    });
  });
});
