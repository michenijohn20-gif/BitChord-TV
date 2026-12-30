/* The queue, playback, and what the listener has kept. No drawing here: screens listen. */
'use strict';

const listeners = [];
function onPlayer(fn) { listeners.push(fn); }
function tell(what) { listeners.forEach(fn => fn(what)); }

// ---- favourites, saved pages, history ----

const library = {
  songs: store.get('songs', []), saved: store.get('saved', []), history: store.get('history', []),
  plays: store.get('plays', []), // [{ song, n }], most played first
  has(list, id) { return this[list].some(i => i.id === id); },
  toggle(list, item) {
    const had = this.has(list, item.id);
    this[list] = this[list].filter(i => i.id !== item.id);
    if (!had) this[list].unshift(item);
    store.set(list, this[list]);
    tell('library');
    return !had;
  },
  played(song) {
    this.history = [song].concat(this.history.filter(i => i.id !== song.id)).slice(0, 60);
    store.set('history', this.history);
    const known = this.plays.filter(p => p.song.id === song.id)[0];
    if (known) known.n++; else this.plays.push({ song: song, n: 1 });
    this.plays.sort((a, b) => b.n - a.n);
    // The newest is kept even when everything else has been played more.
    if (this.plays.length > 150) this.plays.splice(this.plays[149].song.id === song.id ? 148 : 149, 1);
    store.set('plays', this.plays);
    tell('library');
  },
  /** Speed dial: what is played most, then what has been kept, then the latest. */
  dial() {
    const have = {};
    return this.plays.filter(p => p.n > 1).map(p => p.song).concat(this.saved, this.songs, this.history)
      .filter(i => i.thumb && !have[i.id] && (have[i.id] = 1)).slice(0, 21);
  }
};

// ---- player ----

/*
 * Two media elements, one in use at a time: a TV has room for a single player.
 * [film] sits over the cover and takes songs whose cover moves, picture and
 * sound together; [plain] takes all the others.
 */
const plain = document.getElementById('audio');
const film = document.getElementById('film');
let audio = plain;
/** Listens to whichever is in use. */
function onAudio(what, fn) { [plain, film].forEach(el => el.addEventListener(what, () => { if (el === audio) fn(); })); }
const player = {
  queue: [], index: -1, unshuffled: null, loading: false, wanted: false, kbps: 0,
  length: 0, // the song's true length, from YouTube
  get song() { return this.queue[this.index] || null; },
  /** Never the audio element's own idea of it: on this TV that can be one fragment's length. */
  get duration() { return this.length || (this.song && this.song.dur) || 0; }
};

/*
 * The ways a song can be handed to the TV, best first. When the TV won't play
 * one, the next is tried, and whichever works is kept for the songs after.
 */
const WAYS = [
  { name: 'AAC in pieces', format: 'm4a', feed: true }, { name: 'AAC as a file', format: 'm4a' },
  { name: 'Opus in pieces', format: 'opus', feed: true }, { name: 'Opus as a file', format: 'opus' }
].filter(w => {
  const type = w.format === 'm4a' ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/webm; codecs="opus"';
  return w.feed ? !!window.MediaSource && MediaSource.isTypeSupported(type) : !!audio.canPlayType(type);
});
if (!WAYS.length) WAYS.push({ name: 'AAC as a file', format: 'm4a' });
let way = 0;           // in use
let goodWay = 0;       // last one that played
let waysTried = 0;     // for this song

let feed = null;
let turn = 0;          // bumps on every song change, so late answers are dropped
let retries = 0;       // for this song
let deadSongs = 0;     // songs in a row that would not play
let readied = '';      // the next song already resolved
let extending = false;
let from = 0;          // where the current load is meant to start
let given = false;     // the audio element has been handed this song (its currentSrc stays empty when it balks at once)

function load(at) {
  const song = player.song;
  const mine = ++turn;
  if (!song) return;
  const w = WAYS[way];
  from = at || 0;
  stuck = 0;
  given = false;
  reached = from;
  player.loading = true;
  if (!at) player.length = 0;
  // Let go of the old song now, or its position passes for the new one's.
  if (feed) feed.close();
  feed = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  tell('song');
  const cover = w.feed && w.format === 'm4a' ? motion.get(song) : Promise.resolve(null);
  Promise.all([api('/prepare', { v: song.id, f: w.format, fresh: retries ? 1 : '' }), cover]).then(both => {
    if (mine !== turn) return;
    const s = both[0];
    const inPieces = w.feed && s.init && s.dur && s.pieces && s.pieces.length;
    const clip = inPieces ? both[1] : null;
    audio = clip ? film : plain;
    player.kbps = s.kbps;
    if (s.dur) { player.length = s.dur; song.dur = Math.round(s.dur); }
    // Loud masters are turned down to YouTube's level; quiet ones are left alone.
    audio.volume = settings.normalize && s.loudness > 0 ? Math.pow(10, -s.loudness / 20) : 1;
    if (at) {
      const seek = () => { audio.removeEventListener('loadedmetadata', seek); if (mine === turn) moveTo(at); };
      audio.addEventListener('loadedmetadata', seek);
    }
    if (inPieces) {
      feed = new Feed(song.id, w.format, s, at, (why, undecodable) => {
        if (mine === turn) { note(why); failed(why, position(), undecodable); }
      }, clip);
      audio.src = feed.url;
    } else audio.src = ENGINE + (w.format === 'm4a' ? '/file?v=' : '/stream?f=opus&v=') + song.id + '&n=' + mine;
    given = true;
    if (player.wanted) start();
    tell('song');
  }).catch(e => { if (mine === turn) { note(e.message); failed(e.message, at); } });
}

function position() { return audio.readyState && audio.currentTime ? audio.currentTime : from; }

/** Kept for Settings > Diagnostics: the only way to see what a TV ran into. */
function note(why) { player.lastError = '“' + player.song.title + '”, ' + WAYS[way].name + ', at ' + clock(position()) + ': ' + why; }

function start() {
  const p = audio.play();
  if (p && p.catch) p.catch(() => { /* superseded by another load, or reported by the error event */ });
}

function failed(why, at, undecodable) {
  // Trouble in the last moments is just the end of the song.
  if (player.duration > 10 && player.duration - at < 3) return finish('it stopped at the end');
  // The moving cover is the first thing to give up; the song goes on from here without it.
  if (undecodable && audio === film) { motion.strike(); return load(at); }
  if (undecodable && waysTried < WAYS.length - 1) {
    waysTried++;
    way = (way + 1) % WAYS.length;
    return load(at);
  }
  if (!undecodable && retries < 2) {
    retries++;
    const mine = turn;
    return wait(600 * retries).then(() => { if (mine === turn) load(at); });
  }
  player.loading = false;
  toast('Can’t play “' + player.song.title + '”: ' + why);
  // One bad song is skipped; a run of them means the network, not the songs.
  if (++deadSongs < 3 && player.index < player.queue.length - 1) return go(player.index + 1);
  player.wanted = false;
  tell('state');
}

/* A player that gives up without a word is treated like one that reports an error. */
let stuck = 0;
let lastAt = -1;

/*
 * The end of a song. A TV may never say "ended" for audio fed to it in pieces,
 * so the clock is watched as well; whichever notices first moves the music on.
 */
let reached = 0;       // the furthest this load has played
let finished = 0;      // the turn that has already ended
let awaiting = false;  // out of songs, with the radio still looking for more
let restAt = -1;
let restSince = 0;
setInterval(() => {
  if (!player.wanted || !player.song || !given || finished === turn || !player.duration) return;
  const at = audio.currentTime;
  const now = Date.now();
  if (at !== restAt) { restAt = at; restSince = now; }
  // Back at the start without being asked: some players rewind when they are done.
  const rewound = at < 1 && player.duration - reached < 2 && !audio.seeking;
  if (at > reached) reached = at;
  const left = player.duration - at;
  const rest = now - restSince;
  const allIn = !audio.seeking && (!feed || feed.done);
  if (rewound) finish('the TV rewound it');
  else if (left < -0.5) finish('it ran past its length');
  else if (allIn && ((left < 1 && rest > 500) || (left < 3 && rest > 1800))) finish('the clock stopped at ' + clock(at));
}, 250);

function finish(how) {
  if (finished === turn) return;
  finished = turn;
  player.lastEnd = how;
  if (settings.repeat === 2) return again();
  if (player.index < player.queue.length - 1) return go(player.index + 1);
  if (settings.repeat === 1) return go(0);
  if (settings.autoplay) { awaiting = true; player.loading = true; tell('state'); return extend(); }
  player.wanted = false;
  tell('state');
}

/** The same song from the top. A finished feed may not rewind on every TV, so it is loaded anew. */
function again() { retries = 0; waysTried = 0; load(0); }

/** Every move within a song goes through here, so a rewind of ours isn't taken for the end. */
function moveTo(at) { reached = at; audio.currentTime = at; }

setInterval(() => {
  const moving = audio.currentTime !== lastAt;
  lastAt = audio.currentTime;
  if (!player.wanted || !player.song || moving || !given || audio.ended) { stuck = 0; return; }
  // A rebuilt file is only sent once all of it has arrived, so it gets longer.
  const fed = !feed || (feed.buffer && feed.has(position() + 0.5));
  if (++stuck < (audio === film && fed ? 5 : WAYS[way].feed ? 15 : 40)) return;
  stuck = 0;
  note(fed ? 'no sound came' : 'no audio arrived');
  failed(fed ? 'the TV couldn’t start it' : 'the connection is too slow', position(), fed);
}, 1000);
function go(index) {
  if (index < 0 || index >= player.queue.length) return;
  awaiting = false;
  player.index = index;
  player.wanted = true;
  retries = 0;
  waysTried = 0;
  way = goodWay;
  load(0);
  extend();
}

/** Autoplay: keeps a radio going from the last song once the queue runs low. */
function extend() {
  if (!settings.autoplay || extending || settings.repeat || player.index < player.queue.length - 2) return;
  const last = player.queue[player.queue.length - 1];
  const queue = player.queue;
  extending = true;
  api('/radio', { v: last.id }).then(r => {
    extending = false;
    if (player.queue !== queue) return extend();
    const have = {};
    queue.forEach(s => { have[s.id] = 1; });
    r.items.forEach(s => { if (!have[s.id]) { have[s.id] = 1; queue.push(s); } });
    tell('queue');
    if (!awaiting) return;
    if (player.index < player.queue.length - 1) return go(player.index + 1);
    awaiting = player.wanted = player.loading = false; // the radio has nothing new
    tell('state');
  }).catch(() => {
    extending = false;
    if (awaiting && player.wanted) wait(4000).then(() => { if (awaiting && player.wanted) extend(); });
  });
}

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

const control = {
  /** Plays [songs] from [index]. */
  playList(songs, index, shuffle) {
    if (!songs.length) return;
    player.unshuffled = null;
    player.queue = songs.slice();
    deadSongs = 0;
    if (shuffle) {
      player.unshuffled = songs.slice();
      player.queue = shuffled(songs);
      index = 0;
    }
    go(index);
  },
  jump(index) { deadSongs = 0; go(index); },
  toggle() { if (player.wanted) control.pause(); else control.play(); },
  play() {
    if (!player.song) return;
    player.wanted = true;
    if (audio.error || (!given && !player.loading)) { retries = 0; waysTried = 0; deadSongs = 0; load(position()); }
    else if (audio.ended || finished === turn) again();
    else if (motion.late) load(position());
    else if (!player.loading || audio.readyState) start();
    tell('state');
  },
  pause() { awaiting = false; player.wanted = false; audio.pause(); tell('state'); },
  next() {
    if (!player.song) return;
    deadSongs = 0;
    if (player.index < player.queue.length - 1) go(player.index + 1);
    else if (settings.repeat === 1) go(0);
  },
  previous() {
    if (!player.song) return;
    if (audio.currentTime > 5 || player.index === 0) { if (finished === turn) { player.wanted = true; again(); } else moveTo(0); tell('state'); } else go(player.index - 1);
  },
  seek(to) {
    if (!audio.readyState || finished === turn) return;
    to = Math.max(0, Math.min(to, player.duration - 1));
    if (motion.late) load(to); else moveTo(to);
  },
  toggleShuffle() {
    const song = player.song;
    if (!song) return;
    if (player.unshuffled) {
      const known = player.unshuffled;
      // Anything queued since goes after the restored order.
      player.queue = known.concat(player.queue.filter(s => known.indexOf(s) < 0));
      player.unshuffled = null;
      player.index = player.queue.indexOf(song);
    } else {
      player.unshuffled = player.queue.slice();
      player.queue = [song].concat(shuffled(player.queue.filter(s => s !== song)));
      player.index = 0;
    }
    readied = '';
    tell('queue');
  },
  cycleRepeat() { settings.repeat = (settings.repeat + 1) % 3; saveSettings(); extend(); tell('state'); },
  playNext(song) {
    if (!player.song) return control.playList([song], 0);
    player.queue.splice(player.index + 1, 0, Object.assign({}, song));
    tell('queue');
  },
  remove(index) {
    if (index === player.index) return;
    const gone = player.queue.splice(index, 1)[0];
    if (player.unshuffled) player.unshuffled = player.unshuffled.filter(s => s !== gone);
    if (index < player.index) player.index--;
    tell('queue');
  },
  enqueue(song) {
    if (!player.song) return control.playList([song], 0);
    player.queue.push(Object.assign({}, song));
    tell('queue');
  }
};

onAudio('playing', () => {
  if (player.loading) { deadSongs = 0; library.played(player.song); }
  player.loading = false;
  tell('state');
});
onAudio('waiting', () => { player.loading = true; tell('state'); });
onAudio('canplay', () => { if (!player.wanted) { player.loading = false; tell('state'); } });
onAudio('ended', () => {
  if (!player.song) return;
  if (finished === turn) return;
  if (player.duration - Math.max(reached, audio.currentTime) > 8) {
    // The TV thinks a fragment was the song. Carry on from there another way.
    note('stopped early');
    return failed('it stopped early', position(), true);
  }
  finish('the TV said so');
});
onAudio('error', () => {
  if (!player.song || !given || !audio.error) return;
  // The TV may have put the engine away: load() brings it back and resumes here.
  const e = audio.error;
  note('code ' + e.code + ' ' + (e.message || ''));
  failed('playback stopped', position(), e.code >= 3);
});
onAudio('timeupdate', () => {
  if (audio.currentTime - from > 2 && !audio.paused) goodWay = way;
  if (audio.currentTime - from > 15) { retries = 0; waysTried = 0; }
  const next = player.queue[player.index + 1];
  if (audio.currentTime - from > 8) { motion.proven(); if (next) motion.ahead(next); }
  if (next && readied !== next.id && player.duration && player.duration - audio.currentTime < 30) {
    readied = next.id;
    api('/prepare', { v: next.id, f: WAYS[way].format }).catch(() => { readied = ''; });
  }
});