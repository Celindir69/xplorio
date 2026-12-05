/* Qobuz and HIGHRESAUDIO without Volumio (tags/qobuz/, tags/hra/, tags/streamkit.js): sign-in, search, browse,
   queue entries and the redirector MPD plays through. Both services are mocked. */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var qobuz = require('../tags/qobuz/service.js');
var qapi = require('../tags/qobuz/api.js');
var hra = require('../tags/hra/service.js');
var kit = require('../tags/streamkit.js');
var streaming = require('../web/js/streaming.js');

var n = 0, queue = [];
function t(name, fn) { queue.push([name, fn]); }
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'qobuz-')); }
function resp(status, body, text) {
  return Promise.resolve({status: status, ok: status < 300, json: function(){ return body === undefined ? Promise.reject(new Error('no json')) : Promise.resolve(body); },
    text: function(){ return Promise.resolve(text || ''); }});
}
var quiet = {info: function(){}, warn: function(){}, error: function(){}};
function b64(s) { return Buffer.from(s).toString('base64'); }

/* a bundle.js shaped like Qobuz' web player: app ID, two seeds with info/extras, the OAuth key */
var SECRET = 'abcdef0123456789abcdef0123456789';
function bundle() {
  var enc = b64(SECRET) + 'Z'.repeat(44);                     /* base64 of the secret, then 44 characters the player drops */
  var bad = b64('wrongwrongwrongwrongwrongwrong12') + 'Z'.repeat(44);
  return 'x=1;production:{api:{appId:"123456789",appSecret:"' + 'f'.repeat(32) + '"}};' +
    'a.initialSeed("' + bad.slice(0, 10) + '",window.utimezone.london);' +
    'b.initialSeed("' + enc.slice(0, 10) + '",window.utimezone.berlin);' +
    'name:"Europe/Berlin",info:"' + enc.slice(10, 20) + '",extras:"' + enc.slice(20) + '";' +
    'name:"Europe/London",info:"' + bad.slice(10, 20) + '",extras:"' + bad.slice(20) + '";' +
    'privateKey: "PrivKey42"';
}

function fakeQobuz(st) {
  return function(url, opts){
    url = String(url); opts = opts || {};
    if (url === 'https://play.qobuz.com/login') return resp(200, undefined, '<html><script src="/resources/7.1.2-b011/bundle.js"></script>');
    if (/\/bundle\.js$/.test(url)) return resp(200, undefined, bundle());
    var u = new URL(url), m = u.pathname.replace('/api.json/0.2/', '');
    var params = opts.body && /urlencoded/.test((opts.headers || {})['Content-Type'] || '') ? new URLSearchParams(opts.body) : u.searchParams;
    st.calls.push(m);
    if (m === 'oauth/callback') {
      assert.strictEqual(u.searchParams.get('private_key'), 'PrivKey42');
      return u.searchParams.get('code') === 'goodcode' ? resp(200, {token: 'tok'}) : resp(400, {status: 'error', message: 'bad code'});
    }
    if (m === 'user/login') {
      assert.strictEqual(opts.headers['X-User-Auth-Token'], 'tok');
      return resp(200, {user_auth_token: 'tok2', user: {id: 77, display_name: 'Celi', credential: {parameters: st.free ? null : {short_label: 'Studio'}}}});
    }
    if ((opts.headers || {})['X-User-Auth-Token'] !== 'tok2') return resp(401, {status: 'error', message: 'auth'});
    if (m === 'catalog/search') return resp(200, {
      artists: {items: [{id: 1, name: 'Miles Davis', image: {large: 'https://img/1.jpg'}}]},
      albums: {items: [{id: 'alb1', title: 'Kind of Blue', version: 'Remastered', artist: {id: 1, name: 'Miles Davis'}, image: {large: 'https://img/a.jpg'}, release_date_original: '1959-08-17', hires_streamable: true, maximum_bit_depth: 24, maximum_sampling_rate: 192}]},
      playlists: {items: []},
      tracks: {items: [{id: 11, title: 'So What', duration: 562, performer: {id: 1, name: 'Miles Davis'}, album: {title: 'Kind of Blue', image: {large: 'https://img/a.jpg'}}},
                       {id: 12, title: 'Gone', streamable: false, performer: {id: 1, name: 'Miles Davis'}}]}});
    if (m === 'album/get') return resp(200, {id: 'alb1', title: 'Kind of Blue', artist: {id: 1, name: 'Miles Davis'}, image: {large: 'https://img/a.jpg'},
      tracks: {items: [{id: 11, title: 'So What', duration: 562, track_number: 1, performer: {name: 'Miles Davis'}}, {id: 13, title: 'Freddie Freeloader', duration: 586, track_number: 2, performer: {name: 'Miles Davis'}}]}});
    if (m === 'track/getFileUrl') {
      var sig = qapi.md5('trackgetFileUrlformat_id' + params.get('format_id') + 'intentstreamtrack_id' + params.get('track_id') + params.get('request_ts') + SECRET);
      st.sigTries = (st.sigTries || 0) + 1;
      if (params.get('request_sig') !== sig) return resp(400, {status: 'error', message: 'Invalid Request Signature'});
      if (params.get('track_id') === '14') return resp(200, {track_id: 14, restrictions: [{code: 'TrackRestrictedByRightHolders'}]});
      st.format = params.get('format_id');
      return resp(200, {url: 'https://streaming.qobuz.example/' + params.get('track_id') + '.flac?sig=1', format_id: 27});
    }
    return resp(404, {status: 'error'});
  };
}
var redirs = [];                                            /* stopped at the end, so the test ends */
function redirector() { var r = new kit.Redirector({port: 0, logger: quiet}); redirs.push(r); return r; }
function qservice(st) {
  var redir = redirector();
  return new qobuz.QobuzService({dataDir: tmp(), fetch: fakeQobuz(st), redirector: redir, logger: quiet});
}
function get(u) {
  return new Promise(function(res, rej){ http.get(u, function(r){ r.resume(); res({status: r.statusCode, location: r.headers.location}); }).on('error', rej); });
}

t('bundle: app ID, the secrets (the one that signs right among them) and the OAuth key', function(){
  var k = qapi.parseBundle(bundle());
  assert.strictEqual(k.appId, '123456789');
  assert.strictEqual(k.privateKey, 'PrivKey42');
  assert.ok(k.secrets.indexOf(SECRET) >= 0, JSON.stringify(k.secrets));
});

t('Qobuz sign-in: link to Qobuz, code back (via the tag service or pasted), account and plan', function(){
  var st = {calls: []}, s = qservice(st);
  return s.handle({action: 'login', redirect: 'https://evil.example/x'}).then(function(r){
    assert.strictEqual(r.error, 'value');
    return s.handle({action: 'login', redirect: 'http://192.168.1.5:8766/mpd/qobuz/oauth'});
  }).then(function(r){
    assert.strictEqual(r.loggedIn, false);
    assert.ok(/^https:\/\/www\.qobuz\.com\/signin\/oauth\?ext_app_id=123456789&redirect_url=http%3A%2F%2F192\.168\.1\.5%3A8766%2Fmpd%2Fqobuz%2Foauth$/.test(r.login.url), r.login.url);
    return s.oauthCallback({code: 'badcode'});
  }).then(function(ok){
    assert.strictEqual(ok, false);
    return s.handle({action: 'code', code: 'http://192.168.1.5:8766/mpd/qobuz/oauth?code=goodcode'});
  }).then(function(r){
    assert.strictEqual(r.loggedIn, true);
    assert.strictEqual(r.username, 'Celi');
    assert.strictEqual(r.plan, 'Studio');
    assert.strictEqual(r.login, null);
    assert.strictEqual(r.error, '');
    return s.handle({action: 'code', code: 'badcode'});        /* the page loaded once more with a used code */
  }).then(function(r){
    assert.strictEqual(r.loggedIn, true);
    assert.strictEqual(r.error, '', 'no error under a sign-in that worked');
    return s.handle({action: 'logout'});
  }).then(function(r){ assert.strictEqual(r.loggedIn, false); return s.oauthCallback({code: 'goodcode'}); })
    .then(function(ok){ assert.strictEqual(ok, false, 'a code without a started sign-in is ignored'); });
});

t('Qobuz free account: refused with its own message', function(){
  var st = {calls: [], free: true}, s = qservice(st);
  return s.handle({action: 'login', redirect: 'http://localhost:8766/mpd/qobuz/oauth'}).then(function(){
    return s.oauthCallback({code_autorisation: 'goodcode'});
  }).then(function(ok){ assert.strictEqual(ok, false); return s.status(); }).then(function(r){ assert.strictEqual(r.error, 'free'); });
});

function signedIn(st) {
  var s = qservice(st);
  return s.handle({action: 'login', redirect: 'http://localhost:8766/mpd/qobuz/oauth'}).then(function(){ return s.oauthCallback({code: 'goodcode'}); }).then(function(){ return s; });
}

t('Qobuz search: lists the web app sorts into Qobuz artists, albums and tracks; unplayable tracks left out', function(){
  return signedIn({calls: []}).then(function(s){ return s.search('miles'); }).then(function(lists){
    assert.deepStrictEqual(lists.map(function(l){ return l.title; }), ['Qobuz Artists', 'Qobuz Albums', 'Qobuz Tracks']);
    var d = streaming.streamSplitSearch(lists, 'miles').stream.qobuz;
    assert.strictEqual(d.artists[0].uri, 'qobuz://artist/1');
    assert.ok(streaming.streamIsArtist(d.artists[0]));
    assert.strictEqual(d.albums[0].title, 'Kind of Blue (Remastered)');
    assert.strictEqual(d.albums[0].year, '1959');
    assert.strictEqual(d.albums[0].samplerate, '192 kHz');
    assert.strictEqual(d.songs.length, 1);
    assert.strictEqual(streaming.streamOf(d.songs[0]).id, 'qobuz');
  });
});

t('Qobuz album -> queue: redirector addresses for MPD, shown with title and cover, MPD is sent on to the signed file', function(){
  var st = {calls: []}, s, tries;
  return signedIn(st).then(function(x){ s = x; return s.browse('qobuz://album/alb1'); }).then(function(j){
    assert.strictEqual(j.navigation.info.title, 'Kind of Blue');
    assert.strictEqual(j.navigation.lists[0].items.length, 2);
    s.store.set('secret', 'wrongsecretwrongsecretwrongsecr1');   /* e.g. one an earlier check took for right */
    return s.expand({uri: 'qobuz://album/alb1'});
  }).then(function(files){
    assert.strictEqual(files.length, 2);
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/qobuz\/11\.flac$/.test(files[0]), files[0]);
    var o = {title: '', artist: '', stream: true, type: 'webradio'};
    assert.ok(s.decorate(files[0], o));
    assert.deepStrictEqual([o.uri, o.service, o.title, o.artist, o.album, o.stream, o.type], ['qobuz://track/11', 'qobuz', 'So What', 'Miles Davis', 'Kind of Blue', false, 'song']);
    assert.strictEqual(s.decorate('http://127.0.0.1:1/qobuz/11.flac', {}), false);
    return get(files[1]);
  }).then(function(r){
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.location, 'https://streaming.qobuz.example/13.flac?sig=1');
    assert.strictEqual(st.format, '27');
    assert.strictEqual(s.store.get('secret'), SECRET, 'the secret Qobuz accepted for a file is kept');
    tries = st.sigTries;
    return get(s.redir.urlFor('qobuz', '11'));
  }).then(function(r){
    assert.strictEqual(r.status, 302);
    assert.strictEqual(st.sigTries, tries + 1, 'the kept secret goes first');
    return get(s.redir.urlFor('qobuz', '14'));
  }).then(function(r){
    assert.strictEqual(r.status, 404, 'a track Qobuz will not stream');
    s.redir.forget('qobuz');
    return s.handle({format: 6});
  }).then(function(r){
    assert.strictEqual(r.format, 6);
    return get(s.redir.urlFor('qobuz', '11'));
  }).then(function(r){
    assert.strictEqual(r.status, 302);
    assert.strictEqual(st.format, '6', 'new quality: not the address remembered from before');
    return get(s.redir.urlFor('qobuz', 'abc'));
  }).then(function(r){ assert.strictEqual(r.status, 404); return s.redir.stop(); });
});

t('Qobuz not signed in: nothing in the search, browse refused, items of other services not taken', function(){
  var s = qservice({calls: []});
  assert.ok(!s.handles({uri: 'tidal:album:1'}));
  assert.ok(s.handles({uri: 'qobuz://album/1'}));
  return s.search('miles').then(function(l){
    assert.deepStrictEqual(l, []);
    return s.browse('qobuz://album/1').then(function(){ throw new Error('should fail'); }, function(e){ assert.ok(/not logged in/.test(e.message)); });
  });
});

/* ---------- HIGHRESAUDIO ---------- */
function fakeHra(st) {
  return function(url, opts){
    url = String(url); opts = opts || {};
    var u = new URL(url), route = u.pathname.replace('/vault3', '');
    var params = opts.method === 'POST' ? new URLSearchParams(opts.body) : u.searchParams;
    st.calls.push(route);
    function ok(o) { return resp(200, Object.assign({response_status: 'OK'}, o)); }
    if (route === '/user/login') {
      st.logins = (st.logins || 0) + 1;
      return params.get('password') === 'geheim' ? ok({user_id: 'u1', session_id: 's' + st.logins}) : resp(200, {response_status: 'ERROR', response_message: 'wrong'});
    }
    if (route === '/user/keepalive/') return ok({user_id: 'u1', session_id: 'kept'});
    var ud = JSON.parse(params.get('userData') || '{}');
    if (!ud.session_id || ud.session_id === st.dead) return resp(200, {response_status: 'ERROR', response_message: 'session'});
    st.session = ud.session_id;
    if (route === '/vault/search/quickSearch/') return ok({data: {'a-1': {title: 'Jazz at the Pawnshop', artist: 'Arne Domnérus', cover: {preview: {file_url: 'cdn.hra.example/a1.jpg'}}}, 'a-2': {}}});
    if (route === '/vault/album/') return ok({data: {results: {title: 'Jazz at the Pawnshop', artist: 'Arne Domnérus', cover: 'https://cdn.hra.example/a1.jpg',
      tracks: [{playlistAdd: '0555f7bc-e847-4c29-9c08-3218db833afa_8478befa-7d8f-4e61-b3b0-8f271f1f4a2b', title: 'Limehouse Blues', artist: 'Arne Domnérus', playtime: '6:12', trackNumber: 1, format: 'FLAC 24bit 176.4kHz'}, {title: 'no id'}]}}});
    if (route === '/vault/track/') return ok({data: {results: {tracks: {url: 'https://stream.hra.example/' + params.get('track_id') + '.flac'}}}});
    if (route === '/vault/categories/ListAllCategories/') return ok({data: {results: {x: {id: 1, title: 'Jazz', prefix: 'jazz/'}}}});
    if (route === '/vault/editorPlaylists/') return ok({data: {results: [{id: 'e1', title: 'Best of 2026', cover: 'cdn.hra.example/e1.jpg'}]}});
    if (route === '/vault/categories/ListCategorieContent/') { st.category = params.get('category'); return ok({data: {results: [{id: 'a-1', title: 'Jazz at the Pawnshop', artist: 'Arne Domnérus'}]}}); }
    return resp(404, {});
  };
}
function hservice(st, now) {
  return new hra.HraService({dataDir: tmp(), fetch: fakeHra(st), redirector: redirector(), logger: quiet, now: now});
}

t('HIGHRESAUDIO sign-in: wrong password refused and not kept; right one kept for later sessions', function(){
  var st = {calls: []}, s = hservice(st);
  return s.handle({action: 'login', username: 'ich@example.org', password: 'falsch'}).then(function(r){
    assert.strictEqual(r.loggedIn, false);
    assert.strictEqual(r.error, 'login');
    return s.handle({action: 'login', username: 'ich@example.org', password: 'geheim'});
  }).then(function(r){
    assert.strictEqual(r.loggedIn, true);
    assert.strictEqual(r.username, 'ich@example.org');
    assert.strictEqual(r.password, undefined, 'the password never goes back to the page');
    var saved = JSON.parse(fs.readFileSync(path.join(s.o.dataDir, 'hra.json'), 'utf8'));
    assert.strictEqual(saved.password, 'geheim');
    assert.strictEqual(fs.statSync(path.join(s.o.dataDir, 'hra.json')).mode & 0o077, 0, 'only readable by the user');
    return s.handle({action: 'logout'});
  }).then(function(r){ assert.strictEqual(r.loggedIn, false); });
});

t('HIGHRESAUDIO search, album and queue; session renewed after 20 minutes, signed in again when it ended', function(){
  var st = {calls: []}, clock = 1000000, s = hservice(st, function(){ return clock; }), files;
  return s.handle({action: 'login', username: 'ich@example.org', password: 'geheim'}).then(function(){
    return s.search('pawnshop');
  }).then(function(lists){
    assert.deepStrictEqual(lists.map(function(l){ return l.title; }), ['HIGHRESAUDIO Albums']);
    assert.strictEqual(lists[0].items.length, 1, 'the empty entry is left out');
    var d = streaming.streamSplitSearch(lists, 'pawnshop').stream.hra;
    assert.strictEqual(d.albums[0].uri, 'hra://album/a-1');
    assert.strictEqual(d.albums[0].albumart, 'https://cdn.hra.example/a1.jpg');
    assert.strictEqual(streaming.streamOf(d.albums[0]).id, 'hra');
    clock += 21 * 60 * 1000;
    return s.browse('hra://album/a-1');
  }).then(function(j){
    assert.strictEqual(st.session, 'kept', 'kept alive after 20 minutes');
    var tr = j.navigation.lists[0].items;
    assert.strictEqual(tr.length, 1);
    assert.deepStrictEqual([tr[0].duration, tr[0].samplerate, tr[0].bitdepth, tr[0].albumart], [372, '176.4 kHz', '24 bit', 'https://cdn.hra.example/a1.jpg']);
    st.dead = 'kept';                                        /* HIGHRESAUDIO ended the session early */
    s.cache.clear();
    return s.expand({uri: 'hra://album/a-1'});
  }).then(function(f){
    files = f;
    assert.strictEqual(st.session, 's2', 'signed in again with the saved password');
    assert.ok(/\/hra\/0555f7bc-e847-4c29-9c08-3218db833afa_8478befa-7d8f-4e61-b3b0-8f271f1f4a2b\.flac$/.test(files[0]));
    var o = {};
    assert.ok(s.decorate(files[0], o));
    assert.deepStrictEqual([o.uri, o.title, o.service], ['hra://track/0555f7bc-e847-4c29-9c08-3218db833afa_8478befa-7d8f-4e61-b3b0-8f271f1f4a2b', 'Limehouse Blues', 'hra']);
    return get(files[0]);
  }).then(function(r){
    assert.strictEqual(r.location, 'https://stream.hra.example/0555f7bc-e847-4c29-9c08-3218db833afa_8478befa-7d8f-4e61-b3b0-8f271f1f4a2b.flac');
    return s.search('arne');
  }).then(function(lists){
    var d = streaming.streamSplitSearch(lists, 'arne').stream.hra;
    assert.strictEqual(d.artists.length, 1, 'artist made from the album artist');
    assert.strictEqual(d.artists[0].title, 'Arne Domnérus');
    assert.ok(streaming.streamIsArtist(d.artists[0]));
    return s.browse(d.artists[0].uri);
  }).then(function(j){
    assert.strictEqual(j.navigation.info.title, 'Arne Domnérus');
    assert.strictEqual(j.navigation.lists[0].items[0].uri, 'hra://album/a-1');
    return s.browse('hra');
  }).then(function(j){
    var cat = j.navigation.lists[1].items[0];
    assert.strictEqual(cat.title, 'Jazz');
    assert.strictEqual(j.navigation.lists[2].items[0].uri, 'hra://editor/e1');
    return s.browse(cat.uri);
  }).then(function(j){
    assert.strictEqual(st.category, 'jazz/');
    assert.strictEqual(j.navigation.lists[0].items[0].uri, 'hra://album/a-1');
    return s.redir.stop();
  });
});

t('one redirector for both: each address goes to its own service', function(){
  var r = new kit.Redirector({port: 7781});
  r.register('qobuz', function(){}); r.register('hra', function(){});
  assert.deepStrictEqual(r.parse('http://127.0.0.1:7781/hra/t-1.flac'), {prefix: 'hra', id: 't-1'});
  assert.deepStrictEqual(r.parse('http://127.0.0.1:7781/qobuz/12.flac'), {prefix: 'qobuz', id: '12'});
  assert.strictEqual(r.parse('http://127.0.0.1:7780/tidal/12.flac'), null);
  assert.strictEqual(r.parse('http://127.0.0.1:7781/spotify/12.flac'), null);
  assert.strictEqual(r.parse('http://127.0.0.1:7781/hra/../x.flac'), null);
});

(function run(i){
  if (i >= queue.length) { Promise.all(redirs.map(function(r){ return r.stop(); })).then(function(){ console.log(n + ' tests passed'); }); return; }
  Promise.resolve().then(queue[i][1]).then(function(){ n++; console.log('ok   ' + queue[i][0]); run(i + 1); },
    function(e){ console.error('FAIL ' + queue[i][0] + '\n', e); process.exit(1); });
})(0);
