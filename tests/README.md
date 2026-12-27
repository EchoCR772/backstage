# Tests

End-to-end tests that drive the real app with Playwright against a small fake clip library.
They run in a Linux container (the cloud workspace), headless under xvfb, or on Windows as they are.

## Setup (once per workspace)
- Copy the project (main.js, preload.js, package.json, renderer/, tools/, tests/, build/icon.png) and run `npm install`.
- Playwright must be installed globally (`npm i -g playwright`) and run with `NODE_PATH=$(npm root -g)`.

## Run
```
NODE_PATH=$(npm root -g) xvfb-run -a node tests/run.js           # everything
NODE_PATH=$(npm root -g) xvfb-run -a node tests/run.js overlay   # one test
NODE_PATH=$(npm root -g) xvfb-run -a node tests/run.js --gpu     # overlay also with software WebGPU
```
On Windows the same without `xvfb-run -a` (Playwright on NODE_PATH; the full suite takes about 8.5 minutes).
Each test prints PASS/FAIL with the checks that failed. Profiles, exports and the big scrolling
library are created in `tests/out/` (ignored by git).

On a Windows PC, `launch` opens the test window on the rightmost monitor that isn't the main one. A script
that starts the app without `launch` must call `placeWindow(profileFolder)` first
and pass what it returns as env `BACKSTAGE_QUIET`: that keeps the window below every other window, full
screen too, without focus or sound, and leaves the clipboard alone.

## Tests
- `overlay.test.js`: the editor end to end (open, play, click-to-pause, keyboard and typed trims, frame keys, transport buttons, the playhead leaving the trim while paused, a row per person, mute, export video/audio with the confirmation, ready-made copy, menus, saved trim, rename from the title, card length, card copy).
- `stopexport.test.js`: Cancel beside the percentage, and the question when leaving while a copy is being made (Home, the X, Back, another clip, closing the window): Keep Copying carries on, Stop and Leave leaves nothing behind.
- `alongside.test.js`: exports in the background next to deleting several clips with Undo and Ctrl+Z, both messages at once, Free Up Space, and an export stopped while its slowed sound is made.
- `background.test.js`: exports go on by themselves: the clip can be changed, other clips opened, copied and exported meanwhile, one export after another with its own trim, the button in the title bar and its list, the clip isn't deleted, replaced or renamed under it, closing the app asks. `SHOTS` as below.
- `closing.test.js`: closing the app asks while a copy from a card is being made, clips are being made to fit, or an export from before a crash still runs; leaving the editor doesn't.
- `library.test.js`: card controls, right-click menu, rename, NEW badges, folder filter and games sidebar, tabs (next clip, Ctrl+Tab, back/forward), settings overlay, scrolling with 64 clips, refreshes keep the cards.
- `export.test.js`: smart cut (exact frame count, length, clean decode), names on exports/copies, named hard links, drag-ready files, Replace original (tracks, Discord info, dates, name).
- `recentsounds.test.js`: the Audio tab's recent sounds (listed once added, listening without adding, a click or a drag adds one, gone files left out, Remove from List, kept after a restart, the first list from saved edits).
- `effects.test.js`: Trim and Edit, the Edit timeline (tracks, trimming on V1, zoom), undo/redo, split/duplicate, the asset panel, Save Changes / Cancel, exports with effects and under a size.
- `videoroom.test.js`: how much room the video gets by window width (1920, 1536, 1366, 1280): the sidebar and clip list go down to pictures only where it's tight, one click opens them, and your own choice is kept.
- `leaving.test.js`: leaving a clip with back (mouse, arrow, Alt+Left) asks about unsaved changes in Edit, once; Trim saves as you go.
- `cliplist.test.js`: the editor's clip list (compact cards, virtual scrolling, games filter it, back to top).
- `keys.test.js`: going through clips with the keyboard, on a library made in tests/out (up and down, 1-4 and 0 with the Last row, keys pressed while the next clip is still opening, holding down, Del and Ctrl+Z in Trim, Ctrl+C on the card under the mouse).
- `longer.test.js`: I and O make a trim longer: the playhead leaves the trim while paused, not while playing or in full screen.
- `encore.test.js`: Encore recordings (audio rows, badge, size preview, exports).
- `searchclear.test.js`: the clear button in the search box above the cards.
- `changegame.test.js`: Change Game... on one clip and a selection (a game from the list or a new name), Undo, Automatic, kept through a rename, a restart and Replace original, carried by copies; no file moves.
- `watchspeed.test.js`: watching slower or faster (Shift+, and Shift+.): the pace with and without sound, the pitch, added sounds, speed parts, full screen; nothing made or saved changes, the next clip plays normally.
- `timeparts.test.js`: parts that are cut out and freezes: the timeline's map, each frame and the sound of the export, playing over them.
- `cutout.test.js`: leaving out a part of a clip: the scissors in Trim (X, dragging, putting back, Undo, next to an end or another one), the razor and Delete on V1 in Edit, the card, the file, a clip that's one of several.
- `freeze.test.js`: Freeze in Edit: the tile, its length, dragging, text and an arrow on it, the file, an added sound over it, in a combined video.
- `games.test.js`: finding a game (sidebar search and Recent / Alphabetical sort), Edit's tabs in the sidebar, the Clips tab's game picker, folding the panel, the timeline running under the sidebar.
- `fixes.test.js`: his Nov 2 round: Discard after playing in Edit, a newly saved clip showing up in the editor's list, a half-written clip getting its picture once finished, drawing after undo, Edit's full transport bar and icons, tooltips below the title bar, V1 pictures kept while scrolling.
- `fullscreen.test.js`: the editor's full screen (Trim's and Edit's buttons, F, Esc, the exit button; covers the window with nothing over it, play bar time over the trim, seek line, the bar hiding while playing, only playback keys, F11 kept, Ctrl+W leaves it). Also runs with `--gpu` directly.
- `soundboard.test.js`: Export for Soundboard (Discord): only up to 5.1 s, an MP3 inside Discord's limits, the speed counts.
- `exportmenu.test.js`: the export menus write their names the same way, and Replace Original says "Trim first" while there is nothing to replace.
- `favorites.test.js`: Favorites (the star top right on cards, hidden until hover unless starred; Add/Remove from Favorites in the right-click menu for one or several clips and in the editor's ⋯ menu; the Favorites filter showing up and turning itself off; stars following a renamed file and Replace original; favorites.json kept over a restart).
- `uploadlimit.test.js`: Settings > Discord uploads (Free 20 MB, Nitro Basic 50 MB, a boosted server 100 MB, Nitro 1 GB): the Copy under / Export under items, the amber size, the Copy warnings and the card copy toast follow it; Copy under gives the plain copy when it already fits; under 1 GB is no bigger than a normal export.
- `fit.test.js`: Make Them Fit after a copy over the limit and Copy under in the card menu: which clips are made smaller, too long and soft ones named, Cancel, the clipboard changing meanwhile, nothing made twice.
- `popfade.test.js`: menus and popups fade in and out very briefly (card menu, ☰ menu and submenus, the game picker, the shortcuts box): the menu closes at once and a copy that takes no clicks fades and goes.
- `menukeys.test.js`: the arrow keys, Home/End, Enter, Space, Esc and Tab in menus and side menus, the sidebar's games and Edit's tabs; after a mouse click the editor keeps its keys.
- `settings.test.js`: the Settings page (four groups, the list on the left jumping and following, the title of the group you're in staying at the top), the switches for File names and Hover previews, sliders coloured up to the handle, Skip length, Exports in one folder, kept over a restart.
- `carddrag.test.js`: dragging a card whose file isn't made yet: its picture follows the mouse and the real drag starts by itself with the finished file; letting go sooner drops nothing, opens nothing and says when it's ready; Escape; other cards don't play meanwhile; the seek bar waits for the video, and a press before or just as it comes up drags the clip.
- `cardsound.test.js`: the hover previews' sound: the slider and speaker on Home, muted at every start with the level remembered, the sound coming up gently, apart from the editor's volume, crossing cards starts nothing, hidden with hover previews off.
- `cards.test.js`: Home's cards: the whole video in a 16:9 area, the text under it on glass and still there on hover, file names as titles, the seek bar (its sizes, the picture under the mouse, dragging it never drags the file), the previews' sound, selecting, odd shapes, the editor's compact cards unchanged.
- `renames.test.js`: the one-time question that renames files to their clips' names, on a library made in tests/out: odd, long, reserved and taken names, copies, files in use, a failure and a crash halfway, everything saved staying with each clip, and putting the old names back. (Other tests start with Settings > File names on "Keep", so the fixtures are never renamed.)
- `menuhover.test.js`: card previews and the right-click menu: the card keeps playing while its menu is open, no other card starts, and the one under the mouse plays once the menu is dismissed.
- `report.test.js`: Report a Problem and recording software reports against a stand-in server, My Reports replies.
- `undo.test.js`: Undo after deleting one clip or several, with its button or Ctrl+Z on Home: other messages leave it alone, one delete after another, the files only go once the message is gone, and what happens when one can't be deleted, is open again, or Backstage closes first (they go to the bin then).
- `selbar.test.js`: the bar for selected clips: Make Them Fit, the favorites star, one line in the smallest window.
- `audit.test.js`: where features meet: keys and a card that was only clicked, Free Up Space's list after Undo and how it tells a codec, times typed past the other end of the trim, Copy Audio on a card during an export, Ctrl+C on an effect in Edit, Free Up Space going on after a crash, and the seek bar after a drag that ended in another program.
- `delete.test.js`: deleting clips and empty folders.
- `usability.test.js`: the keyboard in dialogs, Settings and on cards, menu labels, a clip that can't be opened, stopping an export, and every control on screen at 1536x776, 1280x632 and 980x600 (what 125% and 150% scaling leave of a 1080p screen, and the smallest window).
- `firstrun.test.js`: a library without clips: nothing found (Add Folder on the first screen, the folder it adds, one that's already there), a folder without clips, a drive that's gone. (Skipped on Windows: it would find the PC's own recorder folders.)
- `safety.test.js`: clips and saved edits in awkward moments, on a library made in tests/out: a name used twice, copies still on the clipboard, folders shared by several games or inside each other, exports over existing files, cancelling, leaving or closing while a clip is being saved, a clip renamed while open, damaged data files, a folder that can't be watched.
- `moved.test.js`: saved trims follow a clip that's moved or renamed outside the app, and never go to another clip: copies, two files that could be it, another clip with the old name, moved while open or while the app is closed, a drive that isn't connected.
- `space.test.js`: Free Up Space, only on clips made in tests/out: what each list shows, keeping the trimmed part, the originals set aside, Put Back, Delete Originals, a full drive, a file that can't be moved, Cancel, Backstage stopped at every step, Ctrl+Z in it, and what Settings says there is to free.
- `libdata.test.js`: what the library shows and keeps, on a library made in tests/out: names, stars and trims given while a file is still being recorded, files that can't be read for a moment, game names (cut short, other alphabets), refreshes that leave the playing card alone, Longest, and Encore's and Discord's folders with a stand-in for Windows (skipped on a real Windows PC).
- `exports.test.js`: exports against what the editor shows, on clips made in tests/out whose frames carry their number: first and last frames, uneven frame times (kept, at the original quality, unless that's over the Discord limit), phone clips stored on their side, .ts files, tracks that start late, many speed parts and volume points, blur sizes, colours, fades, a size limit, names in Export as, Replace original refusing a result that's too short.
- `converted.test.js`: Replace original on clips that aren't MP4s: .mkv, .webm and .ts become .mp4 (the clip's name, star, sound settings and date go with them, a clip that has that name already is untouched), sound an MP4 can't hold, an original that's in use.
- `edits.test.js`: added sounds that can't be played or are gone, volume lines kept by cuts, no zoom or speed part on top of another, time boxes left alone, drawings with speed parts, a failed Replace original keeping unsaved changes, a double-click on Export, Edit with the plain player.
- `stability.test.js`: when things around the app go wrong, on a library made in tests/out: a clip folder that goes away and comes back, a recording in progress, a full drive, a slow or missing internet connection, ffmpeg that never answers, a missing Videos folder, a file opened while the app starts, updates that fail, damaged clips, names in problem reports, Windows shutting down, the graphics process stopping.
- `crash.test.js`: the page crashes while an export runs: it starts again by itself once and says so, the export finishes and is told about, and another one waits for it; a second crash soon after asks.
- `greytext.test.js`: the small grey text has at least 4.5 to 1 contrast in Settings, the shortcuts, the menus, Trim and Edit.
- `join.test.js`: combining clips, on clips made in tests/out with their own colour, flashes and beeps (`colourclips.js`): the combined file (order, trims, speed, sound against picture, mixed sizes and frame rates, silent clips, under a size, sound only, stopping, a clip that can't be read), Home's numbered ticks and Combine, the strip in Trim (order, add, take out, Edit, leaving), Play all, and single clips as before. What's changed on a clip there stays in the combined video. Clips dragged in from the list (startDrag is caught, the drop is made up). `ONLY=files`, `strip`, `own`, `drag` or `through` runs one part.
- `joinedit.test.js`: combined clips on Edit's timeline: moving, trimming and cutting them, the playhead and playing across them, dragging one in, text and music that run on over the next clips (preview, new order, the made file), undo. `ONLY=basics`, `across` or `dropping` runs one part, `SHOTS=<folder>` keeps pictures.
- `drafts.test.js`: combined videos saved as drafts (leaving, closing the window, a restart), the Drafts button and cards, clips that were moved, deleted or replaced meanwhile, Copy and Export from a card, the Combined tag, and changing a finished one again. `ONLY=kept` or `finished` runs one part, `SHOTS` as above.
- `together.test.js`: combined clips, an export running, the clip keys and deleting with Undo at once: up, down, Del and Delete ask before a running export is stopped, the strip gets a clip back with Undo.
- `latefixes.test.js`: combining, drafts, cut out parts and undo where they meet: a clip of an open draft renamed outside the app, deleted next to one that's missing or made shorter, drafts exported from their card while they're open, the pictures drafts use, Put Back for a clip a draft uses, a trim moved to where everything is cut out, undo past opening Edit, effects dropped on another combined clip. `ONLY=moved|order|short|pictures|cut|drop` runs one part.
- `secondlook.test.js`: Undo for "Start Over", "Clear" and "Started a new one" while combining, also from Home or with something else open; a freeze on the last frame; a blur over the whole clip once a part is slower or frozen; a razor cut and Replace Original; a combined clip cut in two right after a cut out part; beeps in time after slowed parts, cuts and freezes in the file that's made. `ONLY=undo|end|sound` runs one part.
- `thirdlook.test.js`: a drag right after another change is an undo step of its own (Trim's bar, Edit's timeline, the picture; one clip and several); typing in Edit goes on while another clip gets a new name; Undo after clearing an exported combined video makes no draft; a long part cut out, alone and in a combined video: every frame, flash and beep. `ONLY=drag|typing|exported|long` runs one part.
- `playsright.test.js`: Copy and Export in the editor ask before they leave a draft's missing clips out; a combined video of different frame rates is read back at its fastest one and keeps every frame; gunshots in slow motion are heard once, without clicks where the speed changes; the picture goes on when the sound device or the video decoder fails, and what's cut out stays out after a graphics restart. One part alone: ONLY=missing, rates, shots or failing.
- `style-snapshot.js`: not a pass/fail test; records computed styles in 11 states so a CSS cleanup can be proven to change nothing (`--compare a.json b.json`).

On Linux the bundled ffmpeg-static build crashes reading MPEG-TS (used by smart cut), so the tests point the app at the system ffmpeg (`BACKSTAGE_FFMPEG=/usr/bin/ffmpeg`, set in helpers.js; `apt install ffmpeg` if missing). The Windows build has no such problem. Tests make and check files with helpers.js's `FF` (BACKSTAGE_FFMPEG, else /usr/bin/ffmpeg, else ffmpeg-static) and `probe(file, { packets })`, which gives the parts of ffprobe's JSON the tests use from ffmpeg's own output, so no ffprobe is needed.

Before committing: `node tools/check-files.js` (no embedded C2PA or other provenance metadata in images, videos or other binaries).

## Fixtures (`fixtures/`)
- `nv/`: NVIDIA-style per-game folders (Instant Replay `.DVR` names, a `Clips` subfolder, `peak.exe` exe-named folder, "Call of Duty  Black Ops 6" double-space name).
- `goplib` (made by helpers.js in tests/out): a 12 s clip with a keyframe every second and two audio tracks, for smart cut.
- `dc/`: Discord-style clips (`Game_<uuid>.mp4`), three with 4 audio tracks labelled `0:all`, `0:application` and two `<id>:voice`, one with no audio.
