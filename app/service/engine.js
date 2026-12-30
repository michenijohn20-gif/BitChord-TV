/*
 * BitChord for Samsung TV: the on-TV engine.
 *
 * Runs as a Tizen web service (Node.js on the TV itself), started by the app.
 * It exists because a packaged TV page sends "Origin: file://", which YouTube
 * refuses; from here requests carry the right headers. It listens on loopback
 * only (but for the minutes a Google sign-in is under way), and hands the page small, already-parsed JSON plus the audio bytes.
 *
 * Tizen 4.0 ships a Node 4 era runtime: keep this file to plain ES5.
 *
 * Licensed under the GPLv3, like the rest of BitChord.
 */
'use strict';

var http = require('http');
var https = require('https');
var url = require('url');
var zlib = require('zlib');
var crypto = require('crypto');
var os = require('os');

var VERSION = '0.6.0';
var PORT = 38917;
var HOST = '127.0.0.1';

var MUSIC = 'https://music.youtube.com';
var WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
var REMIX_VERSION = '1.20260707.12.00';

/* Clients that hand out complete, unciphered audio URLs without a PoToken. */
var PLAYER_CLIENTS = [
  {
    id: '101',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    client: { clientName: 'VISIONOS', clientVersion: '0.1', deviceMake: 'Apple', deviceModel: 'RealityDevice14,1', osName: 'visionOS', osVersion: '1.3.21O771' }
  },
  {
    id: '28',
    ua: 'com.google.android.apps.youtube.vr.oculus/1.43.32 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1; Cronet/107.0.5284.2)',
    client: { clientName: 'ANDROID_VR', clientVersion: '1.43.32', deviceMake: 'Oculus', deviceModel: 'Quest 3', osName: 'Android', osVersion: '12', androidSdkVersion: 32 }
  }
];

var agent = new https.Agent({ keepAlive: true, maxSockets: 8 });

// ---------------------------------------------------------------- transport

function once(fn) {
  var done = false;
  return function () { if (!done) { done = true; fn.apply(null, arguments); } };
}

/*
 * Let's Encrypt's root certificates (ISRG Root X1 and X2), as Mozilla and Node ship
 * them. The TV's Node is older than their use, and lrc.red is vouched for by them.
 */
var ISRG = [
  '-----BEGIN CERTIFICATE-----\nMIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAwTzELMAkG\nA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2VhcmNoIEdyb3VwMRUw\nEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4WhcNMzUwNjA0MTEwNDM4WjBP\nMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJuZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3Jv\ndXAxFTATBgNVBAMTDElTUkcgUm9vdCBYMTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoC\nggIBAK3oJHP0FDfzm54rVygch77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj\n/RQSa78f0uoxmyF+0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7i\nS4+3mX6UA5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW\nT8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyHB5T0Y3Hs\nLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UCB5iPNgiV5+I3lg02\ndZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUvKBds0pjBqAlkd25HN7rOrFle\naJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWnOlFuhjuefXKnEgV4We0+UXgVCwOPjdAv\nBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTnjh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymC\nzLq9gwQbooMDQaHWBfEbwrbwqHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC\n1CLQJ13hef4Y53CIrU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIB\nBjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq\nhkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZLubhzEFnT\nIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ3BebYhtF8GaV0nxv\nwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KKNFtY2PwByVS5uCbMiogziUwt\nhDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5ORAzI4JMPJ+GslWYHb4phowim57iaztX\nOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7UrTkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIu\nvtd7u+Nxe5AW0wdeRlN8NwdCjNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1N\nbdWhscdCb+ZAJzVcoyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4k\nqKOJ2qxq4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA\nmRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57demyPxgcY\nxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=\n-----END CERTIFICATE-----\n',
  '-----BEGIN CERTIFICATE-----\nMIICGzCCAaGgAwIBAgIQQdKd0XLq7qeAwSxs6S+HUjAKBggqhkjOPQQDAzBPMQswCQYDVQQG\nEwJVUzEpMCcGA1UEChMgSW50ZXJuZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNV\nBAMTDElTUkcgUm9vdCBYMjAeFw0yMDA5MDQwMDAwMDBaFw00MDA5MTcxNjAwMDBaME8xCzAJ\nBgNVBAYTAlVTMSkwJwYDVQQKEyBJbnRlcm5ldCBTZWN1cml0eSBSZXNlYXJjaCBHcm91cDEV\nMBMGA1UEAxMMSVNSRyBSb290IFgyMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAEzZvVn4CDCuwJ\nSvMWSj5cz3es3mcFDR0HttwW+1qLFNvicWDEukWVEYmO6gbf9yoWHKS5xcUy4APgHoIYOIvX\nRdgKam7mAHf7AlF9ItgKbppbd9/w+kHsOdx1ymgHDB/qo0IwQDAOBgNVHQ8BAf8EBAMCAQYw\nDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4EFgQUfEKWrt5LSDv6kviejM9ti6lyN5UwCgYIKoZI\nzj0EAwMDaAAwZQIwe3lORlCEwkSHRhtFcP9Ymd70/aTSVaYgLXTWNLxBo1BfASdWtL4ndQav\nEi51mI38AjEAi/V3bNTIZargCyzuFJ0nN6T5U6VR5CmD1/iQMVtCnwr1/q4AaOeMSQ+2b1tb\nFfLn\n-----END CERTIFICATE-----\n'
];

/** Opens a request and calls back with the raw response. Returns the request. */
function open(target, opts, cb) {
  var finish = once(cb);
  var o = url.parse(target);
  o.method = opts.body ? 'POST' : 'GET';
  o.headers = opts.headers || {};
  o.agent = agent;
  if (o.hostname === 'lrc.red') o.ca = ISRG;
  if (opts.body) o.headers['Content-Length'] = Buffer.byteLength(opts.body);
  var req = https.request(o, function (res) { finish(null, res); });
  req.on('error', function (e) { finish(e); });
  req.setTimeout(opts.timeout || 15000, function () { req.abort(); finish(new Error('Timed out')); });
  req.end(opts.body);
  return req;
}

/** Fetches a whole text body, retrying once when the connection drops. */
function text(target, opts, cb, retried) {
  var finish = once(cb);
  opts.headers = opts.headers || {};
  opts.headers['Accept-Encoding'] = 'gzip';
  function fail(e) {
    if (retried) return finish(e);
    setTimeout(function () { text(target, opts, finish, true); }, 400);
  }
  fail = once(fail);
  open(target, opts, function (err, res) {
    if (err) return fail(err);
    var src = res;
    if (res.headers['content-encoding'] === 'gzip') src = res.pipe(zlib.createGunzip());
    var parts = [];
    src.on('data', function (d) { parts.push(d); });
    src.on('end', function () { finish(null, res.statusCode, Buffer.concat(parts).toString('utf8')); });
    src.on('error', fail);
    res.on('error', fail);
    res.on('aborted', function () { fail(new Error('Connection lost')); });
  });
}

function parseJson(body) { try { return JSON.parse(body); } catch (e) { return null; } }

// ---------------------------------------------------------------- innertube

var visitor = null;
var visitorWaiters = null;

/** YouTube answers "not a bot" to callers with no visitor id, so mint one first. */
function withVisitor(cb) {
  if (visitor) return cb(visitor);
  if (visitorWaiters) { visitorWaiters.push(cb); return; }
  visitorWaiters = [cb];
  text('https://www.youtube.com/sw.js_data', { headers: { 'User-Agent': WEB_UA } }, function (err, status, body) {
    var m = err ? null : /"(Cg[A-Za-z0-9_%-]{20,})"/.exec(body);
    visitor = m ? m[1] : null;
    var waiting = visitorWaiters;
    visitorWaiters = null;
    waiting.forEach(function (w) { w(visitor); });
  });
}

function copy(into, from) {
  Object.keys(from).forEach(function (k) { into[k] = from[k]; });
  return into;
}

/** An error the page acts on: 'noaccount' (hand it over again) or 'expired' (sign in again). */
function accountError(code) {
  var e = new Error(code === 'expired' ? 'Google no longer accepts this sign-in' : 'Not signed in');
  e.code = code;
  return e;
}

/** Asks YouTube Music. [q] is the page's request; one carrying the account's key is asked as the listener. */
function music(endpoint, extras, cb, q) {
  var who = null;
  if (q && q.k) {
    if (!account || account.key !== q.k) return cb(accountError('noaccount'));
    who = account;
  }
  withVisitor(function (vd) {
    if (who && who.visitorData) vd = who.visitorData;
    var client = { clientName: 'WEB_REMIX', clientVersion: REMIX_VERSION, hl: 'en' };
    if (vd) client.visitorData = vd;
    var headers = {
      'Content-Type': 'application/json', 'User-Agent': WEB_UA, 'Accept-Language': 'en',
      'Origin': MUSIC, 'X-Origin': MUSIC, 'Referer': MUSIC + '/',
      'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': REMIX_VERSION
    };
    if (vd) headers['X-Goog-Visitor-Id'] = vd;
    var user = { lockedSafetyMode: false };
    if (who) {
      headers.Cookie = who.cookie;
      headers.Authorization = signature(who.cookie);
      headers['X-Goog-AuthUser'] = who.authUser || '0';
      if (who.pageId) { headers['X-Goog-PageId'] = who.pageId; user.onBehalfOfUser = who.pageId; }
    }
    var body = copy({ context: { client: client, user: user } }, extras);
    text(MUSIC + '/youtubei/v1/' + endpoint + (endpoint.indexOf('?') < 0 ? '?' : '&') + 'prettyPrint=false', { headers: headers, body: JSON.stringify(body) }, function (err, status, raw) {
      if (err) return cb(err);
      var json = parseJson(raw);
      if (who && (status === 401 || status === 403 || (json && signedOut(json)))) return cb(accountError('expired'));
      if (status !== 200 || !json) return cb(new Error('YouTube Music answered ' + status));
      cb(null, json);
    });
  });
}

// ---------------------------------------------------------------- Google account
//
// A listener's own session, sent over from their computer by sign-in/. It is
// kept by the page and handed to the engine, with a random key; only requests
// carrying that key are made as the listener, so another page on the TV asking
// this engine gets strangers' answers. Playback never uses the account.

var account = null;   // { key, cookie, authUser, pageId, visitorData, name }
var pairing = null;   // the sign-in under way
var PAIR_PORT = PORT + 1;
var PAIR_MS = 15 * 60 * 1000;
var LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32, none easily mistaken

function cookieValue(cookie, names) {
  var jar = {};
  cookie.split(';').forEach(function (c) { var at = c.indexOf('='); if (at > 0) jar[c.slice(0, at).trim()] = c.slice(at + 1).trim(); });
  return names.map(function (n) { return jar[n]; }).filter(Boolean)[0] || '';
}

/** Google's own scheme for its web pages: a dated hash of one of the cookies. */
function signature(cookie) {
  var now = Math.floor(Date.now() / 1000);
  var secret = cookieValue(cookie, ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID']);
  return 'SAPISIDHASH ' + now + '_' + crypto.createHash('sha1').update(now + ' ' + secret + ' ' + MUSIC, 'utf8').digest('hex');
}

function signedOut(json) {
  return (dig(json, 'responseContext', 'serviceTrackingParams') || []).some(function (s) {
    return (s.params || []).some(function (p) { return p.key === 'logged_in' && p.value === '0'; });
  });
}

function validAccount(a) {
  var plain = function (v, max) { return v === undefined || v === null || v === '' || (typeof v === 'string' && v.length <= max && /^[\x20-\x7e]*$/.test(v)); };
  return !!a && typeof a.cookie === 'string' && plain(a.cookie, 12000) && plain(a.authUser, 4) && plain(a.pageId, 64) && plain(a.visitorData, 1000) &&
    !!cookieValue(a.cookie, ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID']);
}

/** Collects a small body. */
function bodyOf(req, limit, cb) {
  var finish = once(cb);
  var parts = [];
  var size = 0;
  req.on('data', function (d) {
    size += d.length;
    if (size > limit) { finish(new Error('Too much')); req.destroy(); return; }
    parts.push(d);
  });
  req.on('end', function () { finish(null, Buffer.concat(parts).toString('utf8')); });
  req.on('error', finish);
}

/** The page handing its account over, after the engine has been restarted. */
function takeAccount(req, res, q) {
  bodyOf(req, 20000, function (err, raw) {
    var a = err ? null : parseJson(raw);
    if (!q.k || q.k.length < 20 || !validAccount(a)) return reply(res, 400, { error: 'Not an account' });
    account = { key: q.k, cookie: a.cookie, authUser: a.authUser, pageId: a.pageId, visitorData: a.visitorData, name: a.name };
    reply(res, 200, { ok: true });
  });
}

function signOut(q, cb) {
  if (account && account.key === q.k) account = null;
  stopPairing();
  cb(null, { ok: true });
}

/** This TV's address on the home network. */
function address() {
  var found = [];
  try {
    var all = os.networkInterfaces();
    Object.keys(all).forEach(function (name) {
      all[name].forEach(function (a) { if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) found.push(a.address); });
    });
  } catch (e) { /* the page says where to look it up */ }
  found.sort(function (a, b) { return (a.indexOf('192.168.') === 0 ? 0 : 1) - (b.indexOf('192.168.') === 0 ? 0 : 1); });
  return found[0] || '';
}

/**
 * Listens on the home network for a sign-in. The session arrives encrypted with
 * the code on the screen (ten letters, fifty bits, slowed by PBKDF2); five wrong
 * ones, fifteen minutes, or leaving the page end it.
 */
function pair(q, cb) {
  stopPairing();
  if (q.stop) return cb(null, { ok: true });
  if (!q.k || q.k.length < 20) return cb(new Error('No key'));
  var random = crypto.randomBytes(10);
  var code = '';
  for (var i = 0; i < random.length; i++) code += LETTERS[random[i] % 32];
  var mine = { key: q.k, code: code, wrong: 0, busy: false, result: null, state: 'waiting', server: null, timer: 0 };
  var finish = once(cb);
  mine.server = http.createServer(function (req, res) {
    if (req.method !== 'POST' || url.parse(req.url).pathname !== '/signin') return reply(res, 404, { error: 'BitChord on this TV is waiting for its sign-in helper' });
    bodyOf(req, 40000, function (err, raw) {
      if (err) return;
      if (pairing !== mine || mine.busy) return reply(res, 409, { error: 'The TV is not waiting for a sign-in' });
      mine.busy = true;
      unseal(parseJson(raw), mine.code, function (e, session) {
        if (e || !session) {
          mine.busy = false;
          if (++mine.wrong >= 5) { mine.state = 'closed'; hangUp(mine); }
          return reply(res, 403, { error: mine.wrong >= 5 ? 'Too many wrong codes. Open the sign-in page on the TV again' : 'That code doesn\u2019t match the one on the TV' });
        }
        if (!validAccount(session)) { mine.busy = false; return reply(res, 400, { error: 'There is no Google sign-in in what was sent' }); }
        mine.state = 'checking';
        confirm(session, mine.key, function (x, name) {
          mine.busy = false;
          if (x) { mine.state = 'waiting'; return reply(res, 502, { error: x.message }); }
          session.name = name;
          mine.result = session;
          mine.state = 'done';
          reply(res, 200, { ok: true, name: name });
          hangUp(mine);
        });
      });
    });
  });
  mine.server.on('error', function (e) { finish(new Error('The TV can\u2019t listen for the sign-in: ' + e.message)); });
  mine.server.listen(PAIR_PORT, function () {
    pairing = mine;
    mine.timer = setTimeout(function () { mine.state = 'closed'; hangUp(mine); }, PAIR_MS);
    finish(null, { code: code, address: address(), port: PAIR_PORT });
  });
}

function hangUp(p) { clearTimeout(p.timer); try { p.server.close(); } catch (e) { /* closed already */ } }
function stopPairing() { if (pairing) hangUp(pairing); pairing = null; }

/** What the page asks while its sign-in screen is open. The session is handed over once. */
function paired(q, cb) {
  if (!pairing || pairing.key !== q.k) return cb(null, { state: 'closed' });
  var p = pairing;
  if (p.state === 'done') pairing = null;
  cb(null, { state: p.state, wrong: p.wrong, account: p.state === 'done' ? p.result : undefined });
}

function unseal(box, code, cb) {
  var part = function (name) { return new Buffer(String((box && box[name]) || ''), 'base64'); };
  var salt = part('salt');
  var iv = part('iv');
  var data = part('data');
  var mac = part('mac');
  if (salt.length !== 16 || iv.length !== 16 || mac.length !== 32 || !data.length || data.length % 16) return cb(new Error('Not a sign-in'));
  crypto.pbkdf2(code, salt, 100000, 64, 'sha256', function (err, keys) {
    if (err) return cb(err);
    var real = crypto.createHmac('sha256', keys.slice(32)).update(Buffer.concat([salt, iv, data])).digest();
    var off = 0;
    for (var i = 0; i < 32; i++) off |= real[i] ^ mac[i];
    if (off) return cb(new Error('Wrong code'));
    try {
      var d = crypto.createDecipheriv('aes-256-cbc', keys.slice(0, 32), iv);
      cb(null, parseJson(Buffer.concat([d.update(data), d.final()]).toString('utf8')));
    } catch (e) { cb(e); }
  });
}

/** Signs in for real, by asking whose account it is. */
function confirm(session, key, cb) {
  var before = account;
  account = { key: key, cookie: session.cookie, authUser: session.authUser, pageId: session.pageId, visitorData: session.visitorData };
  music('account/account_menu', {}, function (err, json) {
    var who = err ? null : find(json, 'activeAccountHeaderRenderer');
    if (!who) { account = before; return cb(err && !err.code ? err : new Error('Google didn\u2019t accept this sign-in')); }
    cb(null, account.name = textOf(who.accountName) || 'Signed in');
  }, { k: key });
}

// ---------------------------------------------------------------- parsing

function dig(root) {
  for (var i = 1; i < arguments.length; i++) {
    if (root === null || root === undefined) return undefined;
    root = root[arguments[i]];
  }
  return root;
}

function runs(node) { return (node && node.runs) || []; }
function textOf(node) { return runs(node).map(function (r) { return r.text; }).join(''); }

/** Depth-first search for the first value under [key]. */
function find(root, key) {
  if (!root || typeof root !== 'object') return undefined;
  if (!Array.isArray(root) && root[key] !== undefined) return root[key];
  var keys = Object.keys(root);
  for (var i = 0; i < keys.length; i++) {
    var hit = find(root[keys[i]], key);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function thumbOf(node) {
  var list = find(node, 'thumbnails');
  if (!list || !list.length) return '';
  var u = list[list.length - 1].url || '';
  return u.indexOf('//') === 0 ? 'https:' + u : u;
}

function kindOf(browse) {
  var id = browse.browseId || '';
  var page = dig(browse, 'browseEndpointContextSupportedConfigs', 'browseEndpointContextMusicConfig', 'pageType') || '';
  if (/PODCAST|NON_MUSIC/.test(page) || id.indexOf('MPSP') === 0 || id.indexOf('MPED') === 0) return null;
  if (/ALBUM|AUDIOBOOK/.test(page) || id.indexOf('MPRE') === 0) return 'album';
  if (/ARTIST|USER_CHANNEL/.test(page) || id.indexOf('UC') === 0) return 'artist';
  if (/PLAYLIST/.test(page) || id.indexOf('VL') === 0) return 'playlist';
  return null;
}

var CLOCK = /^(\d+:)?\d{1,2}:\d{2}$/;
var TYPE_WORD = /^(Song|Video|Album|Single|EP|Artist|Playlist|Episode|Podcast|Profile)$/;
var COUNT = /(views|plays|likes|subscribers|songs|minutes|monthly audience)$/i;

function seconds(clock) {
  return clock.split(':').reduce(function (total, part) { return total * 60 + Number(part); }, 0);
}

/** Reads artist, album, length and a tidy subtitle out of "Song • Artist • Album • 3:45". */
function credits(list) {
  var out = { artist: '', artistId: '', album: '', albumId: '', dur: 0, subtitle: '' };
  var artists = [];
  var plain = [];
  list.forEach(function (r) {
    var t = (r.text || '').trim();
    var browse = dig(r, 'navigationEndpoint', 'browseEndpoint');
    var kind = browse ? kindOf(browse) : null;
    if (kind === 'artist') {
      artists.push(t);
      if (!out.artistId) out.artistId = browse.browseId;
    } else if (kind === 'album') {
      out.album = t;
      out.albumId = browse.browseId;
    } else if (CLOCK.test(t)) {
      out.dur = seconds(t);
    } else if (t && !/^[•,&]$/.test(t) && !TYPE_WORD.test(t) && !COUNT.test(t)) {
      plain.push(t);
    }
  });
  out.artist = artists.join(', ') || plain[0] || '';
  out.subtitle = list.map(function (r) { return r.text; }).join('').split(' • ').filter(function (p) {
    return p && !TYPE_WORD.test(p.trim()) && !CLOCK.test(p.trim());
  }).join(' • ');
  return out;
}

function song(id, title, c, thumb) {
  return {
    t: 'song', id: id, title: title, artist: c.artist, artistId: c.artistId,
    album: c.album, albumId: c.albumId, dur: c.dur, thumb: thumb, subtitle: c.artist || c.subtitle
  };
}

/** A list row: a song, or a link to an album, artist or playlist. */
function listItem(r) {
  var columns = (r.flexColumns || []).map(function (c) {
    return dig(c, 'musicResponsiveListItemFlexColumnRenderer', 'text');
  });
  var title = textOf(columns[0]);
  var rest = [];
  columns.slice(1).forEach(function (c) {
    if (rest.length && runs(c).length) rest.push({ text: ' • ' });
    rest = rest.concat(runs(c));
  });
  var c = credits(rest);
  (r.fixedColumns || []).forEach(function (f) {
    var t = textOf(dig(f, 'musicResponsiveListItemFixedColumnRenderer', 'text')).trim();
    if (CLOCK.test(t)) c.dur = seconds(t);
  });
  var thumb = thumbOf(r.thumbnail);
  var browse = dig(r, 'navigationEndpoint', 'browseEndpoint');
  if (browse) {
    var kind = kindOf(browse);
    return kind && title ? { t: kind, id: browse.browseId, title: title, subtitle: c.subtitle, thumb: thumb } : null;
  }
  var watch = find(columns[0], 'watchEndpoint') || find(r.overlay, 'watchEndpoint') || {};
  var id = dig(r, 'playlistItemData', 'videoId') || watch.videoId;
  if (!id || !title || r.musicItemRendererDisplayPolicy === 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT') return null;
  return song(id, title, c, thumb);
}

/** A shelf card. */
function cardItem(r) {
  var title = textOf(r.title);
  var sub = runs(r.subtitle);
  var nav = r.navigationEndpoint || {};
  var thumb = thumbOf(r.thumbnailRenderer);
  if (nav.browseEndpoint) {
    var kind = kindOf(nav.browseEndpoint);
    return kind && title ? { t: kind, id: nav.browseEndpoint.browseId, title: title, subtitle: credits(sub).subtitle, thumb: thumb } : null;
  }
  if (nav.watchEndpoint && nav.watchEndpoint.videoId) return song(nav.watchEndpoint.videoId, title, credits(sub), thumb);
  if (nav.watchPlaylistEndpoint) {
    return { t: 'playlist', id: 'VL' + nav.watchPlaylistEndpoint.playlistId, title: title, subtitle: textOf(r.subtitle), thumb: thumb };
  }
  return null;
}

function moodItem(r) {
  var browse = dig(r, 'clickCommand', 'browseEndpoint');
  if (!browse || !browse.params) return null;
  var argb = dig(r, 'solid', 'leftStripeColor') || 0;
  return {
    t: 'mood', id: browse.browseId, params: browse.params, title: textOf(r.buttonText),
    color: '#' + ('00000' + (argb % 0x1000000).toString(16)).slice(-6)
  };
}

function itemOf(node) {
  if (node.musicResponsiveListItemRenderer) return listItem(node.musicResponsiveListItemRenderer);
  if (node.musicTwoRowItemRenderer) return cardItem(node.musicTwoRowItemRenderer);
  if (node.musicNavigationButtonRenderer) return moodItem(node.musicNavigationButtonRenderer);
  return null;
}

function continuationIn(contents) {
  var last = contents && contents[contents.length - 1];
  return dig(last, 'continuationItemRenderer') ? find(last, 'token') || '' : '';
}

function shelfOf(title, contents, more) {
  var items = (contents || []).map(itemOf).filter(Boolean);
  if (!items.length) return null;
  var shelf = { title: title || '', items: items };
  var kind = more && more.browseId ? kindOf(more) : null;
  if (kind) shelf.more = { t: kind, id: more.browseId, params: more.params || '', title: title };
  return shelf;
}

/** The "Top result" card, with the songs under it. */
function topResult(card) {
  var top = null;
  var first = runs(card.title)[0] || {};
  var nav = card.onTap || first.navigationEndpoint || {};
  var c = credits(runs(card.subtitle));
  var thumb = thumbOf(card.thumbnail);
  if (nav.watchEndpoint) top = song(nav.watchEndpoint.videoId, first.text, c, thumb);
  else if (nav.browseEndpoint && kindOf(nav.browseEndpoint)) {
    top = { t: kindOf(nav.browseEndpoint), id: nav.browseEndpoint.browseId, title: first.text, subtitle: c.subtitle, thumb: thumb };
  }
  var items = (card.contents || []).map(itemOf).filter(Boolean);
  // Under an artist, songs come with their plays but without the artist's name, which lyrics and covers need.
  if (top && top.t === 'artist') items.forEach(function (i) {
    if (i.t === 'song' && !i.artist) { i.artist = i.subtitle = top.title; i.artistId = top.id; }
  });
  if (top) items.unshift(top);
  return items.length ? { title: 'Top result', items: items } : null;
}

/** Every shelf on a page, whatever page it is, in reading order. */
function shelves(root) {
  var out = [];
  var loose = null;
  function push(s) { if (s) { out.push(s); loose = null; } }
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    var s;
    if ((s = node.musicCarouselShelfRenderer)) {
      var h = dig(s, 'header', 'musicCarouselShelfBasicHeaderRenderer') || {};
      return push(shelfOf(textOf(h.title), s.contents, dig(runs(h.title)[0], 'navigationEndpoint', 'browseEndpoint')));
    }
    if ((s = node.musicShelfRenderer)) {
      return push(shelfOf(textOf(s.title), s.contents, dig(s, 'bottomEndpoint', 'browseEndpoint')));
    }
    if ((s = node.musicPlaylistShelfRenderer)) {
      var list = shelfOf('', s.contents);
      if (list) { list.tracks = true; list.cont = continuationIn(s.contents); }
      return push(list);
    }
    // The rest of a long library list.
    if ((s = node.gridContinuation || node.musicShelfContinuation)) return push(shelfOf('', s.items || s.contents));
    if ((s = node.gridRenderer)) return push(shelfOf(textOf(dig(s, 'header', 'gridHeaderRenderer', 'title')), s.items));
    if ((s = node.musicCardShelfRenderer)) return push(topResult(s));
    // Search's mixed results come one to a section, in no shelf at all.
    if (node.musicResponsiveListItemRenderer) {
      var row = itemOf(node);
      if (row && !loose) { loose = { title: 'Results', items: [] }; out.push(loose); }
      if (row) loose.items.push(row);
      return;
    }
    Object.keys(node).forEach(function (k) { walk(node[k]); });
  })(root);
  return out;
}

function headerOf(root) {
  var h = find(root.contents, 'musicResponsiveHeaderRenderer') ||
    dig(root, 'header', 'musicImmersiveHeaderRenderer') || dig(root, 'header', 'musicVisualHeaderRenderer') ||
    dig(root, 'header', 'musicDetailHeaderRenderer') || dig(root, 'header', 'musicHeaderRenderer');
  if (!h) return null;
  var by = credits(runs(h.straplineTextOne));
  var description = h.description && (h.description.runs ? h.description : find(h.description, 'description'));
  return {
    title: textOf(h.title), artist: by.artist, artistId: by.artistId,
    subtitle: [textOf(h.subtitle), textOf(h.secondSubtitle)].filter(Boolean).join(' • '),
    description: textOf(description), thumb: thumbOf(h.thumbnail || h.foregroundThumbnail),
    listeners: textOf(h.monthlyListenerCount)
  };
}

/** Album rows carry no cover, and often no artist: both come from the header. */
function fillAlbum(page, id) {
  if (id.indexOf('MPRE') !== 0 || !page.header) return;
  var h = page.header;
  page.shelves.slice(0, 1).forEach(function (s) {
    s.tracks = true;
    s.items.forEach(function (i) {
      if (i.t !== 'song') return;
      i.thumb = i.thumb || h.thumb;
      i.artist = i.artistId ? i.artist : h.artist || i.artist;
      i.artistId = i.artistId || h.artistId;
      i.subtitle = i.artist;
      i.album = i.album || h.title;
      i.albumId = i.albumId || id;
    });
  });
}

function pageOf(json, id) {
  // A follow-up page carries both; its contents is an empty shell.
  var body = json.continuationContents || json.contents || {};
  var page = { header: headerOf(json), shelves: shelves(body), cont: '' };
  fillAlbum(page, id || '');
  var next = find(body, 'nextContinuationData');
  if (next) page.cont = next.continuation;
  return page;
}

// ---------------------------------------------------------------- catalogue

function browse(q, cb) {
  if (q.cont) {
    // Both forms of the token are sent, as BitChord does on the phone; either is enough.
    var token = encodeURIComponent(q.cont);
    var paged = 'browse?ctoken=' + token + '&continuation=' + token + '&type=next';
    if (q.list) {
      return music(paged, { continuation: q.cont }, function (err, json) {
        if (err) return cb(err);
        var more = find(json, 'continuationItems') || [];
        cb(null, { items: more.map(itemOf).filter(Boolean), cont: continuationIn(more) });
      }, q);
    }
    return music(paged, { continuation: q.cont }, function (err, json) {
      cb(err, err ? null : pageOf(json));
    }, q);
  }
  var body = { browseId: q.id };
  if (q.params) body.params = q.params;
  music('browse', body, function (err, json) {
    if (err) return cb(err);
    var page = pageOf(json, q.id);
    if (!page.header && !page.shelves.length) return cb(new Error('YouTube Music has nothing on this page'));
    cb(null, page);
  }, q);
}

var FILTERS = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA==',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA==',
  playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF'
};

var hinted = { q: null, waiting: [] }; // the latest suggestions, asked for twice: while typing, and for the results

/** What YouTube Music thinks is being typed: words to complete it, and the popular things that fit. */
function hints(typed, cb) {
  if (hinted.q === typed) return hinted.said ? cb(null, hinted.said) : hinted.waiting.push(cb);
  var mine = hinted = { q: typed, waiting: [cb] };
  music('music/get_search_suggestions', { input: typed }, function (err, json) {
    if (err) { if (hinted === mine) hinted = { q: null, waiting: [] }; } else {
      var words = [];
      (function walk(n) {
        if (!n || typeof n !== 'object') return;
        if (n.searchSuggestionRenderer) { words.push(textOf(n.searchSuggestionRenderer.suggestion)); return; }
        Object.keys(n).forEach(function (k) { walk(n[k]); });
      })(json);
      mine.said = { words: words, things: flat(shelves(json)), guess: guessOf(typed, words) };
    }
    mine.waiting.forEach(function (w) { w(err, mine.said); });
  });
}

function flat(list) { return [].concat.apply([], list.map(function (s) { return s.items; })); }
function bare(s) { return s.toLowerCase().replace(/\s+/g, ' ').trim(); }

/** The likeliest whole search behind a half-typed one. Words YouTube knows as they stand are left alone. */
function guessOf(typed, words) {
  var t = bare(typed);
  if (!words.length || words.some(function (w) { return bare(w) === t; })) return typed;
  return bare(words[0]).indexOf(t) === 0 ? words[0] : typed;
}

/** An edit or a stranger's upload, told by what its title adds in brackets or after a dash. */
var ODD = /[(\[|\-\u2013].*\b(?:lyrics?|letra|legendado|\d+d|slowed|reverb|sped up|nightcore|karaoke|cover|instrumental|bass boosted|remix|mashup|live|loop|hours?|reaction|tutorial|tribute)\b/i;

function isUpload(s) { return /ytimg\.com/.test(s.thumb || ''); }

/** One name for every copy of a song: its audio, its video, and "Artist - Title" uploads. */
function sameness(s) {
  var title = clean(s.title);
  var artist = (s.artist || '').split(/,|&/)[0];
  var split = /^(.+?) [-\u2013] (.+)$/.exec(title);
  if (split && (isUpload(s) || plain(split[1]) === plain(artist))) { artist = split[1].split(/,|&/)[0]; title = split[2]; }
  var squeeze = function (x) { return x.toLowerCase().replace(/[\s!-\/:-@\[-`{-~\u2010-\u201f\u00b7]+/g, ''); };
  return (squeeze(title) || s.id) + '|' + squeeze(artist) + (ODD.test(s.title) ? '|odd' : '');
}

/** Songs without repeats: the album's own recording stands for its video, and edits nobody asked for go last. */
function sift(songs, asked) {
  var at = {}, good = [], odd = [];
  songs.forEach(function (s) {
    var key = sameness(s);
    var isOdd = ODD.test(s.title) && !ODD.test('-' + asked);
    var list = isOdd ? odd : good;
    if (at[key] === undefined) { at[key] = list.length; list.push(s); }
    else if (isUpload(list[at[key]]) && !isUpload(s)) list[at[key]] = s;
  });
  // Videos count when they come from someone who has songs here; a stranger's only fill a short list.
  var makers = songs.filter(function (s) { return !isUpload(s); });
  var known = function (s) { return !isUpload(s) || makers.some(function (m) { return sameArtist(m.artist, s.artist); }); };
  var first = good.filter(known);
  var last = odd.filter(known);
  if (first.length + last.length < 5) last = last.concat(good.concat(odd).filter(function (s) { return !known(s); }));
  // The same video can be listed under two names.
  var seen = {};
  return first.concat(last).filter(function (s) {
    return !seen[s.id] && (seen[s.id] = 1);
  });
}

function unique(items) {
  var seen = {};
  return items.filter(function (i) {
    var key = i.t === 'artist' ? i.id : plain(i.title) + '|' + bare(i.subtitle || '');
    return !seen[key] && !seen[i.id] && (seen[key] = seen[i.id] = 1);
  });
}

/** Podcast episodes pass for songs, with a date in the artist's place. */
var EPISODE = /^(?:[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?|\d+ ?[a-z]+ ago)$/;

/** What YouTube Music pads mixed results with: episodes, private channels, playlists nobody plays or that merely exist. */
function worthwhile(items, asked, top) {
  var words = bare(asked).split(' ').filter(function (w) { return w.length > 2; });
  var theirs = function (i) { return !!top && top.t === 'artist' && sameArtist(top.title, (i.subtitle || '').split(' • ')[0]); };
  var some = items.some(function (i) { return i.t === 'album' && theirs(i); });
  return items.filter(function (i) {
    var by = i.subtitle || '';
    if (i.t === 'song') return !EPISODE.test(i.artist || '');
    if (i.t === 'artist') return / monthly /.test(by) || /^(?:\d{2,3}(?:\.\d+)?K|[\d.]+[MB]) subscribers/.test(by);
    if (i.t === 'album') return !some || theirs(i);
    return !/(?:^|\D)\d{1,3} views/.test(by) && (!words.length || words.some(function (w) { return bare(i.title).indexOf(w) >= 0; }));
  });
}

var GROUPS = [['song', 'Songs', 12], ['artist', 'Artists', 8], ['album', 'Albums', 10], ['playlist', 'Playlists', 8]];

/** Everything found, sorted into what it is, with the likeliest thing first of all. */
function grouped(top, items, asked) {
  var out = top ? [{ title: 'Top result', items: [top] }] : [];
  items = worthwhile(items, asked, top);
  GROUPS.forEach(function (g) {
    var those = items.filter(function (i) { return i.t === g[0]; });
    // The top result takes part, so its own copies are found, and then steps out.
    if (top && top.t === g[0]) those.unshift(top);
    those = g[0] === 'song' ? sift(those, asked) : unique(those);
    if (top && top.t === g[0]) {
      if (g[0] === 'song' && those[0] && sameness(those[0]) === sameness(top)) out[0].items[0] = those[0];
      those = those.filter(function (i) { return i !== out[0].items[0] && i.id !== top.id; });
    }
    if (those.length) out.push({ title: g[1], items: those.slice(0, g[2]) });
  });
  return out;
}

function suggest(q, cb) {
  hints(q.q, function (err, h) {
    if (err) return cb(err);
    cb(null, { items: h.words, guess: h.guess, shelves: grouped(h.things[0] || null, h.things.slice(1), h.guess) });
  });
}

/** [q.q] is searched for as typed with q.exact, and as its likeliest completion otherwise. */
function search(q, cb) {
  hints(q.q, function (e, h) { // results are worth having without them
    var guess = h && !q.exact ? h.guess : q.q;
    var partial = guess !== q.q;
    var body = { query: guess };
    if (FILTERS[q.filter]) body.params = FILTERS[q.filter];
    music('search', body, function (err, json) {
      if (err) return cb(err);
      var found = shelves(json.contents || {});
      if (body.params) {
        var all = flat(found);
        return cb(null, { guess: guess, shelves: [{ title: '', items: q.filter === 'songs' ? sift(all, guess) : unique(all) }].filter(function (s) { return s.items.length; }) });
      }
      var card = found.filter(function (s) { return s.title === 'Top result'; })[0];
      var rest = flat(found.filter(function (s) { return s !== card; }));
      var under = card ? card.items : [];
      var hinted = h && !q.exact ? h.things : [];
      var top = (partial && hinted[0]) || under[0] || rest[0] || null;
      // An artist's best known songs lead; otherwise, for half a word, everything popular it could become.
      var order = partial && !(top && top.t === 'artist') ? hinted.concat(under, rest) : under.concat(hinted, rest);
      cb(null, { guess: guess, shelves: grouped(top, order.filter(function (i) { return i !== top; }), guess) });
    }, q);
  });
}
/** The endless radio YouTube Music builds from one song. */
function radio(q, cb) {
  music('next', { videoId: q.v, playlistId: 'RDAMVM' + q.v, isAudioOnly: true }, function (err, json) {
    if (err) return cb(err);
    var out = [];
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      var p = n.playlistPanelVideoRenderer;
      if (p) {
        var c = credits(runs(p.longBylineText));
        c.dur = seconds(textOf(p.lengthText) || '0');
        if (p.videoId) out.push(song(p.videoId, textOf(p.title), c, thumbOf(p.thumbnail)));
        return;
      }
      // The counterpart is the same song's video; one row is enough.
      Object.keys(n).forEach(function (k) { if (k !== 'counterpart') walk(n[k]); });
    })(json);
    cb(null, { items: out });
  }, q);
}

// ---------------------------------------------------------------- streams

var URL_TTL = 20 * 60 * 1000;
var CHUNK = 1024 * 1024;
var resolved = {};   // "videoId/format" -> stream
var resolving = {};  // "videoId/format" -> callbacks

function askPlayer(videoId, which, format, cb) {
  var c = PLAYER_CLIENTS[which];
  withVisitor(function (vd) {
    var client = copy({ hl: 'en', userAgent: c.ua }, c.client);
    var headers = { 'Content-Type': 'application/json', 'User-Agent': c.ua, 'X-YouTube-Client-Name': c.id, 'X-YouTube-Client-Version': c.client.clientVersion };
    if (vd) { client.visitorData = vd; headers['X-Goog-Visitor-Id'] = vd; }
    var body = JSON.stringify({ context: { client: client }, videoId: videoId, contentCheckOk: true, racyCheckOk: true });
    text('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { headers: headers, body: body }, function (err, status, raw) {
      if (err) return cb(err);
      var json = parseJson(raw) || {};
      var play = json.playabilityStatus || {};
      if (play.status !== 'OK') {
        var refused = new Error(play.reason || 'YouTube answered ' + status);
        refused.bot = /not a bot/.test(play.reason || '');
        return cb(refused);
      }
      var mime = format === 'opus' ? 'audio/webm' : 'audio/mp4';
      var best = null;
      (dig(json, 'streamingData', 'adaptiveFormats') || []).forEach(function (f) {
        if (!f.url || !f.contentLength || (f.mimeType || '').indexOf(mime) !== 0) return;
        if (f.audioTrack && !f.audioTrack.audioIsDefault) return;
        if (!best || f.bitrate > best.bitrate) best = f;
      });
      if (!best) return cb(new Error('No playable audio for this song'));
      cb(null, {
        url: best.url, ua: c.ua, mime: mime, length: Number(best.contentLength), at: Date.now(), which: which,
        kbps: Math.round((best.averageBitrate || best.bitrate) / 1000),
        loudness: best.loudnessDb || dig(json, 'playerConfig', 'audioConfig', 'loudnessDb') || 0,
        dur: Number(best.approxDurationMs || 0) / 1000,
        type: best.mimeType,
        init: best.initRange && best.indexRange ? [Number(best.initRange.start), Number(best.initRange.end)] : null,
        index: best.indexRange ? [Number(best.indexRange.start), Number(best.indexRange.end)] : null
      });
    });
  });
}

function resolve(videoId, format, startAt, cb) {
  var key = videoId + '/' + format;
  var hit = resolved[key];
  if (hit && Date.now() - hit.at < URL_TTL) return cb(null, hit);
  if (resolving[key]) { resolving[key].push(cb); return; }
  resolving[key] = [cb];
  function done(err, stream) {
    var waiting = resolving[key];
    delete resolving[key];
    if (stream) {
      Object.keys(resolved).forEach(function (k) { if (Date.now() - resolved[k].at > URL_TTL) delete resolved[k]; });
      resolved[key] = stream;
    }
    waiting.forEach(function (w) { w(err, stream); });
  }
  var tries = 0;
  var firstError = null;
  (function next(which) {
    askPlayer(videoId, which, format, function (err, stream) {
      if (!err) return done(null, stream);
      firstError = firstError || err;
      if (err.bot) visitor = null; // a burnt visitor id: the next ask mints another
      tries++;
      if (tries >= PLAYER_CLIENTS.length + 1) return done(firstError);
      next((which + 1) % PLAYER_CLIENTS.length);
    });
  })(startAt || 0);
}

function forget(videoId, format) { delete resolved[videoId + '/' + format]; }

/**
 * Reads bytes [from]..[to] of a song. Upstream is asked in bounded ranges,
 * redirects are followed, and a refused or dropped range is picked up at the
 * same byte from a fresh URL, so the taker only ever sees one unbroken run.
 *
 * [taker] has begin(stream, from, to) returning false to call it off,
 * data(buffer, upstream), end() and fail(error). Returns a function that stops it.
 */
function pull(videoId, format, range, taker) {
  var gone = false;
  var upstream = null;
  var stream = null;
  var size = 0;
  var at = 0;
  var to = 0;
  var failures = 0;

  function recover(why) {
    if (gone) return;
    if (++failures > 3) { gone = true; return taker.fail(why); }
    forget(videoId, format);
    setTimeout(function () {
      if (gone) return;
      resolve(videoId, format, (stream.which + 1) % PLAYER_CLIENTS.length, function (e, fresh) {
        if (gone) return;
        if (e) return recover(e);
        // Another client can offer another encode; its bytes would not line up.
        if (fresh.length !== size) return recover(new Error('YouTube changed the file mid-song'));
        stream = fresh;
        pump();
      });
    }, 300 * failures);
  }

  function pump() {
    if (gone) return;
    if (at > to) { gone = true; return taker.end(); }
    var failed = once(recover);
    var last = Math.min(at + CHUNK - 1, to);
    (function ask(hops) {
      upstream = open(stream.url, { headers: { 'User-Agent': stream.ua, 'Range': 'bytes=' + at + '-' + last }, timeout: 20000 }, function (e, up) {
        if (gone) return;
        if (e) return failed(e);
        if (up.statusCode >= 300 && up.statusCode < 400 && up.headers.location && hops < 5) {
          // Busy songs are handed on to another of Google's servers; stay with the one that serves.
          up.resume();
          stream.url = url.resolve(stream.url, up.headers.location);
          return ask(hops + 1);
        }
        if (up.statusCode !== 206) { up.resume(); return failed(new Error('YouTube’s audio server answered ' + up.statusCode)); }
        up.on('data', function (d) { if (gone) return; at += d.length; failures = 0; taker.data(d, up); });
        up.on('aborted', function () { failed(new Error('Connection lost')); });
        up.on('error', failed);
        up.on('end', function () { if (at > last) pump(); else failed(new Error('Connection lost')); });
      });
    })(0);
  }

  resolve(videoId, format, 0, function (err, found) {
    if (gone) return;
    if (err) { gone = true; return taker.fail(err); }
    stream = found;
    size = stream.length;
    at = range ? range[0] : 0;
    to = range && range[1] !== null ? Math.min(range[1], size - 1) : size - 1;
    if (taker.begin && taker.begin(stream, at, to) === false) { gone = true; return; }
    pump();
  });
  return function () { gone = true; if (upstream) upstream.abort(); };
}

/** The same, gathered into one buffer. */
function pullAll(videoId, format, range, cb) {
  var parts = [];
  return pull(videoId, format, range, {
    data: function (d) { parts.push(d); },
    end: function () { cb(null, Buffer.concat(parts)); },
    fail: cb
  });
}

function rangeOf(req) {
  var m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  return m ? [Number(m[1]), m[2] ? Number(m[2]) : null] : null;
}

function audioHead(res, mime, range, from, to, size) {
  var headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (range) headers['Content-Range'] = 'bytes ' + from + '-' + to + '/' + size;
  res.writeHead(range ? 206 : 200, headers);
}

function outside(res, size) {
  res.writeHead(416, { 'Content-Range': 'bytes */' + size, 'Access-Control-Allow-Origin': '*' });
  res.end();
}

/** A song as YouTube stores it. The app asks for pieces with from= and to=, a plain player with Range. */
function relay(req, res, q) {
  var asked = q.from !== undefined ? [Number(q.from), Number(q.to)] : null;
  var range = asked || rangeOf(req);
  var stop = pull(q.v, formatOf(q), range, {
    begin: function (stream, from, to) {
      if (from > to) { outside(res, stream.length); return false; }
      audioHead(res, stream.mime, asked ? null : range, from, to, stream.length);
      if (req.method === 'HEAD') { res.end(); return false; }
    },
    data: function (d, up) { if (!res.write(d)) { up.pause(); res.once('drain', function () { up.resume(); }); } },
    end: function () { res.end(); },
    fail: function (e) { if (!res.headersSent) reply(res, 502, { error: e.message }); else if (res.destroy) res.destroy(); else res.end(); }
  });
  res.on('close', stop);
}

function formatOf(q) { return q.f === 'opus' ? 'opus' : 'm4a'; }

// ---------------------------------------------------------------- song layout
//
// YouTube's audio files are chains of ten-second fragments. This TV's own
// player takes the first for the whole song, so the app is told where every
// fragment sits and feeds them to the player itself; failing that, the engine
// rebuilds the song as an ordinary file (see wholeSong).

/** Calls fn(type, bodyStart, end) for each MP4 box in buf between from and to. */
function boxes(buf, from, to, fn) {
  while (from + 8 <= to) {
    var size = buf.readUInt32BE(from);
    var head = 8;
    if (size === 1) { size = buf.readUInt32BE(from + 8) * 4294967296 + buf.readUInt32BE(from + 12); head = 16; }
    if (size === 0) size = to - from;
    if (size < head || from + size > to) return;
    fn(buf.toString('binary', from + 4, from + 8), from + head, from + size, from);
    from += size;
  }
}

/** Fragment list [firstByte, lastByte, startSeconds] of an MP4, from its index box. */
function mp4Pieces(head, stream) {
  var out = [];
  boxes(head, stream.index[0], head.length, function (type, p, end) {
    if (type !== 'sidx') return;
    var version = head[p];
    var scale = head.readUInt32BE(p + 8);
    p += 12;
    var time;
    var at;
    if (version === 0) { time = head.readUInt32BE(p); at = head.readUInt32BE(p + 4); p += 8; }
    else {
      time = head.readUInt32BE(p) * 4294967296 + head.readUInt32BE(p + 4);
      at = head.readUInt32BE(p + 8) * 4294967296 + head.readUInt32BE(p + 12);
      p += 16;
    }
    at += end;
    var count = head.readUInt16BE(p + 2);
    p += 4;
    for (var i = 0; i < count; i++, p += 12) {
      var bytes = head.readUInt32BE(p) % 0x80000000;
      out.push([at, at + bytes - 1, time / scale]);
      at += bytes;
      time += head.readUInt32BE(p + 4);
    }
  });
  return out;
}

/** The same for WebM, from its Cues. */
function webmPieces(head, stream) {
  function each(from, to, fn) {
    while (from < to) {
      var idLength = 1;
      while (idLength < 5 && !(head[from] & (0x80 >> (idLength - 1)))) idLength++;
      var id = 0;
      for (var i = 0; i < idLength; i++) id = id * 256 + head[from + i];
      from += idLength;
      var length = 1;
      while (length < 9 && !(head[from] & (0x80 >> (length - 1)))) length++;
      var size = head[from] & (0xff >> length);
      var unknown = size === (0xff >> length);
      for (i = 1; i < length; i++) { size = size * 256 + head[from + i]; unknown = unknown && head[from + i] === 255; }
      from += length;
      fn(id, from, unknown ? to : Math.min(from + size, to));
      from = unknown ? to : from + size;
    }
  }
  function number(from, to) { var n = 0; while (from < to) n = n * 256 + head[from++]; return n; }
  var body = 0;
  each(0, stream.init[1] + 1, function (id, from) { if (id === 0x18538067) body = from; });
  var out = [];
  each(stream.index[0], stream.index[1] + 1, function (id, a, b) {
    if (id !== 0x1C53BB6B) return;
    each(a, b, function (point, c, d) {
      if (point !== 0xBB) return;
      var time = 0;
      var at = -1;
      each(c, d, function (part, e, f) {
        if (part === 0xB3) time = number(e, f) / 1000;
        if (part === 0xB7) each(e, f, function (k, g, h) { if (k === 0xF1) at = body + number(g, h); });
      });
      if (at >= 0 && (!out.length || at > out[out.length - 1][0])) out.push([at, 0, time]);
    });
  });
  out.forEach(function (p, i) { p[1] = (out[i + 1] ? out[i + 1][0] : stream.length) - 1; });
  return out;
}

/** Resolves a song and learns its layout once. A layout that can't be read is no reason to refuse the song. */
function prepare(q, cb) {
  var format = formatOf(q);
  if (q.fresh) forget(q.v, format);
  resolve(q.v, format, 0, function (err, s) {
    if (err) return cb(err);
    function answer() {
      cb(null, { kbps: s.kbps, loudness: s.loudness, dur: s.dur, mime: s.mime, type: s.type, init: s.init, pieces: s.pieces });
    }
    if (s.pieces || !s.init) return answer();
    pullAll(q.v, format, [0, s.index[1]], function (e, head) {
      if (e) return cb(e);
      try { s.pieces = format === 'opus' ? webmPieces(head, s) : mp4Pieces(head, s); } catch (x) { s.pieces = []; }
      answer();
    });
  });
}

function u32() {
  var b = new Buffer(arguments.length * 4);
  for (var i = 0; i < arguments.length; i++) b.writeUInt32BE(arguments[i], i * 4);
  return b;
}

function box(type, parts) {
  var body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), new Buffer(type, 'binary'), body]);
}

/** Rebuilds a fragmented MP4 as an ordinary one, with the whole index at the front. */
function wholeSong(src) {
  var sizes = [];
  var times = [];   // [count, duration] runs
  var chunks = [];  // [offset, bytes, samples]
  var total = 0;
  var ftyp = null;
  var moov = null;
  var base = { duration: 1024, size: 0 };
  boxes(src, 0, src.length, function (type, body, end, start) {
    if (type === 'ftyp') ftyp = src.slice(start, end);
    if (type === 'moov') {
      moov = [body, end];
      boxes(src, body, end, function (t, b, e) {
        if (t === 'mvex') boxes(src, b, e, function (x, p) { if (x === 'trex') base = { duration: src.readUInt32BE(p + 12), size: src.readUInt32BE(p + 16) }; });
      });
    }
    if (type !== 'moof') return;
    boxes(src, body, end, function (traf, b, e) {
      if (traf !== 'traf') return;
      var origin = start;
      var fallback = base;
      boxes(src, b, e, function (t, p) {
        var flags = src.readUInt32BE(p) % 0x1000000;
        if (t === 'tfhd') {
          p += 8;
          fallback = { duration: base.duration, size: base.size };
          if (flags & 1) { origin = src.readUInt32BE(p) * 4294967296 + src.readUInt32BE(p + 4); p += 8; }
          if (flags & 2) p += 4;
          if (flags & 8) { fallback.duration = src.readUInt32BE(p); p += 4; }
          if (flags & 16) fallback.size = src.readUInt32BE(p);
        }
        if (t !== 'trun') return;
        var count = src.readUInt32BE(p + 4);
        p += 8;
        var offset = origin;
        if (flags & 1) { offset += src.readInt32BE(p); p += 4; }
        if (flags & 4) p += 4;
        var bytes = 0;
        for (var i = 0; i < count; i++) {
          var duration = fallback.duration;
          var size = fallback.size;
          if (flags & 0x100) { duration = src.readUInt32BE(p); p += 4; }
          if (flags & 0x200) { size = src.readUInt32BE(p); p += 4; }
          if (flags & 0x400) p += 4;
          if (flags & 0x800) p += 4;
          sizes.push(size);
          bytes += size;
          total += duration;
          var run = times[times.length - 1];
          if (run && run[1] === duration) run[0]++; else times.push([1, duration]);
        }
        if (offset + bytes > src.length) throw new Error('This song’s file is cut short');
        chunks.push([offset, bytes, count]);
      });
    });
  });
  if (!moov || !ftyp || !sizes.length) throw new Error('This song’s file could not be rebuilt');

  function list(rows) { // a full box's body: version, count, rows
    var words = [0, rows.length];
    rows.forEach(function (r) { words = words.concat(r); });
    return [u32.apply(null, words)];
  }
  function header(shift) {
    var at = shift;
    var offsets = chunks.map(function (c) { var o = at; at += c[1]; return [o]; });
    var perChunk = [];
    chunks.forEach(function (c, i) {
      if (!perChunk.length || perChunk[perChunk.length - 1][1] !== c[2]) perChunk.push([i + 1, c[2], 1]);
    });
    var sizeTable = new Buffer(12 + sizes.length * 4);
    sizeTable.writeUInt32BE(0, 0);
    sizeTable.writeUInt32BE(0, 4);
    sizeTable.writeUInt32BE(sizes.length, 8);
    sizes.forEach(function (s, i) { sizeTable.writeUInt32BE(s, 12 + i * 4); });
    var scale = 0;
    var movieScale = 0;
    (function look(from, to) {
      boxes(src, from, to, function (t, b, e) {
        var wide = src[b] === 1 ? 8 : 0;
        if (t === 'mdhd') scale = src.readUInt32BE(b + 12 + wide);
        if (t === 'mvhd') movieScale = src.readUInt32BE(b + 12 + wide);
        if (t === 'trak' || t === 'mdia') look(b, e);
      });
    })(moov[0], moov[1]);
    function timed(b, e, at0, value) { // a copy of a header box with its duration filled in
      var c = new Buffer(e - b);
      src.copy(c, 0, b, e);
      var wide = c[0] === 1;
      var p = wide ? at0[1] : at0[0];
      if (wide) { c.writeUInt32BE(0, p); p += 4; }
      c.writeUInt32BE(Math.round(value), p);
      return [c];
    }
    function rebuild(from, to) {
      var parts = [];
      boxes(src, from, to, function (t, b, e, s) {
        if (t === 'mvex' || t === 'edts') return;
        if (t === 'mvhd') parts.push(box(t, timed(b, e, [16, 24], total / scale * movieScale)));
        else if (t === 'tkhd') parts.push(box(t, timed(b, e, [20, 28], total / scale * movieScale)));
        else if (t === 'mdhd') parts.push(box(t, timed(b, e, [16, 24], total)));
        else if (t === 'trak' || t === 'mdia' || t === 'minf') parts.push(box(t, rebuild(b, e)));
        else if (t === 'stbl') {
          var stsd = null;
          boxes(src, b, e, function (x, xb, xe, xs) { if (x === 'stsd') stsd = src.slice(xs, xe); });
          parts.push(box('stbl', [stsd, box('stts', list(times)), box('stsc', list(perChunk)), box('stsz', [sizeTable]), box('stco', list(offsets))]));
        } else parts.push(src.slice(s, e));
      });
      return parts;
    }
    return Buffer.concat([ftyp, box('moov', rebuild(moov[0], moov[1]))]);
  }
  var front = header(0).length + 8;
  var data = chunks.map(function (c) { return src.slice(c[0], c[0] + c[1]); });
  return Buffer.concat([header(front), box('mdat', data)]);
}

var WHOLE_LIMIT = 24 * 1024 * 1024; // about 25 minutes; longer would crowd the TV's memory
var whole = { id: '', data: null, waiting: null };

function sendWhole(req, res, mime, data) {
  var range = rangeOf(req);
  var from = range ? range[0] : 0;
  var to = range && range[1] !== null ? Math.min(range[1], data.length - 1) : data.length - 1;
  if (from > to) return outside(res, data.length);
  audioHead(res, mime, range, from, to, data.length);
  res.end(req.method === 'HEAD' ? undefined : data.slice(from, to + 1));
}

/** Serves a song rebuilt by wholeSong. Keeps the latest only. */
function file(req, res, q) {
  function send(err, data) {
    if (err) return reply(res, 502, { error: err.message });
    sendWhole(req, res, 'audio/mp4', data);
  }
  if (whole.id === q.v) return whole.data ? send(null, whole.data) : whole.waiting.push(send);
  resolve(q.v, 'm4a', 0, function (err, s) {
    if (err) return send(err);
    if (s.length > WHOLE_LIMIT) return relay(req, res, { v: q.v, f: 'm4a' });
    if (whole.id === q.v) return whole.data ? send(null, whole.data) : whole.waiting.push(send);
    var mine = whole = { id: q.v, data: null, waiting: [send] };
    pullAll(q.v, 'm4a', null, function (e, raw) {
      if (!e) try { mine.data = wholeSong(raw); } catch (x) { e = x; }
      if (e && whole === mine) whole = { id: '', data: null, waiting: null };
      mine.waiting.forEach(function (w) { w(e, mine.data); });
    });
  });
}
// ---------------------------------------------------------------- lyrics

var NOISE = /\((?:from|feat\.?|official|lyrical|video|audio|remix)[^)]*\)|\[[^\]]*]|\b(?:official (?:video|audio|music video)|lyrical|full song|4k video)\b/ig;

function clean(s) { return (s || '').replace(NOISE, ' ').split(' | ')[0].replace(/\s+/g, ' ').trim() || s || ''; }

/** Sorts lines, and drops the wordless breaks too short to notice. */
function tidy(lines) {
  lines.sort(function (a, b) { return a.at - b.at; });
  return lines.filter(function (l, i) { return l.text || (lines[i + 1] && lines[i + 1].at - l.at >= 5); });
}

/** "[mm:ss.xx] words" to [{at, text}]; a line sung twice carries two stamps. */
function parseLrc(lrc) {
  var out = [];
  lrc.split(/\r?\n/).forEach(function (line) {
    var stamp = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    var times = [];
    var m;
    while ((m = stamp.exec(line))) times.push(Number(m[1]) * 60 + Number(m[2]) + Number('0.' + (m[3] || 0)));
    var words = line.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d{2}[.:]\d+>/g, '').trim();
    times.forEach(function (t) { out.push({ at: t, text: words }); });
  });
  return tidy(out);
}

/** LRCLIB, matched by name and length. */
function lrclib(q, cb) {
  var title = encodeURIComponent(clean(q.title));
  var artist = encodeURIComponent(clean((q.artist || '').split(',')[0]));
  var dur = Math.round(Number(q.dur) || 0);
  var opts = function () { return { headers: { 'User-Agent': 'BitChord-TV/' + VERSION }, timeout: 10000 }; };
  text('https://lrclib.net/api/get?track_name=' + title + '&artist_name=' + artist + '&duration=' + dur, opts(), function (err, status, body) {
    var exact = !err && status === 200 ? (parseJson(body) || {}).syncedLyrics : null;
    if (exact) return cb(null, parseLrc(exact));
    text('https://lrclib.net/api/search?track_name=' + title + '&artist_name=' + artist, opts(), function (e, s, raw) {
      if (e) return cb(e);
      var hits = (parseJson(raw) || []);
      if (!Array.isArray(hits)) hits = [];
      // Another edit of the song would drift, so only a close length will do.
      hits = hits.filter(function (h) { return h.syncedLyrics && (!dur || Math.abs(h.duration - dur) <= 4); });
      hits.sort(function (a, b) { return Math.abs(a.duration - dur) - Math.abs(b.duration - dur); });
      cb(null, hits[0] ? parseLrc(hits[0].syncedLyrics) : []);
    });
  });
}

/** YouTube Music's own, timed to this very recording. Only its phone client is given the times. */
function youtubeLyrics(q, cb) {
  if (!q.v) return cb(null, []);
  music('next', { videoId: q.v, isAudioOnly: true }, function (err, json) {
    if (err) return cb(err);
    var page = '';
    (function walk(n) {
      if (page || !n || typeof n !== 'object') return;
      var id = dig(n, 'tabRenderer', 'endpoint', 'browseEndpoint', 'browseId') || '';
      if (id.indexOf('MPLY') === 0) { page = id; return; }
      Object.keys(n).forEach(function (k) { walk(n[k]); });
    })(json);
    if (!page) return cb(null, []);
    var client = { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50', androidSdkVersion: 34, hl: 'en' };
    var headers = {
      'Content-Type': 'application/json', 'User-Agent': 'com.google.android.apps.youtube.music/7.21.50 (Linux; U; Android 14) gzip',
      'X-YouTube-Client-Name': '21', 'X-YouTube-Client-Version': client.clientVersion
    };
    if (visitor) { client.visitorData = visitor; headers['X-Goog-Visitor-Id'] = visitor; }
    text(MUSIC + '/youtubei/v1/browse?prettyPrint=false', { headers: headers, body: JSON.stringify({ context: { client: client }, browseId: page }) }, function (e, status, raw) {
      if (e) return cb(e);
      var lines = (find(parseJson(raw), 'timedLyricsData') || []).filter(function (l) { return l.cueRange; });
      cb(null, tidy(lines.map(function (l) {
        return { at: Number(l.cueRange.startTimeMilliseconds) / 1000, text: (l.lyricLine || '').replace(/^\s*♪\s*$/, '').trim() };
      })));
    });
  });
}

/*
 * Lyrics timed word by word, from where the phone and PC apps get them:
 * lrc.red (Apple's timings, by recording), LyricsPlus and Unison.
 *
 * A line is { at, end, text, words, back, side }. words and back (the answering
 * voice) are lists of [start, end, text, whether a space follows], one for each
 * syllable. side is 'end' for the second voice of a duet.
 */
function named(s) {
  var known = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, function (all, n) {
    if (n[0] !== '#') return known[n] || all;
    var code = n[1] === 'x' || n[1] === 'X' ? parseInt(n.slice(2), 16) : Number(n.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** 27.395, 1:05.20, 1:02:03.4 or 12.5s, in seconds. */
function clockTime(s) {
  if (!s) return NaN;
  if (/ms$/.test(s)) return parseFloat(s) / 1000;
  return s.replace(/s$/, '').split(':').reduce(function (sum, part) { return sum * 60 + Number(part); }, 0);
}

function wordsText(words) { return words.map(function (w) { return w[2] + (w[3] ? ' ' : ''); }).join('').trim(); }

/** Which voice sings from which side: it swaps as the singer changes; groups stay left. */
function takeSides(lines, types) {
  var left = true;
  var last = null;
  var right = 0;
  var placed = 0;
  lines.forEach(function (l) {
    if (!l.agent) return;
    var type = types[l.agent] || (l.agent === 'v1000' ? 'group' : l.agent === 'v2000' ? 'other' : 'person');
    placed++;
    if (type === 'group') return;
    if (last === null) left = type !== 'other'; else if (l.agent !== last) left = !left;
    last = l.agent;
    if (!left) { right++; l.side = 'end'; }
  });
  if (placed && right / placed >= 0.85) lines.forEach(function (l) { if (l.side) delete l.side; else if (l.agent) l.side = 'end'; });
  lines.forEach(function (l) { delete l.agent; });
  return lines;
}

/** Apple's format: a paragraph a line, a span a syllable; only white space parts words. */
function parseTtml(xml) {
  var types = {};
  var lines = [];
  var line = null;
  var spans = [];
  var bits = /<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
  var m;
  function attr(all, name) { var x = new RegExp('(?:^|\\s)(?:\\w+:)?' + name + '\\s*=\\s*["\']([^"\']*)["\']').exec(all); return x ? x[1] : ''; }
  while ((m = bits.exec(xml))) {
    var tag = (m[2] || '').replace(/^.*:/, '');
    if (tag === 'agent' && !m[1]) types[attr(m[3], 'id')] = attr(m[3], 'type');
    else if (tag === 'p' && !m[1]) { line = { at: clockTime(attr(m[3], 'begin')), end: clockTime(attr(m[3], 'end')), agent: attr(m[3], 'agent'), text: '', words: [], back: [] }; spans = []; }
    else if (!line) continue;
    else if (tag === 'p') {
      if (line.words.length) {
        line.text = wordsText(line.words);
        line.at = isNaN(line.at) ? line.words[0][0] : Math.min(line.at, line.words[0][0]);
        line.end = line.words[line.words.length - 1][1];
      } else { line.text = line.text.replace(/\s+/g, ' ').trim(); line.words = null; }
      if (!line.back.length) delete line.back; else line.end = Math.max(line.end || 0, line.back[line.back.length - 1][1]);
      if (!line.words) delete line.words;
      if (line.text && !isNaN(line.at)) lines.push(line);
      line = null;
    } else if (tag === 'span' && !m[1]) { if (!/\/$/.test(m[3])) spans.push({ role: attr(m[3], 'role'), from: clockTime(attr(m[3], 'begin')), to: clockTime(attr(m[3], 'end')) }); }
    else if (tag === 'span') spans.pop();
    else if (m[4]) {
      var roles = spans.map(function (s) { return s.role; });
      if (roles.indexOf('x-translation') >= 0 || roles.indexOf('x-roman') >= 0) continue;
      var said = named(m[4]);
      var into = roles.indexOf('x-bg') >= 0 ? line.back : line.words;
      var before = into[into.length - 1];
      var s = spans[spans.length - 1];
      if (into === line.words) line.text += said;
      if (before && /^\s/.test(said)) before[3] = 1;
      if (!said.trim()) continue;
      if (s && s.from >= 0 && s.to >= 0) into.push([s.from, Math.max(s.from, s.to), said.trim(), /\s$/.test(said) ? 1 : 0]);
      else if (before) { before[2] += (before[3] ? ' ' : '') + said.trim(); before[3] = /\s$/.test(said) ? 1 : 0; }
    }
  }
  return takeSides(lines, types);
}

function parsePlus(json) {
  var types = {};
  var agents = dig(json, 'metadata', 'agents') || {};
  Object.keys(agents).forEach(function (id) { types[agents[id].alias || id] = agents[id].type; });
  var lines = (json && Array.isArray(json.lyrics) ? json.lyrics : []).map(function (l) {
    var line = { at: l.time / 1000, end: (l.time + (l.duration || 0)) / 1000, text: (l.text || '').trim(), agent: dig(l, 'element', 'singer') || '' };
    var words = [];
    var back = [];
    (l.syllabus || []).forEach(function (s) {
      if (typeof s.text !== 'string' || typeof s.time !== 'number' || !s.text.trim()) return;
      (s.isBackground ? back : words).push([s.time / 1000, (s.time + (s.duration || 0)) / 1000, s.text.trim(), /\s$/.test(s.text) ? 1 : 0]);
    });
    if (words.length) { line.words = words; line.text = wordsText(words); line.at = Math.min(line.at, words[0][0]); }
    if (words.length && back.length) line.back = back;
    return line;
  }).filter(function (l) { return l.at >= 0 && l.text; });
  return takeSides(lines, types);
}

/** Sorted, with an empty line wherever the singing rests for a while. */
function withRests(lines) {
  lines.sort(function (a, b) { return a.at - b.at; });
  var out = [];
  if (lines.length && lines[0].text && lines[0].at >= 4) out.push({ at: 0, text: '' });
  lines.forEach(function (l, i) {
    out.push(l);
    var next = lines[i + 1];
    if (l.text && next && next.text && l.end > l.at && next.at - l.end >= 4) out.push({ at: l.end, text: '' });
  });
  out.forEach(function (l, i) { if (!l.text) l.end = out[i + 1] ? out[i + 1].at : l.at; });
  return out;
}

function hasWords(lines) { return !!lines && lines.some(function (l) { return l.words; }); }

function lyricsText(target, cb) {
  text(target, { headers: { 'User-Agent': 'BitChord-TV/' + VERSION }, timeout: 8000 }, function (err, status, body) {
    if (err) return cb(err);
    // 404 is their "don't have it"; anything else says nothing about the song.
    if (status === 404) return cb(null, '');
    cb(status === 200 ? null : new Error('Answered ' + status), body);
  });
}

/** Whether a catalogue's entry is this recording: another edit's timings would drift. */
function sameSong(q, title, artist, length) {
  var dur = Number(q.dur) || 0;
  return plain(title) === plain(clean(q.title)) && EDIT.test(title) === EDIT.test(q.title) && sameArtist(q.artist, artist) &&
    (!dur || !length || Math.abs(length - dur) <= 3);
}

function lrcRed(q, cb) {
  var artist = clean((q.artist || '').split(',')[0]);
  function sheet(isrc) { lyricsText('https://lrc.red/s/' + isrc + '.ttml', function (err, body) { cb(err, err ? null : parseTtml(body)); }); }
  function pick(hits) {
    return hits.filter(function (h) { return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(h.isrc || '') && sameSong(q, h.title || h.track_name || '', h.artist || h.artist_name || '', h.duration); })
      .sort(function (a, b) { return Math.abs(a.duration - q.dur) - Math.abs(b.duration - q.dur); })[0];
  }
  lyricsText('https://lrc.red/search.json?q=' + encodeURIComponent(clean(q.title) + ' ' + artist), function (err, body) {
    var hit = err ? null : pick((parseJson(body) || {}).hits || []);
    if (hit) return sheet(hit.isrc);
    lyricsText('https://lyrics-api.binimum.org/?track=' + encodeURIComponent(clean(q.title)) + '&artist=' + encodeURIComponent(artist) + (q.dur ? '&duration=' + Math.round(q.dur) : ''), function (e, raw) {
      var other = e ? null : pick((parseJson(raw) || {}).results || []);
      if (other) return sheet(other.isrc);
      cb(e || err, []);
    });
  });
}

function askByName(base, title, more) {
  return function (q, cb) {
    lyricsText(base + '?' + title + '=' + encodeURIComponent(clean(q.title)) + '&artist=' + encodeURIComponent(clean((q.artist || '').split(',')[0])) + (q.dur ? '&duration=' + Math.round(q.dur) : ''), function (err, body) {
      cb(err, err ? null : more(parseJson(body) || {}, q));
    });
  };
}
var lyricsPlus = askByName('https://lyricsplus.binimum.org/v2/lyrics/get', 'title', function (json, q) {
  var about = json.metadata || {};
  return about.title && plain(about.title) !== plain(clean(q.title)) ? [] : parsePlus(json);
});
var unison = askByName('https://unison.boidu.dev/lyrics', 'song', function (json, q) {
  var d = json.data || {};
  if (d.format !== 'ttml' || !sameSong(q, d.song || '', d.artist || '', 0)) return [];
  return parseTtml(d.lyrics || '');
});

/**
 * Asks everyone at once. The best placed source with words timed one by one
 * wins; whole lines are what is shown if no such answer comes within a few seconds.
 */
var WORDS_WAIT = 5000;
function lyrics(q, cb) {
  var sources = [['lrc.red', lrcRed], ['LyricsPlus', lyricsPlus], ['Unison', unison], ['YouTube Music', youtubeLyrics], ['LRCLIB', lrclib]];
  // Without word timing, YouTube's lines come first: they are timed to this very recording.
  var forLines = [3, 0, 1, 2, 4];
  var answers = [];
  var trouble = null;
  var over = false;
  var timer = setTimeout(function () { settle(true); }, WORDS_WAIT);
  function send(i) {
    over = true;
    clearTimeout(timer);
    cb(null, { lines: withRests(answers[i]), source: sources[i][0], words: hasWords(answers[i]) });
  }
  function settle(late) {
    if (over) return;
    var i;
    var pending = false;
    for (i = 0; i < 3; i++) {
      if (!answers[i]) pending = true;
      else if (hasWords(answers[i]) && (!pending || late)) return send(i);
    }
    if (pending && !late && Date.now() - began < WORDS_WAIT) return;
    for (i = 0; i < 5; i++) if (answers[forLines[i]] && answers[forLines[i]].length) return send(forLines[i]);
    for (i = 0; i < 5; i++) if (!answers[i]) return;
    over = true;
    clearTimeout(timer);
    // "None" is only true if nobody failed to look.
    if (trouble) cb(trouble); else cb(null, { lines: [] });
  }
  var began = Date.now();
  sources.forEach(function (s, i) {
    s[1](q, once(function (err, lines) {
      // Only the two that nearly always answer decide whether to ask again.
      if (err && i > 2) trouble = trouble || err;
      answers[i] = lines || [];
      settle(false);
    }));
  });
}// ---------------------------------------------------------------- animated covers
//
// Two sources, neither needing an account or a token: the public album page on
// music.apple.com, found through Apple's documented search, and the community
// list BitChord's phone app reads. Most songs have none.

var COMMUNITY = 'https://vivimusicanvas.mkmdevilmi.workers.dev/canvas.json';
var CLIP_LIMIT = 10 * 1024 * 1024;
var clips = [];          // the last few found: { key, data }, data null when there is none
var clipWaiters = {};    // key -> callbacks
var community = { at: 0, items: [] };

/** Fetches a file whole, following redirects. */
function bytes(target, cb, hops) {
  var finish = once(cb);
  open(target, { headers: { 'User-Agent': WEB_UA }, timeout: 20000 }, function (err, res) {
    if (err) return finish(err);
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (hops || 0) < 4) {
      res.resume();
      return bytes(url.resolve(target, res.headers.location), finish, (hops || 0) + 1);
    }
    if (res.statusCode !== 200) { res.resume(); return finish(new Error('Answered ' + res.statusCode)); }
    var parts = [];
    var size = 0;
    res.on('data', function (d) {
      size += d.length;
      if (size > CLIP_LIMIT) { res.destroy(); return finish(new Error('Too big')); }
      parts.push(d);
    });
    res.on('end', function () { finish(null, Buffer.concat(parts)); });
    res.on('aborted', function () { finish(new Error('Connection lost')); });
    res.on('error', finish);
  });
}

/** A name stripped to what two catalogues would agree on. */
function plain(s) {
  return clean(s).toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[\s!-\/:-@\[-`{-~\u2010-\u201f\u00b7]+/g, '');
}
function sameArtist(a, b) {
  a = plain((a || '').split(/,|&/)[0]);
  b = plain(b);
  return !!a && !!b && (b.indexOf(a) >= 0 || a.indexOf(b) >= 0);
}
var EDIT = /remix|live|acoustic|karaoke|instrumental|sped up|slowed/i;

function fromApple(q, cb) {
  var artist = (q.artist || '').split(',')[0];
  text('https://itunes.apple.com/search?media=music&entity=song&limit=25&term=' + encodeURIComponent(artist + ' ' + clean(q.title)), { headers: { 'User-Agent': WEB_UA }, timeout: 20000 }, function (err, status, raw) {
    if (err) return cb(err);
    var hits = ((parseJson(raw) || {}).results || []).filter(function (h) {
      return h.collectionViewUrl && plain(h.trackName) === plain(q.title) && EDIT.test(h.trackName) === EDIT.test(q.title) &&
        sameArtist(q.artist, h.artistName) && !/various/i.test(h.collectionArtistName || '');
    });
    // A wrong moving cover is worse than none, so when the album is known only that album will do.
    if (q.album) hits = hits.filter(function (h) { var a = plain(h.collectionName.replace(/ - (Single|EP)$/, '')); var b = plain(q.album); return a.indexOf(b) >= 0 || b.indexOf(a) >= 0; });
    var pages = [];
    hits.forEach(function (h) { var u = h.collectionViewUrl.split('?')[0]; if (pages.indexOf(u) < 0) pages.push(u); });
    pages = pages.slice(0, 2);
    (function next() {
      var page = pages.shift();
      if (!page) return cb(null, '');
      bytes(page, function (e, html) {
        var m = e ? null : /<amp-ambient-video[^>]*src="(https:\/\/[a-z0-9.-]+\.apple\.com\/[^"]+\.m3u8)"/.exec(html.toString('utf8'));
        if (m) cb(null, m[1]); else next();
      });
    })();
  });
}

function fromCommunity(q, cb) {
  function look() {
    var title = plain(q.title);
    var hit = community.items.filter(function (i) {
      return i && i.url && plain(i.song) === title && sameArtist(q.artist, i.artist) && (!q.album || !i.album || plain(i.album) === plain(q.album));
    })[0];
    cb(null, hit ? hit.url : '');
  }
  if (Date.now() - community.at < 6 * 3600 * 1000) return look();
  text(COMMUNITY, { headers: { 'User-Agent': WEB_UA } }, function (err, status, raw) {
    var items = err ? null : (parseJson(raw) || {}).items;
    if (!Array.isArray(items)) return cb(err || new Error('No list'));
    community = { at: Date.now(), items: items };
    look();
  });
}

/** Turns a playlist into its video file: H.264, and no bigger than the cover needs. */
function clipFile(address, cb) {
  if (!/^https:/.test(address)) return cb(new Error('Not a clip'));
  if (!/\.m3u8/.test(address)) return bytes(address, cb);
  text(address, { headers: { 'User-Agent': WEB_UA } }, function (err, status, list) {
    if (err || status !== 200) return cb(err || new Error('Answered ' + status));
    var lines = list.split(/\r?\n/);
    var best = null;
    lines.forEach(function (l, i) {
      var w = /^#EXT-X-STREAM-INF.*RESOLUTION=(\d+)x/.exec(l);
      if (!w || !/avc1/.test(l)) return;
      var o = { width: Number(w[1]), url: url.resolve(address, (lines[i + 1] || '').trim()) };
      var fits = function (x) { return x.width >= 440; };
      if (!best || (fits(o) ? !fits(best) || o.width < best.width : !fits(best) && o.width > best.width)) best = o;
    });
    if (best) return clipFile(best.url, cb);
    var map = /#EXT-X-MAP:URI="([^"]+)"/.exec(list);
    // One file cut by byte ranges, which is how these are published. Anything else is let go.
    if (!map || lines.some(function (l) { return l && l[0] !== '#' && l.trim() !== map[1]; })) return cb(new Error('Not a clip this can use'));
    bytes(url.resolve(address, map[1]), cb);
  });
}

/** The boxes inside [from, to), by name; a name met twice keeps the first. */
function inside(src, from, to) {
  var out = {};
  boxes(src, from, to, function (t, b, e, s) { if (!out[t]) out[t] = { body: b, end: e, start: s }; });
  return out;
}

/** The parts of an MP4's picture track, whatever other tracks it has. */
function pictures(src) {
  var top = inside(src, 0, src.length);
  if (!top.moov) throw new Error('Not a film');
  var found = null;
  boxes(src, top.moov.body, top.moov.end, function (t, b, e) {
    if (t !== 'trak' || found) return;
    var trak = inside(src, b, e);
    var mdia = inside(src, trak.mdia.body, trak.mdia.end);
    if (src.toString('binary', mdia.hdlr.body + 8, mdia.hdlr.body + 12) !== 'vide') return;
    var minf = inside(src, mdia.minf.body, mdia.minf.end);
    found = { top: top, trak: trak, mdia: mdia, minf: minf, stbl: inside(src, minf.stbl.body, minf.stbl.end) };
    found.id = src.readUInt32BE(trak.tkhd.body + (src[trak.tkhd.body] === 1 ? 20 : 12));
    found.scale = src.readUInt32BE(mdia.mdhd.body + (src[mdia.mdhd.body] === 1 ? 20 : 12));
  });
  if (!found) throw new Error('Not a film');
  return found;
}

/** Cuts an ordinary film into the form that can be fed to a player, pictures only. */
function fragmented(src) {
  var f = pictures(src);
  function cut(b) { return src.slice(b.start, b.end); }
  function rows(name, width) {
    var b = f.stbl[name];
    var out = [];
    if (!b) return out;
    var count = src.readUInt32BE(b.body + 4);
    for (var i = 0; i < count; i++) {
      var row = [];
      for (var k = 0; k < width; k++) row.push(src.readUInt32BE(b.body + 8 + (i * width + k) * 4));
      out.push(row);
    }
    return out;
  }
  function spread(runs) { var out = []; runs.forEach(function (r) { for (var i = 0; i < r[0]; i++) out.push(r[1]); }); return out; }
  if (!f.stbl.stco) throw new Error('Not a film this can use');
  var times = spread(rows('stts', 2));
  var shifts = spread(rows('ctts', 2));
  var alone = {};
  rows('stss', 1).forEach(function (r) { alone[r[0] - 1] = 1; });
  var even = src.readUInt32BE(f.stbl.stsz.body + 4);
  var count = src.readUInt32BE(f.stbl.stsz.body + 8);
  var perChunk = rows('stsc', 3);
  var data = [];
  var table = [];
  var n = 0;
  rows('stco', 1).forEach(function (c, i) {
    while (perChunk.length > 1 && perChunk[1][0] <= i + 1) perChunk.shift();
    var at = c[0];
    for (var k = 0; k < perChunk[0][1] && n < count; k++, n++) {
      var size = even || src.readUInt32BE(f.stbl.stsz.body + 12 + n * 4);
      if (at + size > src.length) throw new Error('This film is cut short');
      data.push(src.slice(at, at + size));
      table.push(times[n], size, !f.stbl.stss || alone[n] ? 0x02000000 : 0x01010000, shifts[n] || 0);
      at += size;
    }
  });
  var none = [u32(0, 0)];
  var minf = [];
  boxes(src, f.mdia.minf.body, f.mdia.minf.end, function (t, b, e, s) {
    minf.push(t === 'stbl' ? box(t, [cut(f.stbl.stsd), box('stts', none), box('stsc', none), box('stsz', [u32(0, 0, 0)]), box('stco', none)]) : src.slice(s, e));
  });
  var moov = box('moov', [
    cut(inside(src, f.top.moov.body, f.top.moov.end).mvhd),
    box('trak', [cut(f.trak.tkhd), box('mdia', [cut(f.mdia.mdhd), cut(f.mdia.hdlr), box('minf', minf)])]),
    box('mvex', [box('trex', [u32(0, f.id, 1, 0, 0, 0)])])
  ]);
  var samples = new Buffer(table.length * 4);
  table.forEach(function (v, i) { samples.writeUInt32BE(v, i * 4); });
  function moof(offset) {
    return box('moof', [box('mfhd', [u32(0, 1)]), box('traf', [
      box('tfhd', [u32(0x020000, f.id)]), box('tfdt', [u32(0, 0)]), box('trun', [u32(0x01000F01, n, offset), samples])
    ])]);
  }
  return Buffer.concat([cut(f.top.ftyp), moov, moof(moof(0).length + 8), box('mdat', data)]);
}

/** What a player must be told about a film in pieces: its kind, where its clock starts, its length. */
function filmLayout(src) {
  var f = pictures(src);
  var first = f.stbl.stsd.body + 8;
  if (src.toString('binary', first + 4, first + 8) !== 'avc1') throw new Error('Not a film this TV can play');
  var avcC = inside(src, first + 86, f.stbl.stsd.end).avcC;
  var usual = 0;
  var starts = -1;
  var total = 0;
  var mvex = inside(src, f.top.moov.body, f.top.moov.end).mvex;
  boxes(src, mvex.body, mvex.end, function (t, p) { if (t === 'trex' && src.readUInt32BE(p + 4) === f.id) usual = src.readUInt32BE(p + 12); });
  boxes(src, 0, src.length, function (type, body, end) {
    if (type !== 'moof') return;
    boxes(src, body, end, function (t, b, e) {
      if (t !== 'traf') return;
      var each = usual;
      boxes(src, b, e, function (x, p) {
        var flags = src.readUInt32BE(p) % 0x1000000;
        if (x === 'tfhd' && flags & 8) each = src.readUInt32BE(p + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0));
        if (x === 'tfdt' && starts < 0) starts = src[p] === 1 ? src.readUInt32BE(p + 4) * 4294967296 + src.readUInt32BE(p + 8) : src.readUInt32BE(p + 4);
        if (x !== 'trun') return;
        var count = src.readUInt32BE(p + 4);
        if (!(flags & 0x100)) { total += count * each; return; }
        var step = 4 * (1 + !!(flags & 0x200) + !!(flags & 0x400) + !!(flags & 0x800));
        p += 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
        for (var i = 0; i < count; i++) total += src.readUInt32BE(p + i * step);
      });
    });
  });
  if (total / f.scale < 1) throw new Error('Not a film this can use');
  return { type: 'video/mp4; codecs="avc1.' + src.toString('hex', avcC.body + 1, avcC.body + 4) + '"', base: Math.max(0, starts) / f.scale, dur: total / f.scale };
}

/** Finds a song's moving cover and gets it ready to be fed to the player from /clip?id=. */
function motion(q, cb) {
  var key = [plain(q.title), plain(q.artist), plain(q.album)].join('.');
  var known = clips.filter(function (c) { return c.key === key; })[0];
  function answer(clip) { return { id: clip.data ? encodeURIComponent(key) : '', source: clip.source, layout: clip.layout }; }
  if (known) return cb(null, answer(known));
  if (clipWaiters[key]) { clipWaiters[key].push(cb); return; }
  clipWaiters[key] = [cb];
  function done(err, data, source) {
    var waiting = clipWaiters[key];
    delete clipWaiters[key];
    var clip = { key: key, data: data || null, source: source || '', layout: data ? filmLayout(data) : null };
    if (!err) {
      clips.unshift(clip);
      // Films are kept for four songs, for the TV's memory; that a song has none, for longer.
      var films = 0;
      clips = clips.filter(function (c, i) { return i < 100 && (!c.data || ++films <= 4); });
    }
    waiting.forEach(function (w) { if (err) w(err); else w(null, answer(clip)); });
  }
  // Both are asked at once, and taken in this order.
  var sources = [['the community list', fromCommunity], ['Apple Music', fromApple]].map(function (s) {
    var found = null;
    var wants = null;
    s[1](q, once(function (err, address) { found = [err, address]; if (wants) wants(err, address); }));
    return [s[0], function (then) { if (found) then(found[0], found[1]); else wants = then; }];
  });
  var trouble = null;
  (function next() {
    var s = sources.shift();
    if (!s) return done(trouble);
    s[1](once(function (err, address) {
      if (err || !address) { trouble = trouble || err; return next(); }
      clipFile(address, once(function (e, raw) {
        if (!e) {
          try {
            var pieces = false;
            boxes(raw, 0, raw.length, function (t) { if (t === 'moof') pieces = true; });
            raw = pieces ? raw : fragmented(raw);
            filmLayout(raw); // one that can't be read is let go here
            return done(null, raw, s[0]);
          } catch (x) { e = x; }
        }
        trouble = trouble || e;
        next();
      }));
    }));
  })();
}

function clip(req, res, q) {
  var hit = clips.filter(function (c) { return c.data && encodeURIComponent(c.key) === q.id; })[0];
  if (!hit) return reply(res, 404, { error: 'No such clip' });
  sendWhole(req, res, 'video/mp4', hit.data);
}
// ---------------------------------------------------------------- server

function reply(res, status, body) {
  if (res.headersSent) return;
  var raw = new Buffer(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': raw.length, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(raw);
}

/** Covers, relayed so the page may read their colours. Google's image hosts only. */
function image(res, q) {
  var host = (url.parse(q.u || '').hostname || '');
  if (!/^https:/.test(q.u || '') || !/(^|\.)(googleusercontent\.com|ytimg\.com|ggpht\.com)$/.test(host)) return reply(res, 400, { error: 'Not a cover' });
  open(q.u, { headers: { 'User-Agent': WEB_UA } }, function (err, up) {
    if (err) return reply(res, 502, { error: err.message });
    res.writeHead(up.statusCode, { 'Content-Type': up.headers['content-type'] || 'image/jpeg', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=86400' });
    up.pipe(res);
  });
}

var ID = /^[A-Za-z0-9_-]{11}$/;

var routes = {
  '/browse': browse, '/search': search, '/suggest': suggest, '/radio': radio, '/lyrics': lyrics, '/motion': motion,
  '/pair': pair, '/paired': paired, '/signout': signOut,
  '/health': function (q, cb) { cb(null, { app: 'bitchord', version: VERSION, node: process.version, pid: process.pid }); },
  /* Resolves ahead of playback, so the next song starts at once and a refusal has a reason. */
  '/prepare': prepare
};

function handle(req, res) {
  var u = url.parse(req.url, true);
  var q = u.query;
  if (q.v !== undefined && !ID.test(q.v)) return reply(res, 400, { error: 'Bad song id' });
  if (u.pathname === '/stream' && q.v) return relay(req, res, q);
  if (u.pathname === '/file' && q.v) return file(req, res, q);
  if (u.pathname === '/account' && req.method === 'POST') return takeAccount(req, res, q);
  if (u.pathname === '/clip') return clip(req, res, q);
  if (u.pathname === '/image') return image(res, q);
  var route = routes[u.pathname];
  if (!route) return reply(res, 404, { error: 'Not found' });
  route(q, once(function (err, body) {
    if (err) reply(res, 502, { error: err.message, code: err.code && /^(noaccount|expired)$/.test(err.code) ? err.code : undefined }); else reply(res, 200, body);
  }));
}

var server = null;

function start() {
  if (server) return;
  server = http.createServer(function (req, res) {
    try { handle(req, res); } catch (e) { reply(res, 500, { error: String(e.message) }); }
  });
  server.on('error', function () { server = null; }); // the port is held by an engine already running
  server.listen(PORT, HOST);
}

function stop() { stopPairing(); if (server) { server.close(); server = null; } }

/* The hooks Tizen calls. */
module.exports.onStart = start;
module.exports.onRequest = start;
module.exports.onExit = stop;
module.exports.parseLrc = parseLrc;
module.exports.wholeSong = wholeSong;

/* `node engine.js` runs it on a computer, for development. */
if (require.main === module && process.argv[1] && /engine\.js$/.test(process.argv[1])) start();
