// Run before every commit and release: images, videos and other binary files must carry no embedded
// provenance or AI-tool metadata (C2PA content credentials, JUMBF boxes, XMP "made by" tags). Some tools
// add it silently when they hand a file over, so the check looks inside each file's bytes.
//   node tools/check-files.js            every tracked file
//   node tools/check-files.js --staged   only what's about to be committed (the git hook uses this)
//   node tools/check-files.js a.png ...  these files
// Exit code 1 and a list when something is found.
const fs = require('fs'), { execFileSync } = require('child_process');
const MARKERS = ['c2pa', 'jumb', 'contentauth', 'trainedAlgorithmicMedia', 'compositeWithTrainedAlgorithmicMedia', 'softwareAgent', 'claim_generator'];
const arg = process.argv.slice(2);
const git = a => execFileSync('git', a, { maxBuffer: 1 << 26 }).toString().split('\0').filter(Boolean);
const files = arg[0] === '--staged' ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']) : arg.length ? arg : git(['ls-files', '-z']);
const found = [];
for (const f of files) {
  let b;
  try { b = arg[0] === '--staged' ? execFileSync('git', ['show', ':' + f], { maxBuffer: 1 << 28 }) : fs.readFileSync(f); } catch (e) { continue; }
  if (!b.subarray(0, 8000).includes(0) && !/\.(png|jpe?g|gif|webp|ico|icns|bmp|tiff?|svg|mp4|m4a|mov|mkv|webm|mp3|wav|ogg|flac|pdf|exe|dll)$/i.test(f)) continue; // plain text
  const hits = MARKERS.filter(m => b.includes(m));
  if (hits.length) found.push(`${f}: ${hits.join(', ')}`);
}
if (found.length) { console.error('Embedded metadata found (strip it before committing):\n  ' + found.join('\n  ')); process.exit(1); }
console.log(`check-files: ${files.length} file(s), nothing embedded`);
