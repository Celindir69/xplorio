'use strict';
/* Qobuz web API (https://www.qobuz.com/api.json/0.2/) for Xplorio without Volumio.
   Qobuz gives out no keys of its own any more; like other open players (upmpdcli, qobuz-dl, streamrip) Xplorio takes the
   app ID, the signing secret and the OAuth key from Qobuz' own web player (play.qobuz.com) and remembers them.
   Sign-in: OAuth in the browser (www.qobuz.com/signin/oauth), Qobuz sends the browser back to the tag service with a
   code, which is exchanged here for the user's token. Stream addresses (track/getFileUrl) need a signature (md5). */
const crypto = require('crypto');

const API = 'https://www.qobuz.com/api.json/0.2/';
const PLAYER = 'https://play.qobuz.com';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const TTL_MS = 10 * 60 * 1000;

class QobuzError extends Error {
  constructor(status, body, what) {
    super('Qobuz ' + what + ': ' + status + (body && body.message ? ' ' + body.message : ''));
    this.status = status;
    this.body = body;
    this.code = status === 401 ? 'auth' : 'api';
  }
}

function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

/* the web player's bundle.js -> {appId, secrets: [..], privateKey}. Seeds and their info/extras parts are spread over
   the bundle per time zone; each secret is base64 of seed + info + extras without the last 44 characters. */
function parseBundle(js) {
  js = String(js || '');
  const app = /production:\{api:\{appId:"(\d{9})",appSecret:"(\w{32})"/.exec(js);
  if (!app) throw new Error('app id not found');
  const seeds = [];
  const seedRe = /[a-z]\.initialSeed\("([\w=]+)",window\.utimezone\.([a-z]+)\)/g;
  let m;
  while ((m = seedRe.exec(js))) seeds.push({ tz: m[2], parts: [m[1]] });
  if (seeds.length > 1) seeds.unshift(seeds.splice(1, 1)[0]);      /* as qobuz-dl: the second one is usually the right one */
  if (seeds.length) {
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const re = new RegExp('name:"\\w+/(' + seeds.map((s) => cap(s.tz)).join('|') + ')",info:"([\\w=]+)",extras:"([\\w=]+)"', 'g');
    while ((m = re.exec(js))) {
      const s = seeds.find((x) => x.tz === m[1].toLowerCase());
      if (s) s.parts.push(m[2], m[3]);
    }
  }
  const secrets = seeds.map((s) => {
    try { return Buffer.from(s.parts.join('').slice(0, -44), 'base64').toString('utf8'); } catch (e) { return ''; }
  }).filter((s) => /^[\w]{16,64}$/.test(s));
  const pk = /privateKey:\s*"([A-Za-z0-9]{6,30})"/.exec(js);
  return { appId: app[1], secrets, privateKey: pk ? pk[1] : '' };
}

class QobuzApi {
  /* store: get/set (qobuz.json); fetch */
  constructor({ store, fetch, logger, now = Date.now }) {
    this.store = store;
    this.fetch = fetch;
    this.log = logger || { info() {}, warn() {}, error() {} };
    this.now = now;
    this.cache = new Map();
    this.keysLoad = null;
  }

  appId() { return String(this.store.get('appId', '') || ''); }
  token() { return String(this.store.get('token', '') || ''); }

  /* app ID & co. from the web player, once; again with fresh = true (Qobuz changed them) */
  keys(fresh) {
    if (!fresh && this.appId() && this.store.get('secrets', []).length) return Promise.resolve();
    if (!this.keysLoad) {
      this.keysLoad = (async () => {
        const page = await this.fetch(PLAYER + '/login', { headers: { 'User-Agent': UA } });
        const html = await page.text();
        const b = /<script src="(\/resources\/[^"]+\/bundle\.js)"/.exec(html);
        if (!b) throw new Error('Qobuz web player: bundle not found');
        const js = await (await this.fetch(PLAYER + b[1], { headers: { 'User-Agent': UA } })).text();
        const k = parseBundle(js);
        if (!k.secrets.length) throw new Error('Qobuz web player: no secret found');
        this.store.set('appId', k.appId);
        this.store.set('secrets', k.secrets);
        this.store.set('privateKey', k.privateKey);
        this.store.set('secret', '');
      })().then(() => { this.keysLoad = null; }, (e) => { this.keysLoad = null; throw e; });
    }
    return this.keysLoad;
  }

  async request(method, params, { post = false, auth = true, ttl = 0 } = {}) {
    await this.keys();
    params = Object.assign({}, params);
    Object.keys(params).forEach((k) => { if (params[k] === undefined || params[k] === null || params[k] === '') delete params[k]; });
    params.app_id = this.appId();
    const qs = new URLSearchParams(params).toString();
    const key = method + '?' + qs;
    if (ttl > 0) {
      const hit = this.cache.get(key);
      if (hit && hit.expires > this.now()) return hit.value;
    }
    const headers = { 'User-Agent': UA, 'X-App-Id': this.appId() };
    if (auth && this.token()) headers['X-User-Auth-Token'] = this.token();
    let res;
    if (post) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      res = await this.fetch(API + method, { method: 'POST', headers, body: qs });
    } else res = await this.fetch(API + method + '?' + qs, { headers });
    let body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (res.status !== 200 || !body || body.status === 'error') throw new QobuzError(res.status === 200 ? 400 : res.status, body, method);
    if (ttl > 0) {
      this.cache.set(key, { value: body, expires: this.now() + ttl });
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value);
    }
    return body;
  }
  get(method, params, ttl) { return this.request(method, params, { ttl: ttl === undefined ? TTL_MS : ttl }); }
  flush() { this.cache.clear(); }

  /* where the user signs in; Qobuz sends the browser to redirect with ?code=… (or code_autorisation) */
  async oauthUrl(redirect) {
    await this.keys();
    return 'https://www.qobuz.com/signin/oauth?ext_app_id=' + encodeURIComponent(this.appId()) + '&redirect_url=' + encodeURIComponent(redirect);
  }

  /* code from the browser -> token and account; free accounts cannot stream */
  async loginWithCode(code) {
    await this.keys();
    let pk = this.store.get('privateKey', '');
    if (!pk) { await this.keys(true); pk = this.store.get('privateKey', ''); }
    const cb = await this.fetch(API + 'oauth/callback?' + new URLSearchParams({ code, private_key: pk, app_id: this.appId() }).toString(),
      { headers: { 'User-Agent': UA, 'X-App-Id': this.appId() } });
    let cj = null;
    try { cj = await cb.json(); } catch (e) { cj = null; }
    if (cb.status !== 200 || !cj || !cj.token) throw new QobuzError(cb.status, cj, 'oauth');
    return this.loginWithToken(cj.token);
  }

  async loginWithToken(token) {
    const res = await this.fetch(API + 'user/login', { method: 'POST',
      headers: { 'User-Agent': UA, 'X-App-Id': this.appId(), 'X-User-Auth-Token': token, 'Content-Type': 'text/plain;charset=UTF-8' },
      body: 'extra=partner' });
    let j = null;
    try { j = await res.json(); } catch (e) { j = null; }
    if (res.status !== 200 || !j || !j.user) throw new QobuzError(res.status, j, 'login');
    const params = j.user.credential && j.user.credential.parameters;
    if (!params) { const e = new Error('free account'); e.code = 'free'; throw e; }
    this.store.set('token', j.user_auth_token || token);
    this.store.set('userId', String(j.user.id || ''));
    this.store.set('username', j.user.display_name || j.user.login || '');
    this.store.set('plan', params.short_label || (j.user.credential && j.user.credential.label) || '');
    this.store.set('secret', '');
    this.flush();
    return j;
  }

  logout() {
    ['token', 'userId', 'username', 'plan', 'secret'].forEach((k) => this.store.set(k, ''));
    this.flush();
  }

  /* one getFileUrl request signed with secret -> {status, body} */
  async fileUrlWith(trackId, format, secret) {
    const ts = String(Math.floor(this.now() / 1000));
    const sig = md5('trackgetFileUrlformat_id' + format + 'intentstreamtrack_id' + trackId + ts + secret);
    try {
      return { status: 200, body: await this.request('track/getFileUrl', { format_id: format, intent: 'stream', track_id: trackId, request_ts: ts, request_sig: sig }) };
    } catch (e) {
      if (!(e instanceof QobuzError)) throw e;
      return { status: e.status, body: e.body, error: e };
    }
  }

  /* signed address of the file; format: 27 = up to 24/192, 7 = up to 24/96, 6 = CD, 5 = MP3 320.
     Which of the web player's secrets is the right one shows only here: Qobuz answers 400 to a wrong signature
     (userLibrary/getAlbumsList also takes wrong ones). So all are tried once, and the one that works is kept */
  async fileUrl(trackId, format) {
    await this.keys();
    const known = this.store.get('secret', '');
    let r = known ? await this.fileUrlWith(trackId, format, known) : { status: 400 };
    if (r.status === 400) {
      r = null;
      for (let round = 0; round < 2 && !r; round++) {
        if (round) await this.keys(true);                  /* Qobuz has changed its web player */
        for (const s of this.store.get('secrets', [])) {
          if (s === known && !round) continue;
          const x = await this.fileUrlWith(trackId, format, s);
          if (x.status !== 400) { this.store.set('secret', s); r = x; break; }
        }
      }
      if (!r) throw new Error('no working Qobuz secret (signature refused)');
    }
    if (r.error) throw r.error;
    const b = r.body || {};
    if (b.sample) { const e = new Error('only a preview (subscription or region)'); e.code = 'sample'; throw e; }
    if (!b.url) {
      const why = Array.isArray(b.restrictions) && b.restrictions[0] && b.restrictions[0].code;
      throw new Error(why ? 'not streamable: ' + why : 'no stream address');
    }
    return b;
  }
}

module.exports = { QobuzApi, QobuzError, parseBundle, md5 };
