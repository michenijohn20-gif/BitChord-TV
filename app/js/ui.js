/*
 * Focus, scrolling and the pieces pages are made of.
 *
 * A page is a stack of rows and a row is a line of items; the D-pad moves
 * through that structure rather than through pixels, so focus can't get lost
 * while things are animating.
 */
'use strict';

const $ = id => document.getElementById(id);

function el(tag, cls, parent, words) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (words !== undefined) e.textContent = words;
  if (parent) parent.appendChild(e);
  return e;
}

function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + s % 60).slice(-2);
}

/** Google's image hosts size on request; asking for what is shown saves the TV's memory. */
function sized(url, px) {
  return (url || '').replace(/(ytimg\.com\/vi\/[^/]+\/)hqdefault\.jpg.*$/, '$1mqdefault.jpg') // the one still without black bars
    .replace(/=w\d+-h\d+[^?]*$/, '=w' + px + '-h' + px + '-l90-rj').replace(/=s\d+[^?]*$/, '=s' + px);
}

let toastTimer = 0;
function toast(words) {
  $('toast').textContent = words;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4500);
}

// ---- focus ----

let focused = null;
function setFocus(node) {
  if (focused === node) return;
  if (focused) focused.classList.remove('focus');
  focused = node || null;
  if (focused) focused.classList.add('focus');
  motion.rest(focused && focused._thing);
}

/** Marks [node] as an item: select runs [act], holding select (or Info) runs [menu]. */
function item(node, act, menu) { node._act = act; node._menu = menu; return node; }

class Rows {
  /** [scroll] slides vertically, inside a window [height] tall, to keep the focused row [lead] from its top. */
  constructor(scroll, height, lead) {
    this.scroll = scroll; this.height = height || 1080; this.lead = lead === undefined ? 260 : lead;
    this.list = []; this.r = 0; this.y = 0; this.onNearEnd = null;
    this.across = 1460; // how much of a sideways track shows
  }

  /**
   * [box] is what the page scrolls to; [track] slides sideways, when given.
   * Rows sharing a track are one block, and moving between them keeps the
   * column. [byPlace] picks the item under the last one, as in a keyboard;
   * otherwise a row remembers where it was left.
   */
  add(box, items, track, byPlace) {
    const row = { box: box, items: items, track: track || null, byPlace: !!byPlace, i: 0, x: 0 };
    this.list.push(row);
    return row;
  }

  clearFrom(n) {
    this.list.length = n;
    if (this.r >= n) this.r = Math.max(0, n - 1);
  }

  get row() { return this.list[this.r]; }
  get node() { return this.row && this.row.items[this.row.i]; }

  focus() {
    const row = this.row;
    if (!row) { setFocus(null); return false; }
    row.i = Math.min(row.i, row.items.length - 1);
    const node = row.items[row.i];
    setFocus(node);
    if (row.track) {
      const over = row.track.scrollWidth - this.across;
      // What came before the focused one stays in sight.
      row.x = Math.max(0, Math.min(node.offsetLeft - row.items[0].offsetLeft - this.across * .37, Math.max(0, over)));
      row.track.style.transform = 'translate3d(' + -row.x + 'px,0,0)';
    }
    if (this.scroll) {
      const end = this.scroll.offsetHeight - this.height;
      this.y = this.r === 0 ? 0 : Math.max(0, Math.min(row.box.offsetTop - this.lead, end));
      this.scroll.style.transform = 'translate3d(0,' + -this.y + 'px,0)';
    }
    this.hydrate();
    if (this.onNearEnd && this.r >= this.list.length - 6) this.onNearEnd();
    return true;
  }
  /** Loads covers only around the focus: a long page would swamp the TV otherwise. */
  hydrate() {
    for (let r = Math.max(0, this.r - 6); r < Math.min(this.list.length, this.r + 12); r++) {
      const row = this.list[r];
      for (let i = Math.max(0, row.i - 4); i < Math.min(row.items.length, row.i + 10); i++) {
        const img = row.items[i]._img;
        if (img && !img.src) img.src = img._url;
      }
    }
  }

  /** Returns false when there is nowhere to go, so the page above can take over. */
  move(dir) {
    const row = this.row;
    if (!row) return false;
    if (dir === 'left' || dir === 'right') {
      const i = row.i + (dir === 'left' ? -1 : 1);
      if (i < 0 || i >= row.items.length) return false;
      row.i = i;
      return this.focus();
    }
    const r = this.r + (dir === 'up' ? -1 : 1);
    if (r < 0 || r >= this.list.length) return false;
    const next = this.list[r];
    if (next.track && next.track === row.track) next.i = row.i;
    else if (next.byPlace) {
      const here = node => node.offsetLeft + node.offsetWidth / 2;
      const from = row.byPlace ? here(row.items[row.i]) : 0;
      let best = Infinity;
      next.items.forEach((n, i) => { const d = Math.abs(here(n) - from); if (d < best) { best = d; next.i = i; } });
    }
    this.r = r;
    return this.focus();
  }
}

// ---- pieces ----

function cover(parent, url, px, now) {
  const box = el('div', 'art', parent);
  if (!url) return null;
  const img = document.createElement('img');
  img.onload = () => img.classList.add('in');
  img._url = sized(url, px);
  if (now) img.src = img._url;
  box.appendChild(img);
  return img;
}

function markPlaying(node, thing) {
  node.classList.toggle('playing', thing.t === 'song' && !!player.song && thing.id === player.song.id);
}

const isStill = thing => /ytimg\.com/.test(thing.thumb || '');

/** A cover with its name under it. [wide] is for video stills. */
function card(thing, act, menu, wide) {
  const node = el('div', 'card' + (thing.t === 'artist' ? ' artist' : '') + (wide ? ' wide' : ''));
  node._img = cover(node, thing.thumb, wide ? 340 : 240);
  el('div', 't', node, thing.title);
  el('div', 's', node, thing.subtitle || thing.artist || '');
  node._thing = thing;
  markPlaying(node, thing);
  return item(node, act, menu);
}

/**
 * A line. [style] is 'numbered' (an album's: number, title, time), 'table' (a
 * playlist's: title, artist and album in columns) or nothing.
 */
function songRow(thing, act, menu, style, n) {
  const node = el('div', 'song' + (thing.t === 'artist' ? ' artist' : '') + (style ? ' ' + style : ''));
  if (style === 'numbered') el('div', 'n', node, String(n)); else node._img = cover(node, thing.thumb, 120);
  const m = el('div', 'm', node);
  el('div', 't', m, thing.title);
  if (style === 'table') {
    el('div', 'c', node, thing.artist || '');
    el('div', 'c', node, thing.album || '');
  } else if (style !== 'numbered') {
    const kind = { album: 'Album', artist: 'Artist', playlist: 'Playlist' }[thing.t];
    el('div', 's', m, [kind, thing.subtitle || thing.artist].filter(Boolean).join(' · '));
  }
  if (style) el('div', 'd', node, thing.dur ? clock(thing.dur) : '');
  node._thing = thing;
  markPlaying(node, thing);
  return item(node, act, menu);
}
function button(words, act, glyph) {
  const node = item(el('div', 'btn'), act);
  if (glyph) node.innerHTML = icon(glyph);
  el('span', '', node, words);
  return node;
}

/** A round icon button. */
function round(name, act, cls) {
  const node = item(el('div', 'round ' + (cls || '')), act);
  node.innerHTML = icon(name);
  return node;
}

// ---- dialog ----

const dialog = {
  rows: null, back: null,
  get open() { return !!this.rows; },
  /** [options] are [label, action] pairs. */
  show(title, body, options) {
    const sheet = $('sheet');
    if (!this.open) this.back = focused;
    sheet.innerHTML = '';
    el('h2', '', sheet, title);
    if (body) el('p', '', sheet, body);
    this.rows = new Rows(null);
    options.forEach(o => {
      const node = item(el('div', 'opt', sheet, o[0]), () => { this.close(); if (o[1]) o[1](); });
      this.rows.add(node, [node]);
    });
    $('dialog').classList.add('on');
    this.rows.focus();
  },
  close() {
    $('dialog').classList.remove('on');
    this.rows = null;
    setFocus(this.back && document.contains(this.back) ? this.back : null);
  }
};

// ---- colour ----

/**
 * Hands [draw] the cover, readable by a canvas. Covers from Google's own hosts
 * may be read as they are; video stills have to come through the engine.
 */
function readable(url, draw) {
  const src = sized(url, 120);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => { try { draw(img); } catch (e) { /* keep the last colours */ } };
  img.src = /ytimg\.com/.test(src) ? ENGINE + '/image?u=' + encodeURIComponent(src) : src;
}

/** The cover's dominant colour, favouring vivid pixels over grey ones. */
function dominant(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 12;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, 12, 12);
  const d = g.getImageData(0, 0, 12, 12).data;
  const sum = [0, 0, 0];
  let total = 0;
  for (let i = 0; i < d.length; i += 4) {
    const w = 8 + Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    total += w;
    for (let k = 0; k < 3; k++) sum[k] += d[i + k] * w;
  }
  return sum.map(v => Math.round(v / total));
}

/**
 * Colours the glass from a cover. Bright covers are held down, so that white
 * words stay readable on it.
 */
function glassTint(rgb) {
  const top = Math.max(rgb[0], rgb[1], rgb[2], 1);
  const low = Math.min(rgb[0], rgb[1], rgb[2]);
  // A little more vivid than the average of a cover, which tends to mud.
  const vivid = rgb.map(v => Math.max(0, v - low * 0.35));
  const k = Math.min(150, top) / Math.max(1, top - low * 0.35);
  $('app').style.setProperty('--tint', vivid.map(v => Math.round(v * k)).join(','));
}
