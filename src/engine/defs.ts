import type { ACodec, Container, FilterItem, FilterType, MediaInfo, Settings, Tool, TrackSel, VCodec } from './types';
import { uid } from './util';

export interface ContainerDef {
  ext: string; label: string; audioOnly: boolean;
  v: VCodec[]; a: ACodec[]; defV: VCodec; defA: ACodec;
  /** Source codec names (ffprobe) that may be stream-copied into this container */
  copyV: string[] | '*'; copyA: string[] | '*';
  subs: 'mov_text' | 'copy' | 'webvtt' | null;
}
const X: VCodec[] = ['libx264', 'h264_videotoolbox', 'libx265', 'hevc_videotoolbox'];
export const CONTAINERS: Record<Container, ContainerDef> = {
  mp4: { ext: 'mp4', label: 'MP4', audioOnly: false, v: ['copy', ...X, 'libsvtav1', 'libvpx-vp9'], a: ['copy', 'aac', 'alac', 'libmp3lame', 'libopus', 'flac', 'ac3', 'eac3'], defV: 'libx264', defA: 'aac', copyV: ['h264', 'hevc', 'av1', 'vp9', 'mpeg4', 'mpeg2video'], copyA: ['aac', 'alac', 'mp3', 'opus', 'flac', 'ac3', 'eac3'], subs: 'mov_text' },
  mov: { ext: 'mov', label: 'QuickTime MOV', audioOnly: false, v: ['copy', ...X, 'prores_ks', 'prores_videotoolbox'], a: ['copy', 'aac', 'alac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'ac3', 'eac3', 'libmp3lame'], defV: 'libx264', defA: 'aac', copyV: '*', copyA: '*', subs: 'mov_text' },
  mkv: { ext: 'mkv', label: 'Matroska MKV', audioOnly: false, v: ['copy', ...X, 'prores_ks', 'prores_videotoolbox', 'libsvtav1', 'libvpx-vp9'], a: ['copy', 'aac', 'alac', 'libmp3lame', 'libopus', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'ac3', 'eac3'], defV: 'libx264', defA: 'aac', copyV: '*', copyA: '*', subs: 'copy' },
  webm: { ext: 'webm', label: 'WebM', audioOnly: false, v: ['copy', 'libvpx-vp9', 'libsvtav1'], a: ['copy', 'libopus'], defV: 'libvpx-vp9', defA: 'libopus', copyV: ['vp8', 'vp9', 'av1'], copyA: ['opus', 'vorbis'], subs: 'webvtt' },
  avi: { ext: 'avi', label: 'AVI', audioOnly: false, v: ['copy', 'libx264'], a: ['copy', 'libmp3lame', 'ac3', 'pcm_s16le'], defV: 'libx264', defA: 'libmp3lame', copyV: '*', copyA: ['mp3', 'ac3', 'pcm_s16le', 'aac'], subs: null },
  ts: { ext: 'ts', label: 'MPEG-TS', audioOnly: false, v: ['copy', ...X], a: ['copy', 'aac', 'ac3', 'eac3', 'libmp3lame'], defV: 'libx264', defA: 'aac', copyV: ['h264', 'hevc', 'mpeg2video'], copyA: ['aac', 'ac3', 'eac3', 'mp3', 'mp2'], subs: null },
  mxf: { ext: 'mxf', label: 'MXF', audioOnly: false, v: ['copy', 'libx264', 'prores_ks'], a: ['copy', 'pcm_s16le', 'pcm_s24le'], defV: 'libx264', defA: 'pcm_s24le', copyV: ['h264', 'mpeg2video', 'prores', 'dnxhd'], copyA: ['pcm_s16le', 'pcm_s24le'], subs: null },
  mp3: { ext: 'mp3', label: 'MP3', audioOnly: true, v: [], a: ['copy', 'libmp3lame'], defV: 'copy', defA: 'libmp3lame', copyV: [], copyA: ['mp3'], subs: null },
  m4a: { ext: 'm4a', label: 'M4A', audioOnly: true, v: [], a: ['copy', 'aac', 'alac'], defV: 'copy', defA: 'aac', copyV: [], copyA: ['aac', 'alac'], subs: null },
  wav: { ext: 'wav', label: 'WAV', audioOnly: true, v: [], a: ['copy', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le'], defV: 'copy', defA: 'pcm_s24le', copyV: [], copyA: ['pcm_s16le', 'pcm_s24le', 'pcm_f32le'], subs: null },
  flac: { ext: 'flac', label: 'FLAC', audioOnly: true, v: [], a: ['copy', 'flac'], defV: 'copy', defA: 'flac', copyV: [], copyA: ['flac'], subs: null },
  ogg: { ext: 'ogg', label: 'Ogg', audioOnly: true, v: [], a: ['copy', 'libopus', 'flac'], defV: 'copy', defA: 'libopus', copyV: [], copyA: ['opus', 'vorbis', 'flac'], subs: null },
};

export const VCODEC_LABEL: Record<VCodec, string> = {
  copy: 'Stream Copy (no re-encode)', libx264: 'H.264 · x264', h264_videotoolbox: 'H.264 · VideoToolbox',
  libx265: 'HEVC · x265', hevc_videotoolbox: 'HEVC · VideoToolbox', prores_ks: 'Apple ProRes · prores_ks',
  prores_videotoolbox: 'Apple ProRes · VideoToolbox', libsvtav1: 'AV1 · SVT-AV1', 'libvpx-vp9': 'VP9 · libvpx',
};
export const ACODEC_LABEL: Record<ACodec, string> = {
  copy: 'Stream Copy', aac: 'AAC', alac: 'Apple Lossless (ALAC)', libmp3lame: 'MP3 · LAME', libopus: 'Opus', flac: 'FLAC',
  pcm_s16le: 'PCM 16-bit', pcm_s24le: 'PCM 24-bit', pcm_f32le: 'PCM 32-bit float', ac3: 'Dolby Digital (AC-3)', eac3: 'Dolby Digital Plus (E-AC-3)',
};
export const LOSSY_AUDIO: ACodec[] = ['aac', 'libmp3lame', 'libopus', 'ac3', 'eac3'];
export const PRORES_PROFILES = ['Proxy', 'LT', '422', '422 HQ', '4444', '4444 XQ'];
export const PRORES_VT = ['proxy', 'lt', 'standard', 'hq', '4444', 'xq'];
export const X_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'];
export const TUNES = ['', 'film', 'animation', 'grain', 'zerolatency'];
export const PIX_FMTS = ['auto', 'yuv420p', 'yuv422p', 'yuv444p', 'yuv420p10le', 'yuv422p10le', 'yuv444p10le', 'yuva444p10le', 'p010le', 'nv12'];
export const TOOL_LABEL: Record<Tool, string> = {
  transcode: 'Transcode / Remux', gif: 'Animated GIF', webp: 'Animated WebP', frame: 'Export Frame', sequence: 'Image Sequence',
  contact: 'Contact Sheet', hls: 'HLS Package', dash: 'DASH Package', extractAudio: 'Extract Audio Tracks', concat: 'Concatenate', split: 'Split',
};
export const CRF_RANGE: Partial<Record<VCodec, [number, number, number]>> = {
  libx264: [0, 51, 20], libx265: [0, 51, 24], libsvtav1: [0, 63, 32], 'libvpx-vp9': [0, 63, 31],
};
export const isVT = (c: string) => c.endsWith('_videotoolbox');
export const isProRes = (c: string) => c.startsWith('prores');
export const supports2Pass = (c: VCodec) => c === 'libx264' || c === 'libx265' || c === 'libvpx-vp9';

// ---------- filter schema (drives both the engine defaults and the inspector UI) ----------
export type FieldKind = 'num' | 'sel' | 'bool' | 'color' | 'file' | 'text' | 'anchor';
export interface Field {
  k: string; label: string; kind: FieldKind; def: any;
  min?: number; max?: number; step?: number; unit?: string;
  opts?: [string, string][]; ext?: string[]; show?: (p: Record<string, any>) => boolean;
}
export interface FilterDef { type: FilterType; label: string; group: 'Geometry' | 'Color & Restoration' | 'Compositing & Overlays'; ff: string; fields: Field[] }
const ANCHORS: [string, string][] = [['tl', 'Top Left'], ['tc', 'Top'], ['tr', 'Top Right'], ['ml', 'Left'], ['mc', 'Center'], ['mr', 'Right'], ['bl', 'Bottom Left'], ['bc', 'Bottom'], ['br', 'Bottom Right']];
export const FILTERS: FilterDef[] = [
  { type: 'scale', label: 'Scale / Resize', group: 'Geometry', ff: 'scale', fields: [
    { k: 'w', label: 'Width', kind: 'num', def: 1920, min: 0, max: 16384, step: 2, unit: 'px' },
    { k: 'h', label: 'Height', kind: 'num', def: 0, min: 0, max: 16384, step: 2, unit: 'px' },
    { k: 'lock', label: 'Lock Aspect', kind: 'bool', def: true },
    { k: 'noUpscale', label: 'Prevent Upscale', kind: 'bool', def: true },
    { k: 'algo', label: 'Algorithm', kind: 'sel', def: 'lanczos', opts: [['lanczos', 'Lanczos'], ['bicubic', 'Bicubic'], ['spline', 'Spline'], ['bilinear', 'Bilinear'], ['neighbor', 'Nearest Neighbor']] },
  ] },
  { type: 'crop', label: 'Crop', group: 'Geometry', ff: 'crop', fields: [
    { k: 'w', label: 'Width', kind: 'num', def: 1280, min: 2, max: 16384, step: 2, unit: 'px' },
    { k: 'h', label: 'Height', kind: 'num', def: 720, min: 2, max: 16384, step: 2, unit: 'px' },
    { k: 'x', label: 'X', kind: 'num', def: 0, min: 0, max: 16384, step: 2, unit: 'px' },
    { k: 'y', label: 'Y', kind: 'num', def: 0, min: 0, max: 16384, step: 2, unit: 'px' },
  ] },
  { type: 'pad', label: 'Pad / Letterbox', group: 'Geometry', ff: 'pad', fields: [
    { k: 'w', label: 'Canvas Width', kind: 'num', def: 1080, min: 2, max: 16384, step: 2, unit: 'px' },
    { k: 'h', label: 'Canvas Height', kind: 'num', def: 1920, min: 2, max: 16384, step: 2, unit: 'px' },
    { k: 'mode', label: 'Fill', kind: 'sel', def: 'blur', opts: [['color', 'Solid Color'], ['blur', 'Blurred Background']] },
    { k: 'color', label: 'Color', kind: 'color', def: '#000000', show: (p) => p.mode === 'color' },
    { k: 'blur', label: 'Blur Radius', kind: 'num', def: 24, min: 2, max: 100, step: 1, show: (p) => p.mode === 'blur' },
  ] },
  { type: 'rotate', label: 'Rotate', group: 'Geometry', ff: 'transpose', fields: [
    { k: 'angle', label: 'Angle', kind: 'sel', def: '90', opts: [['90', '90° Clockwise'], ['270', '90° Counter-clockwise'], ['180', '180°']] },
  ] },
  { type: 'flip', label: 'Flip', group: 'Geometry', ff: 'hflip', fields: [
    { k: 'h', label: 'Horizontal', kind: 'bool', def: true },
    { k: 'v', label: 'Vertical', kind: 'bool', def: false },
  ] },
  { type: 'eq', label: 'Color Adjust', group: 'Color & Restoration', ff: 'eq', fields: [
    { k: 'brightness', label: 'Brightness', kind: 'num', def: 0, min: -1, max: 1, step: 0.01 },
    { k: 'contrast', label: 'Contrast', kind: 'num', def: 1, min: 0, max: 3, step: 0.01 },
    { k: 'saturation', label: 'Saturation', kind: 'num', def: 1, min: 0, max: 3, step: 0.01 },
    { k: 'gamma', label: 'Gamma', kind: 'num', def: 1, min: 0.1, max: 4, step: 0.01 },
  ] },
  { type: 'temperature', label: 'Color Temperature', group: 'Color & Restoration', ff: 'colortemperature', fields: [
    { k: 'kelvin', label: 'Temperature', kind: 'num', def: 6500, min: 1000, max: 15000, step: 50, unit: 'K' },
    { k: 'mix', label: 'Mix', kind: 'num', def: 1, min: 0, max: 1, step: 0.01 },
  ] },
  { type: 'lut3d', label: '3D LUT', group: 'Color & Restoration', ff: 'lut3d', fields: [
    { k: 'file', label: 'LUT File', kind: 'file', def: '', ext: ['cube', '3dl', 'dat', 'm3d', 'csp'] },
    { k: 'interp', label: 'Interpolation', kind: 'sel', def: 'tetrahedral', opts: [['tetrahedral', 'Tetrahedral'], ['trilinear', 'Trilinear'], ['nearest', 'Nearest']] },
  ] },
  { type: 'tonemap', label: 'HDR → SDR Tone Map', group: 'Color & Restoration', ff: 'tonemap', fields: [
    { k: 'algo', label: 'Operator', kind: 'sel', def: 'hable', opts: [['hable', 'Hable (filmic)'], ['mobius', 'Mobius'], ['reinhard', 'Reinhard'], ['clip', 'Clip']] },
    { k: 'npl', label: 'Nominal Peak', kind: 'num', def: 100, min: 50, max: 1000, step: 10, unit: 'nits' },
    { k: 'desat', label: 'Desaturation', kind: 'num', def: 0, min: 0, max: 10, step: 0.1 },
  ] },
  { type: 'deinterlace', label: 'Deinterlace (bwdif)', group: 'Color & Restoration', ff: 'bwdif', fields: [
    { k: 'mode', label: 'Output', kind: 'sel', def: 'send_frame', opts: [['send_frame', 'One frame per frame'], ['send_field', 'One frame per field (2× rate)']] },
    { k: 'parity', label: 'Field Order', kind: 'sel', def: 'auto', opts: [['auto', 'Auto'], ['tff', 'Top First'], ['bff', 'Bottom First']] },
  ] },
  { type: 'denoise', label: 'Denoise', group: 'Color & Restoration', ff: 'hqdn3d', fields: [
    { k: 'method', label: 'Method', kind: 'sel', def: 'hqdn3d', opts: [['hqdn3d', 'hqdn3d (fast)'], ['nlmeans', 'NL-Means (slow, best)']] },
    { k: 'strength', label: 'Strength', kind: 'num', def: 4, min: 0.5, max: 12, step: 0.5 },
  ] },
  { type: 'sharpen', label: 'Sharpen', group: 'Color & Restoration', ff: 'unsharp', fields: [
    { k: 'method', label: 'Method', kind: 'sel', def: 'unsharp', opts: [['unsharp', 'Unsharp Mask'], ['cas', 'Contrast Adaptive (CAS)']] },
    { k: 'amount', label: 'Amount', kind: 'num', def: 0.8, min: 0, max: 2, step: 0.05 },
  ] },
  { type: 'watermark', label: 'Image / Watermark', group: 'Compositing & Overlays', ff: 'overlay', fields: [
    { k: 'file', label: 'Image', kind: 'file', def: '', ext: ['png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff', 'bmp'] },
    { k: 'anchor', label: 'Position', kind: 'anchor', def: 'br', opts: ANCHORS },
    { k: 'margin', label: 'Margin', kind: 'num', def: 32, min: 0, max: 1000, step: 1, unit: 'px' },
    { k: 'scale', label: 'Size', kind: 'num', def: 15, min: 1, max: 100, step: 1, unit: '% W' },
    { k: 'opacity', label: 'Opacity', kind: 'num', def: 0.85, min: 0, max: 1, step: 0.01 },
  ] },
  { type: 'subtitles', label: 'Burn-in Subtitles', group: 'Compositing & Overlays', ff: 'subtitles', fields: [
    { k: 'file', label: 'Subtitle File', kind: 'file', def: '', ext: ['srt', 'ass', 'ssa', 'vtt'] },
    { k: 'restyle', label: 'Custom Style', kind: 'bool', def: false },
    { k: 'font', label: 'Font', kind: 'text', def: 'Helvetica Neue', show: (p) => p.restyle },
    { k: 'size', label: 'Size', kind: 'num', def: 22, min: 6, max: 120, step: 1, show: (p) => p.restyle },
    { k: 'color', label: 'Color', kind: 'color', def: '#FFFFFF', show: (p) => p.restyle },
    { k: 'outline', label: 'Outline', kind: 'num', def: 1.5, min: 0, max: 8, step: 0.5, show: (p) => p.restyle },
  ] },
  { type: 'timecode', label: 'Timecode Burn-in', group: 'Compositing & Overlays', ff: 'drawtext', fields: [
    { k: 'start', label: 'Start TC', kind: 'text', def: '00:00:00:00' },
    { k: 'anchor', label: 'Position', kind: 'anchor', def: 'bc', opts: ANCHORS },
    { k: 'size', label: 'Size', kind: 'num', def: 36, min: 8, max: 200, step: 1, unit: 'px' },
    { k: 'color', label: 'Color', kind: 'color', def: '#FFFFFF' },
    { k: 'box', label: 'Backing Box', kind: 'bool', def: true },
  ] },
];
export const filterDef = (t: FilterType) => FILTERS.find((f) => f.type === t)!;
export function newFilter(type: FilterType, overrides: Record<string, any> = {}): FilterItem {
  const p: Record<string, any> = {};
  for (const f of filterDef(type).fields) p[f.k] = f.def;
  return { id: uid('f'), type, enabled: true, p: { ...p, ...overrides } };
}

// ---------- defaults ----------
export function defaultSettings(): Settings {
  return {
    tool: 'transcode', container: 'mp4',
    video: { codec: 'libx264', rateMode: 'crf', crf: 20, vtQuality: 65, bitrateK: 6000, maxrateK: 0, bufsizeK: 0, targetMB: 25, preset: 'medium', tune: '', pixFmt: 'yuv420p', profile: '', level: '', gop: 0, fps: '', cfr: false, hvc1: true, proresProfile: 3, alpha: false, hwDecode: false },
    audio: { codec: 'aac', bitrateK: 192, sampleRate: 'source', channels: 'source', disabled: false, loudness: 'off', lufs: -16, truePeak: -1.5, lra: 11, gainDb: 0, fadeIn: 0, fadeOut: 0, highpass: 0, lowpass: 0, silenceTrim: false, silenceDb: -50 },
    trim: { enabled: false, in: 0, out: 0, mode: 'accurate' },
    markers: [], speed: 1, reverse: false, interpolate: { enabled: false, fps: 60 },
    filters: [], tracks: [], externals: [],
    meta: { title: '', artist: '', copyright: '', comment: '', creationTime: '', strip: false, fixTimestamps: false, writeChapters: true, faststart: true },
    output: { dir: '', name: '', overwrite: true },
    gif: { fps: 15, width: 480, loop: 0, dither: 'bayer', bayerScale: 3, statsMode: 'diff' },
    webp: { fps: 20, width: 640, loop: 0, quality: 75, lossless: false },
    frame: { format: 'png', time: 0 },
    sequence: { format: 'png', fps: 0 },
    contact: { cols: 4, rows: 4, width: 1920, timestamps: true, format: 'jpg' },
    stream: { segment: 6, hlsType: 'mpegts', ladder: [
      { height: 1080, videoK: 5000, audioK: 192, on: true }, { height: 720, videoK: 2800, audioK: 128, on: true },
      { height: 480, videoK: 1400, audioK: 128, on: true }, { height: 360, videoK: 800, audioK: 96, on: false },
    ] },
    split: { mode: 'duration', seconds: 60, count: 4 },
    concat: { mode: 'demuxer', inputs: [] },
    extraArgs: '',
  };
}

export function tracksFor(m: MediaInfo): TrackSel[] {
  const letter = { video: 'v', audio: 'a', subtitle: 's', attachment: 't', data: 'd' } as const;
  return m.streams.map((s) => ({
    key: `${letter[s.type]}:${s.typeIndex}`, type: s.type, typeIndex: s.typeIndex,
    enabled: s.type !== 'data' && !s.attachedPic && s.type !== 'attachment',
    language: s.language, title: s.title, isDefault: s.isDefault, isForced: s.isForced,
  }));
}

/** Picks codecs the container can hold, keeping the current choice where it is legal. */
export function fitCodecs(s: Settings): void {
  const c = CONTAINERS[s.container];
  if (!c.audioOnly && !c.v.includes(s.video.codec)) s.video.codec = c.defV;
  if (!c.a.includes(s.audio.codec)) s.audio.codec = c.defA;
}

// ---------- presets ----------
export interface Preset { id: string; name: string; category: string; desc: string; apply: (s: Settings, m: MediaInfo | null) => void }
const base = (s: Settings, container: Container, v: VCodec, a: ACodec) => { s.tool = 'transcode'; s.container = container; s.video.codec = v; s.audio.codec = a; s.audio.disabled = false; };
const prores = (i: number, alpha = false): Preset['apply'] => (s) => {
  base(s, 'mov', 'prores_ks', 'pcm_s24le'); s.video.proresProfile = i; s.video.alpha = alpha; s.video.pixFmt = 'auto';
};
const sized = (mb: number): Preset['apply'] => (s) => {
  base(s, 'mp4', 'libx264', 'aac'); s.video.rateMode = 'size'; s.video.targetMB = mb; s.video.preset = 'slow'; s.video.pixFmt = 'yuv420p'; s.audio.bitrateK = 96;
  s.filters = s.filters.filter((f) => f.type !== 'scale'); s.filters.push(newFilter('scale', { w: 1280, h: 0 }));
};
const audio = (container: Container, a: ACodec, k: number, lufs: number | null): Preset['apply'] => (s) => {
  s.tool = 'transcode'; s.container = container; s.audio.codec = a; s.audio.bitrateK = k; s.audio.disabled = false;
  s.audio.loudness = lufs === null ? 'off' : 'loudnorm'; if (lufs !== null) { s.audio.lufs = lufs; s.audio.truePeak = lufs <= -23 ? -2 : -1; s.audio.lra = lufs <= -23 ? 7 : 11; }
};
export const PRESETS: Preset[] = [
  { id: 'pr-proxy', name: 'ProRes 422 Proxy', category: 'Apple ProRes', desc: 'Offline editing proxy · 10-bit 4:2:2', apply: prores(0) },
  { id: 'pr-lt', name: 'ProRes 422 LT', category: 'Apple ProRes', desc: 'Light editing codec · 10-bit 4:2:2', apply: prores(1) },
  { id: 'pr-422', name: 'ProRes 422', category: 'Apple ProRes', desc: 'Standard mezzanine · 10-bit 4:2:2', apply: prores(2) },
  { id: 'pr-hq', name: 'ProRes 422 HQ', category: 'Apple ProRes', desc: 'Mastering quality · 10-bit 4:2:2', apply: prores(3) },
  { id: 'pr-4444', name: 'ProRes 4444 + Alpha', category: 'Apple ProRes', desc: '4:4:4:4 with alpha channel', apply: prores(4, true) },
  { id: 'pr-xq', name: 'ProRes 4444 XQ', category: 'Apple ProRes', desc: 'Highest quality 4:4:4', apply: prores(5) },

  { id: 'web-h264', name: 'H.264 Web 1080p', category: 'Web / Social', desc: 'CRF 20 · faststart · AAC 192k', apply: (s) => { base(s, 'mp4', 'libx264', 'aac'); s.video.rateMode = 'crf'; s.video.crf = 20; s.video.preset = 'slow'; s.video.pixFmt = 'yuv420p'; s.meta.faststart = true; s.audio.bitrateK = 192; s.filters = s.filters.filter((f) => f.type !== 'scale'); s.filters.push(newFilter('scale', { w: 1920, h: 0 })); } },
  { id: 'web-hevc', name: 'HEVC for Apple Devices', category: 'Web / Social', desc: 'x265 CRF 23 · hvc1 tag · 10-bit', apply: (s) => { base(s, 'mp4', 'libx265', 'aac'); s.video.rateMode = 'crf'; s.video.crf = 23; s.video.preset = 'medium'; s.video.pixFmt = 'yuv420p10le'; s.video.hvc1 = true; s.audio.bitrateK = 192; } },
  { id: 'web-vt', name: 'HEVC VideoToolbox (Fast)', category: 'Web / Social', desc: 'Hardware encode · hvc1 · 8 Mb/s', apply: (s) => { base(s, 'mp4', 'hevc_videotoolbox', 'aac'); s.video.rateMode = 'bitrate'; s.video.bitrateK = 8000; s.video.pixFmt = 'auto'; s.video.hvc1 = true; } },
  { id: 'web-vertical', name: 'Vertical 9:16 (Blurred Fill)', category: 'Web / Social', desc: '1080×1920 for Reels, Shorts, TikTok', apply: (s) => { base(s, 'mp4', 'libx264', 'aac'); s.video.rateMode = 'crf'; s.video.crf = 20; s.video.pixFmt = 'yuv420p'; s.filters = s.filters.filter((f) => f.type !== 'pad' && f.type !== 'scale'); s.filters.push(newFilter('pad', { w: 1080, h: 1920, mode: 'blur' })); } },
  { id: 'web-10', name: 'Fit to 10 MB', category: 'Web / Social', desc: '2-pass H.264 sized for chat uploads', apply: sized(10) },
  { id: 'web-25', name: 'Fit to 25 MB', category: 'Web / Social', desc: '2-pass H.264 sized for email', apply: sized(25) },
  { id: 'web-50', name: 'Fit to 50 MB', category: 'Web / Social', desc: '2-pass H.264 sized for messaging', apply: sized(50) },
  { id: 'web-av1', name: 'AV1 Web', category: 'Web / Social', desc: 'SVT-AV1 CRF 32 · Opus 128k', apply: (s) => { base(s, 'mp4', 'libsvtav1', 'libopus'); s.video.rateMode = 'crf'; s.video.crf = 32; s.video.preset = 'medium'; s.video.pixFmt = 'yuv420p10le'; s.audio.bitrateK = 128; } },
  { id: 'web-vp9', name: 'VP9 WebM', category: 'Web / Social', desc: 'Constant quality 31 · Opus 128k', apply: (s) => { base(s, 'webm', 'libvpx-vp9', 'libopus'); s.video.rateMode = 'crf'; s.video.crf = 31; s.video.preset = 'medium'; s.video.pixFmt = 'yuv420p'; s.audio.bitrateK = 128; } },

  { id: 'bc-hq', name: 'ProRes 422 HQ · R128', category: 'Broadcast', desc: 'MOV master · PCM 24-bit 48 kHz · −23 LUFS', apply: (s, m) => { prores(3)(s, m); s.audio.sampleRate = '48000'; s.audio.loudness = 'loudnorm'; s.audio.lufs = -23; s.audio.truePeak = -2; s.audio.lra = 7; s.video.cfr = true; } },
  { id: 'bc-ts', name: 'H.264 MPEG-TS CBR', category: 'Broadcast', desc: '15 Mb/s CBR · closed GOP · AC-3', apply: (s) => { base(s, 'ts', 'libx264', 'ac3'); s.video.rateMode = 'cbr'; s.video.bitrateK = 15000; s.video.profile = 'high'; s.video.pixFmt = 'yuv420p'; s.video.gop = 30; s.video.cfr = true; s.audio.bitrateK = 384; s.audio.sampleRate = '48000'; } },
  { id: 'bc-422', name: 'H.264 High 4:2:2 10-bit', category: 'Broadcast', desc: 'Contribution intermediate · 50 Mb/s', apply: (s) => { base(s, 'mxf', 'libx264', 'pcm_s24le'); s.video.rateMode = 'bitrate'; s.video.bitrateK = 50000; s.video.profile = 'high422'; s.video.pixFmt = 'yuv422p10le'; s.video.cfr = true; s.audio.sampleRate = '48000'; } },

  { id: 'ar-remux', name: 'Remux to MKV (Lossless)', category: 'Lossless Archival', desc: 'Stream copy every track · no re-encode', apply: (s) => { base(s, 'mkv', 'copy', 'copy'); s.filters = []; s.speed = 1; s.reverse = false; } },
  { id: 'ar-remux-mp4', name: 'Remux to MP4 (Lossless)', category: 'Lossless Archival', desc: 'Stream copy · faststart', apply: (s) => { base(s, 'mp4', 'copy', 'copy'); s.filters = []; s.speed = 1; s.reverse = false; s.meta.faststart = true; } },
  { id: 'ar-x264', name: 'H.264 Lossless', category: 'Lossless Archival', desc: 'x264 CRF 0 · mathematically lossless · FLAC', apply: (s) => { base(s, 'mkv', 'libx264', 'flac'); s.video.rateMode = 'crf'; s.video.crf = 0; s.video.preset = 'veryslow'; s.video.pixFmt = 'auto'; } },
  { id: 'ar-x265', name: 'HEVC 10-bit Archive', category: 'Lossless Archival', desc: 'x265 CRF 16 · slow · FLAC', apply: (s) => { base(s, 'mkv', 'libx265', 'flac'); s.video.rateMode = 'crf'; s.video.crf = 16; s.video.preset = 'slow'; s.video.pixFmt = 'yuv420p10le'; } },

  { id: 'gif-std', name: 'GIF 480w · 15 fps', category: 'GIF / WebP', desc: 'Two-pass palette · Bayer dither', apply: (s) => { s.tool = 'gif'; s.gif = { fps: 15, width: 480, loop: 0, dither: 'bayer', bayerScale: 3, statsMode: 'diff' }; } },
  { id: 'gif-hq', name: 'GIF 720w · 25 fps', category: 'GIF / WebP', desc: 'Sierra dither · full palette', apply: (s) => { s.tool = 'gif'; s.gif = { fps: 25, width: 720, loop: 0, dither: 'sierra2_4a', bayerScale: 3, statsMode: 'full' }; } },
  { id: 'webp-anim', name: 'Animated WebP 640w', category: 'GIF / WebP', desc: 'Quality 75 · 20 fps · loops forever', apply: (s) => { s.tool = 'webp'; s.webp = { fps: 20, width: 640, loop: 0, quality: 75, lossless: false }; } },

  { id: 'au-stream', name: 'Streaming Master −14 LUFS', category: 'Audio Mastering', desc: 'AAC 256k · Spotify / YouTube loudness', apply: audio('m4a', 'aac', 256, -14) },
  { id: 'au-pod', name: 'Podcast −16 LUFS', category: 'Audio Mastering', desc: 'AAC 128k · Apple Podcasts loudness', apply: audio('m4a', 'aac', 128, -16) },
  { id: 'au-r128', name: 'Broadcast WAV −23 LUFS', category: 'Audio Mastering', desc: 'PCM 24-bit 48 kHz · EBU R128', apply: (s, m) => { audio('wav', 'pcm_s24le', 0, -23)(s, m); s.audio.sampleRate = '48000'; } },
  { id: 'au-mp3', name: 'MP3 320 kb/s', category: 'Audio Mastering', desc: 'LAME CBR 320', apply: audio('mp3', 'libmp3lame', 320, null) },
  { id: 'au-flac', name: 'FLAC Archive', category: 'Audio Mastering', desc: 'Lossless · source sample rate', apply: audio('flac', 'flac', 0, null) },
  { id: 'au-alac', name: 'Apple Lossless', category: 'Audio Mastering', desc: 'ALAC in M4A', apply: audio('m4a', 'alac', 0, null) },
];
export const PRESET_CATEGORIES = ['Apple ProRes', 'Web / Social', 'Broadcast', 'Lossless Archival', 'GIF / WebP', 'Audio Mastering', 'Custom'];
