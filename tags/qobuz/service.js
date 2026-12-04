'use strict';
/* Qobuz without Volumio (PLAYER 'mpd'): the tag service's side of it, the same shape as tags/tidal/service.js.
   Sign-in with the user's own Qobuz account (OAuth in the browser), browse and search in the shape of Volumio's answers
   (addresses qobuz://album/123 like Volumio's Qobuz plugin, so web/js/streaming.js recognises them), queue entries for MPD
   (http://127.0.0.1:7781/qobuz/<id>.flac, tags/streamkit.js sends MPD on to Qobuz' file). Needs Node 18 (fetch), no ffmpeg. */
const path = require('path');
const { QobuzApi } = require('./api');
const { jsonFile } = require('../tidal/service');
const kit = require('../streamkit');

const SERVICE = 'qobuz';
const FORMATS = [27, 7, 6, 5];
const LIMITS = [10, 20, 50];
const ITEMS_MAX = 1000;
const LOGIN_TTL_MS = 15 * 60 * 1000;
const HOME_ROW = 12;
const URI_RE = /^qobuz:\/\/(album|artist|track|playlist|my|featured)\/([\w.-]+)$/;
const MY = ['playlists', 'albums', 'tracks', 'artists'];

const T = {
  MY_COLLECTION: 'My collection', playlists: 'Playlists', albums: 'Albums', tracks: 'Tracks', artists: 'Artists',
  NEW_RELEASES: 'New releases', EDITOR_PICKS: 'Qobuz playlists', ALBUMS: 'Albums', SINGLES: 'EPs and singles',
  APPEARS_ON: 'Appears on', SIMILAR: 'Similar artists', TOP_TRACKS: 'Tracks'
};

function uri(kind, id) { return 'qobuz://' + kind + '/' + id; }
function parse(u) {
  if (u === 'qobuz' || u === 'qobuz://') return { kind: 'root' };
  const m = URI_RE.exec(String(u || ''));
  return m ? { kind: m[1], id: m[2] } : null;
}
function img(o) {
  if (!o) return '';
  if (typeof o === 'string') return o;
  return o.large || o.extralarge || o.medium || o.small || o.thumbnail || o.mega || '';
}
function year(a) {
  if (a.release_date_original) return String(a.release_date_original).slice(0, 4);
  if (a.released_at) return String(new Date(a.released_at * 1000).getUTCFullYear());
  return '';
}
function rate(x) { const r = Number(x && x.maximum_sampling_rate); return r ? (Math.round(r * 10) / 10) + ' kHz' : ''; }
function bits(x) { const b = Number(x && x.maximum_bit_depth); return b ? b + ' bit' : ''; }
function trackTitle(t) { return t.version && String(t.title || '').indexOf(t.version) < 0 ? t.title + ' (' + t.version + ')' : (t.title || ''); }

function albumItem(a) {
  const it = { service: SERVICE, type: 'folder', title: trackTitle(a), artist: (a.artist && a.artist.name) || '', album: trackTitle(a),
    year: year(a), albumart: img(a.image), uri: uri('album', a.id) };
  if (a.hires_streamable || Number(a.maximum_bit_depth) > 16) { it.samplerate = rate(a); it.bitdepth = bits(a); }
  return it;
}
function artistItem(a) {
  const it = { service: SERVICE, type: 'folder', title: a.name || '', albumart: img(a.image) || img(a.picture), uri: uri('artist', a.id) };
  if (!it.albumart) it.icon = 'fa fa-user';
  return it;
}
function playlistItem(p) {
  const pic = (p.images300 && p.images300[0]) || (p.image_rectangle && p.image_rectangle[0]) || (p.images && p.images[0]) || '';
  return { service: SERVICE, type: 'playlist', title: p.name || p.title || '', artist: (p.owner && p.owner.name) || '', albumart: pic, uri: uri('playlist', p.id) };
}
function playable(t) { return t && t.id && t.streamable !== false; }
function trackItem(t, album) {
  const alb = t.album || album || {};
  const it = { service: SERVICE, type: 'song', title: trackTitle(t), name: trackTitle(t),
    artist: (t.performer && t.performer.name) || (alb.artist && alb.artist.name) || '',
    album: alb.title ? trackTitle(alb) : '', albumart: img(alb.image), uri: uri('track', t.id),
    duration: Math.round(Number(t.duration) || 0), trackType: SERVICE, tracknumber: t.track_number || undefined };
  if (t.hires_streamable || Number(t.maximum_bit_depth) > 16) { it.samplerate = rate(t); it.bitdepth = bits(t); }
  return it;
}
function tracks(arr, album) { return (arr || []).filter(playable).map((t) => trackItem(t, album)); }
function category(title, section) {
  return { service: SERVICE, type: 'streaming-category', title, artist: '', album: '', icon: 'fa fa-folder-open-o', uri: uri('my', section) };
}
const items = (o, k) => (o && o[k] && Array.isArray(o[k].items) ? o[k].items : []);

class QobuzService {
  /* opts: dataDir, fetch, redirector (streamkit.Redirector), logger */
  constructor(opts) {
    this.o = opts;
    this.log = opts.logger || { info() {}, warn() {}, error() {} };
    this.fetch = opts.fetch || (typeof fetch === 'function' ? fetch : null);
    this.store = jsonFile(path.join(opts.dataDir, 'qobuz.json'));
    this.api = new QobuzApi({ store: this.store, fetch: this.fetch, logger: this.log });
    this.meta = new kit.MetaStore(path.join(opts.dataDir, 'qobuz-meta.json'), { logger: this.log });
    this.redir = opts.redirector;
    this.redir.register(SERVICE, (id) => this.resolve(id));
    this.login = null;               /* {url, expires} while the user signs in at Qobuz */
    this.loginError = '';
  }

  available() { return Boolean(this.fetch); }
  loggedIn() { return this.available() && Boolean(this.api.token()); }
  format() { const f = Number(this.store.get('format', 27)); return FORMATS.includes(f) ? f : 27; }
  searchLimit() { const n = Number(this.store.get('searchLimit', 20)); return LIMITS.includes(n) ? n : 20; }
  start() { if (this.loggedIn()) this.redir.start().catch((e) => this.log.error('Qobuz: ' + e.message)); }

  async status() {
    if (this.login && Date.now() > this.login.expires) { this.login = null; this.loginError = 'expired'; }
    return { ok: true, available: this.available(), loggedIn: this.loggedIn(), username: this.store.get('username', ''),
      plan: this.store.get('plan', ''), format: this.format(), searchLimit: this.searchLimit(),
      login: this.login ? { url: this.login.url } : null, error: this.loginError };
  }

  /* {} state; {action: 'login', redirect}; {action: 'code', code}; {action: 'logout'}; {format, searchLimit} */
  async handle(body) {
    body = body || {};
    if (!this.available()) return Object.assign(await this.status(), { ok: false, error: 'node' });
    if (body.action === 'login') {
      const r = String(body.redirect || '');
      if (!/^https?:\/\/[^\/\s?#]+(\/[\w.\/-]*)?\/mpd\/qobuz\/oauth$/.test(r)) return { ok: false, error: 'value' };
      this.loginError = '';
      try { this.login = { url: await this.api.oauthUrl(r), expires: Date.now() + LOGIN_TTL_MS }; } catch (e) {
        this.log.warn('Qobuz: ' + e.message); return Object.assign(await this.status(), { ok: false, error: 'keys' });
      }
      return this.status();
    }
    if (body.action === 'code') {
      const code = this.codeFrom(body.code);
      if (!code) return { ok: false, error: 'value' };
      await this.finishLogin(code);
      return this.status();
    }
    if (body.action === 'logout') { this.logout(); return this.status(); }
    if (body.format !== undefined) {
      if (!FORMATS.includes(Number(body.format))) return { ok: false, error: 'value' };
      this.store.set('format', Number(body.format));
      this.redir.forget(SERVICE);
    }
    if (body.searchLimit !== undefined) {
      if (!LIMITS.includes(Number(body.searchLimit))) return { ok: false, error: 'value' };
      this.store.set('searchLimit', Number(body.searchLimit));
    }
    return this.status();
  }

  /* the code itself or the whole address Qobuz sent the browser to (pasted when the page did not load) */
  codeFrom(x) {
    x = String(x || '').trim();
    const m = /[?&](?:code|code_autorisation)=([^&#\s]+)/.exec(x);
    if (m) x = decodeURIComponent(m[1]);
    return /^[\w.~-]{6,512}$/.test(x) ? x : '';
  }

  /* GET /mpd/qobuz/oauth?code=…: only while a sign-in was started here -> true if signed in */
  async oauthCallback(query) {
    const code = this.codeFrom('?code=' + encodeURIComponent(String((query && (query.code || query.code_autorisation)) || '')));
    if (!this.login || !code) return false;
    await this.finishLogin(code);
    return this.loggedIn();
  }

  /* the same code can arrive twice (page loaded again, pasted as well): one sign-in at a time, a late failure after a
     success shows no error */
  finishLogin(code) {
    if (this.finishing && this.finishing.code === code) return this.finishing.p;
    const p = this.doFinishLogin(code).then(() => { if (this.finishing && this.finishing.p === p) this.finishing = null; });
    this.finishing = { code, p };
    return p;
  }

  async doFinishLogin(code) {
    this.loginError = '';
    try {
      await this.api.loginWithCode(code);
      this.login = null;
      this.log.info('Qobuz: signed in as ' + (this.store.get('username', '') || this.store.get('userId', '')));
      this.redir.start().catch(() => {});
    } catch (e) {
      this.log.warn('Qobuz: sign-in failed: ' + e.message);
      if (!this.loggedIn() || e.code === 'free') this.loginError = e.code === 'free' ? 'free' : 'login';
    }
  }

  logout() { this.login = null; this.loginError = ''; this.api.logout(); this.redir.forget(SERVICE); }

  handles(item) { return /^qobuz:\/\//.test(String((item && item.uri) || '')); }

  async browse(u) {
    if (!this.loggedIn()) throw new Error('not logged in');
    const p = parse(u);
    if (!p) throw new Error('unknown Qobuz address ' + u);
    if (p.kind === 'root') return this.root();
    if (p.kind === 'my') return kit.nav([kit.list(await this.my(p.id), { views: p.id === 'tracks' ? ['list'] : undefined })], { prev: 'qobuz' });
    if (p.kind === 'featured') {
      const r = await this.api.get('album/getFeatured', { type: p.id, limit: 100 });
      return kit.nav([kit.list(items(r, 'albums').map(albumItem))], { prev: 'qobuz' });
    }
    if (p.kind === 'album') return this.album(p.id);
    if (p.kind === 'artist') return this.artist(p.id);
    if (p.kind === 'playlist') return this.playlist(p.id);
    throw new Error('not browsable: ' + u);
  }

  async root() {
    const lists = [kit.list(MY.map((s) => category(T[s], s)), { title: T.MY_COLLECTION })];
    const opt = (pr) => pr.catch((e) => { this.log.warn('Qobuz: ' + e.message); return null; });
    const [news, picks] = await Promise.all([
      opt(this.api.get('album/getFeatured', { type: 'new-releases', limit: HOME_ROW })),
      opt(this.api.get('playlist/getFeatured', { type: 'editor-picks', limit: HOME_ROW }))
    ]);
    const n = items(news, 'albums').map(albumItem);
    if (n.length) {
      n.push({ service: SERVICE, type: 'folder', title: 'More', icon: 'fa fa-ellipsis-h', uri: uri('featured', 'new-releases') });
      lists.push(kit.list(n, { title: T.NEW_RELEASES }));
    }
    const pl = items(picks, 'playlists').map(playlistItem);
    if (pl.length) lists.push(kit.list(pl, { title: T.EDITOR_PICKS }));
    return kit.nav(lists);
  }

  async my(section) {
    if (section === 'playlists') return items(await this.api.get('playlist/getUserPlaylists', { limit: 500 }, 60000), 'playlists').map(playlistItem);
    if (!MY.includes(section)) throw new Error('unknown section');
    const r = await this.api.get('favorite/getUserFavorites', { type: section, limit: 500 }, 60000);
    if (section === 'albums') return items(r, 'albums').map(albumItem);
    if (section === 'artists') return items(r, 'artists').map(artistItem);
    return tracks(items(r, 'tracks'));
  }

  async albumRaw(id) { return this.api.get('album/get', { album_id: id, limit: 500 }); }

  async album(id) {
    const a = await this.albumRaw(id);
    const info = { uri: uri('album', id), service: SERVICE, type: 'album', title: trackTitle(a), artist: (a.artist && a.artist.name) || '',
      albumart: img(a.image), year: year(a) };
    return kit.nav([kit.list(tracks(items(a, 'tracks'), a), { views: ['list'] })], { info, prev: a.artist ? uri('artist', a.artist.id) : 'qobuz' });
  }

  async artist(id) {
    const opt = (pr) => pr.catch(() => null);
    const [a, sim] = await Promise.all([
      this.api.get('artist/get', { artist_id: id, extra: 'albums', limit: 100 }),
      opt(this.api.get('artist/getSimilarArtists', { artist_id: id, limit: 20 }))
    ]);
    const own = [], singles = [], other = [];
    items(a, 'albums').forEach((al) => {
      if (al.artist && String(al.artist.id) !== String(id)) other.push(al);
      else if (/single|ep/i.test(String(al.release_type || '')) || Number(al.tracks_count) <= 3) singles.push(al);
      else own.push(al);
    });
    const lists = [];
    const push = (arr, title, views) => { if (arr.length) lists.push(kit.list(arr, { title, views })); };
    push(own.map(albumItem), T.ALBUMS);
    push(singles.map(albumItem), T.SINGLES);
    push(other.map(albumItem), T.APPEARS_ON);
    push(items(sim, 'artists').map(artistItem), T.SIMILAR);
    const info = { uri: uri('artist', id), service: SERVICE, type: 'artist', title: a.name || '', albumart: img(a.image) || img(a.picture) };
    return kit.nav(lists, { info, prev: 'qobuz' });
  }

  async playlistRaw(id) { return this.api.get('playlist/get', { playlist_id: id, extra: 'tracks', limit: 500 }, 60000); }

  async playlist(id) {
    const p = await this.playlistRaw(id);
    const info = Object.assign(playlistItem(p), { type: 'playlist' });
    return kit.nav([kit.list(tracks(items(p, 'tracks')), { views: ['list'] })], { info, prev: 'qobuz' });
  }

  async search(q) {
    q = String(q || '').trim();
    if (!this.loggedIn() || q.length < 2 || q === '*') return [];
    const r = await this.api.get('catalog/search', { query: q, limit: this.searchLimit() });
    const lists = [];
    const section = (title, arr, views) => { if (arr.length) lists.push({ type: 'title', title: 'Qobuz ' + title, availableListViews: views, items: arr }); };
    section('Artists', items(r, 'artists').map(artistItem), ['list', 'grid']);
    section('Albums', items(r, 'albums').map(albumItem), ['list', 'grid']);
    section('Playlists', items(r, 'playlists').map(playlistItem), ['list', 'grid']);
    section('Tracks', tracks(items(r, 'tracks')), ['list']);
    return lists;
  }

  /* item -> the tracks it stands for (an artist: tracks found under his name that are really his) */
  async explode(u) {
    const p = parse(u);
    if (!p) return [];
    if (p.kind === 'track') return tracks([await this.api.get('track/get', { track_id: p.id })]);
    if (p.kind === 'album') { const a = await this.albumRaw(p.id); return tracks(items(a, 'tracks'), a); }
    if (p.kind === 'playlist') return tracks(items(await this.playlistRaw(p.id), 'tracks'));
    if (p.kind === 'my' && p.id === 'tracks') return this.my('tracks');
    if (p.kind === 'artist') {
      const a = await this.api.get('artist/get', { artist_id: p.id });
      const r = await this.api.get('catalog/search', { query: a.name || '', type: 'tracks', limit: 50 });
      return tracks(items(r, 'tracks').filter((t) => t.performer && String(t.performer.id) === String(p.id))).slice(0, 20);
    }
    return [];
  }

  async expand(item) {
    if (!this.loggedIn()) throw new Error('not logged in');
    await this.redir.start();
    const list = (await this.explode(item.uri)).slice(0, ITEMS_MAX);
    const out = [];
    list.forEach((t) => {
      const id = /^qobuz:\/\/track\/(\d+)$/.exec(t.uri);
      if (!id) return;
      this.meta.set(id[1], { title: t.title, artist: t.artist, album: t.album, albumart: t.albumart, duration: t.duration });
      out.push(this.redir.urlFor(SERVICE, id[1]));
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

  /* track ID -> Qobuz' file address (called by the redirector when MPD opens the track) */
  async resolve(id) {
    if (!this.loggedIn()) throw new Error('not logged in');
    if (!/^\d+$/.test(String(id))) throw new Error('bad id');
    try { return (await this.api.fileUrl(id, this.format())).url; } catch (e) {
      this.log.warn('Qobuz: no address for track ' + id + ': ' + e.message);
      throw e;
    }
  }
}

module.exports = { QobuzService, FORMATS, LIMITS, parse, uri, albumItem, trackItem };
