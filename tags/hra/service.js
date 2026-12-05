'use strict';
/* HIGHRESAUDIO without Volumio (PLAYER 'mpd'): the tag service's side of it, the same shape as tags/tidal/service.js.
   HIGHRESAUDIO's streaming API ("vault3", the one its apps, Volumio and upmpdcli use): sign-in with e-mail and password,
   a session that ends after 30 minutes without use (kept alive here, signed in again with the saved password when gone).
   HIGHRESAUDIO has no artist pages and its search finds albums; artists are made here from the albums' artist names. Every track is a plain FLAC file on the web:
   MPD gets http://127.0.0.1:7781/hra/<id>.flac and is sent on to it (tags/streamkit.js). Needs Node 18 (fetch). */
const path = require('path');
const { jsonFile } = require('../tidal/service');
const kit = require('../streamkit');

const SERVICE = 'hra';
const API = 'https://streaming.highresaudio.com:8182/vault3';
const KEEPALIVE_MS = 20 * 60 * 1000;
const TTL_MS = 10 * 60 * 1000;
const ITEMS_MAX = 1000;
const URI_RE = /^hra:\/\/(album|artist|track|playlist|editor|category|my)\/([\w=.-]+)$/;
const MY = ['albums', 'tracks', 'playlists'];
const T = { MY_COLLECTION: 'My collection', albums: 'Albums', tracks: 'Tracks', playlists: 'Playlists',
  CATEGORIES: 'Categories', EDITOR: 'Playlists from HIGHRESAUDIO' };

class HraError extends Error {
  constructor(what, status, body) {
    super('HIGHRESAUDIO ' + what + ': ' + status + (body && body.response_message ? ' ' + body.response_message : ''));
    this.status = status; this.body = body;
  }
}

function uri(kind, id) { return 'hra://' + kind + '/' + id; }
function parse(u) {
  if (u === 'hra' || u === 'hra://') return { kind: 'root' };
  const m = URI_RE.exec(String(u || ''));
  return m ? { kind: m[1], id: m[2] } : null;
}
function b64(s) { return Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
function https(u) {
  u = String(u || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  return 'https://' + u.replace(/^\/+/, '');
}
function cover(o) {
  if (!o) return '';
  const c = o.cover;
  if (c && typeof c === 'object') {
    for (const k of ['preview', 'master', 'thumbnail']) if (c[k] && c[k].file_url) return https(c[k].file_url);
    return '';
  }
  return https(c || o.playlistCover || '');
}
/* "6:12", "372" or 372 -> seconds */
function secs(x) {
  if (typeof x === 'number') return Math.round(x);
  const p = String(x || '').split(':').map(Number);
  if (p.some(isNaN)) return 0;
  return Math.round(p.reduce((a, b) => a * 60 + b, 0));
}
/* "FLAC 24bit 96kHz" & co. -> samplerate / bitdepth for the quality badge */
function quality(it, fmt) {
  const s = String(fmt || '');
  const r = /([\d.]+)\s*kHz/i.exec(s), b = /(\d{2})\s*-?\s*bit/i.exec(s);
  if (r) it.samplerate = r[1] + ' kHz';
  if (b) it.bitdepth = b[1] + ' bit';
  return it;
}
function albumItem(a) {
  return { service: SERVICE, type: 'folder', title: a.title || '', artist: a.artist || '', album: a.title || '',
    year: a.releaseDate ? String(a.releaseDate).slice(0, 4) : (a.year ? String(a.year) : ''), albumart: cover(a), uri: uri('album', a.id) };
}
function trackItem(t, album) {
  album = album || {};
  return quality({ service: SERVICE, type: 'song', title: t.title || '', name: t.title || '', artist: t.artist || album.artist || '',
    album: t.album || album.title || '', albumart: cover(t) || cover(album), uri: uri('track', t.playlistAdd),
    duration: secs(t.playtime), trackType: SERVICE, tracknumber: t.trackNumber || undefined }, t.format);
}
/* HIGHRESAUDIO has no artist pages: an "artist" is its name; the page shows the albums the search finds under it */
function artistItem(name) {
  return { service: SERVICE, type: 'folder', title: name, albumart: '', icon: 'fa fa-user', uri: uri('artist', b64(name)) };
}
function same(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }
function tracks(arr, album) { return (arr || []).filter((t) => t && t.playlistAdd).map((t) => trackItem(t, album)); }
function vals(x) { return Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.keys(x).map((k) => Object.assign({ id: k }, x[k])) : []); }

class HraService {
  /* opts: dataDir, fetch, redirector (streamkit.Redirector), logger */
  constructor(opts) {
    this.o = opts;
    this.log = opts.logger || { info() {}, warn() {}, error() {} };
    this.fetch = opts.fetch || (typeof fetch === 'function' ? fetch : null);
    this.now = opts.now || Date.now;
    this.store = jsonFile(path.join(opts.dataDir, 'hra.json'));
    this.meta = new kit.MetaStore(path.join(opts.dataDir, 'hra-meta.json'), { logger: this.log });
    this.redir = opts.redirector;
    this.redir.register(SERVICE, (id) => this.resolve(id));
    this.session = null;          /* {user_id, session_id, at} */
    this.signing = null;
    this.cache = new Map();
    this.loginError = '';
  }

  available() { return Boolean(this.fetch); }
  loggedIn() { return this.available() && Boolean(this.store.get('username', '') && this.store.get('password', '')); }
  start() { if (this.loggedIn()) this.redir.start().catch((e) => this.log.error('HIGHRESAUDIO: ' + e.message)); }

  async status() {
    return { ok: true, available: this.available(), loggedIn: this.loggedIn(), username: this.store.get('username', ''), error: this.loginError };
  }

  /* {} state; {action: 'login', username, password}; {action: 'logout'} */
  async handle(body) {
    body = body || {};
    if (!this.available()) return Object.assign(await this.status(), { ok: false, error: 'node' });
    if (body.action === 'login') {
      const u = String(body.username || '').trim(), pw = String(body.password || '');
      if (!u || !pw || u.length > 200 || pw.length > 200) return { ok: false, error: 'value' };
      this.loginError = '';
      try { await this.signIn(u, pw); } catch (e) {
        this.log.warn('HIGHRESAUDIO: sign-in failed: ' + e.message);
        this.loginError = 'login';
        return this.status();
      }
      this.store.set('username', u);
      this.store.set('password', pw);
      this.log.info('HIGHRESAUDIO: signed in as ' + u);
      this.redir.start().catch(() => {});
      return this.status();
    }
    if (body.action === 'logout') {
      const s = this.session;
      this.session = null; this.cache.clear(); this.loginError = '';
      this.store.set('username', ''); this.store.set('password', '');
      this.redir.forget(SERVICE);
      if (s) this.raw('/user/logout', {}, { post: true, user: s }).catch(() => {});
      return this.status();
    }
    return this.status();
  }

  async raw(route, params, { post = false, user = null } = {}) {
    const p = Object.assign({ lang: 'en' }, params);
    if (user) p.userData = JSON.stringify({ user_id: user.user_id, session_id: user.session_id });
    if (!post && p.limit === undefined) p.limit = 300;
    const qs = new URLSearchParams(p).toString();
    const res = post
      ? await this.fetch(API + route, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs })
      : await this.fetch(API + route + '?' + qs, {});
    let j = null;
    try { j = await res.json(); } catch (e) { j = null; }
    if (res.status !== 200 || !j || j.response_status !== 'OK') throw new HraError(route, res.status, j);
    return j;
  }

  async signIn(username, password) {
    const j = await this.raw('/user/login', { username, password }, { post: true });
    if (!j.user_id || !j.session_id) throw new HraError('/user/login', 200, j);
    this.session = { user_id: j.user_id, session_id: j.session_id, at: this.now() };
    this.cache.clear();
    return this.session;
  }

  /* a valid session: kept alive after 20 minutes, else signed in again with the saved data */
  async user() {
    if (!this.loggedIn()) throw new Error('not logged in');
    if (this.session && this.now() - this.session.at < KEEPALIVE_MS) return this.session;
    if (!this.signing) {
      this.signing = (async () => {
        if (this.session) {
          try {
            const j = await this.raw('/user/keepalive/', {}, { post: true, user: this.session });
            if (j.user_id && j.session_id) { this.session = { user_id: j.user_id, session_id: j.session_id, at: this.now() }; return this.session; }
          } catch (e) { /* gone: sign in again */ }
        }
        return this.signIn(this.store.get('username', ''), this.store.get('password', ''));
      })().then((s) => { this.signing = null; return s; }, (e) => { this.signing = null; throw e; });
    }
    return this.signing;
  }

  async get(route, params, ttl = TTL_MS) {
    const key = route + '?' + new URLSearchParams(params || {}).toString();
    const hit = this.cache.get(key);
    if (ttl > 0 && hit && hit.expires > this.now()) return hit.value;
    let j;
    try { j = await this.raw(route, params, { user: await this.user() }); } catch (e) {
      if (!(e instanceof HraError) || !this.session) throw e;
      this.session = null;                                    /* session ended early: once more with a new one */
      j = await this.raw(route, params, { user: await this.user() });
    }
    if (ttl > 0) {
      this.cache.set(key, { value: j, expires: this.now() + ttl });
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value);
    }
    return j;
  }
  results(j) { return (j && j.data && j.data.results) || null; }

  handles(item) { return /^hra:\/\//.test(String((item && item.uri) || '')); }

  async browse(u) {
    if (!this.loggedIn()) throw new Error('not logged in');
    const p = parse(u);
    if (!p) throw new Error('unknown HIGHRESAUDIO address ' + u);
    if (p.kind === 'root') return this.root();
    if (p.kind === 'my') return kit.nav([kit.list(await this.my(p.id), { views: p.id === 'albums' ? undefined : ['list'] })], { prev: 'hra' });
    if (p.kind === 'category') {
      const r = this.results(await this.get('/vault/categories/ListCategorieContent/', { category: unb64(p.id) }));
      return kit.nav([kit.list(vals(r).map(albumItem))], { prev: 'hra' });
    }
    if (p.kind === 'artist') {
      const name = unb64(p.id);
      const albums = (await this.searchAlbums(name)).filter((a) => same(a.artist, name) || String(a.artist || '').toLowerCase().split(/\s*[,&/]\s*|\s+(?:and|und|feat\.?)\s+/).some((x) => same(x, name)));
      const info = { uri: uri('artist', p.id), service: SERVICE, type: 'artist', title: name, albumart: (albums[0] && albums[0].albumart) || '' };
      return kit.nav([kit.list(albums, { title: T.albums })], { info, prev: 'hra' });
    }
    if (p.kind === 'album') {
      const a = await this.albumRaw(p.id);
      const info = Object.assign(albumItem(Object.assign({}, a, { id: p.id })), { type: 'album' });
      return kit.nav([kit.list(tracks(a.tracks, a), { views: ['list'] })], { info, prev: 'hra' });
    }
    if (p.kind === 'playlist' || p.kind === 'editor') {
      const { info, list } = await this.listRaw(p);
      return kit.nav([kit.list(list, { views: ['list'] })], { info, prev: 'hra' });
    }
    throw new Error('not browsable: ' + u);
  }

  async root() {
    const lists = [kit.list(MY.map((s) => ({ service: SERVICE, type: 'streaming-category', title: T[s], artist: '', album: '',
      icon: 'fa fa-folder-open-o', uri: uri('my', s) })), { title: T.MY_COLLECTION })];
    const opt = (pr) => pr.catch((e) => { this.log.warn('HIGHRESAUDIO: ' + e.message); return null; });
    const [cats, eds] = await Promise.all([opt(this.get('/vault/categories/ListAllCategories/', {})), opt(this.get('/vault/editorPlaylists/', {}))]);
    const c = vals(this.results(cats)).filter((x) => x && x.prefix && x.title)
      .map((x) => ({ service: SERVICE, type: 'folder', title: x.title, icon: 'fa fa-folder-open-o', uri: uri('category', b64(x.prefix)) }));
    if (c.length) lists.push(kit.list(c, { title: T.CATEGORIES, views: ['list'] }));
    const e = vals(this.results(eds)).filter((x) => x && x.id)
      .map((x) => ({ service: SERVICE, type: 'playlist', title: x.title || '', albumart: cover(x), uri: uri('editor', x.id) }));
    if (e.length) lists.push(kit.list(e, { title: T.EDITOR }));
    return kit.nav(lists);
  }

  async my(section) {
    if (section === 'albums') return vals(this.results(await this.get('/user/list/MyAlbum', { limit: 1000 }, 60000))).map(albumItem);
    if (section === 'tracks') {
      const j = await this.get('/user/list/MyTracks', { limit: 2000 }, 60000);
      return tracks((j && j.data && j.data.data && j.data.data.results) || []);
    }
    if (section === 'playlists') {
      const j = await this.get('/user/ListAllUserPlaylists', {}, 60000);
      return vals(j && j.data && j.data.data).filter((p) => p.playlist_id)
        .map((p) => ({ service: SERVICE, type: 'playlist', title: p.playlist_title || '', uri: uri('playlist', p.playlist_id) }));
    }
    throw new Error('unknown section');
  }

  async albumRaw(id) {
    const r = this.results(await this.get('/vault/album/', { album_id: id }));
    if (!r || !r.tracks) throw new Error('album not found');
    r.tracks = vals(r.tracks);
    return r;
  }

  async listRaw(p) {
    if (p.kind === 'editor') {
      const r = this.results(await this.get('/vault/getSingleEditorPlaylists/', { id: p.id }));
      const pl = Array.isArray(r) ? r[0] : r;
      if (!pl) throw new Error('playlist not found');
      return { info: { uri: uri('editor', p.id), service: SERVICE, type: 'playlist', title: pl.title || '', albumart: cover(pl) }, list: tracks(vals(pl.tracks), pl) };
    }
    const j = await this.get('/user/ListSingleUserPlaylist/', { playlist_id: p.id }, 60000);
    return { info: { uri: uri('playlist', p.id), service: SERVICE, type: 'playlist', title: '' }, list: tracks(vals(j && j.data && j.data.data)) };
  }

  async search(q) {
    q = String(q || '').trim();
    if (!this.loggedIn() || q.length < 2 || q === '*') return [];
    const albums = await this.searchAlbums(q);
    /* artists: the album artists the words of the search are in (HIGHRESAUDIO's search finds albums only) */
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), seen = new Set(), artists = [];
    albums.forEach((a) => {
      const n = String(a.artist || '').trim();
      if (!n || seen.has(n.toLowerCase()) || !words.every((w) => n.toLowerCase().indexOf(w) >= 0)) return;
      seen.add(n.toLowerCase());
      artists.push(artistItem(n));
    });
    const lists = [];
    if (artists.length) lists.push({ type: 'title', title: 'HIGHRESAUDIO Artists', availableListViews: ['list', 'grid'], items: artists });
    if (albums.length) lists.push({ type: 'title', title: 'HIGHRESAUDIO Albums', availableListViews: ['list', 'grid'], items: albums });
    return lists;
  }

  async searchAlbums(q) {
    const j = await this.get('/vault/search/quickSearch/', { search: q });
    return vals(j && j.data).filter((a) => a && a.title).map(albumItem);
  }

  async explode(u) {
    const p = parse(u);
    if (!p) return [];
    if (p.kind === 'album') { const a = await this.albumRaw(p.id); return tracks(a.tracks, a); }
    if (p.kind === 'playlist' || p.kind === 'editor') return (await this.listRaw(p)).list;
    if (p.kind === 'my' && p.id === 'tracks') return this.my('tracks');
    if (p.kind === 'track') {
      const m = this.meta.get(p.id);                          /* HIGHRESAUDIO has no track page: what we saw of it */
      return [{ uri: u, title: (m && m.title) || '', artist: (m && m.artist) || '', album: (m && m.album) || '',
        albumart: (m && m.albumart) || '', duration: (m && m.duration) || 0 }];
    }
    return [];
  }

  /* item -> MPD addresses; a single track keeps what the list showed of it */
  async expand(item) {
    if (!this.loggedIn()) throw new Error('not logged in');
    await this.redir.start();
    const p = parse(item.uri);
    if (p && p.kind === 'track' && item.title) this.meta.set(p.id, { title: item.title, artist: item.artist || '', album: item.album || '',
      albumart: item.albumart || '', duration: item.duration || 0 });
    const list = (await this.explode(item.uri)).slice(0, ITEMS_MAX);
    const out = [];
    list.forEach((t) => {
      const m = /^hra:\/\/track\/([\w-]+)$/.exec(t.uri);
      if (!m) return;
      this.meta.set(m[1], { title: t.title, artist: t.artist, album: t.album, albumart: t.albumart, duration: t.duration });
      out.push(this.redir.urlFor(SERVICE, m[1]));
    });
    this.meta.save();
    return out;
  }

  decorate(file, o) {
    const p = this.redir.parse(file);
    if (!p || p.prefix !== SERVICE) return false;
    kit.decorateEntry(o, SERVICE, uri('track', p.id), this.meta.get(p.id));
    return true;
  }

  async resolve(id) {
    const r = this.results(await this.get('/vault/track/', { track_id: id }, 0));
    const t = r && r.tracks;
    const url = t && (Array.isArray(t) ? t[0] && t[0].url : t.url);
    if (!url) throw new Error('no stream address');
    return https(url);
  }
}

module.exports = { HraService, parse, uri, albumItem, trackItem, b64, unb64, secs };
