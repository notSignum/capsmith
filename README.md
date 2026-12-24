# Capsmith

Local, word-accurate transcription and subtitle studio for Windows. Import a video or audio file,
transcribe it **offline**, edit the transcript and captions, style them with presets, and export
either a subtitle file or a video with the subtitles burned in (or subtitles only, transparent / green screen).

Nothing is sent to the cloud. Speech models and FFmpeg are downloaded once by the app (Settings) and run locally.

![Capsmith: transcript on the left, video with word-by-word captions in the middle, style presets on the right, timeline below](docs/screenshot.png)

> [!NOTE]
> **AI disclaimer:** This app is pretty much entirely vibe-coded. I had Claude build this primarily for personal use,
> because most built-in NLE captioning tools leave a lot to be desired, and I'd rather have something I can run locally
> than resort to subscription-based browser tools. As such, the way it's built is tailored very specifically to my
> needs, and it will likely stay that way.
>
> I've had some friends mention that they'd like to give it a try though, which is why I'm publishing the source code
> to GitHub. Feel free to fork the project and tailor the app to your needs, or post your suggestions and I might add
> them later.

## Download

Get the installer from the [releases page](../../releases/latest). Windows 10/11, 64-bit; an NVIDIA GPU is optional
(faster video export).

- The installer isn't code-signed, so Windows SmartScreen shows "Windows protected your PC". Choose *More info* →
  *Run anyway* if you trust it, or build it yourself (see [Development](#development)).
- On first start, Capsmith offers to download a speech model (the recommended Parakeet model is about 670 MB) and
  FFmpeg, unless it's already installed. After that it works offline.
- Something broken? Please open an issue and describe what you did. The log at
  `%LOCALAPPDATA%\Capsmith\data\diagnostics.log` helps, but it contains the file paths of your videos, so check it
  before posting it publicly.

## Speech engines

| Model | Engine | Why |
|---|---|---|
| **Parakeet TDT 0.6B v3** (default) | ONNX Runtime | Native per-word timestamps (no alignment guesswork), very fast (~10× realtime on CPU), punctuation + capitals, English, German and 23 more European languages, auto-detected. |
| Whisper Large v3 Turbo / Large v3 | whisper.cpp | Word timing via DTW on cross-attention heads (the same technique `whisper-timestamped` uses). More robust in music/noise, 99 languages, accepts vocabulary hints. |

After transcription, both get an **audio-energy refinement pass** that snaps word starts to real speech
onsets and ends words where pauses begin. (Measured on test audio: Parakeet starts drifted −0.1…−0.3 s
and Whisper +0.2…+0.3 s around pauses; after refinement both land within ~10 ms of the true onsets.)
This is what makes "new caption after a pause" work reliably.

## Features

- **Transcript editor**: click to seek, double-click/F2/type to edit, typing a space splits a word,
  click the cut line between two words to split a caption (Shift+click = line break), hover the boundary
  between two captions and click "Merge" to join them (manual splits and merges survive re-flows),
  `Enter` new caption, `Shift+Enter` line break, `Backspace` merge captions, `Del` delete, `H` hide from subtitles,
  right-click menu (insert/merge/split word, per-word colour and size, long-word handling, *keep punctuation
  on this word* to override "Hide punctuation", e.g. for "!"; kept punctuation shows green), find & replace,
  full undo/redo (also covers style changes).
- **Animation extras**: the highlight box can *slide* between words, *pop* up behind each new word, or stay
  still (Box animation); captions can *fade out* over 1–6 frames wherever no caption follows straight away
  (pauses, end of video). Both are part of the style, so they're in presets and burned-in exports.
- **Tabs**: several projects open at once, each with its own transcript, style, undo history, playhead and zoom.
  Drop or pick several files to open each in its own tab; transcriptions queue up and always land in the tab they
  were started from. `Ctrl+T` new tab, `Ctrl+W` close, `Ctrl+Tab` / `Ctrl+Shift+Tab` switch, middle-click closes.
- **Bulk export**: Export → *All open tabs* applies one set of export settings to every tab. File names are the
  original name plus a suffix, saved next to each video or into one folder. One failing video doesn't stop the rest.
- **ß in UPPERCASE** stays ß by default (many fonts have no capital ẞ). Advanced → Text → *ß in capitals* switches
  to ẞ or SS.
- **Caption rules** (Premiere-style): max characters per line, max lines, max words per caption, split on pauses,
  min/max duration, gap filling, sentence/comma-aware breaks, balanced lines. Manual splits survive re-flowing.
- **Long words** (German compounds): flagged in red; resolve per word with *shrink to fit*, *split with hyphen*
  (onto the next line or into the next caption), or *allow*.
- **Punctuation**: “Hide punctuation” removes it from the subtitles only; it stays in the transcript, shown in red.
- **Presets**: Bold Pop, Highlight Box, One Word, Word Reveal, Clean Minimal, Boxed, Classic Subtitles, Classic Boxed.
  Save your own (per client), update, rename, delete, import/export as JSON.
- **Style builder** (Advanced mode): font/weight/size/spacing, outline, shadow, background boxes, spoken-word
  highlight (colour / sliding box / underline / scale), progressive reveal, dimmed upcoming words, caption and word
  animations, position (or just drag the captions in the player). Platform safe-zone overlays for 9:16 (TikTok / Instagram / Shorts / all), with a warning when captions leave the zone.
- **Snap to cuts**: on demand, detects scene cuts (FFmpeg) and snaps word starts / caption ends that are within
  N frames (default 2) of a cut. One undo step.
- **Timeline**: waveform, captions, words, cut markers; drag word edges/bodies to retime (snaps to frames & cuts).
- **Export**
  - Video with burned-in subtitles: same codec (or H.264/HEVC/ProRes), same resolution, frame timestamps (VFR-safe),
    pixel format and colour tags; audio stream copied bit-for-bit; "visually lossless", "match source bitrate",
    "lossless" or custom CRF; CPU (x264/x265) or NVIDIA NVENC.
  - Subtitles only: ProRes 4444 / PNG-MOV / WebM VP9 with alpha, or on a green (any colour) background.
  - Files: SRT, SRT one-word-per-cue (for DaVinci/Premiere word-by-word plugins), WebVTT, styled ASS, JSON with
    word timings, plain text.
- **Hardware monitor** in the status bar (CPU / RAM / GPU / VRAM) and **limiter** (CPU thread cap via process
  affinity, low-priority mode) for transcription and export.

- Timeline: Alt + scroll zooms, scroll pans. "Close gaps" in the timeline bar keeps every caption up until the next one.
- Settings → General → Interface colour changes the app's accent colour (not the subtitles).
- Diagnostics: JS errors, play/pause and media events, player recovery actions and a 5 s health line
  (video state, backend round-trip, asset-protocol read) are logged to `%LOCALAPPDATA%\Capsmith\data\diagnostics.log`.
  The log is mirrored to the WebView's localStorage and the next session prepends the previous
  session's tail, so a freeze that also breaks backend calls still leaves a trail.
  To let a debugger attach to the installed app, start it with
  `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9340'; & "$env:LOCALAPPDATA\Capsmith\capsmith.exe"`
  (localhost only, for that launch only).

### How the preview stays identical to the export

There is exactly one renderer (`src/lib/render.ts`). The player draws it live over the video; the exporter
evaluates it at every source frame timestamp, renders each *distinct* overlay frame once, and hands FFmpeg a
variable-frame-rate PNG sequence that is overlaid in YUV, so pixels outside the subtitles are only re-encoded,
never colour-converted. Verified frame-exact on a test clip with hard cuts.

## Development

Requirements: Rust (stable), Node + pnpm, Visual Studio 2022 with C++ (provides CMake), FFmpeg on PATH (optional;
the app can install its own).

Non-standard build pieces (all inside the project, nothing global):

- `.cargo/config.toml` points `CMAKE` at Visual Studio's bundled CMake and `LIBCLANG_PATH` at `.tools/libclang`
  (libclang.dll from the `libclang` PyPI wheel; needed by bindgen for whisper.cpp).
- ONNX Runtime is **loaded dynamically** (`ort` feature `load-dynamic`), because the prebuilt static library needs
  a newer MSVC than VS 2022 17.1. `.tools/runtime/` holds `onnxruntime.dll` 1.24.4 (DirectML build) and
  `DirectML.dll` from NuGet; they are bundled next to the exe by the installer.
- `ort` is pinned to `=2.0.0-rc.12`; `src-tauri/src/parakeet.rs` is written against that API.
- Parakeet uses Capsmith's own TDT decoder (`parakeet.rs`, adapted from transcribe-rs, MIT). transcribe-rs
  decodes TDT like plain RNN-T and drops the predicted token durations, which made word ends early and created
  fake pauses (words jumping into the next caption). The custom decoder keeps the durations.
- Cargo's new build-dir layout trips `ort-sys`' DLL copy step; if a fresh clone fails with
  "The system cannot find the path specified", create `target/<profile>/build/examples` and `.../build/deps`.
- whisper-rs 0.16's `set_*_callback_safe` helpers cast user data to the wrong type (random aborts); Capsmith
  installs raw C callbacks instead (see `transcribe.rs`).

`.tools/` is not in the repository (large binaries). On a fresh clone, create:

| Path | What | Needed for |
|---|---|---|
| `.tools/libclang/libclang.dll` | from the `libclang` wheel on PyPI | building whisper.cpp |
| `.tools/runtime/onnxruntime.dll`, `DirectML.dll` | ONNX Runtime 1.24.x DirectML build + DirectML redistributable (NuGet) | Parakeet; bundled by the installer |
| `.tools/dev-media/en_vertical.mp4` (+ `words.json`) | any short vertical test clip | browser mock mode only |

```
pnpm install
pnpm tauri dev        # run the app
pnpm tauri build      # NSIS installer in src-tauri/target/release/bundle/nsis
.\scripts\release.ps1 # the same for publishing: keeps local folder names out of the exe
pnpm check            # type-check the frontend
```

Opening `http://127.0.0.1:1420` in a normal browser while `pnpm dev` runs starts a **mock mode** (fake backend,
test clip from `.tools/dev-media`) for UI work. Debug builds also have backend self-tests:

```
src-tauri/target/debug/capsmith.exe --transcribe-test <media> <model-id> [lang] [gpu]
src-tauri/target/debug/capsmith.exe --export-test <video> <out> [burn|alpha|matte] [codec] [cpu|nvenc]
```

Data lives in `%LOCALAPPDATA%\Capsmith\` (`models\`, `tools\ffmpeg\`, `data\` for settings/presets/autosaves, `cache\`).
Player volume and mute are remembered in settings.

Autosaves: a project saved as a `.capsmith` file is saved into that file automatically. A project that was never
saved has exactly one autosave per video (`data\autosave-<id of the video path>.capsmith`), replaced when the same
video is started over and removed once the project is saved. Autosaves from versions before this rule that were
superseded are moved to `data\old-autosaves`.

Projects are non-destructive: a `.capsmith` file stores the path to the media, never a copy. On
open (and when playback fails) the file is re-probed; if it was re-rendered, waveform, frame times
and detected cuts are refreshed and the player URL gets a new version tag (`?v=size-mtime`) so the
WebView can't show cached bytes. **Replace video** (film icon in the top bar) points the project at
another file and keeps all captions and styling (undo from the toast). The only copies Capsmith
makes are preview proxies in `cache\` for codecs WebView2 can't decode (ProRes, DNxHD...): keyed on
path+size+mtime, deleted after 7 days unused (folder capped at 4 GB), and clearable in
Settings → General.

### Driving the real app for tests

Set `CAPSMITH_DATA_DIR` to a scratch folder first, so tests never touch the real settings, autosaves and recent list
(link `models` into it to reuse downloaded models).

Run the debug build with WebView2 remote debugging and script it over the Chrome DevTools Protocol
(the dev server must be running, since debug builds load the UI from it):

```
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 src-tauri/target/debug/capsmith.exe
```

Then `http://127.0.0.1:9333/json` lists the page; `Runtime.evaluate`, `Input.dispatch*Event` and the `Media`
domain give full control and media-pipeline logs. Import the store via the exact module URL the page loaded
(see `performance.getEntriesByType('resource')`), or you get a second store instance.

## Licence

Copyright (C) 2026 notSignum

Capsmith is free software under the [GNU General Public License, version 3](LICENSE).

Additional permission under GNU GPL version 3 section 7: if you modify this program, or any covered work, by linking
or combining it with ONNX Runtime and Microsoft DirectML (or modified versions of those libraries), containing parts
covered by the terms of their licences, the licensors of this program grant you additional permission to convey the
resulting work.

Fonts, libraries, speech models and FFmpeg have their own licences, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
