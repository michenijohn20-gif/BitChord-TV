/*
 * The two players, after the PC app's PlayerBar.tsx and FullScreenPlayer.tsx:
 * the pill that floats over every page, and the full screen with the cover and
 * controls on the left and lyrics or Up Next on the right.
 */
'use strict';

/** The buttons both players carry, kept showing the same state. */
const keys = {
  all: [],
  make(name, act) {
    const node = round(name, act, name);
    this.all.push([name, node]);
    return node;
  },
  paint() {
    const liked = !!player.song && library.has('songs', player.song.id);
    const look = {
      star: [liked ? 'starred' : 'star', liked], shuffle: ['shuffle', !!player.unshuffled],
      repeat: [settings.repeat === 2 ? 'repeatOne' : 'repeat', settings.repeat > 0], play: [player.wanted ? 'pause' : 'play', false]
    };
    this.all.forEach(k => {
      const l = look[k[0]];
      if (!l) return;
      if (k[1]._icon !== l[0]) { k[1]._icon = l[0]; k[1].innerHTML = icon(l[0]); }
      k[1].classList.toggle('on', l[1]);
    });
    document.body.classList.toggle('stalled', player.loading && player.wanted);
  },
  star() { return this.make('star', () => { if (player.song) library.toggle('songs', Object.assign({}, player.song)); }); },
  transport() {
    return [
      this.make('shuffle', () => control.toggleShuffle()), this.make('previous', () => control.previous()),
      this.make('play', () => control.toggle()), this.make('next', () => control.next()),
      this.make('repeat', () => control.cycleRepeat())
    ];
  }
};

const pill = {
  rows: new Rows(null), bar: new Glide([$('lcdFill')]),
  init() {
    const left = keys.transport();
    const right = [keys.star(), keys.make('lyrics', () => nowPlaying.show('lyrics')), keys.make('queue', () => nowPlaying.show('queue'))];
    left.forEach(n => $('pillKeys').appendChild(n));
    right.forEach(n => $('pillMore').appendChild(n));
    item($('lcd'), () => nowPlaying.show(), () => songMenu(player.song));
    this.rows.add($('pill'), left.concat($('lcd'), right)).i = 2;
  },
  tick() {
    this.bar.to(position(), player.duration, player.wanted && !player.loading);
  }
};

/**
 * The cover as a soft field of its own colours. Shrunk to a few pixels and doubled
 * back up step by step it comes out smooth, with no blur for the TV to work at.
 */
function paintBackdrop(img) {
  const out = $('backdrop');
  let from = img;
  let w = 8;
  let h = 5;
  let light = 0;
  while (w <= 512) {
    const c = w === 512 ? out : document.createElement('canvas');
    if (c !== out) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.drawImage(from, 0, 0, c.width, c.height);
    if (w === 8) {
      const d = g.getImageData(0, 0, w, h).data;
      for (let i = 0; i < d.length; i += 4) light += (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / (d.length / 4);
    }
    from = c;
    w *= 2;
    h = Math.round(w * 9 / 16);
  }
  // Pale covers are toned down until white words read well on them.
  const g = out.getContext('2d');
  const dark = Math.max(0.22, 1 - 92 / Math.max(1, light));
  const shade = g.createLinearGradient(0, 0, 0, out.height);
  shade.addColorStop(0, 'rgba(0,0,0,' + (dark - 0.08) + ')');
  shade.addColorStop(1, 'rgba(0,0,0,' + Math.min(0.9, dark + 0.22) + ')');
  g.fillStyle = shade;
  g.fillRect(0, 0, out.width, out.height);
}

const nowPlaying = {
  open: false, panel: '', zone: 'controls',
  rows: new Rows(null), queueRows: null,
  scrub: null, scrubTimer: 0, lines: [], lyricsFor: '', lyricsState: '', shown: '',
  bar: new Glide([$('fill'), $('knobRail')]),

  init() {
    pill.init();
    const put = (box, nodes) => { nodes.forEach(n => $(box).appendChild(n)); this.rows.add($(box), nodes, null, true); };
    put('headKeys', [keys.star(), keys.make('more', () => { if (player.song) songMenu(player.song); })]);
    this.rows.add($('scrubber'), [item($('scrubber'), () => { if (this.scrub !== null) this.commit(); else control.toggle(); })], null, true);
    put('transport', keys.transport());
    this.lyr = round('lyrics', () => this.showPanel(this.panel === 'lyrics' ? '' : 'lyrics'), 'corner');
    this.up = round('queue', () => this.showPanel(this.panel === 'queue' ? '' : 'queue'), 'corner end');
    put('panels', [this.lyr, this.up]);
    onPlayer(what => this.update(what));
    setInterval(() => { if (this.open) this.tick(); else if (player.song) pill.tick(); }, 200);
  },

  /** Opens on the play button, or straight onto [panel]. */
  show(panel) {
    if (!player.song) return toast('Nothing playing yet. Pick a song first');
    this.open = true;
    $('player').classList.add('on');
    this.scrub = null;
    this.toControls();
    this.showPanel(panel || (settings.lyrics ? 'lyrics' : ''), !panel);
    motion.update();
    keepAwake(player.wanted && settings.awake);
    $('player').classList.toggle('taught', store.get('pickedLine', false));
  },

  hide() {
    this.open = false;
    $('player').classList.remove('on');
    keepAwake(false);
    motion.update();
    shell.focus();
  },

  toControls() {
    this.zone = 'controls';
    lyricSheet.unpick();
    this.rows.r = 2;
    this.rows.list[2].i = 2;
    this.rows.focus();
  },

  showPanel(name, quiet) {
    this.panel = name;
    // Lyrics on or off is remembered; Up Next is a look at something.
    if (!quiet && name !== 'queue') { settings.lyrics = name === 'lyrics'; saveSettings(); }
    this.drawQueue();
    this.paint();
    if (name === 'queue' && this.queueRows) { this.zone = 'queue'; this.queueRows.focus(); }
    else if (this.zone !== 'controls') this.toControls();
  },

  paint() {
    keys.paint();
    const c = $('player').classList;
    c.toggle('sided', !!this.panel);
    c.toggle('lyrical', this.panel === 'lyrics');
    c.toggle('queueing', this.panel === 'queue');
    c.toggle('paused', !player.wanted);
    c.toggle('worded', !!this.lines.length);
    this.lyr.classList.toggle('on', this.panel === 'lyrics');
    this.up.classList.toggle('on', this.panel === 'queue');
    $('quality').textContent = player.loading && player.wanted ? 'Loading…'
      : player.kbps ? (WAYS[way].format === 'm4a' ? 'AAC' : 'Opus') + ' · ' + player.kbps + ' kbps' : '';
    $('wordless').textContent = this.lines.length ? '' : {
      loading: 'Looking for lyrics…', none: 'No synced lyrics for this song', failed: 'Lyrics didn’t load. Trying again…', gone: 'Lyrics didn’t load'
    }[this.lyricsState] || '';
    lyricSheet.stale();
    if (this.open) this.tick();
  },

  update(what) {
    const song = player.song;
    if (!song) return;
    if (what === 'song') {
      if (this.shown !== song.id) {
        this.shown = song.id;
        this.scrub = null;
        document.body.classList.add('has-song');
        [$('names'), $('lcdText')].forEach((box, i) => {
          box.querySelector('.title').textContent = song.title;
          box.querySelector('.by').textContent = [song.artist, song.album].filter(Boolean).join(i ? ' — ' : ' · ');
        });
        $('coverImg').src = sized(song.thumb, 560);
        $('lcdImg').src = sized(song.thumb, 120);
        this.colours(song);
        lyricSheet.fill([]);
        this.lines = lyricSheet.lines;
        if (this.zone === 'lyrics') this.toControls();
        this.lyricsFor = '';
        this.lyricsState = 'loading';
      }
      this.loadLyrics(song, 0);
    }
    if (what === 'song' || what === 'queue') this.drawQueue();
    if (this.open) keepAwake(player.wanted && settings.awake);
    motion.update();
    this.paint();
  },

  colours(song) {
    if (!song.thumb) return;
    readable(song.thumb, img => {
      if (this.shown !== song.id) return;
      paintBackdrop(img);
      glassTint(dominant(img));
    });
  },

  loadLyrics(song, attempt) {
    if (this.lyricsFor === song.id || !song.dur) return; // the length arrives with the stream
    this.lyricsFor = song.id;
    api('/lyrics', { v: song.id, title: song.title, artist: song.artist, dur: song.dur }).then(r => {
      if (this.shown !== song.id) return;
      lyricSheet.fill(r.lines);
      this.lines = lyricSheet.lines;
      this.lyricsState = r.lines.length ? 'here' : 'none';
      this.paint();
    }).catch(() => {
      if (this.shown !== song.id) return;
      this.lyricsState = attempt < 2 ? 'failed' : 'gone';
      this.paint();
      if (attempt < 2) wait(4000).then(() => { if (this.shown === song.id) { this.lyricsFor = ''; this.loadLyrics(song, attempt + 1); } });
    });
  },

  /** What comes after this song. Only drawn while it can be seen. */
  drawQueue() {
    const box = $('queue');
    box.innerHTML = '';
    const before = this.queueRows;
    this.queueRows = null;
    if (!this.open || this.panel !== 'queue') return;
    const first = player.index + 1;
    const rows = new Rows(box, 900, 260);
    player.queue.slice(first).forEach((s, n) => {
      const at = first + n;
      const node = songRow(s, () => control.jump(at), () => songMenu(s, at));
      box.appendChild(node);
      rows.add(node, [node]);
    });
    if (!rows.list.length) {
      el('div', 'note', box, settings.autoplay ? 'Finding similar songs…' : 'Nothing queued. Turn on Autoplay in Settings to keep the music going.');
      if (this.zone === 'queue') this.toControls();
      return;
    }
    this.queueRows = rows;
    if (this.zone === 'queue') { rows.r = before ? Math.min(before.r, rows.list.length - 1) : 0; if (!dialog.open) rows.focus(); }
    rows.hydrate();
  },

  tick() {
    const at = this.scrub === null ? position() : this.scrub;
    const whole = player.duration;
    this.bar.to(at, whole, this.scrub === null && player.wanted && !player.loading);
    $('now').textContent = clock(at);
    $('left').textContent = whole ? '-' + clock(whole - at) : '';
    if (this.panel === 'lyrics') lyricSheet.follow(at, player.wanted && !player.loading && this.scrub === null);
  },

  nudge(by) {
    if (!player.duration) return;
    const at = this.scrub === null ? position() : this.scrub;
    this.scrub = Math.max(0, Math.min(at + by, player.duration - 1));
    this.tick();
    // The drop stretches the way it is pushed, and settles.
    const knob = $('knob');
    knob.className = '';
    void knob.offsetWidth;
    knob.className = by > 0 ? 'ahead' : 'back';
    clearTimeout(this.scrubTimer);
    this.scrubTimer = setTimeout(() => this.commit(), 650);
  },

  commit() {
    clearTimeout(this.scrubTimer);
    if (this.scrub === null) return;
    control.seek(this.scrub);
    this.scrub = null;
  },

  key(k) {
    if (this.zone === 'queue') {
      if (k === 'back' || k === 'left') { this.toControls(); if (k === 'back') this.showPanel(settings.lyrics ? 'lyrics' : '', true); }
      else this.queueRows.move(k);
      return;
    }
    if (this.zone === 'lyrics') {
      if (k === 'back' || k === 'left') this.toControls(); else lyricSheet.key(k);
      return;
    }
    if (k === 'back') return this.hide();
    if (this.rows.r === 1 && (k === 'left' || k === 'right')) return this.nudge(k === 'left' ? -10 : 10);
    if (this.rows.move(k) || k !== 'right') return;
    if (this.queueRows) { this.zone = 'queue'; this.queueRows.focus(); }
    else if (this.panel === 'lyrics' && lyricSheet.pick()) this.zone = 'lyrics';
  }
};
