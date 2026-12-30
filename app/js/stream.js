/*
 * Hands a song to the player piece by piece (Media Source Extensions).
 *
 * YouTube's audio is a chain of ten-second fragments. Given the address of the
 * whole thing, the TV's own player takes the first fragment for the entire
 * song; fed the fragments one by one, it gets the times right and can seek.
 */
'use strict';

const AHEAD = 60;  // seconds kept ready in front of the listener
const FILM_AHEAD = 8; // the same for moving covers, which are heavier
const BEHIND = 30; // and behind; the rest is dropped, for the TV's memory

class Feed {
  /**
   * [layout] is /prepare's answer. [lost](why, undecodable) is told when the
   * song can't go on. Give [url] to the media element in use. With a [film]
   * (see motion.js), its pictures go in beside the sound, over and over.
   */
  constructor(id, format, layout, at, lost, film) {
    this.el = audio;
    this.film = film || null;
    this.path = ENGINE + '/stream?v=' + id + '&f=' + format;
    this.layout = layout;
    this.at = at || 0;
    this.lost = lost;
    this.busy = true;
    this.closed = false;
    this.done = false; // everything up to the song's end is in
    this.tries = {};
    this.rounds = {};
    this.source = new MediaSource();
    this.url = URL.createObjectURL(this.source);
    this.pump = this.pump.bind(this);
    const opened = () => {
      this.source.removeEventListener('sourceopen', opened);
      if (this.closed) return;
      try {
        this.buffer = this.source.addSourceBuffer(layout.type);
        if (this.film) this.pictures = this.source.addSourceBuffer(this.film.type);
        this.source.duration = layout.dur;
        // The last round is cut where the song ends.
        if (this.film) this.pictures.appendWindowEnd = layout.dur;
      } catch (e) { return this.fail(e.message, true); }
      this.buffer.addEventListener('updateend', () => { this.busy = false; this.pump(); });
      if (this.film) { this.pictures.addEventListener('updateend', this.pump); this.roll(); }
      this.fetch(layout.init[0], layout.init[1]);
    };
    this.source.addEventListener('sourceopen', opened);
    this.el.addEventListener('timeupdate', this.pump);
    this.el.addEventListener('seeking', this.pump);
  }

  get now() { return this.el.readyState ? this.el.currentTime : this.at; }

  has(t, buffer) {
    const b = (buffer || this.buffer).buffered;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t && t < b.end(i)) return true;
    return false;
  }

  /**
   * Keeps the film going round: its n-th round belongs at n times its length, so
   * a jump finds its place too. Answers whether it is in up to the song's end.
   */
  roll() {
    const p = this.pictures;
    const f = this.film;
    const end = this.layout.dur;
    if (p.updating) return false;
    const now = this.now;
    let round = Math.floor(now / f.dur);
    const isIn = n => this.has(Math.min((n + 0.5) * f.dur, end - 0.3), p) && this.has(Math.min((n + 1) * f.dur, end) - 0.3, p);
    while (round * f.dur < end - 0.5 && isIn(round)) round++;
    if (round * f.dur >= end - 0.5) return true;
    if (round * f.dur - now > FILM_AHEAD) return false;
    try {
      const b = p.buffered;
      const keep = Math.floor(now / f.dur) * f.dur;
      if (b.length && b.start(0) < keep - 1) { p.remove(0, keep); return false; }
      this.rounds[round] = (this.rounds[round] || 0) + 1;
      if (this.rounds[round] > 4) { this.fail('the TV didn’t accept the moving cover', true); return false; }
      p.timestampOffset = round * f.dur - f.base;
      p.appendBuffer(f.data);
    } catch (e) { if (e.name !== 'QuotaExceededError') this.fail(e.message, true); }
    return false;
  }

  /** Fetches the next missing piece, tidies up behind, or closes the song off. */
  pump() {
    if (this.closed || !this.buffer) return;
    const rolled = !this.film || this.roll();
    if (this.closed || this.busy || !this.buffer || this.buffer.updating) return;
    const pieces = this.layout.pieces;
    const starts = i => (i < pieces.length ? pieces[i][2] : this.layout.dur);
    const now = this.now;
    let i = 0;
    while (i + 1 < pieces.length && starts(i + 1) <= now) i++;
    while (i < pieces.length && this.has((starts(i) + starts(i + 1)) / 2)) i++;
    this.done = i >= pieces.length;
    if (this.done) {
      if (rolled && this.source.readyState === 'open') try { this.source.endOfStream(); } catch (e) { /* closing anyway */ }
      return;
    }
    if (starts(i) - now > AHEAD) return;
    const b = this.buffer.buffered;
    if (b.length && now - b.start(0) > BEHIND * 2) {
      this.busy = true;
      return this.buffer.remove(0, now - BEHIND);
    }
    // Taken in twice and still not there: the TV isn't accepting this audio.
    this.tries[i] = (this.tries[i] || 0) + 1;
    if (this.tries[i] > 3) return this.fail('the TV didn’t accept the audio', true);
    this.fetch(pieces[i][0], pieces[i][1], i);
  }

  fetch(from, to, piece, again) {
    this.busy = true;
    const x = this.request = new XMLHttpRequest();
    x.open('GET', this.path + '&from=' + from + '&to=' + to);
    x.responseType = 'arraybuffer';
    x.timeout = 30000;
    const failed = () => {
      if (this.closed) return;
      if (again) return this.fail('the connection dropped');
      ensureEngine().then(() => { if (!this.closed) this.fetch(from, to, piece, true); }).catch(e => this.fail(e.message));
    };
    x.onload = () => {
      if (this.closed) return;
      if (x.status !== 200 || !x.response || x.response.byteLength !== to - from + 1) return failed();
      try { this.buffer.appendBuffer(x.response); } catch (e) {
        if (e.name !== 'QuotaExceededError') return this.fail(e.message, true);
        // Full: make room, and take this piece again in a moment.
        if (piece !== undefined) this.tries[piece]--;
        setTimeout(() => { this.busy = false; if (!this.closed) this.trim(); }, 1000);
      }
    };
    x.onerror = failed;
    x.ontimeout = failed;
    x.send();
  }

  trim() {
    const b = this.buffer.buffered;
    if (!b.length || this.now - b.start(0) < 6) return this.pump();
    this.busy = true;
    this.buffer.remove(0, this.now - 5);
  }

  fail(why, undecodable) {
    if (this.closed) return;
    const lost = this.lost;
    this.close();
    lost(why, !!undecodable);
  }

  close() {
    this.closed = true;
    this.el.removeEventListener('timeupdate', this.pump);
    this.el.removeEventListener('seeking', this.pump);
    if (this.request) this.request.abort();
    URL.revokeObjectURL(this.url);
  }
}
