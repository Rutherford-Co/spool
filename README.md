# Spool

A pro FFmpeg workstation for macOS. Every control compiles to real `ffmpeg` / `ffprobe` arguments, shown live in the Command Dock.

![macOS 12+](https://img.shields.io/badge/macOS-12%2B-6D28D9?style=for-the-badge&logo=apple&logoColor=white) ![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white) ![FFmpeg](https://img.shields.io/badge/powered%20by-FFmpeg-007808?style=for-the-badge&logo=ffmpeg&logoColor=white)

[![License: MIT](https://img.shields.io/badge/License-MIT-8B5CF6?style=for-the-badge&logo=opensourceinitiative&logoColor=white)](LICENSE) [![Electron](https://img.shields.io/badge/Built%20with-Electron-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/) [![TypeScript](https://img.shields.io/badge/Code-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/) [![React](https://img.shields.io/badge/UI-React-087EA4?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/) [![Vite](https://img.shields.io/badge/Build-Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)

![Spool interface showing an A/B preview and HLS package controls](spool-UI-image.jpeg)

*HLS package view · Linux preview*


## Features

**Media and inspection.** Add or drop video and audio into the media bin. Probe the container, streams, codecs and chapters with FFprobe and copy probe data as JSON.

**Viewer and timeline.** Play the source, compare source and output with an A/B swipe, and use frame stepping, In/Out ranges, split markers and chapter markers. The output preview is an FFmpeg-rendered frame refreshed while paused.

**Transcode and remux.** Choose a compatible container and codecs, including stream copy, H.264, HEVC, ProRes, AV1 and VP9 where available. Control quality, bitrate, two-pass or target size, frame rate and keyframes; use VideoToolbox encoders where supported.

**Retime and filters.** Adjust speed, reverse or interpolate. Stack and reorder resize, crop, pad, rotate, flip, color, temperature, 3D LUT, HDR-to-SDR tone mapping, deinterlace, denoise and sharpen filters. Add image watermarks, burned subtitles or timecode.

**Audio, tracks and metadata.** Set codec and sample options, loudness, gain, fades, high/low-pass filters or silence trimming. Extract or strip audio; select tracks, add external audio or subtitles, and edit language, disposition, metadata and chapters.

**Specialized outputs.** Make GIFs, animated WebP, still frames, image sequences and contact sheets; package HLS or DASH renditions; split by duration, count, chapters or markers; and concatenate with lossless or re-encode modes.

**Presets, queue and command.** Start with Apple ProRes, Web/Social, Broadcast, Lossless Archival, GIF/WebP or Audio Mastering presets, or save custom presets. Queue jobs, control parallelism, pause, resume or cancel and monitor progress. The Command Dock shows the generated FFmpeg command live; edit it manually, copy it or export a shell script.

## Install and run

Spool targets macOS 12+ and needs Node.js 20+ and FFmpeg/FFprobe. To build from source, clone this repository (access is required), install dependencies and launch:

```sh
git clone https://github.com/Rutherford-Co/spool.git
cd spool
brew install ffmpeg
npm install
npm run dev
```

The FFmpeg command above uses Homebrew; Spool also finds MacPorts and PATH installations. Choose binaries under Output > FFmpeg if needed. `npm run dev` starts Vite and Electron; `npm start` builds and launches the app instead.

To package a local macOS build, run `npm run dist`. Electron Builder writes DMG and ZIP artifacts to `release/`. The default build is unsigned; signing and notarization require a configured Developer ID.

## First export

Add or drop media and select an item; check its streams in Probe. Choose a preset or configure Video, Audio, Filters, Tracks and Output, and set a trim range if needed. Check the preview and generated command, then choose a destination and filename. Export the selected item or add jobs to the queue and start it; monitor progress in the queue and console.

## Developer commands

Requirements: macOS 12+, Node 20+, and FFmpeg (`brew install ffmpeg`). Spool finds Homebrew, MacPorts and PATH installs; you can also point it at any binary under Output ▸ FFmpeg.

```sh
npm install
npm run dev        # Vite HMR + Electron
npm start          # production build, then launch
npm run dist       # release/Spool-1.0.0-*.dmg (unsigned; right-click ▸ Open the first time)
npm test           # 45 unit tests + 18 integration tests that execute generated commands on your ffmpeg
npm run typecheck
```

Files passed on the command line (or dropped on the Dock icon) open at launch. `--do='["Preset: Fit to 25 MB","Export Selected"]'` runs Command Palette entries at launch for scripted use.

## Layout

| Pane | What it holds |
| --- | --- |
| Left | Media bin, batch queue with progress rings, preset library (ProRes, Web/Social, Broadcast, Lossless Archival, GIF/WebP, Audio Mastering, Custom) |
| Center | Viewer (Source / A-B wipe / Output, crop box, safe and aspect guides), timeline (waveform, In/Out, split and chapter markers), Command Dock, console drawer |
| Right | Inspector: Probe, Video, Audio, Filters, Tracks, Output |

## Shortcuts

`Space` play/pause · `J` `K` `L` shuttle · `←` `→` frame step (`⇧` ×10) · `I` `O` In/Out · `⌥X` clear trim · `B` split marker · `M` chapter marker · `↑` `↓` select media · `⌘O` add · `⌘E` export · `⇧⌘E` queue · `⌘↩` start queue · `⌘K` palette · `⌘1`–`⌘6` inspector tabs · `⇧⌘Y` console · `⇧⌘C` copy command · `⇧⌘S` export `.sh`

## Architecture

```
src/engine/      Pure TypeScript, no Node or DOM. UI state in, argument arrays out.
  types.ts       Settings, MediaInfo, Plan
  defs.ts        Containers, codecs, filter schema (drives engine defaults and inspector UI), presets
  graph.ts       Filtergraph builder: linear chains, labelled branches, -vf vs -filter_complex
  command.ts     buildPlan(): transcode, 2-pass, target size, trim, mapping, and every tool
  dock.ts        Syntax tokens + flag explanations; applyCommand() folds hand edits back into Settings
  probe.ts       ffprobe JSON normalizer, capability parser, -progress parser
  util.ts        Paths, timecode, filter-value escaping, POSIX quoting and tokenizing
electron/        main.ts (job runner, media:// range server, ffprobe, dialogs, menu), preload.ts
src/ui/          React renderer: store, viewer, timeline, dock, inspector, palette
tests/           unit/ (deterministic argument output), integration/ (real ffmpeg)
```

### Rules the engine enforces

- **Stream copy vs processing.** `-c:v copy` with active filters, speed, reverse, interpolation, a frame-rate change or a frame-accurate trim switches to an encoder and says why. Same for `-c:a copy` with audio processing.
- **Trim.** Lossless Keyframe Cut is `-ss/-to` before `-i` with `-c copy -avoid_negative_ts make_zero`. Frame-accurate cuts seek the input, except when subtitles or timecode are burned in, where the seek moves after `-i` so cue timing holds.
- **Target file size.** Video bitrate = target × 0.95 ÷ duration − audio, two-pass where the encoder supports it. An impossible target is an error, not a bad file.
- **Containers.** Codec/container pairs that cannot mux are errors. MP3, WAV and FLAC take one audio stream. Subtitles become `mov_text`, `webvtt` or copy depending on the container.
- **Graphs.** A stack with one input stays `-vf` (blurred pad and GIF palettes use internal labels). Watermarks add an input and promote the graph to `-filter_complex` with `-map [vout]`.
- **Escaping.** File paths inside filters are escaped at both filtergraph levels; the integration suite runs from a directory named `spool it's [t]; a,b: …`.
- **Capabilities.** `ffmpeg -encoders` / `-filters` are read at launch; anything your build lacks is flagged before the job runs.
- **Manual edits.** Recognised options flow back into the inspector. If the edited command still differs from what the inspector generates, the job runs exactly as typed (“Manual override”) until you revert.

## Notes

- The viewer plays the source file. The Output side is a frame rendered by FFmpeg with your filter stack, refreshed when paused. Sources Chromium cannot decode (ProRes, some MKV/HEVC) get a temporary 720p proxy for viewing only; exports always read the original.
- Reverse shuttle (`J`) steps the playhead, since HTML video has no reverse playback.
- Pause/resume uses `SIGSTOP`/`SIGCONT`.
- For notarized distribution add your Developer ID to `build.mac` in `package.json`, with `hardenedRuntime` and `build/entitlements.mac.plist`.
  
