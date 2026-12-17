// Command Dock support: syntax tokens with explanations, and the reverse path
// that folds a hand-edited command back into Settings.
import type { ACodec, Container, Settings, VCodec } from './types';
import { ACODEC_LABEL, CONTAINERS, VCODEC_LABEL } from './defs';
import { basename, dirname, extname, groupArgs, shq, stem, tokenize } from './util';

const FLAGS: Record<string, string> = {
  '-hide_banner': 'Suppress the build/configuration banner.',
  '-y': 'Overwrite the output file without asking.', '-n': 'Never overwrite; fail if the output exists.',
  '-i': 'Input file.', '-ss': 'Seek to this position. Before -i it seeks the input (fast); after -i it discards decoded output (exact).',
  '-to': 'Stop at this position.', '-t': 'Limit duration.', '-f': 'Force the container/format.',
  '-c:v': 'Video encoder. “copy” passes the stream through untouched.', '-c:a': 'Audio encoder. “copy” passes the stream through untouched.',
  '-c:s': 'Subtitle codec.', '-c': 'Codec for all streams.',
  '-crf': 'Constant Rate Factor: constant quality. Lower is better and larger; +6 roughly halves the size.',
  '-q:v': 'Fixed quality scale for the encoder.', '-b:v': 'Target video bitrate.', '-b:a': 'Audio bitrate.',
  '-minrate': 'Minimum bitrate (pins CBR together with -maxrate).', '-maxrate': 'Peak bitrate ceiling for the rate-control buffer.',
  '-bufsize': 'Decoder buffer size: how far the bitrate may swing around the target.',
  '-pass': 'Two-pass encoding: pass 1 analyses, pass 2 spends bits where they matter.', '-passlogfile': 'Where pass statistics are stored.',
  '-x265-params': 'Options passed straight to x265.', '-preset': 'Speed vs. compression efficiency. Slower presets give smaller files at the same quality.',
  '-tune': 'Tunes psychovisual settings for a content type.', '-pix_fmt': 'Pixel format: chroma subsampling and bit depth.',
  '-profile:v': 'Codec profile: limits the feature set for device compatibility.', '-level': 'Codec level: caps resolution, frame rate and bitrate.',
  '-g': 'Keyframe interval (GOP size) in frames.', '-keyint_min': 'Minimum keyframe interval.', '-sc_threshold': 'Scene-cut detection; 0 keeps keyframes on a fixed grid for segmenting.',
  '-r': 'Output frame rate.', '-fps_mode': 'Frame timing: cfr duplicates or drops frames for a constant rate; vfr passes timestamps through.',
  '-vf': 'Video filter chain, applied in order.', '-af': 'Audio filter chain, applied in order.', '-filter_complex': 'Filter graph with multiple inputs or outputs.',
  '-map': 'Select a stream for the output: input:type:index.', '-map_metadata': 'Copy global metadata from an input; -1 strips it all.',
  '-map_chapters': 'Copy chapters from an input; -1 removes them.', '-metadata': 'Set a metadata tag.', '-disposition': 'Mark a stream default, forced or attached picture.',
  '-movflags': '+faststart moves the index to the front so playback can start while downloading.',
  '-tag:v': 'FourCC tag. hvc1 makes HEVC play in QuickTime, Safari and iOS.', '-vendor': 'ProRes vendor ID; apl0 identifies as Apple.',
  '-an': 'Drop all audio.', '-vn': 'Drop all video.', '-sn': 'Drop all subtitles.', '-dn': 'Drop data streams.',
  '-ar': 'Audio sample rate in Hz.', '-ac': 'Number of audio channels.',
  '-avoid_negative_ts': 'Shift timestamps so a stream-copied cut starts at zero.', '-fflags': '+genpts regenerates missing timestamps; +igndts ignores broken decode timestamps.',
  '-hwaccel': 'Hardware-accelerated decoding.', '-allow_sw': 'Let VideoToolbox fall back to software when hardware is unavailable.',
  '-frames:v': 'Stop after this many video frames.', '-update': 'Write a single image, replacing it each frame.', '-start_number': 'First index of the numbered sequence.',
  '-loop': 'Animation loop count; 0 loops forever.', '-lossless': 'Lossless WebP.', '-compression_level': 'Encoder effort.', '-compression_algo': 'TIFF compression.',
  '-safe': 'Allow absolute paths in a concat list.', '-segment_time': 'Target length of each chunk.', '-reset_timestamps': 'Start every chunk at zero.', '-segment_start_number': 'Index of the first chunk.',
  '-hls_time': 'Target segment length in seconds.', '-hls_playlist_type': 'vod writes a complete, seekable playlist.', '-hls_segment_type': 'Segment container: MPEG-TS or fragmented MP4.',
  '-hls_segment_filename': 'Segment file pattern; %v is the variant index.', '-hls_flags': 'independent_segments: every segment starts with a keyframe.',
  '-master_pl_name': 'Name of the master playlist that lists all variants.', '-var_stream_map': 'Groups video and audio streams into variants.',
  '-seg_duration': 'DASH segment length in seconds.', '-use_template': 'Use SegmentTemplate in the manifest.', '-use_timeline': 'Use SegmentTimeline in the manifest.', '-adaptation_sets': 'Assign streams to DASH adaptation sets.',
  '-color_primaries': 'Tags the colour primaries.', '-color_trc': 'Tags the transfer characteristic.', '-colorspace': 'Tags the YUV matrix.',
  '-deadline': 'libvpx quality/speed deadline.', '-cpu-used': 'libvpx speed: higher is faster.', '-row-mt': 'Row-based multithreading for VP9.', '-copyts': 'Keep input timestamps.',
};
const FILTER_DOC: Record<string, string> = {
  scale: 'resize', crop: 'crop to a rectangle', pad: 'add borders to a canvas', setsar: 'reset pixel aspect', transpose: 'rotate 90°', hflip: 'mirror horizontally', vflip: 'mirror vertically',
  eq: 'brightness, contrast, saturation, gamma', colortemperature: 'white balance', lut3d: 'apply a 3D LUT', zscale: 'colourspace conversion', tonemap: 'HDR to SDR tone mapping', format: 'convert pixel format',
  bwdif: 'deinterlace', hqdn3d: 'denoise (fast)', nlmeans: 'denoise (non-local means)', unsharp: 'sharpen', cas: 'contrast adaptive sharpen', overlay: 'composite one stream over another',
  colorchannelmixer: 'adjust channels (opacity)', subtitles: 'burn in subtitles', ass: 'burn in ASS subtitles', drawtext: 'draw text or timecode', setpts: 'retime video', reverse: 'reverse video',
  minterpolate: 'motion-interpolate frames', fps: 'convert frame rate', split: 'duplicate the stream', palettegen: 'build an optimal 256-colour palette', paletteuse: 'map to the palette with dithering',
  gblur: 'gaussian blur', select: 'pick frames', tile: 'lay frames out in a grid', concat: 'join clips end to end', null: 'pass through',
  atempo: 'change speed, keep pitch', areverse: 'reverse audio', volume: 'gain', loudnorm: 'EBU R128 loudness normalization', dynaudnorm: 'dynamic normalizer', afade: 'audio fade',
  highpass: 'cut lows', lowpass: 'cut highs', silenceremove: 'trim silence', pan: 'remap channels', aformat: 'conform audio format',
};
const baseFlag = (f: string) => (FLAGS[f] ? f : f.replace(/^(-(?:c|b|q|tag|profile|frames|maxrate|bufsize|metadata|disposition|filter))(:[a-z]+)?(:\d+)*$/, (_m, a, b) => (FLAGS[a + (b ?? '')] ? a + (b ?? '') : a)));
export function flagDoc(flag: string): string {
  const b = baseFlag(flag);
  return FLAGS[b] ?? FLAGS[b.split(':')[0]] ?? (b.startsWith('-metadata') ? 'Set metadata on a specific stream.' : b.startsWith('-disposition') ? FLAGS['-disposition'] : b.startsWith('-b:v') ? FLAGS['-b:v'] : b.startsWith('-b:a') ? FLAGS['-b:a'] : 'FFmpeg option.');
}
export function filterDoc(graph: string): string {
  const names = [...new Set(graph.split(/[;,]/).map((x) => x.replace(/^(\[[^\]]*\])+/, '').split('=')[0].trim()).filter((x) => FILTER_DOC[x]))];
  return names.map((n) => `${n}: ${FILTER_DOC[n]}`).join('\n');
}

export type TokKind = 'bin' | 'flag' | 'value' | 'path' | 'filter' | 'num';
export interface Tok { text: string; kind: TokKind; tip: string }
export function highlight(bin: string, args: string[]): Tok[][] {
  const lines: Tok[][] = [[{ text: shq(bin), kind: 'bin', tip: 'The FFmpeg executable.' }]];
  const groups = groupArgs(args);
  groups.forEach((g, i) => {
    if (!g.flag) { lines.push([{ text: shq(g.value!), kind: 'path', tip: i === groups.length - 1 ? 'Output file. The extension selects the container.' : 'Output file.' }]); return; }
    const line: Tok[] = [{ text: g.flag, kind: 'flag', tip: flagDoc(g.flag) }];
    if (g.value !== null) {
      const f = g.flag; let kind: TokKind = 'value'; let tip = flagDoc(f);
      if (f === '-vf' || f === '-af' || f === '-filter_complex') { kind = 'filter'; tip = filterDoc(g.value) || tip; }
      else if (f === '-i' || f === '-passlogfile' || f === '-hls_segment_filename') { kind = 'path'; tip = f === '-i' ? 'Input file.' : tip; }
      else if (/^[-+]?\d[\d.:]*[kKmM]?$/.test(g.value)) kind = 'num';
      if (f === '-c:v' && g.value in VCODEC_LABEL) tip = VCODEC_LABEL[g.value as VCodec];
      if (f === '-c:a' && g.value in ACODEC_LABEL) tip = ACODEC_LABEL[g.value as ACodec];
      line.push({ text: shq(g.value), kind, tip });
    }
    lines.push(line);
  });
  return lines;
}

const kbps = (v: string): number => {
  const m = v.match(/^([\d.]+)\s*([kKmM]?)$/); if (!m) return 0;
  const n = parseFloat(m[1]); return m[2].toLowerCase() === 'm' ? n * 1000 : m[2] ? n : n / 1000;
};
const toSec = (v: string): number => {
  const p = v.split(':').map(Number); if (p.some(isNaN)) return 0;
  return p.reduce((a, b) => a * 60 + b, 0);
};
/**
 * Folds recognised options from a hand-edited command into `s` (mutates a copy
 * the caller provides). Returns the argument list without the executable.
 * Options the GUI has no control for are left for manual-override execution.
 */
export function applyCommand(text: string, s: Settings): string[] {
  const toks = tokenize(text); if (!toks.length) return [];
  const args = /^-/.test(toks[0]) ? toks : toks.slice(1);
  const groups = groupArgs(args); let seenInput = false; let sawSS = false; let sawTo = false; let ss = 0; let to = 0; let dur = 0;
  let sawVf = false; let faststart = false; let strip = false; let cfr = false; let hvc1 = false; let an = false; let fps = '';
  for (const g of groups) {
    const f = g.flag; const v = g.value ?? '';
    if (!f) continue;
    switch (f) {
      case '-i': seenInput = true; break;
      case '-y': s.output.overwrite = true; break;
      case '-n': s.output.overwrite = false; break;
      case '-ss': sawSS = true; ss = toSec(v); break;
      case '-to': sawTo = true; to = toSec(v); break;
      case '-t': dur = toSec(v); break;
      case '-c:v': case '-codec:v': case '-vcodec': if (v in VCODEC_LABEL) s.video.codec = v as VCodec; break;
      case '-c:a': case '-codec:a': case '-acodec': if (v in ACODEC_LABEL) s.audio.codec = v as ACodec; break;
      case '-crf': s.video.crf = Number(v) || 0; s.video.rateMode = 'crf'; break;
      case '-b:v': if (v !== '0') { s.video.bitrateK = Math.round(kbps(v)); if (s.video.rateMode === 'crf') s.video.rateMode = 'bitrate'; } break;
      case '-maxrate': s.video.maxrateK = Math.round(kbps(v)); break;
      case '-bufsize': s.video.bufsizeK = Math.round(kbps(v)); break;
      case '-preset': if (isNaN(Number(v))) s.video.preset = v; break;
      case '-tune': s.video.tune = v; break;
      case '-pix_fmt': s.video.pixFmt = v; break;
      case '-profile:v': if (s.video.codec.startsWith('prores')) { const n = Number(v); if (!isNaN(n)) s.video.proresProfile = n; } else s.video.profile = v; break;
      case '-level': s.video.level = v; break;
      case '-g': s.video.gop = Number(v) || 0; break;
      case '-r': fps = v; break;
      case '-fps_mode': cfr = v === 'cfr'; break;
      case '-tag:v': hvc1 = v === 'hvc1'; break;
      case '-b:a': s.audio.bitrateK = Math.round(kbps(v)); break;
      case '-ar': s.audio.sampleRate = v; break;
      case '-ac': s.audio.channels = v === '1' ? 'mono' : v === '2' ? 'stereo' : v === '6' ? '5.1' : s.audio.channels; break;
      case '-an': an = true; break;
      case '-movflags': faststart = v.includes('faststart'); break;
      case '-map_metadata': strip = v === '-1'; break;
      case '-vf': case '-filter_complex': sawVf = true; break;
      case '-metadata': {
        const i = v.indexOf('='); const k = v.slice(0, i); const val = v.slice(i + 1);
        if (k === 'title') s.meta.title = val; else if (k === 'artist') s.meta.artist = val; else if (k === 'copyright') s.meta.copyright = val; else if (k === 'comment') s.meta.comment = val;
        break;
      }
    }
  }
  if (!seenInput) return args;
  if (s.tool === 'transcode') {
    s.video.fps = fps; s.video.cfr = cfr; s.audio.disabled = an; s.meta.strip = strip;
    if (['mp4', 'mov', 'm4a'].includes(s.container)) s.meta.faststart = faststart;
    if (s.video.codec.includes('265') || s.video.codec.includes('hevc')) s.video.hvc1 = hvc1;
    if (!sawVf) s.filters.forEach((x) => { x.enabled = false; });
    if (sawSS || sawTo || dur) { s.trim.enabled = true; s.trim.in = ss; s.trim.out = sawTo ? to : dur ? ss + dur : 0; } else s.trim.enabled = false;
  }
  const last = groups[groups.length - 1];
  if (last && !last.flag && last.value && s.tool === 'transcode') {
    const ext = extname(last.value).slice(1).toLowerCase();
    const hit = (Object.keys(CONTAINERS) as Container[]).find((k) => CONTAINERS[k].ext === ext);
    if (hit) s.container = hit;
    s.output.dir = dirname(last.value); s.output.name = stem(basename(last.value));
  }
  return args;
}
export const sameArgs = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
