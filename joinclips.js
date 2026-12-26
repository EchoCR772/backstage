// Joining clips into one video. Every clip is first made on its own (its saved trim, sound, effects and speed, as in a
// normal export) in one shared shape and kind of video, two or three at a time; then the pieces are put one after
// another without encoding the picture again. Because every piece has the same settings, the joined file plays
// everywhere an ordinary export does.
const fs = require('fs'), path = require('path');

const even = n => Math.max(2, Math.round(n / 2) * 2);
const HEAVY = /^(hevc|av1|vp9)/i; // these need fewer bits than the H.264 that's made from them

// The joined video's size: the one most of the clips share (a tie goes to the clip that comes first).
// parts: [{ w, h }] each clip's own picture size (after its crop)
function canvasOf(parts) {
  const n = new Map();
  for (const p of parts) { const k = `${p.w}x${p.h}`; n.set(k, (n.get(k) || 0) + 1); }
  let best = null;
  for (const p of parts) { const c = n.get(`${p.w}x${p.h}`); if (!best || c > best.c) best = { w: p.w, h: p.h, c }; }
  return { w: even(best.w), h: even(best.h) };
}
// a clip's rate once it's drawn on the canvas: as many bits for each point of the picture as it has now (fewer for
// a small clip made bigger: there's no more detail in it)
function rateOn(p, c) {
  const k = Math.min(c.w / p.w, c.h / p.h), area = k * k;
  return Math.round(Math.min(60000, Math.max(2000, p.kbps * (area > 1 ? Math.sqrt(area) : area) * (HEAVY.test(p.codec || '') ? 1.5 : 1))));
}
// How every piece is made. target (bytes): one rate for the whole video, so that it fits, and a smaller picture
// or fewer frames when that's too few bits (the same steps as a single clip under a size).
// parts: [{ w, h, fps, kbps, codec, len }]
function plan(parts, target) {
  const total = parts.reduce((s, p) => s + p.len, 0);
  let c = canvasOf(parts);
  let cap = Math.max(...parts.map(p => p.fps));
  const own = parts.map(p => rateOn(p, c));
  if (!target) return { ...c, total, sized: false, pieces: parts.map((p, i) => ({ fps: p.fps, k: own[i] })) };
  const fit = Math.floor(target * 8 / 1000 / total * 0.93 - 160);
  if (fit < 150) return { total, short: true };
  const sized = fit < own.reduce((s, k, i) => s + k * parts[i].len, 0) / total;
  if (sized) {
    const full = c;
    // frames a second over the whole video, since the clips can differ
    const bpp = () => fit * 1000 / (c.w * c.h * parts.reduce((s, p) => s + Math.min(p.fps, cap) * p.len, 0) * (1 / total));
    for (const h of [1080, 720, 480]) if (bpp() < 0.05 && c.h > h) c = { w: even(full.w * h / full.h), h };
    if (bpp() < 0.05 && cap > 60) cap = 60;
    if (bpp() < 0.05 && cap > 30) cap = 30;
  }
  return { ...c, total, sized, fit, pieces: parts.map((p, i) => ({ fps: Math.min(p.fps, cap), k: sized ? fit : own[i] })) };
}

// ffmpeg's list of files to put one after another; each with its exact length, so nothing drifts over many clips
const listText = pieces => 'ffconcat version 1.0\n' + pieces.map(p => `file '${p.file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'\nduration ${p.len.toFixed(6)}`).join('\n') + '\n';

// Each piece says how many frames a second it has and which level it needs inside its H.264 settings; with those
// made the same, the whole video has one block of settings (Apple's player wants that).
// [level, blocks in a frame, blocks a second, kbit/s]
const LEVELS = [['4', 8192, 245760, 25000], ['4.2', 8704, 522240, 62500], ['5.1', 36864, 983040, 300000], ['5.2', 36864, 2073600, 300000], ['6.2', 139264, 16711680, 1e6]];
function levelFor(w, h, fps, kbps = 0) {
  const mb = Math.ceil(w / 16) * Math.ceil(h / 16);
  return (LEVELS.find(l => mb <= l[1] && mb * fps <= l[2] && kbps <= l[3]) || LEVELS[LEVELS.length - 1])[0];
}

// parts: [{ name, len, make(piece, out, progress) }] with the numbers plan() needs. make() encodes one clip.
// run(args, length, progress): ffmpeg. Resolves to { ok } | { ok: false, cancelled, err, name }
async function join({ parts, work, out, target, atOnce, run, progress, job, mark, audioOnly, stopAll }) {
  const total = parts.reduce((s, p) => s + p.len, 0), ext = audioOnly ? '.wav' : '.mov';
  let how = audioOnly ? null : plan(parts, target);
  if (how && how.short) return { ok: false, tooLong: true };
  const list = path.join(work, 'list.txt');
  for (let turn = 0; ; turn++) {
    const at = parts.map(() => 0), tell = () => progress && progress(Math.min(0.97, at.reduce((s, x, i) => s + x * parts[i].len, 0) / total * 0.97));
    const top = how && Math.max(...how.pieces.map(p => p.fps)), level = how && levelFor(how.w, how.h, top, Math.max(...how.pieces.map(p => p.k)) * 1.5);
    let next = 0, bad = null;
    const files = [];
    const worker = async () => {
      while (next < parts.length && !bad && !job.cancelled) {
        const i = next++, p = parts[i], file = path.join(work, `${turn}-${i}${ext}`);
        const r = await p.make(how && { w: how.w, h: how.h, sized: how.sized, level, peak: Math.max(...how.pieces.map(x => x.k)), ...how.pieces[i], soft: turn === 2 }, file, x => { at[i] = x; tell(); })
          .catch(e => ({ ok: false, err: [e.message] }));
        if (!r.ok) { if (!bad) { bad = { ...r, name: p.name }; stopAll(); } return; }
        at[i] = 1; tell();
        files[i] = { file, len: p.len };
      }
    };
    await Promise.all(Array.from({ length: Math.min(atOnce, parts.length) }, worker));
    if (job.cancelled) return { ok: false, cancelled: true, err: [] };
    if (bad) return { ...bad, ok: false };
    fs.writeFileSync(list, listText(files));
    const base = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', '-f', 'concat', '-safe', '0', '-i', list];
    let r;
    if (audioOnly) r = await run([...base, '-map', '0:a', '-c:a', 'libmp3lame', '-b:a', '192k', out], total, null);
    else {
      const one = ['-bsf:v', `h264_metadata=tick_rate=${Math.round(top * 2000)}/1000:fixed_frame_rate_flag=0:level=${level}`];
      const tail = ['-c:a', 'aac', '-b:a', how.sized ? '160k' : '192k', '-video_track_timescale', '90000', ...mark, out];
      r = await run([...base, '-map', '0:v', '-map', '0:a', '-c:v', 'copy', ...one, ...tail], total, null);
      if (!r.ok && !r.cancelled) r = await run([...base, '-map', '0:v', '-map', '0:a', '-c:v', 'copy', ...tail], total, null);
    }
    if (!r.ok) return r;
    for (const f of files) fs.rmSync(f.file, { force: true });
    if (!target || audioOnly) return { ok: true };
    const size = fs.statSync(out).size;
    if (size <= target) return { ok: true };
    if (turn === 2) return { ok: false, over: true };
    // over the size: again with as much less as it was over
    const k = Math.max(100, Math.floor((how.sized ? how.fit : how.pieces.reduce((s, p, i) => s + p.k * parts[i].len, 0) / total) * Math.min(0.85, target / size * 0.92)));
    how = { ...plan(parts, target), sized: true, fit: k };
    how.pieces = how.pieces.map(p => ({ ...p, k }));
  }
}

module.exports = { canvasOf, plan, listText, levelFor, join };
