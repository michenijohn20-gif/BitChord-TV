/*
 * What moves: the time bars, and animated covers.
 *
 * Everything here is handed to the TV's compositor (transforms, opacity, a
 * video), so it stays smooth while scripts are busy.
 */
'use strict';

/**
 * A bar that flows with the song. Rather than being pushed along in steps, it is
 * aimed a little ahead of the music and glides there, and is aimed again before
 * it arrives. Jumps ease into place.
 */
class Glide {
  constructor(nodes) { this.nodes = nodes; this.from = 0; this.since = 0; this.rate = 0; this.until = 0; this.whole = 0; }

  to(at, whole, running) {
    const now = Date.now();
    const guess = this.from + this.rate * (now - this.since) / 1000;
    const steady = Math.abs(guess - at) < 0.6 && this.whole === whole;
    if (steady && (running ? this.rate && now < this.until : !this.rate)) return;
    // Lined up already and playing: flow. Otherwise get there first.
    const flow = running && steady;
    const ahead = flow ? 1.6 : 0;
    this.from = at;
    this.since = now;
    this.rate = running ? 1 : 0;
    this.until = now + (flow ? 1000 : 300);
    this.whole = whole;
    const share = whole ? Math.max(0, Math.min(1, (at + ahead) / whole)) : 0;
    this.nodes.forEach(n => {
      n.style.transition = 'transform ' + (flow ? ahead + 's linear' : '.32s cubic-bezier(.22,.9,.3,1)');
      n.style.transform = 'translate3d(' + (share * 100 - 100).toFixed(3) + '%,0,0)';
    });
  }
}

/*
 * Animated covers. A TV has room for one player at a time, so a cover is never
 * played beside the song: it is fed into the same player (stream.js), like the
 * picture of any film. That has to be decided before a song starts, so the next
 * song's cover is found while this one plays, and a song picked by hand waits
 * for its cover a moment. If the TV won't play the two together, the song goes
 * on without, and covers stay off until switched on again in Settings.
 */
const COVER_WAIT = 2500;
const motion = {
  state: 'none yet', strikes: store.get('filmStrikes', 0), works: store.get('filmWorks', false),
  has: null,        // the latest film: { song, type, base, dur, data }
  refused: '', next: '',
  get blocked() { return this.strikes >= (this.works ? 3 : 1); },
  get wanted() { return settings.motion && !this.blocked && !!window.MediaSource; },

  ask(song) { return api('/motion', { title: song.title, artist: song.artist, album: song.album }); },

  /** The film for [song], or null when there is none, or none in time. */
  get(song) {
    if (this.has && this.has.song !== song.id) this.has = null; // megabytes
    if (this.blocked) this.state = 'off, this TV couldn’t play one with the music';
    if (!this.wanted || this.refused === song.id) return Promise.resolve(null);
    if (this.has) return Promise.resolve(this.has);
    const current = () => !!player.song && player.song.id === song.id;
    let late = false;
    this.state = 'looking';
    const found = this.ask(song).then(r => {
      if (!current()) return null;
      this.state = r.id ? 'found by ' + r.source : 'none for this song';
      if (!r.id || !MediaSource.isTypeSupported(r.layout.type)) return null;
      return new Promise((done, no) => {
        const x = new XMLHttpRequest();
        x.open('GET', ENGINE + '/clip?id=' + encodeURIComponent(r.id));
        x.responseType = 'arraybuffer';
        x.timeout = 20000;
        x.onload = () => (x.status === 200 && x.response ? done(x.response) : no(new Error('it didn’t arrive')));
        x.onerror = x.ontimeout = () => no(new Error('it didn’t arrive'));
        x.send();
      }).then(data => {
        if (!current()) return null;
        if (late) this.state += ', shows after the next skip or pause';
        this.has = Object.assign({ song: song.id, data: data }, r.layout);
        return this.has;
      });
    }).catch(e => { if (current()) this.state = 'not found: ' + e.message; return null; });
    return Promise.race([found, wait(COVER_WAIT).then(() => { late = true; return null; })]);
  },

  /** Has the engine find the next song's film early. */
  ahead(song) {
    if (!this.wanted || this.next === song.id) return;
    this.next = song.id;
    this.ask(song).catch(() => { /* asked again in its turn */ });
  },

  /** The remote resting on a song is a hint that it may be next. */
  rest(thing) {
    clearTimeout(this.resting);
    if (thing && thing.t === 'song' && this.wanted) this.resting = setTimeout(() => this.ask(thing).catch(() => { /* only a hint */ }), 900);
  },

  /** A film that came after its song had begun, and can join when the music is interrupted anyway. */
  get late() { return this.wanted && audio === plain && !!feed && WAYS[way].format === 'm4a' && !!this.has && !!player.song && this.has.song === player.song.id && this.refused !== this.has.song; },

  /** Shows the film over the still cover once it runs. */
  update() { film.classList.toggle('in', audio === film && settings.motion && film.readyState > 1); },

  /** The song has played along with its cover for a while. */
  proven() {
    if (audio !== film || this.works) return;
    this.works = true;
    store.set('filmWorks', true);
  },

  /** The TV gave up on the two together. */
  strike() {
    this.refused = player.song.id;
    store.set('filmStrikes', ++this.strikes);
    this.state = 'stopped, the TV couldn’t play it with the music';
  },

  /** From Settings: a fresh start. */
  retry() { this.strikes = 0; this.refused = ''; store.set('filmStrikes', 0); this.state = 'none yet'; }
};
film.addEventListener('playing', () => { if (audio === film) motion.state = motion.state.replace(/^found/, 'playing, found'); motion.update(); });
/** How smoothly the TV draws while the listener moves around; shown in Diagnostics. */
const pace = {
  frames: 0, ms: 0, busy: false,
  sample() {
    if (this.busy) return;
    this.busy = true;
    const begin = performance.now();
    let frames = 0;
    const next = now => {
      frames++;
      if (now - begin < 300) return requestAnimationFrame(next);
      this.busy = false;
      if (this.ms > 20000) { this.frames /= 2; this.ms /= 2; } // lean towards the recent
      this.frames += frames;
      this.ms += now - begin;
    };
    requestAnimationFrame(next);
  }
};