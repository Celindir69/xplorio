'use strict';
/* Shared pieces for streaming services without Volumio whose tracks are plain files on the web (Qobuz, HIGHRESAUDIO):
   - Redirector: a tiny server on 127.0.0.1. MPD's queue holds addresses like http://127.0.0.1:7781/qobuz/123.flac; only
     when MPD opens one, the service is asked for the real (signed, short-lived) address and MPD is sent there (302).
     So a queue stays playable for days, and seeking works as with any web file (MPD asks again with a range).
   - MetaStore: title, artist, album and cover of queued tracks (MPD itself only knows the proxy address), kept in a file.
   Unlike TIDAL (tags/tidal/proxy.js) nothing is downloaded, converted or cached here. */
const http = require('http');
const fs = require('fs');

const PATH_RE = /^\/([a-z]+)\/([A-Za-z0-9_-]{1,160})\.flac$/;   /* HIGHRESAUDIO: two UUIDs joined by _ */
const RESOLVED_TTL_MS = 4 * 60 * 1000;     /* Qobuz' addresses hold a few minutes; MPD asks again on every seek */

class Redirector {
  constructor({ port = 7781, host = '127.0.0.1', logger } = {}) {
    this.port = port;
    this.host = host;
    this.log = logger || { info() {}, warn() {}, error() {} };
    this.services = new Map();      /* prefix -> resolve(id) -> Promise of an https address */
    this.hits = new Map();          /* prefix/id -> {url, expires} */
    this.server = null;
    this.starting = null;
  }

  register(prefix, resolve) { this.services.set(prefix, resolve); }
  urlFor(prefix, id) { return 'http://' + this.host + ':' + this.port + '/' + prefix + '/' + id + '.flac'; }

  /* MPD address -> {prefix, id} for one of the registered services, else null */
  parse(file) {
    const m = /^http:\/\/127\.0\.0\.1:(\d+)(\/[^?#]*)$/.exec(String(file || ''));
    if (!m || Number(m[1]) !== this.port) return null;
    const p = PATH_RE.exec(m[2]);
    return p && this.services.has(p[1]) ? { prefix: p[1], id: p[2] } : null;
  }

  forget(prefix) {
    for (const k of [...this.hits.keys()]) if (k.indexOf(prefix + '/') === 0) this.hits.delete(k);
  }

  async target(prefix, id) {
    const key = prefix + '/' + id, hit = this.hits.get(key);
    if (hit && hit.expires > Date.now()) return hit.url;
    const url = await this.services.get(prefix)(id);
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('no stream address');
    this.hits.set(key, { url, expires: Date.now() + RESOLVED_TTL_MS });
    if (this.hits.size > 200) this.hits.delete(this.hits.keys().next().value);
    return url;
  }

  start() {
    if (this.server) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this.handle(req, res));
      srv.once('error', (e) => { this.starting = null; reject(e); });
      srv.listen(this.port, this.host, () => {
        this.server = srv;
        this.port = srv.address().port;       /* port 0 in the tests */
        this.starting = null;
        resolve();
      });
    });
    return this.starting;
  }

  handle(req, res) {
    const p = PATH_RE.exec(String(req.url || '').split('?')[0]);
    if (!p || !this.services.has(p[1]) || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404); res.end(); return; }
    this.target(p[1], p[2]).then((url) => {
      res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
      res.end();
    }, (e) => {
      this.log.warn(p[1] + ': track ' + p[2] + ' not playable: ' + (e && e.message));
      res.writeHead(404); res.end();
    });
  }

  stop() {
    if (!this.server) return Promise.resolve();
    const srv = this.server;
    this.server = null;
    return new Promise((r) => srv.close(() => r()));
  }
}

/* what MPD does not know about a queued track; the oldest go first above max */
class MetaStore {
  constructor(file, { max = 3000, logger } = {}) {
    this.file = file;
    this.max = max;
    this.log = logger || { warn() {} };
    this.map = new Map();
    this.timer = null;
    try { (JSON.parse(fs.readFileSync(file, 'utf8')) || []).forEach((m) => { if (m && m.id) this.map.set(String(m.id), m); }); } catch (e) { /* none yet */ }
  }
  get(id) { return this.map.get(String(id)) || null; }
  set(id, m) {
    id = String(id);
    this.map.delete(id);
    this.map.set(id, Object.assign({ id }, m));
  }
  save() {
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      try { fs.writeFileSync(this.file, JSON.stringify([...this.map.values()])); } catch (e) { this.log.warn(e.message); }
    }, 1000);
    if (this.timer.unref) this.timer.unref();
  }
}

/* a queue or state entry of MPD for a proxy address -> as Volumio's entries of that service look (o is changed) */
function decorateEntry(o, service, uri, m) {
  m = m || {};
  o.uri = uri;
  o.service = service;
  o.trackType = service;
  if (o.stream !== undefined) o.stream = false;
  if (o.type !== undefined) o.type = 'song';
  if (m.title) { o.title = m.title; if (o.name !== undefined) o.name = m.title; }
  if (m.artist) o.artist = m.artist;
  if (m.album) o.album = m.album;
  o.albumart = m.albumart || '';
  if (!o.duration && m.duration) o.duration = m.duration;
}

/* Volumio-shaped answers */
function list(items, { title, views = ['list', 'grid'] } = {}) {
  const l = { availableListViews: views, items };
  if (title) { l.type = 'title'; l.title = title; }
  return l;
}
function nav(lists, { info, prev } = {}) {
  const navigation = { prev: { uri: prev || '' }, lists };
  if (info) navigation.info = info;
  return { navigation };
}

module.exports = { Redirector, MetaStore, decorateEntry, list, nav };
