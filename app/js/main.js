/* The shell: the sidebar, pushed pages, the player pill, and where each key press goes. */
'use strict';

const TABS = [
  { name: 'Now Playing', icon: 'play' },
  { name: 'Search', icon: 'search', make: searchView },
  { name: 'Home', icon: 'home', make: homeView },
  { name: 'New', icon: 'new', make: newView },
  { heading: 'Library', name: 'Recently Played', icon: 'recent', make: () => libraryView('Recently Played', () => library.history, 'Songs you play show up here.') },
  { name: 'Artists', icon: 'artists', make: savedView('Artists', 'artist') },
  { name: 'Albums', icon: 'albums', make: savedView('Albums', 'album') },
  { name: 'Songs', icon: 'songs', make: () => libraryView('Songs', () => library.songs, 'Songs you favourite show up here.' + HOW) },
  { name: 'Playlists', icon: 'playlists', make: savedView('Playlists', 'playlist') },
  { name: 'Settings', icon: 'settings', make: settingsView, last: true }
];
const HOME = 2;

const shell = {
  zone: 'bar', from: 'page', tab: HOME, tabs: new Rows(null), stack: [], timer: 0,

  /** The page on top: the last one pushed, or the tab's own. */
  get view() { return this.stack.length ? this.stack[this.stack.length - 1] : TABS[this.tab].view; },

  init() {
    TABS.forEach((t, i) => {
      if (t.heading) el('div', 'heading', $('nav'), t.heading);
      const node = item(el('div', 'tab' + (t.last ? ' last' : '') + (t.make ? '' : ' now'), $('nav')), () => {
        if (!t.make) return nowPlaying.show();
        clearTimeout(this.timer);
        if (i !== this.tab || this.stack.length) this.select(i);
        this.enter();
      });
      node.innerHTML = icon(t.icon);
      el('span', '', node, t.name);
      this.tabs.add(node, [node]);
    });
    this.select(HOME);
    this.tabs.r = HOME;
    this.focus();
  },

  select(i) {
    clearTimeout(this.timer);
    while (this.stack.length) this.close(this.stack.pop());
    this.tab = i;
    const t = TABS[i];
    if (!t.view) t.view = t.make();
    else if (t.view.refresh) t.view.refresh();
    this.display();
  },

  close(view) { view.el.remove(); if (view.closed) view.closed(); },

  display() {
    TABS.forEach((t, i) => {
      this.tabs.list[i].items[0].classList.toggle('on', i === this.tab);
      if (t.view) t.view.el.classList.toggle('on', t.view === this.view);
    });
    this.stack.forEach(v => v.el.classList.toggle('on', v === this.view));
  },

  focus() {
    if (this.zone === 'page' && !this.view.rows.focus()) setFocus(null);
    if (this.zone === 'bar') this.tabs.focus();
    if (this.zone === 'pill') pill.rows.focus();
  },

  enter() {
    if (!this.view.rows.list.length) return;
    this.zone = 'page';
    this.focus();
  },

  toBar() {
    this.zone = 'bar';
    this.tabs.r = this.tab;
    this.focus();
  },

  /** The pill is below everything: down from the end of a page or of the sidebar. */
  toPill() {
    if (!player.song) return;
    this.from = this.zone;
    this.zone = 'pill';
    this.focus();
  },

  push(thing) {
    const view = thing instanceof View ? thing : detailView(thing);
    this.stack.push(view);
    this.zone = 'page';
    this.display();
    this.focus();
  },

  pop() {
    this.close(this.stack.pop());
    this.display();
    if (this.view.refresh) this.view.refresh();
    this.zone = 'page';
    this.focus();
  },

  key(k) {
    if (this.zone === 'pill') {
      if (k === 'up' || k === 'back') { this.zone = this.from; this.focus(); }
      else if (!pill.rows.move(k) && k === 'left') this.toBar();
      return;
    }
    if (this.zone === 'bar') {
      if (k === 'right') { if (this.tabs.r !== this.tab && TABS[this.tabs.r].make) this.select(this.tabs.r); return this.enter(); }
      if (k === 'back') {
        if (this.tab !== HOME || this.stack.length) { this.select(HOME); return this.toBar(); }
        return dialog.show('Exit BitChord?', player.wanted ? 'The music will stop.' : '', [['Stay'], ['Exit', exitApp]]);
      }
      // Now Playing has nothing to show until something has played.
      if (k === 'up' && this.tabs.r === 1 && !player.song) return;
      if (!this.tabs.move(k)) { if (k === 'down') this.toPill(); return; }
      // Pages open as focus rests on them, as on BitChord's Android TV app.
      clearTimeout(this.timer);
      const i = this.tabs.r;
      if (TABS[i].make) this.timer = setTimeout(() => { if (this.zone === 'bar' && !nowPlaying.open && (i !== this.tab || this.stack.length)) this.select(i); }, 350);
      return;
    }
    if (this.view.key && this.view.key(k)) return;
    if (k === 'back') return this.stack.length ? this.pop() : this.toBar();
    if (this.view.rows.move(k)) return;
    if (k === 'left') this.toBar();
    if (k === 'down' && this.view.rows.list.length) this.toPill();
  }
};
// ---- keys ----

const HOLD = 600;
let heldAt = 0;
let lastDown = 0;
let holdDone = false;

function press(hold) {
  const node = focused;
  if (!node) return;
  const act = hold ? node._menu : node._act;
  if (act) act();
}

// Select acts on release, so that holding it can mean something else.
document.addEventListener('keydown', e => {
  const k = KEYS[e.keyCode];
  if (!k) {
    if (e.key && e.key.length === 1 && !nowPlaying.open && !dialog.open && shell.view.typed) shell.view.typed(e.key.toLowerCase());
    return;
  }
  e.preventDefault();
  if (k === 'enter') {
    // A gap this long is a new press whose predecessor's release never arrived.
    if (Date.now() - lastDown > 1500) heldAt = 0;
    lastDown = Date.now();
    if (!heldAt) { heldAt = Date.now(); holdDone = false; }
    else if (!holdDone && Date.now() - heldAt >= HOLD && focused && focused._menu) { holdDone = true; press(true); }
    return;
  }
  switch (k) {
    case 'playpause': return control.toggle();
    case 'play': return control.play();
    case 'pause': case 'stop': return control.pause();
    case 'next': return control.next();
    case 'previous': return control.previous();
    case 'forward': case 'rewind':
      if (nowPlaying.open) return nowPlaying.nudge(k === 'forward' ? 10 : -10);
      return control.seek(position() + (k === 'forward' ? 10 : -10));
    case 'menu':
      if (dialog.open) return;
      if (nowPlaying.open) return player.song && songMenu(player.song);
      return press(true);
  }
  pace.sample();
  if (dialog.open) return k === 'back' ? dialog.close() : dialog.rows.move(k);
  if (nowPlaying.open) return nowPlaying.key(k);
  shell.key(k);
});

document.addEventListener('keyup', e => {
  if (KEYS[e.keyCode] !== 'enter' || !heldAt) return;
  const wasHeld = holdDone;
  heldAt = 0;
  if (!wasHeld) press(false);
});

// ---- the TV switching away and back ----

let resume = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    resume = player.wanted;
    if (resume) control.pause();
  } else {
    ensureEngine().then(() => { if (resume) control.play(); resume = false; }).catch(e => toast(e.message));
  }
});

// ---- start ----

onPlayer(what => {
  if (what !== 'song' || !player.song) return;
  Array.prototype.forEach.call(document.querySelectorAll('.card, .song'), n => { if (n._thing) markPlaying(n, n._thing); });
});

$('app').style.transform = 'scale(' + window.innerWidth / 1920 + ')';
registerKeys();
applyTheme();
nowPlaying.init();
shell.init();
