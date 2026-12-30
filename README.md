# BitChord for Samsung TV

An unofficial Samsung TV version of [BitChord](https://github.com/TeamBitChord/BitChord), a YouTube Music client.
It is not made or endorsed by TeamBitChord, and not affiliated with YouTube, Google, Apple or Samsung.

**Download:** `BitChord.wgt` from this repository's Releases page, then see [Install](#install).

**Confirmed on:** UA40N5300 (2018, Tizen 4.0). Other models are untested; please open an issue to say how yours does.

## How it works

The Android code can't run on Tizen, so this is a rewrite as a Tizen web app that follows BitChord PC's design.
It needs no computer once installed.

| Part | What it does |
|---|---|
| `app/js`, `app/css` | The interface. Runs in the TV's browser engine (Chromium 56), so no newer JS or CSS. |
| `app/service/engine.js` | Runs on the TV's Node.js. Talks to YouTube Music, relays audio, finds lyrics. ES5 only. |
| `sign-in/` | Runs on a Windows computer, once, to sign the TV in to Google. |
| `build.ps1` | Packs `app/` into `BitChord.wgt`, unsigned. |

The engine exists because a packaged TV page sends `Origin: file://`, which YouTube refuses.
It listens on `127.0.0.1:38917` only, except while a Google sign-in is being handed over (below).

### How a song reaches the TV

YouTube's audio files are chains of ten-second fragments, and this TV's own player takes the first for the whole song.
So `app/js/stream.js` feeds it the fragments one by one. If the TV refuses that, `app/js/player.js` moves on to the next
of its `WAYS`: the same song rebuilt by the engine as an ordinary file, then Opus. Song lengths always come from YouTube,
never from the TV. Nor is the TV trusted to say when a song has ended: `player.js` watches the clock as well.

### Glass and motion

Chromium 56 can't blur what is behind an element. The full player's backdrop is already a blur, so everything there
lies straight on it; elsewhere the glass is nearly solid. Settings > Liquid Glass turns it off.

The TV has room for one media player at a time, so a cover's film is never played beside the song. `js/stream.js` feeds
both into one `<video>`, the film repeated for as long as the song lasts. That has to be set up before a song starts: the
next song's film is found while this one plays, and a film that arrives late joins at the next skip or resume. If the TV
refuses the two together, `js/motion.js` stops trying; Settings > Animated covers starts afresh. The engine finds the
films on Apple Music's public album pages or in the community list the phone app reads.

### Search

Half-typed words are searched for as YouTube Music's likeliest completion of them, with the words as typed one chip away.
The suggestions already name popular songs and artists, so they fill the page until the full results are in. The engine
then merges copies of a song (audio, video, re-uploads), puts edits such as slowed or 8D versions last unless they were
asked for, and leaves out podcast episodes, private channels and playlists hardly anyone plays.

### Lyrics

The engine asks lrc.red, LyricsPlus and Unison for word timings, and YouTube Music and LRCLIB for whole lines, all at
once. Word timings win if they arrive within five seconds. lrc.red's certificate comes from a root newer than the TV's
Node, so that root is included in `engine.js`. `js/lyrics.js` draws them. Their blur is a text shadow, drawn once, and the
filling of words is handed to the browser a line at a time.


## Google account (optional)

Google doesn't allow signing in on a TV web page, so a computer does it:

1. On the TV: Settings > Google account. It shows an address and a code.
2. On a Windows computer on the same network: double-click `sign-in/Sign in to Google.cmd`, sign in, close that window,
   and type in the address and code.

Home, search, radio and the library lists then come from that account. It is read-only: plays and favourites on the TV
are not sent back.

**The session is as good as a password.** It reaches the whole Google account, not only music, and it is kept
unencrypted in the app's storage on the TV. Use a separate account if others use the TV. It crosses the network encrypted
with the code, the TV listens (port 38918) only while the code is on screen, and the computer's copy is deleted afterwards.
Signing out removes it from the TV; to end the session itself, use Google's own "Your devices" page.

## Install

1. On the TV: Smart Hub > Apps > App Settings, press `12345` on the remote, turn Developer mode on and
   enter your computer's IP address. Restart the TV.
2. On the computer, on the same network: `winget install Apps2Samsung.Apps2Samsung`.
3. Open Apps2Samsung, pick the TV, choose `BitChord.wgt` and install.

## Remote

| Key | Does |
|---|---|
| Select | Open or play. Hold for the menu: queue, favourite, artist, album, hide this section |
| Left / right | Move; left from a page's edge goes to the sidebar |
| Down past the end of the sidebar or a page | The player pill |
| Back | Close one layer; from Home in the sidebar, exit |
| Play / pause, Channel up / down | Play or pause, next / previous song, from anywhere |
| Left / right on the player's time bar | Seek 10 s |
| Right from the search keyboard's edge | The top result; left or Back returns to the keys |
| Right from the player's buttons, with lyrics on | Pick a line; Select plays from it |

If something fails, Settings > Diagnostics shows the TV's versions, tests the stream and the lyrics, and keeps the last playback error.

## Not in this version

Spotify and Discord sign-in, lossless sources, downloads, equalizer, crossfade and Automix,
Listen Together. Favourites, history and what you save are kept on the TV only.
Music stops when you leave the app.

## Develop

Run `node app/service/engine.js`, then open `app/index.html` in a browser. Arrow keys, Enter and Esc act as the remote.

## Licence

GPLv3, like BitChord itself; see [LICENSE](LICENSE). The design, icons and logo come from BitChord and BitChord PC.
