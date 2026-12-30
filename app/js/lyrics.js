/*
 * The lyrics beside the cover, after the PC app's: large lines over the blurred
 * artwork, the one being sung bright and near the top, its words filling as they
 * are sung. Any line can be picked to hear the song from there.
 */
'use strict';

const LINE_TOP = 340;   // where the line being sung rests
const LOST = 0.3;       // seconds the filling may stray before it is set again
const PICK_REST = 9000; // a line left picked this long gives way to the song

const lyricSheet = {
  lines: [], at: -2, now: 0, sung: null, held: 0, tops: null, picked: -1, restTimer: 0, nextTimer: 0,

  fill(lines) {
    const box = $('lines');
    box.innerHTML = '';
    this.unpick();
    this.stale();
    this.held = 0;
    this.lines = lines;
    lines.forEach(l => {
      const node = l.node = item(el('div', 'line' + (l.side ? ' right' : ''), box), () => this.jump(l), () => songMenu(player.song));
      if (!l.text) {
        // A rest: three dots that fill while the music plays on.
        const third = (l.end - l.at) / 3;
        l.words = [0, 1, 2].map(i => [l.at + third * i, l.at + third * (i + 1), '●', 1]);
        node.classList.add('rest');
      }
      l.parts = [];
      if (l.words) this.words(node, l.words, l.parts); else node.textContent = l.text;
      if (l.back) this.words(el('div', 'answer', node), l.back, l.parts);
    });
  },

  /** Syllables of a word stay together, however the line wraps. */
  words(box, list, parts) {
    let word = null;
    list.forEach(w => {
      if (!word) word = el('span', 'word', box);
      parts.push({ from: w[0], to: w[1], word: word, first: !word.firstChild, node: el('span', 'syl', word, w[2]) });
      if (w[3]) { word = null; box.appendChild(document.createTextNode(' ')); }
    });
  },

  /** Have everything placed anew at the next look. */
  stale() { this.at = -2; this.sung = null; this.tops = null; },

  follow(now, running) {
    const lines = this.lines;
    if (!lines.length) return;
    this.now = now;
    let n = -1;
    while (n + 1 < lines.length && lines[n + 1].at <= now + 0.05) n++;
    if (n !== this.at) {
      this.at = n;
      this.dress();
      if (this.picked < 0) this.scroll(Math.max(0, n));
    } else if (this.held && now >= this.held) this.dress();
    this.sing(now, running);
    // The next line begins between two looks: be there for it.
    clearTimeout(this.nextTimer);
    const next = lines[n + 1];
    if (running && next && next.at - now < 0.25) this.nextTimer = setTimeout(() => { if (nowPlaying.open) nowPlaying.tick(); }, Math.max(20, (next.at - now) * 1000));
  },

  /**
   * Fades and blurs each line by how far it lies from the one being sung. The blur is
   * a shadow in place of the letters: drawn once, and then only moved and faded.
   */
  dress() {
    const lines = this.lines;
    if (!this.tops) this.tops = lines.map(l => l.node.offsetTop);
    const here = this.tops[Math.max(0, this.at)];
    this.held = 0;
    lines.forEach((l, i) => {
      const away = i - this.at;
      const y = this.tops[i] - here;
      const last = l.parts.length ? l.parts.reduce((m, p) => Math.max(m, p.to), 0) : 0;
      // Last words may still be sounding when the next line begins.
      const held = away === -1 && l.filled && last > this.now + 0.05;
      if (held) this.held = last;
      let opacity = 0;
      let blur = 0;
      if (away === 0 || held) opacity = 1;
      else if (!l.text) opacity = 0;
      else if (away < 0) { opacity = Math.max(0, 0.6 + (y + 90) / 420); blur = y > -190 ? 1 : 3; if (opacity > 0.6) opacity = 0.6; }
      else { opacity = Math.max(0, Math.min(0.66, 0.76 - y / 780)); blur = y < 200 ? 0 : y < 400 ? 1 : y < 540 ? 2 : 3; }
      const look = 'line' + (l.side ? ' right' : '') + (l.text ? '' : ' rest') + (away === 0 ? ' now' : '') + (blur ? ' b' + blur : '');
      if (l.filled && away !== 0 && !held) this.clear(l);
      if (l.look !== look) {
        l.look = look;
        l.node.className = look + (l.node === focused ? ' focus' : '');
      }
      opacity = opacity.toFixed(2);
      if (l.opacity !== opacity) l.node.style.opacity = l.opacity = opacity;
    });
  },

  clear(l) {
    l.filled = false;
    l.parts.forEach(p => {
      p.node.classList.remove('fill');
      p.node.style.transition = p.node.style.backgroundPosition = '';
      if (p.first) p.word.style.transition = p.word.style.transform = '';
    });
  },

  /**
   * Hands the whole line to the browser at once: each syllable fills and each word
   * rises at its own time. This only steps in again when the song strays from it.
   */
  sing(now, running) {
    const l = this.lines[this.at];
    if (!l || !l.words) { this.sung = null; return; }
    const s = this.sung;
    const clockNow = Date.now() / 1000;
    if (s && s.line === l && s.running === running && Math.abs((running ? s.at + clockNow - s.since : s.at) - now) < LOST) return;
    this.sung = { line: l, running: running, at: now, since: clockNow };
    l.filled = true;
    const lifts = !!l.text;
    l.parts.forEach(p => {
      const share = Math.max(0, Math.min(1, (now - p.from) / Math.max(0.05, p.to - p.from)));
      p.node.classList.add('fill');
      p.node.style.transition = 'none';
      p.node.style.backgroundPosition = (100 - share * 100) + '% 0';
      if (p.first && lifts) {
        p.word.style.transition = 'none';
        p.word.style.transform = now > p.from ? 'translateY(-4px)' : 'none';
      }
    });
    if (!running) return;
    void l.node.offsetWidth;
    l.parts.forEach(p => {
      if (p.first && lifts && now <= p.from) {
        p.word.style.transition = 'transform ' + Math.max(0.35, Math.min(0.9, p.to - p.from)).toFixed(2) + 's cubic-bezier(.3,0,.3,1) ' + (p.from - now).toFixed(3) + 's';
        p.word.style.transform = 'translateY(-4px)';
      }
      if (now >= p.to) return;
      p.node.style.transition = 'background-position ' + (p.to - Math.max(p.from, now)).toFixed(3) + 's linear ' + Math.max(0, p.from - now).toFixed(3) + 's';
      p.node.style.backgroundPosition = '0% 0';
    });
  },

  scroll(i) {
    if (!this.tops) this.tops = this.lines.map(l => l.node.offsetTop);
    $('lines').style.transform = 'translate3d(0,' + (LINE_TOP - this.tops[i]) + 'px,0)';
  },
  // ---- picking a line ----

  /** Takes the remote's focus, on the line being sung. */
  pick() {
    if (!this.lines.some(l => l.text)) return false;
    let i = Math.max(0, this.at);
    while (i < this.lines.length && !this.lines[i].text) i++;
    if (i === this.lines.length) i = this.lines.findIndex(l => l.text);
    $('player').classList.add('picking');
    this.go(i);
    return true;
  },

  go(i) {
    this.picked = i;
    setFocus(this.lines[i].node);
    this.scroll(i);
    clearTimeout(this.restTimer);
    this.restTimer = setTimeout(() => { if (this.picked >= 0 && !dialog.open) nowPlaying.toControls(); }, PICK_REST);
  },

  unpick() {
    clearTimeout(this.restTimer);
    if (this.picked < 0) return;
    this.picked = -1;
    $('player').classList.remove('picking');
    if (this.lines.length) this.scroll(Math.max(0, this.at));
  },

  jump(l) {
    control.seek(l.at);
    store.set('pickedLine', true);
    $('player').classList.add('taught');
    if (!player.wanted) control.play();
    this.stale();
    this.go(this.picked);
  },

  key(k) {
    const step = k === 'down' ? 1 : k === 'up' ? -1 : 0;
    let i = this.picked + step;
    while (step && this.lines[i] && !this.lines[i].text) i += step;
    if (step && this.lines[i]) this.go(i);
  }
};
// Lines measured in another typeface would be scrolled to the wrong place.
if (document.fonts) {
  Promise.all(['700 50px BitChord', '600 30px BitChord', '500 25px BitChord'].map(f => document.fonts.load(f))).then(() => lyricSheet.stale(), () => { /* the TV's own will do */ });
}
