/* What the TV gives us: remote keys, the engine service, storage, the screen saver. */
'use strict';

const ENGINE = 'http://127.0.0.1:38917';
const ENGINE_ID = 'BitChordTV.Engine';
const onTv = typeof window.tizen !== 'undefined';

// ---- remote ----

const KEYS = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter', 10009: 'back', 27: 'back', 8: 'delete',
  10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop', 417: 'forward', 412: 'rewind',
  10233: 'next', 10232: 'previous', 427: 'next', 428: 'previous', 457: 'menu', 10135: 'menu'
};

function registerKeys() {
  if (!onTv || !tizen.tvinputdevice) return;
  ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
    'MediaTrackNext', 'MediaTrackPrevious', 'ChannelUp', 'ChannelDown', 'Info', 'Tools'].forEach(name => {
    try { tizen.tvinputdevice.registerKey(name); } catch (e) { /* not on this remote */ }
  });
}

// ---- storage ----

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('bitchord.' + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('bitchord.' + key, JSON.stringify(value)); } catch (e) { /* full */ }
  }
};

const settings = Object.assign(
  { theme: 'dynamic', autoplay: true, normalize: true, lyrics: true, repeat: 0, awake: true, glass: true, motion: true, dial: true, hidden: [] },
  store.get('settings', {})
);
function saveSettings() { store.set('settings', settings); }

// ---- engine ----

function getJson(path, timeout) {
  return new Promise((done, fail) => {
    const x = new XMLHttpRequest();
    x.open('GET', ENGINE + path);
    x.timeout = timeout || 45000;
    x.onload = () => {
      let body = null;
      try { body = JSON.parse(x.responseText); } catch (e) { /* handled below */ }
      if (x.status === 200 && body) done(body);
      else { const e = new Error((body && body.error) || 'The engine answered ' + x.status); e.code = body && body.code; fail(e); }
    };
    const lost = () => { const e = new Error('No answer from the engine'); e.lost = true; fail(e); };
    x.onerror = lost;
    x.ontimeout = lost;
    x.send();
  });
}

const wait = ms => new Promise(done => setTimeout(done, ms));
const engine = { info: null, problem: '' };
let starting = null;

function launchService() {
  if (!onTv) return;
  try {
    const control = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service');
    tizen.application.launchAppControl(control, ENGINE_ID, null, e => { engine.problem = e.name + ': ' + e.message; });
  } catch (e) { engine.problem = e.name + ': ' + e.message; }
}

/** Resolves once the engine answers, starting it when it isn't running. */
function ensureEngine() {
  if (starting) return starting;
  const ping = () => getJson('/health', 1500).then(info => { engine.info = info; engine.problem = ''; return info; });
  const poll = left => ping().catch(e => {
    if (left <= 0) throw new Error('BitChord’s engine did not start' + (engine.problem ? ' (' + engine.problem + ')' : ''));
    if (left % 10 === 0) launchService(); // ask again now and then: the first can be lost at boot
    return wait(500).then(() => poll(left - 1));
  });
  starting = ping().catch(() => { launchService(); return wait(300).then(() => poll(29)); });
  const clear = () => { starting = null; };
  starting.then(clear, clear);
  return starting;
}

// ---- Google account ----

/*
 * The listener's sign-in, when there is one. The page keeps it, because the
 * engine forgets everything when the TV puts it away; the engine is handed it
 * back the first time it says it doesn't know the key.
 */
const google = {
  session: store.get('account', null), expired: store.get('accountExpired', false),
  get on() { return !!this.session && !this.expired; },
  get name() { return this.session ? this.session.name : ''; },

  keep(session, key) {
    this.session = Object.assign({ key: key }, session);
    this.setExpired(false);
    store.set('account', this.session);
  },
  setExpired(yes) { this.expired = yes; store.set('accountExpired', yes); },
  /** Lets the engine know whose requests these are. */
  introduce() {
    return new Promise((done, fail) => {
      const x = new XMLHttpRequest();
      x.open('POST', ENGINE + '/account?k=' + this.session.key);
      x.setRequestHeader('Content-Type', 'text/plain');
      x.timeout = 5000;
      x.onload = () => (x.status === 200 ? done() : fail(new Error('The sign-in was not accepted')));
      x.onerror = x.ontimeout = () => fail(new Error('No answer from the engine'));
      x.send(JSON.stringify(this.session));
    });
  },
  signOut() {
    const key = this.session && this.session.key;
    this.session = null;
    localStorage.removeItem('bitchord.account');
    this.setExpired(false);
    api('/signout', { k: key }).catch(() => { /* the engine has forgotten already */ });
  }
};
const PERSONAL = ['/browse', '/search', '/radio'];

/** Asks the engine, as the listener when they are signed in. A sign-in that has run out is no reason to show nothing. */
function api(path, params) {
  if (!google.on || PERSONAL.indexOf(path) < 0) return ask(path, params);
  const mine = Object.assign({}, params, { k: google.session.key });
  return ask(path, mine)
    .catch(e => { if (e.code !== 'noaccount') throw e; return google.introduce().then(() => ask(path, mine)); })
    .catch(e => {
      if (e.code !== 'expired' && e.code !== 'noaccount') throw e;
      if (e.code === 'expired' && google.on) {
        google.setExpired(true);
        toast('Your Google sign-in has run out. Sign in again in Settings');
      }
      return ask(path, params);
    });
}

/** Asks the engine, bringing it back first if the TV has put it away. */
function ask(path, params) {
  const query = Object.keys(params || {}).filter(k => params[k] !== undefined && params[k] !== '')
    .map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  const full = path + (query ? '?' + query : '');
  return getJson(full).catch(e => {
    if (!e.lost) throw e;
    return ensureEngine().then(() => getJson(full));
  });
}

// ---- device ----

function keepAwake(on) {
  try {
    const app = window.webapis && webapis.appcommon;
    if (app) app.setScreenSaver(on ? app.AppCommonScreenSaverState.SCREEN_SAVER_OFF : app.AppCommonScreenSaverState.SCREEN_SAVER_ON);
  } catch (e) { /* older firmware */ }
}

function exitApp() {
  if (onTv) tizen.application.getCurrentApplication().exit();
}

function capability(name) {
  try { return String(tizen.systeminfo.getCapability(name)); } catch (e) { return 'unknown'; }
}

/** What to read out when something is wrong on a TV nobody can attach a debugger to. */
function diagnostics() {
  const chrome = /Chrom(?:e|ium)\/([\d.]+)/.exec(navigator.userAgent);
  const lines = [
    'TV model: ' + (onTv ? capability('http://tizen.org/system/model_name') : 'not a TV'),
    'Tizen: ' + (onTv ? capability('http://tizen.org/feature/platform.version') : 'none'),
    'Web engine: ' + (chrome ? chrome[1] : navigator.userAgent),
    'Screen: ' + window.innerWidth + '×' + window.innerHeight,
    'Can play: ' + WAYS.map(w => w.name).join(', ')
  ];
  lines.push('Google: ' + (google.on ? 'signed in' : google.expired ? 'sign-in has run out' : 'not signed in'));
  // One failed test shouldn't hide the others' results.
  const test = (name, path, params, say) => api(path, params).then(r => { lines.push(name + ': ' + say(r)); }, e => { lines.push(name + ': FAILED, ' + e.message); });
  return ensureEngine().then(info => {
    lines.push('Engine: ' + info.version + ' on Node ' + info.node);
    return Promise.all([
      test('Stream', '/prepare', { v: 'q6pK6L5oY7Q', f: WAYS[way].format, fresh: 1 }, s => 'OK, ' + clock(s.dur) + ' in ' + (s.pieces || []).length + ' pieces'),
      test('Lyrics', '/lyrics', { v: 'q6pK6L5oY7Q', title: 'Drew A Picasso', artist: 'Drake', dur: 263 }, r => r.lines.length + ' lines from ' + (r.source || 'nobody'))
    ]);
  }).catch(e => { lines.push('Problem: ' + e.message); }).then(() => {
    if (player.song) {
      lines.push('Playing: ' + WAYS[way].name + ', ' + clock(audio.currentTime) + ' of ' + clock(player.duration) + ' (the TV says ' + clock(isFinite(audio.duration) ? audio.duration : 0) + ')');
    }
    lines.push('Animated cover: ' + motion.state);
    if (pace.frames) lines.push('Moving around: ' + Math.round(pace.frames * 1000 / pace.ms) + ' frames a second, Liquid Glass ' + (settings.glass ? 'on' : 'off'));
    if (player.lastEnd) lines.push('Last song ended: ' + player.lastEnd);
    if (player.lastError) lines.push('Last playback error: ' + player.lastError);
    return lines.join('\n');
  });
}