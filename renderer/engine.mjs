// Live audio preview engine.
//
// Each audio track of the clip (and any added audio file) is decoded separately with
// Mediabunny (WebCodecs) and played through its own GainNode into one master GainNode, all
// scheduled against the AudioContext clock. Every track shares that one clock, so they stay
// sample-aligned with each other, and mutes/volume changes apply instantly. The <video>
// element is muted and follows this clock (see syncVideo in app.js).

import { Input, ALL_FORMATS, CustomSource, AudioBufferSink } from './vendor/mediabunny.min.mjs';
import { Stretcher } from './stretch.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LEAD = 0.03;      // seconds between asking to play and the first scheduled sample
const AHEAD = 1.0;      // how far ahead of the playhead each track is decoded and queued
let ctx = null;
let listen = null;        // listening volume: only what you hear, never the export
let listenLevel = 1;
let knownLatency = 0.04; // typical until the real value is known
function getCtx() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    listen = ctx.createGain();
    listen.gain.value = listenLevel;
    listen.connect(ctx.destination);
  }
  return ctx;
}
// The sound device can go (unplugged, its driver stuck). Its clock stands still then, and the picture that follows it
// would too: the session that's playing notices, says so (clipaudio-lost: the picture goes on without sound) and says
// when it's back (clipaudio-back).
const LOOK = 300;         // ms between two looks, and the third without a change means it's gone
const WAKE = 1500;        // ms it gets to start
let dead = false;
let watch = 1;            // how fast it's watched: only what you see and hear, never the export
function setWatch(v) { watch = v; }
function setListen(v) {
  listenLevel = v;
  if (listen) listen.gain.setTargetAtTime(v, ctx.currentTime, 0.012);
}

// a map that leaves time alone (no speed anywhere)
const SAME = { identity: true, toOut: t => t, toClip: t => t, gaps: [], between: (a, b) => [{ c0: a, c1: b, o0: a, rate: 1, mute: false }] };

// Most files start at 0. A .ts (or one cut from a stream) can start at 1.4 s or hours in; ffmpeg counts from
// there, so times are given from there here too, or a trim would cut somewhere else than shown.
export async function fileStart(input) {
  try { const z = await input.getFirstTimestamp(); return z > 0.1 ? z : 0; } catch (e) { return 0; }
}

class Session {
  constructor() {
    this.ctx = getCtx();
    this.master = this.ctx.createGain();
    this.master.connect(listen);
    this.tracks = new Map();   // key -> { sink, gain }
    this.inputs = [];
    this.playing = false;
    this.opos = 0;             // timeline time at startCtx (or the paused position)
    this.startCtx = 0;
    this.gen = 0;              // bumped on every stop so stale decode loops quit
    this.ask = 0;              // bumped on every play and pause: starting the device can take a while
    this.nodes = new Set();
    this.closed = false;
    // The timeline's time (TimeMap): the clip's own sound follows it (sped up or slowed down with its
    // pitch kept, silent in a muted part); added sounds play on the timeline at their own speed.
    this.map = SAME;
    this.rate = watch;         // timeline seconds per second of listening
  }

  // specs: [{ key, path, index, offset?, from?, to?, out? }]; reader: { size(path), read(path, start, end) }
  // A sound plays file time `from`..`to`; file time = clip time + offset, or timeline time + offset
  // for an added sound (out: true).
  static async open(specs, reader) {
    const s = new Session();
    s.reader = reader;
    s.byPath = new Map();
    s.bad = new Set(); // files that can't be read
    let err = null, ok = 0;
    for (const sp of specs) { try { await s.add(sp); ok++; } catch (e) { err = e; } } // one bad sound doesn't silence the rest
    if (err && !ok) { s.close(); throw err; }
    return s;
  }
  async add(sp) {
    let entry = this.byPath.get(sp.path);
    if (this.bad.has(sp.path)) return false;
    if (!entry) {
      const reader = this.reader;
      const input = new Input({
        formats: ALL_FORMATS,
        source: new CustomSource({
          getSize: () => reader.size(sp.path),
          read: (a, b) => reader.read(sp.path, a, b),
          prefetchProfile: 'fileSystem',
        }),
      });
      this.inputs.push(input);
      try { entry = { tracks: await input.getAudioTracks(), zero: await fileStart(input) }; } catch (e) { if (!this.closed) this.bad.add(sp.path); throw e; }
      this.byPath.set(sp.path, entry);
    }
    const tr = entry.tracks[sp.index || 0];
    if (this.closed || !tr || !(await tr.canDecode())) return false;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);
    const t = { sink: new AudioBufferSink(tr), zero: entry.zero, gain, offset: sp.offset || 0, from: sp.from ?? null, to: sp.to ?? null, out: !!sp.out };
    this.tracks.set(sp.key, t);
    if (this.playing) this.pump(t, this.gen);
    return true;
  }
  remove(key) {
    const t = this.tracks.get(key);
    if (!t) return;
    t.dead = true;
    try { t.gain.disconnect(); } catch (e) { /* ignore */ }
    this.tracks.delete(key);
  }
  // where an added sound sits changed: play on from here with the new placement
  setWindow(key, w) {
    const t = this.tracks.get(key);
    if (!t) return;
    Object.assign(t, w);
    if (this.playing) { const at = this.audible; this.playing = false; this.halt(); this.play(at); }
  }

  has(key) { return this.tracks.has(key); }
  // short exponential ramps so mutes and slider moves don't click
  setGain(key, v) { const t = this.tracks.get(key); if (t) t.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.012); }
  setMaster(v) { this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.012); }

  // How long a sample takes from being scheduled to reaching the speakers. outputLatency only
  // becomes known once audio is flowing, so remember the last real value and use it from then on.
  get latency() {
    const out = this.ctx.outputLatency || 0;
    if (out > 0) knownLatency = (this.ctx.baseLatency || 0) + out;
    return knownLatency;
  }
  // timeline time of the sample being handed to the output right now
  get otime() { return this.playing ? (this.ctx.currentTime - this.startCtx) * this.rate + this.opos : this.opos; }
  // clip time of the sample being handed to the output right now
  get time() { return this.map.toClip(this.otime); }
  // clip time of what is actually coming out of the speakers (latency fixed per play() so the
  // estimate doesn't jump mid-playback)
  get audible() { return this.playing ? this.map.toClip(this.otime - this.lat * this.rate) : this.map.toClip(this.opos); }
  // the timeline's time changed (a speed part, the trim's speed): playing carries on from the same moment
  setMap(m) {
    m = m || SAME;
    if (m === this.map || (m.sig && m.sig === this.map.sig)) { this.map = m; return; }
    const at = this.audible;
    if (!this.playing) { this.map = m; this.opos = m.toOut(at); return; }
    this.playing = false; this.halt();
    this.map = m;
    this.play(at);
  }

  // watched slower or faster: playing carries on from the same moment
  setRate(v) {
    if (v === this.rate) return;
    const at = this.audible, on = this.playing;
    if (on) { this.playing = false; this.halt(); }
    this.rate = v;
    if (on) this.play(at);
  }

  // Start so that clip time `pos` is heard right now - i.e. in step with a video that starts
  // playing from `pos` at the same moment. The first few tens of milliseconds of audio (the
  // scheduling lead plus the output latency) are skipped to make that possible.
  // `videoLag`: how far behind its own start the video picture runs (about one frame); the
  // audio is held back by that much so both line up from the first frame.
  async play(pos, videoLag = 0) {
    if (this.closed) return;
    if (this.playing && Math.abs(this.audible - pos) < 0.03) return; // already there
    const ask = ++this.ask;
    if (!dead && this.ctx.state !== 'running') {
      dead = !(await Promise.race([this.ctx.resume().then(() => true, () => false), sleep(WAKE).then(() => false)]));
      if (ask !== this.ask) return; // paused, or played from somewhere else meanwhile
      if (dead) this.say('clipaudio-lost', pos);
    }
    this.look();
    if (dead) { this.playing = false; this.halt(); return; }
    this.halt();
    this.lat = this.latency;
    const skip = (LEAD + this.lat - videoLag) * this.rate;
    this.opos = this.map.toOut(pos) + skip;
    this.startCtx = this.ctx.currentTime + LEAD;
    this.playing = true;
    const gen = this.gen;
    for (const t of this.tracks.values()) this.pump(t, gen);
  }
  pause() {
    this.ask++;
    clearInterval(this.eye);
    if (!this.playing) return;
    this.opos = this.otime - this.lat * this.rate;
    this.playing = false;
    this.halt();
  }
  say(what, t) { window.dispatchEvent(new CustomEvent(what, { detail: { session: this, t } })); }
  // while it plays (or would): does the device's clock still go?
  look() {
    clearInterval(this.eye);
    let at = this.ctx.currentTime, still = 0;
    this.eye = setInterval(() => {
      const goes = this.ctx.currentTime !== at;
      at = this.ctx.currentTime;
      still = goes ? 0 : still + 1;
      if (goes) { dead = false; if (!this.playing) this.say('clipaudio-back'); return; }
      if (this.playing && still >= 3) {
        const t = this.audible;
        dead = true;
        this.playing = false;
        this.halt();
        this.say('clipaudio-lost', t);
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => { /* asked again */ });
    }, LOOK);
  }
  seek(pos) { if (this.playing) this.play(pos); else this.opos = this.map.toOut(pos); }
  halt() {
    this.gen++;
    for (const n of this.nodes) { try { n.stop(); } catch (e) { /* already stopped */ } }
    this.nodes.clear();
  }

  async pump(t, gen) {
    const map = t.out ? SAME : this.map, rate = this.rate, off = t.offset || 0, from = t.from, to = t.to;
    // where this track's file starts playing: timeline time for added sounds, clip time for the clip's own
    const here = Math.max(0, map.toClip(Math.max(0, this.opos)));
    const fpos = Math.max(from ?? 0, here + off);
    if (to != null && fpos >= to) return;
    // context time a file time is heard at
    const when = ft => this.startCtx + (map.toOut(ft - off) - this.opos) / rate;
    const startNode = (buffer, at, skip, len) => {
      const now = this.ctx.currentTime;
      const node = this.ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(t.gain);
      if (at >= now) node.start(at, skip, len);
      else if (now - at < len) node.start(now, skip + now - at, len - (now - at)); // late: skip what already passed
      else { node.disconnect(); return; }
      this.nodes.add(node);
      node.onended = () => this.nodes.delete(node);
    };
    // another speed somewhere: the clip's sound goes through one time-stretcher (at 1x it passes the
    // sound through unchanged) and comes out as one continuous stream; a muted part starts it afresh
    const plain = map.identity && rate === 1;
    let st = null, outAt = 0, last = null; // last: clip time the stream has got to
    let next = fpos;
    try {
     while (next != null) {
      const from0 = next;
      next = null;
      for await (const { buffer, timestamp: ts } of t.sink.buffers(from0 + t.zero)) {
        const timestamp = ts - t.zero;
        if (gen !== this.gen || t.dead) return;
        if (to != null && timestamp >= to) return;
        // only the part of the buffer inside the sound's window
        const skip = from != null && timestamp < from ? from - timestamp : 0;
        const len = (to != null ? Math.min(buffer.duration, to - timestamp) : buffer.duration) - skip;
        if (len <= 0) continue;
        if (plain) startNode(buffer, when(timestamp + skip), skip, len);
        else {
          const sr = buffer.sampleRate, ca = timestamp + skip - off;
          // well inside a part that's cut out: on from its end, without decoding the rest of it
          const gap = map.gaps.find(g => ca >= g.c0 && ca < g.c1);
          if (gap && gap.c1 - ca > 0.5) { next = gap.c1 + off; break; }
          for (const sg of map.between(ca, ca + len)) {
            if (last != null && sg.c0 > last + 0.001) st = null; // (something was cut out before this)
            last = sg.c1;
            if (sg.mute) { st = null; continue; }
            const i0 = Math.round((sg.c0 - (timestamp - off)) * sr), n = Math.max(0, Math.min(buffer.length - i0, Math.round((sg.c1 - sg.c0) * sr)));
            if (!n) continue;
            if (!st) { st = new Stretcher(buffer.numberOfChannels, sg.rate * rate); outAt = when(sg.c0 + off); }
            st.rate = sg.rate * rate;
            const chans = [];
            for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c).subarray(i0, i0 + n));
            const out = st.push(chans);
            if (out[0].length) {
              const ab = this.ctx.createBuffer(out.length, out[0].length, sr);
              out.forEach((d, c) => ab.copyToChannel(d, c));
              startNode(ab, outAt, 0, ab.duration);
              outAt += ab.duration;
            }
          }
        }
        while (gen === this.gen && when(timestamp) - this.ctx.currentTime > AHEAD) await sleep(60);
        if (gen !== this.gen) return;
      }
     }
    } catch (e) {
      console.warn('audio track stopped:', e);
    }
  }

  close() {
    this.closed = true;
    this.pause();
    try { this.master.disconnect(); } catch (e) { /* ignore */ }
    for (const i of this.inputs) { try { i.dispose(); } catch (e) { /* ignore */ } }
  }
}

window.ClipAudio = { Session, setListen, setWatch };
window.dispatchEvent(new Event('clipaudio-ready'));
