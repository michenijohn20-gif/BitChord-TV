/* The pages: Search, Home, New, the library's lists, Settings, and pushed album/artist/playlist pages. */
'use strict';

class View {
  constructor() {
    this.el = el('div', 'view', $('views'));
    this.scroll = el('div', 'scroll', this.el);
    this.rows = new Rows(this.scroll);
  }

  busy() { this.reset(); el('div', 'spin', this.scroll); }

  reset() {
    this.scroll.innerHTML = '';
    this.rows.clearFrom(0);
    this.rows.r = 0;
    this.rows.onNearEnd = null;
  }

  /** Says what went wrong, with a way to try again. */
  problem(e, retry) {
    this.reset();
    this.title('That didn’t load');
    el('div', 'note', this.scroll, e.message).style.marginBottom = '36px';
    const again = button('Try Again', retry);
    const line = el('div', 'track actions', this.scroll);
    line.appendChild(again);
    this.rows.add(line, [again]);
    this.settle();
  }

  /** Focus lands here only if this page is what the remote is pointing at. */
  settle() {
    if (shell.zone === 'page' && shell.view === this && !nowPlaying.open && !dialog.open) shell.focus();
    else this.rows.hydrate();
  }

  title(words) { el('div', 'pageTitle', this.scroll, words); }

  /** Covers three high, as YouTube Music's Speed dial. A song starts its radio. */
  dial(title, items, section) {
    const box = el('div', 'shelf dial', this.scroll);
    el('div', 'shelfTitle', box, title);
    const track = el('div', 'track', box);
    const lines = [[], [], []];
    let column = null;
    items.forEach((i, n) => {
      if (n % 3 === 0) column = el('div', 'column', track);
      const node = card(i, () => activate(i), menuFor(i, section));
      column.appendChild(node);
      lines[n % 3].push(node);
    });
    lines.forEach(nodes => { if (nodes.length) this.rows.add(box, nodes, track); });
  }

  /** A titled line of cards. Songs play as a list from the one picked. [section] lets their menus hide it. */
  shelf(s, section) {
    const box = el('div', 'shelf', this.scroll);
    if (s.title) el('div', 'shelfTitle', box, s.title);
    if (s.items[0].t === 'mood') return this.moods(box, s.items);
    const track = el('div', 'track', box);
    const songs = s.items.filter(i => i.t === 'song');
    if (songs.length === s.items.length && songs.length >= 6 && !songs.every(isStill)) return this.songShelf(box, track, songs, section);
    const wide = s.items.every(isStill);
    const cards = s.items.map(i => card(i, () => activate(i, songs), menuFor(i, section), wide));
    if (s.more) {
      const all = card({ t: 'more', title: 'See All', thumb: '' }, () => shell.push(s.more), null, wide);
      all.querySelector('.art').innerHTML = icon('forward');
      all.classList.add('all');
      cards.push(all);
    }
    cards.forEach(c => track.appendChild(c));
    this.rows.add(box, cards, track);
  }

  /** Songs four to a column, the PC app's track shelf. */
  songShelf(box, track, songs, section) {
    track.classList.add('columns');
    const lines = [[], [], [], []];
    let column = null;
    songs.forEach((s, n) => {
      if (n % 4 === 0) column = el('div', 'column', track);
      const node = songRow(s, () => activate(s, songs), menuFor(s, section));
      column.appendChild(node);
      lines[n % 4].push(node);
    });
    lines.forEach(nodes => { if (nodes.length) this.rows.add(box, nodes, track); });
  }

  moods(box, items) {
    for (let i = 0; i < items.length; i += 4) {
      const line = el('div', 'track', box);
      const cells = items.slice(i, i + 4).map(m => {
        const node = item(el('div', 'mood', line, m.title), () => shell.push(m));
        node.style.background = 'linear-gradient(160deg,' + m.color + ', rgba(0,0,0,.55)), ' + m.color;
        return node;
      });
      this.rows.add(line, cells, null, true);
    }
  }

  /** Covers wrapped over as many lines as they need. */
  grid(items) {
    const songs = items.filter(i => i.t === 'song');
    const wide = items.every(isStill);
    const across = wide ? 4 : 5;
    for (let i = 0; i < items.length; i += across) {
      const line = el('div', 'track shelf', this.scroll);
      const cells = items.slice(i, i + across).map(x => card(x, () => activate(x, songs), menuFor(x), wide));
      cells.forEach(c => line.appendChild(c));
      this.rows.add(line, cells, null, true);
    }
  }

  /** Full-width lines, one item each. A song plays within [songs], or starts a radio without them. */
  lines(items, songs, style) {
    items.forEach((thing, n) => {
      const node = songRow(thing, () => activate(thing, songs), menuFor(thing), style, n + 1);
      this.scroll.appendChild(node);
      this.rows.add(node, [node]);
    });
  }
}
/** Selecting anything: a song plays, everything else opens. */
function activate(thing, songs) {
  if (thing.t !== 'song') return shell.push(thing);
  if (songs && songs.length > 1) control.playList(songs, songs.indexOf(thing));
  else control.playList([thing], 0);
  nowPlaying.show();
}

function menuFor(thing, section) {
  if (thing.t === 'song') return () => songMenu(thing, undefined, section);
  if (thing.t === 'mood') return null;
  return () => {
    const kept = library.has('saved', thing.id);
    dialog.show(thing.title, '', [
      ['Open', () => shell.push(thing)],
      [kept ? 'Remove from Library' : 'Add to Library', () => { library.toggle('saved', thing); toast(kept ? 'Removed from Library' : 'Added to Library'); }]
    ].concat(hideOption(section)));
  };
}

/**
 * What can be done with a song. [queued] is its place in Up Next, when the menu
 * is opened there. The song already playing isn't offered as the next one.
 */
function songMenu(song, queued, section) {
  const liked = library.has('songs', song.id);
  const current = queued === undefined && !!player.song && player.song.id === song.id;
  const away = thing => () => { if (nowPlaying.open) nowPlaying.hide(); shell.push(thing); };
  const options = [];
  if (!current) {
    options.push(['Play Now', () => { if (queued === undefined) control.playList([song], 0); else control.jump(queued); if (!nowPlaying.open) nowPlaying.show(); }]);
    options.push(['Play Next', () => {
      // Moved, not doubled, when it was already waiting.
      if (queued !== undefined) control.remove(queued);
      const idle = !player.song;
      control.playNext(song);
      toast(idle ? 'Playing “' + song.title + '”' : '“' + song.title + '” plays after this song');
    }]);
    if (queued !== undefined) options.push(['Remove from Up Next', () => control.remove(queued)]);
    else options.push(['Add to Queue', () => { control.enqueue(song); toast('Added to the end of Up Next'); }]);
  }
  options.push([liked ? 'Remove Favourite' : 'Favourite', () => library.toggle('songs', Object.assign({}, song))]);
  options.push(['Start Radio', () => {
    control.playList([song], 0);
    if (!settings.autoplay) toast('Turn on Autoplay in Settings to keep the radio going');
    if (!nowPlaying.open) nowPlaying.show();
  }]);
  if (song.artistId) options.push(['Go to Artist', away({ t: 'artist', id: song.artistId, title: song.artist })]);
  if (song.albumId) options.push(['Go to Album', away({ t: 'album', id: song.albumId, title: song.album })]);
  dialog.show(song.title, song.artist, options.concat(hideOption(section)));
}

// ---- Home, New ----

/*
 * Sections of Home and New can be hidden, by the name YouTube gives them: from
 * the menu of anything in one, or in Settings > Sections.
 */
const PAGES = { FEmusic_home: 'Home', FEmusic_explore: 'New' };
const sections = {
  seen: store.get('sections', {}),
  hidden(page, title) { return settings.hidden.indexOf(page + '|' + title) >= 0; },
  toggle(page, title) {
    const key = page + '|' + title;
    settings.hidden = this.hidden(page, title) ? settings.hidden.filter(k => k !== key) : settings.hidden.concat(key);
    saveSettings();
  },
  /** Names on [page] the last time it was opened, and any still hidden. */
  names(page) {
    const list = (this.seen[page] || []).slice();
    settings.hidden.forEach(k => { const t = k.slice(page.length + 1); if (k.indexOf(page + '|') === 0 && list.indexOf(t) < 0) list.push(t); });
    return list;
  },
  note(page, titles, fresh) {
    const list = fresh ? [] : this.seen[page] || [];
    titles.forEach(t => { if (t && list.indexOf(t) < 0) list.push(t); });
    this.seen[page] = list;
    store.set('sections', this.seen);
  }
};

function hideOption(section) {
  if (!section || !section.title) return [];
  return [['Hide “' + section.title + '”', () => {
    sections.toggle(section.page, section.title);
    toast('Hidden. Bring it back in Settings > Sections');
    shell.view.load();
  }]];
}

const isDial = title => /^(speed dial|listen again)$/i.test(title);

function catalogueView(id, title, before) {
  const view = new View();
  let drawn = '';
  const look = () => JSON.stringify([settings.hidden, settings.dial, google.on && google.session.key]);
  view.refresh = () => { if (drawn && drawn !== look()) view.load(); };
  view.load = () => {
    const mine = drawn = look();
    view.busy();
    ensureEngine().then(() => api('/browse', { id: id })).then(page => {
      if (mine !== drawn) return; // changed again while this was loading
      view.reset();
      sections.note(id, [], true);
      view.title(title);
      const put = (title, draw) => {
        sections.note(id, [title]);
        if (!sections.hidden(id, title)) draw({ page: id, title: title });
      };
      if (before) before(view, put, page);
      let cont = page.cont;
      let fetching = false;
      const seen = {};
      const add = list => list.forEach(s => {
        // Two shelves can share a name; only the same shelf twice is a repeat.
        const id = s.title + s.items[0].id;
        if (seen[id]) return;
        seen[id] = 1;
        put(s.title, section => view.shelf(s, section));
      });
      add(page.shelves);
      const more = () => {
        if (!cont || fetching) return;
        fetching = true;
        api('/browse', { cont: cont }).then(p => { cont = p.cont; add(p.shelves); fetching = false; view.settle(); if (view.rows.list.length < 6) more(); })
          .catch(() => { fetching = false; cont = ''; });
      };
      if (view.rows.list.length < 6) more();
      view.rows.onNearEnd = more;
      view.settle();
    }).catch(e => view.problem(e, () => view.load()));
  };
  view.load();
  return view;
}

const homeView = () => catalogueView('FEmusic_home', 'Home', (view, put, page) => {
  if (settings.dial) {
    // YouTube's own picks when it sends them, or else what is played on this TV.
    const theirs = page.shelves.filter(s => isDial(s.title))[0];
    if (theirs) page.shelves.splice(page.shelves.indexOf(theirs), 1);
    const items = theirs ? theirs.items : library.dial();
    if (items.length >= 3) put('Speed Dial', section => view.dial('Speed Dial', items, section));
  }
  if (library.history.length) put('Recently Played', section => view.shelf({ title: 'Recently Played', items: library.history.slice(0, 20) }, section));
});
const newView = () => catalogueView('FEmusic_explore', 'New');

// ---- Library ----

/** One of the library's lists: [items] gives what is in it now, [empty] what to say when nothing is. */
function libraryView(title, items, empty) {
  const view = new View();
  view.refresh = () => {
    const at = view.rows.r;
    const list = items();
    view.reset();
    view.title(title);
    if (!list.length) el('div', 'note', view.scroll, empty);
    else if (list[0].t === 'song') {
      const line = el('div', 'track actions', view.scroll);
      const buttons = [button('Play', () => { control.playList(list, 0); nowPlaying.show(); }, 'play'), button('Shuffle', () => { control.playList(list, 0, true); nowPlaying.show(); }, 'shuffle')];
      buttons.forEach(b => line.appendChild(b));
      view.rows.add(line, buttons);
      view.lines(list, list, 'table');
    } else view.grid(list);
    view.rows.r = Math.min(at, Math.max(0, view.rows.list.length - 1));
    view.settle();
  };
  view.refresh();
  return view;
}

const HOW = ' Hold the select button on anything to see its menu.';
/*
 * The same lists from the listener's YouTube Music library, fetched when a list
 * is opened and shown after what was added on this TV.
 */
const LIBRARY = { playlist: 'FEmusic_liked_playlists', album: 'FEmusic_liked_albums', artist: 'FEmusic_library_corpus_track_artists' };
const synced = {
  lists: {}, key: '', at: {},
  get(t) { return google.on && this.key === google.session.key ? this.lists[t] || [] : []; },
  /** Calls [changed] when there is something new to show. */
  fetch(t, changed) {
    if (!google.on) return;
    const key = google.session.key;
    if (this.key !== key) { this.key = key; this.lists = {}; this.at = {}; }
    if (Date.now() - (this.at[t] || 0) < 60000) return;
    this.at[t] = Date.now();
    const all = [];
    const take = (params, left) => api('/browse', params).then(page => {
      page.shelves.forEach(s => s.items.forEach(i => {
        // A library artist's own page lists saved songs only; the real one is wanted.
        if (i.t === t) all.push(Object.assign({}, i, { id: i.id.replace(/^MPLA(?=UC)/, '') }));
      }));
      if (page.cont && left) return take({ cont: page.cont }, left - 1);
    });
    take({ id: LIBRARY[t] }, 12).then(() => {
      if (!google.on || google.session.key !== key) return;
      const before = JSON.stringify(this.lists[t] || []);
      this.lists[t] = all;
      if (JSON.stringify(all) !== before) changed();
    }).catch(() => { this.at[t] = 0; });
  }
};

const savedView = (title, t) => () => {
  const items = () => {
    const here = library.saved.filter(i => i.t === t);
    return here.concat(synced.get(t).filter(i => !here.some(h => h.id === i.id)));
  };
  const view = libraryView(title, items, title + ' you add to your library show up here.' + HOW);
  const draw = view.refresh;
  view.refresh = () => { draw(); synced.fetch(t, draw); };
  synced.fetch(t, draw);
  return view;
};
// ---- Search ----

const FOUND = 8; // opened results kept for next time

/**
 * A keyboard on the left, what it finds on the right, live. Half a word is
 * enough: the engine guesses the rest, and the field shows its guess.
 */
function searchView() {
  const view = new View();
  view.el.classList.add('searching');
  const found = view.rows;
  found.across = 900;
  const board = view.rows = new Rows(null);
  const pad = el('div', 'pad', view.el);
  const hall = el('div', 'hall', view.el);
  hall.appendChild(view.scroll);

  let query = '';
  let exact = false;  // search the words as typed, guess nothing
  let filter = '';
  let timer = 0;
  let asked = 0;
  let landing = 0;    // the first result's row, below the chips
  let words = [];

  el('div', 'pageTitle', pad, 'Search');
  const field = el('div', 'query', pad);
  field.innerHTML = icon('search');
  const line = el('div', 'typed', field);
  const text = el('span', '', line);
  el('i', 'caret', line);
  const ghost = el('span', 'ghost', line);
  const type = ch => { if (query || ch !== ' ') write(query + ch); };
  const erase = () => write(query.slice(0, -1));
  ['abcdef', 'ghijkl', 'mnopqr', 'stuvwx', 'yz1234', '567890'].forEach(letters => {
    const box = el('div', 'keys', pad);
    board.add(box, letters.split('').map(ch => item(el('div', 'key', box, ch), () => type(ch))), null, true);
  });
  const last = el('div', 'keys', pad);
  const wide = (name, glyph, act) => {
    const node = item(el('div', 'key wide', last, glyph ? '' : name), act);
    if (glyph) node.innerHTML = icon(glyph);
    node._name = name;
    return node;
  };
  board.add(last, [wide('Space', 'space', () => type(' ')), wide('Delete', 'erase', erase), wide('Clear', '', () => write(''))], null, true);

  function write(words, whole) {
    query = words.slice(0, 60);
    exact = !!whole;
    text.textContent = query;
    field.classList.toggle('empty', !query);
    ghost.textContent = query ? '' : 'Songs, artists, albums…';
    line.classList.toggle('long', !!query && text.offsetWidth > line.offsetWidth - 10);
    clearTimeout(timer);
    asked++;
    field.classList.toggle('busy', !!query.trim());
    if (query.trim()) timer = setTimeout(run, whole ? 0 : 300);
    else recent();
  }

  /** The rest of the word the results are for, in grey behind what is typed. */
  function guessed(guess) {
    const typed = query.toLowerCase();
    ghost.textContent = guess.toLowerCase().indexOf(typed) === 0 ? guess.slice(typed.length) : '';
  }

  /** Redraws the right side; whoever is there already stays on the same thing. */
  function draw(fill) {
    const on = view.rows === found && found.node;
    const same = on && (on._thing ? on._thing.id : on.textContent);
    const at = found.r;
    view.scroll.innerHTML = '';
    found.clearFrom(0);
    fill();
    found.r = Math.min(at, Math.max(0, found.list.length - 1));
    if (same) found.list.some((row, r) => row.items.some((n, i) => {
      if ((n._thing ? n._thing.id : n.textContent) !== same) return false;
      found.r = r;
      row.i = i;
      return true;
    }));
    if (view.rows === found && !found.list.length) view.rows = board;
    if (view.rows !== found) { found.r = 0; found.y = 0; view.scroll.style.transform = ''; found.hydrate(); }
    view.settle();
  }

  function open(thing) {
    const list = [thing].concat(store.get('searched', []).filter(i => i.id !== thing.id)).slice(0, FOUND);
    store.set('searched', list);
    activate(thing);
  }

  function chips(names, on, act) {
    const box = el('div', 'track chips', view.scroll);
    const cells = names.map((w, n) => {
      const b = button(w, () => act(n));
      if (n === on) b.classList.add('on');
      box.appendChild(b);
      return b;
    });
    found.add(box, cells, box).i = Math.max(0, on);
  }

  function heading(name) { el('div', 'shelfTitle', view.scroll, name); }

  function songs(items) {
    items.forEach(i => {
      const node = songRow(i, () => open(i), menuFor(i));
      view.scroll.appendChild(node);
      found.add(node, [node]);
    });
  }

  function best(thing) {
    const node = el('div', 'best' + (thing.t === 'artist' ? ' artist' : ''), view.scroll);
    node._img = cover(node, thing.thumb, 240);
    const m = el('div', 'm', node);
    el('div', 't', m, thing.title);
    const kind = { song: 'Song', album: 'Album', artist: 'Artist', playlist: 'Playlist' }[thing.t];
    el('div', 's', m, [kind, thing.t === 'song' ? thing.artist : thing.subtitle].filter(Boolean).join(' · '));
    node._thing = thing;
    markPlaying(node, thing);
    found.add(node, [item(node, () => open(thing), menuFor(thing))]);
  }

  function row(s) {
    const box = el('div', 'shelf', view.scroll);
    el('div', 'shelfTitle', box, s.title);
    const track = el('div', 'track', box);
    const cards = s.items.map(i => card(i, () => open(i), menuFor(i)));
    cards.forEach(c => track.appendChild(c));
    found.add(box, cards, track);
  }

  function results(r) {
    draw(() => {
      const wanted = query.trim();
      const same = w => w.toLowerCase() === (r.guess || wanted).toLowerCase();
      // What is searched for first, then the words as typed, then the other ways to finish them.
      const all = [r.guess || wanted].concat(words.filter(w => !same(w)));
      if (!same(wanted)) all.splice(1, 0, '“' + wanted + '”');
      const list = all.filter((w, n) => all.indexOf(w) === n).slice(0, 7);
      chips(list, 0, n => {
        if (!n) return;
        const own = list[n] === '“' + wanted + '”';
        write(own ? wanted : list[n], true);
      });
      const kinds = ['', 'songs', 'artists', 'albums', 'playlists'];
      chips(['All', 'Songs', 'Artists', 'Albums', 'Playlists'], kinds.indexOf(filter), n => { filter = kinds[n]; field.classList.add('busy'); run(); });
      landing = found.list.length;
      r.shelves.forEach(s => {
        if (s.title === 'Top result') return best(s.items[0]);
        if (s.title === 'Songs') heading(s.title);
        if (s.title === 'Songs' || !s.title) return songs(s.items);
        row(s);
      });
      if (!r.shelves.length) el('div', 'note', view.scroll, 'Nothing found for “' + (r.guess || wanted) + '”.');
    });
  }

  /** What was opened from here before. */
  function recent() {
    words = [];
    draw(() => {
      const list = store.get('searched', []);
      landing = 0;
      if (!list.length) return el('div', 'note', view.scroll, 'Start typing. A few letters are enough.');
      heading('Recent searches');
      songs(list);
      const box = el('div', 'track chips', view.scroll);
      const b = button('Clear recent searches', () => { store.set('searched', []); view.rows = board; recent(); });
      box.appendChild(b);
      found.add(box, [b]);
    });
  }

  function run() {
    const mine = ++asked;
    const wanted = query.trim();
    const current = () => mine === asked;
    // The suggestions are small and quick: they fill the page until the full results are in.
    const quick = api('/suggest', { q: wanted }).then(s => {
      if (!current()) return;
      words = s.items;
      if (exact) return;
      guessed(s.guess);
      if (!filter && s.shelves.length) results(s);
    }).catch(() => { /* the search can do without */ });
    // Another letter often follows at once, and a whole search is a lot to throw away.
    quick.then(() => wait(exact ? 0 : 350)).then(() => {
      if (!current()) return;
      return api('/search', { q: wanted, filter: filter, exact: exact ? 1 : '' }).then(r => {
        if (!current()) return;
        field.classList.remove('busy');
        results(r);
      });
    }).catch(e => {
      if (!current()) return;
      field.classList.remove('busy');
      draw(() => { landing = 0; el('div', 'note', view.scroll, 'Search didn’t work: ' + e.message); });
    });
  }

  view.key = k => {
    if (k === 'delete') { erase(); return true; }
    if (view.rows === board && k === 'right' && board.row.i === board.row.items.length - 1) {
      if (!found.list.length) return true;
      view.rows = found;
      found.r = Math.min(landing, found.list.length - 1);
      return found.focus();
    }
    if (view.rows === found && (k === 'back' || (k === 'left' && !found.row.i))) {
      view.rows = board;
      return board.focus();
    }
    return false;
  };
  view.typed = type; // a USB or Bluetooth keyboard
  view.refresh = () => { if (!query) recent(); };
  write('');
  return view;
}
// ---- Settings ----

/**
 * A card of settings, after the PC app's. Each is { icon, name, detail, act } and one of
 * on() for a switch, choices [[id, label]] with chosen() for a row of pills, or value()
 * for words; opens adds an arrow. Returns what redraws every setting on the page.
 */
function settingCard(view, heading, list) {
  const redraw = () => view.rows.list.forEach(r => r.items[0]._draw());
  if (heading) el('div', 'cardTitle', view.scroll, heading);
  const card = el('div', 'settings', view.scroll);
  list.forEach(s => {
    const node = item(el('div', 'setting' + (s.icon ? '' : ' bare'), card), () => { s.act(); saveSettings(); redraw(); });
    if (s.icon) el('div', 'glyph', node).innerHTML = icon(s.icon);
    const text = el('div', 'what', node);
    el('div', 'n', text, s.name);
    const detail = s.detail ? el('div', 'd', text) : null;
    const pills = s.choices ? el('div', 'pills', node) : null;
    if (pills) s.choices.forEach(c => { el('span', '', pills, c[1])._id = c[0]; });
    const toggle = s.on ? el('div', 'switch', node) : null;
    if (toggle) el('i', '', toggle);
    const value = s.value ? el('div', 'v', node) : null;
    if (s.opens) el('div', 'go', node).innerHTML = icon('forward');
    node._draw = () => {
      if (detail) detail.textContent = typeof s.detail === 'function' ? s.detail() : s.detail;
      if (value) value.textContent = s.value();
      if (toggle) toggle.classList.toggle('on', !!s.on());
      if (pills) Array.prototype.forEach.call(pills.children, p => p.classList.toggle('on', p._id === s.chosen()));
    };
    view.rows.add(node, [node]);
  });
  redraw();
  return redraw;
}
/** Signing in: this TV shows a code, and the helper on the listener's computer sends the sign-in over. */
function signInView() {
  const view = new View();
  const key = Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(16)), b => ('0' + b.toString(16)).slice(-2)).join('');
  let timer = 0;
  let open = true;
  view.closed = () => { open = false; clearTimeout(timer); ask('/pair', { stop: 1 }).catch(() => { /* it closes by itself */ }); };

  view.load = () => {
    view.busy();
    ensureEngine().then(() => ask('/pair', { k: key })).then(p => {
      if (!open) return;
      view.reset();
      view.title('Sign in with Google');
      const steps = el('div', 'steps', view.scroll);
      ['On your computer, on the same Wi-Fi as this TV, open the folder samsung-tv\\sign-in and double-click “Sign in to Google”.',
        'Sign in to Google in the window it opens, then close that window.',
        'Type in this address and code when it asks:'].forEach((words, i) => {
        const step = el('div', 'step', steps);
        el('div', 'nth', step, String(i + 1));
        el('div', '', step, words);
      });
      const pair = el('div', 'pair', view.scroll);
      [['TV address', p.address || 'See the TV’s Settings > General > Network > Network Status > IP Settings'], ['Code', p.code.slice(0, 5) + ' ' + p.code.slice(5)]].forEach(x => {
        const box = el('div', 'pane', pair);
        el('div', 'what', box, x[0]);
        el('div', x[1].length > 20 ? 'tale' : 'big', box, x[1]);
      });
      const news = el('div', 'note', view.scroll, 'Waiting for your computer…');
      const cancel = button('Cancel', () => shell.pop());
      const line = el('div', 'track actions', view.scroll);
      line.style.marginTop = '30px';
      line.appendChild(cancel);
      view.rows.add(line, [cancel]);
      view.settle();
      watch(news);
    }).catch(e => { if (open) view.problem(e, () => view.load()); });
  };

  function watch(news) {
    timer = setTimeout(() => {
      ask('/paired', { k: key }).then(r => {
        if (!open) return;
        if (r.state === 'done') {
          google.keep(r.account, key);
          toast('Signed in as ' + google.name);
          return shell.pop();
        }
        if (r.state === 'closed') return view.problem(new Error('That code is no longer good. Get a new one to go on.'), () => view.load());
        news.textContent = r.state === 'checking' ? 'Checking with Google…' : r.wrong ? 'A wrong code was sent. Check it and try again.' : 'Waiting for your computer…';
        watch(news);
      }).catch(() => { if (open) watch(news); });
    }, 1500);
  }
  view.load();
  return view;
}

function googleSetting() {
  if (!google.session || google.expired) return shell.push(signInView());
  dialog.show(google.name, 'Mixes, Speed Dial and your library come from this account.\nSigning out here removes it from this TV. To end the sign-in everywhere, use “Your devices” in your Google Account.',
    [['Close'], ['Sign Out', () => { google.signOut(); toast('Signed out'); if (shell.view.refresh) shell.view.refresh(); }]]);
}

/** Every section of Home and New, to show or hide. */
function sectionsView() {
  const view = new View();
  view.title('Home sections');
  view.el.classList.add('centred');
  Object.keys(PAGES).forEach(page => {
    const names = sections.names(page);
    if (!names.length) return;
    settingCard(view, PAGES[page], names.map(t => ({ name: t, on: () => !sections.hidden(page, t), act: () => sections.toggle(page, t) })));
  });
  if (!view.rows.list.length) el('div', 'note', view.scroll, 'Open Home or New once, and their sections are listed here.');
  return view;
}

function settingsView() {
  const view = new View();
  const themes = [['dynamic', 'Artwork'], ['black', 'Black'], ['midnight', 'Midnight']];
  const flip = (key, then) => () => { settings[key] = !settings[key]; if (then) then(); };
  const toggle = (icon, name, detail, key, then) => ({ icon: icon, name: name, detail: detail, on: () => settings[key], act: flip(key, then) });
  view.title('Settings');
  view.el.classList.add('centred');

  settingCard(view, 'Account', [
    { icon: 'user', name: 'Google account', value: () => (google.expired ? 'Sign in again' : google.session ? google.name : 'Not signed in'), opens: true, act: googleSetting }
  ]);

  settingCard(view, 'Appearance', [
    { icon: 'palette', name: 'Theme', choices: themes, chosen: () => settings.theme, act: () => {
      const ids = themes.map(x => x[0]);
      settings.theme = ids[(ids.indexOf(settings.theme) + 1) % ids.length];
      applyTheme();
    } },
    toggle('drop', 'Liquid Glass', 'Rounded, glossy panels and buttons', 'glass', applyTheme),
    { icon: 'film', name: 'Animated covers', on: () => settings.motion && !motion.blocked,
      detail: () => (settings.motion && motion.blocked ? 'Stopped: this TV couldn’t play one with the music. Select to try again' : 'Moving artwork in the player, for songs that have it'),
      act: () => { if (settings.motion && motion.blocked) motion.retry(); else settings.motion = !settings.motion; } }
  ]);

  settingCard(view, 'Home', [
    toggle('dial', 'Speed Dial', 'The songs you play most, first on Home', 'dial'),
    { icon: 'sections', name: 'Sections', detail: 'Hide the ones you don’t want, like Trending', value: () => (settings.hidden.length ? settings.hidden.length + ' hidden' : 'All shown'), opens: true, act: () => shell.push(sectionsView()) }
  ]);

  settingCard(view, 'Playback', [
    toggle('endless', 'Autoplay', 'Similar songs carry on when the queue ends', 'autoplay'),
    toggle('level', 'Even out loudness', 'Every song at a similar volume, from the next one on', 'normalize'),
    toggle('words', 'Lyrics', 'Open the player with its lyrics showing', 'lyrics'),
    toggle('screen', 'Keep the screen on', 'No screen saver while the player is open', 'awake')
  ]);

  const redraw = settingCard(view, 'This TV', [
    { icon: 'bin', name: 'Clear listening history', value: () => library.history.length + (library.history.length === 1 ? ' song' : ' songs'), act: () => {
      dialog.show('Clear listening history?', 'Favourites and your library stay.', [
        ['Cancel'], ['Clear', () => { library.history = []; library.plays = []; store.set('history', []); store.set('plays', []); tell('library'); redraw(); }]
      ]);
    } },
    { icon: 'pulse', name: 'Diagnostics', detail: 'Tests the connection, the sound and the lyrics', opens: true, act: () => {
      dialog.show('Diagnostics', 'Checking…', [['Close']]);
      const open = dialog.rows;
      diagnostics().then(words => { if (dialog.rows === open) dialog.show('Diagnostics', words, [['Close']]); });
    } },
    { icon: 'info', name: 'About', value: () => 'Version 0.5.0', opens: true, act: () => {
      dialog.show('BitChord', 'BitChord for Samsung TV 0.6.0. Free software under the GPLv3.\nNot affiliated with YouTube, Google or Apple.\nLyrics from lrc.red, LyricsPlus, Unison, YouTube Music and LRCLIB.\nAnimated covers from Apple Music’s public pages and a community list.', [['Close']]);
    } }
  ]);
  view.refresh = redraw;
  view.settle();
  return view;
}
function applyTheme() {
  const c = document.body.classList;
  ['dynamic', 'black', 'midnight'].forEach(t => c.toggle('theme-' + t, t === settings.theme));
  c.toggle('glass', settings.glass);
}

// ---- album, playlist, artist, mood ----

function detailView(thing) {
  const view = new View();
  view.load = () => {
    view.busy();
    api('/browse', { id: thing.id, params: thing.params }).then(page => {
      view.reset();
      const h = page.header || {};
      const tracks = page.shelves.filter(s => s.tracks)[0];
      const songs = tracks ? tracks.items.filter(i => i.t === 'song') : [];
      const isPage = !thing.params && thing.t !== 'mood';
      if (isPage) hero(h, page, tracks, songs); else view.title(h.title || thing.title);
      page.shelves.forEach(s => {
        if (s === tracks) view.lines(s.items, songs, thing.t === 'album' ? 'numbered' : 'table');
        else if (!isPage && page.shelves.length === 1 && s.items[0].t !== 'mood') {
          view.grid(s.items); // "See All": the whole screen is one shelf

        } else view.shelf(s);
      });
      if (!page.shelves.length) el('div', 'note', view.scroll, 'Nothing here that can be played.');
      if (tracks && tracks.cont) pageOn(tracks, songs);
      view.settle();
    }).catch(e => view.problem(e, () => view.load()));
  };

  /** Long playlists arrive a hundred songs at a time, as the listener nears the end. */
  function pageOn(tracks, songs) {
    let cont = tracks.cont;
    let fetching = false;
    // Shelves below the tracks would end up in the middle, so only lone lists grow.
    if (view.rows.list.length > songs.length + 1) return;
    view.rows.onNearEnd = () => {
      if (!cont || fetching) return;
      fetching = true;
      api('/browse', { cont: cont, list: 1 }).then(r => {
        cont = r.cont;
        fetching = false;
        r.items.forEach(s => { if (s.t === 'song') songs.push(s); });
        view.lines(r.items, songs, 'table');
        view.rows.hydrate();
      }).catch(() => { fetching = false; cont = ''; });
    };
  }

  function hero(h, page, tracks, songs) {
    const box = el('div', 'hero ' + (thing.t === 'artist' ? 'artist' : ''), view.scroll);
    const thumb = (thing.t === 'artist' ? h.thumb || thing.thumb : thing.thumb || h.thumb) || '';
    cover(box, thumb, 400, true);
    if (thumb && settings.theme === 'dynamic') readable(thumb, img => {
      view.el.style.background = 'linear-gradient(rgba(0,0,0,.45), #1f1f1f 900px), rgb(' + dominant(img).join(',') + ')';
    });
    const info = el('div', 'info', box);
    el('h1', '', info, h.title || thing.title);
    if (h.artist) el('div', 'by', info, h.artist);
    el('div', 'sub', info, h.listeners || h.subtitle || thing.subtitle || '');
    if (h.description) el('div', 'about', info, h.description);
    const line = el('div', 'track actions', info);
    const top = page.shelves.filter(s => s.items[0].t === 'song')[0];
    const list = () => (tracks ? songs : top ? top.items : []);
    const start = shuffle => () => { control.playList(list(), 0, shuffle); if (player.song) nowPlaying.show(); };
    const buttons = [];
    if (tracks || top) buttons.push(button('Play', start(false), 'play'), button('Shuffle', start(true), 'shuffle'));
    const self = { t: thing.t, id: thing.id, title: h.title || thing.title, subtitle: h.artist || thing.subtitle || '', thumb: thumb };
    const words = () => (library.has('saved', self.id) ? 'In Library ✓' : thing.t === 'artist' ? 'Follow' : 'Add to Library');
    const keep = button(words(), () => { library.toggle('saved', self); keep.querySelector('span').textContent = words(); });
    buttons.push(keep);
    if (h.artistId && thing.t === 'album') buttons.push(button('Go to Artist', () => shell.push({ t: 'artist', id: h.artistId, title: h.artist })));
    buttons.forEach(b => line.appendChild(b));
    view.rows.add(box, buttons);
  }

  view.load();
  return view;
}
