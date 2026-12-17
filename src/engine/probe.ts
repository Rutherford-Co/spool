import type { Caps, MediaInfo, StreamInfo, StreamType } from './types';
import { basename } from './util';

const ratio = (r: string | undefined): number => {
  if (!r) return 0; const [a, b] = r.split('/').map(Number);
  return b ? a / b : a || 0;
};
const DEPTH: [RegExp, number][] = [[/p16|16le|16be/, 16], [/p14/, 14], [/p12/, 12], [/p10|p010|10le|10be|x2rgb10/, 10]];
const TYPES: Record<string, StreamType> = { video: 'video', audio: 'audio', subtitle: 'subtitle', attachment: 'attachment', data: 'data' };

/** Normalizes `ffprobe -print_format json -show_format -show_streams -show_chapters` output. */
export function normalizeProbe(raw: any, path: string, fileSize = 0): MediaInfo {
  const fmt = raw?.format ?? {}; const counts: Record<string, number> = {};
  const streams: StreamInfo[] = (raw?.streams ?? []).map((s: any): StreamInfo => {
    const type = TYPES[s.codec_type] ?? 'data'; const typeIndex = counts[type] ?? 0; counts[type] = typeIndex + 1;
    const pix = s.pix_fmt ?? ''; const tags = lower(s.tags); const disp = s.disposition ?? {};
    const fps = ratio(s.r_frame_rate); const avg = ratio(s.avg_frame_rate);
    const side: any[] = s.side_data_list ?? [];
    const rot = Number(tags.rotate ?? side.find((x) => x.rotation !== undefined)?.rotation ?? 0) || 0;
    const dovi = side.some((x) => /DOVI|Dolby Vision/i.test(x.side_data_type ?? ''));
    const trc = s.color_transfer ?? '';
    const hdr = type !== 'video' ? null : dovi ? 'Dolby Vision' : trc === 'smpte2084' ? 'HDR10' : trc === 'arib-std-b67' ? 'HLG' : null;
    const depth = Number(s.bits_per_raw_sample) || DEPTH.find(([re]) => re.test(pix))?.[1] || (type === 'video' ? 8 : 0);
    return {
      index: s.index ?? 0, type, typeIndex, codec: s.codec_name ?? 'unknown', codecLong: s.codec_long_name ?? '',
      profile: String(s.profile ?? ''), level: s.level !== undefined && s.level > 0 ? String(s.level) : '',
      width: s.width ?? 0, height: s.height ?? 0, sar: s.sample_aspect_ratio ?? '', dar: s.display_aspect_ratio ?? '',
      pixFmt: pix, bitDepth: depth, hasAlpha: /^(yuva|rgba|bgra|argb|abgr|gbrap|ya)/.test(pix),
      colorSpace: s.color_space ?? '', colorPrimaries: s.color_primaries ?? '', colorTransfer: trc, colorRange: s.color_range ?? '',
      fieldOrder: s.field_order ?? '', hdr, fps, fpsStr: s.r_frame_rate && s.r_frame_rate !== '0/0' ? s.r_frame_rate.replace(/\/1$/, '') : '',
      avgFps: avg, vfr: type === 'video' && fps > 0 && avg > 0 && Math.abs(fps - avg) / fps > 0.01 && !disp.attached_pic,
      rotation: rot, bitrate: Number(s.bit_rate ?? tags.bps ?? 0) || 0, duration: Number(s.duration ?? 0) || 0,
      frames: Number(s.nb_frames ?? tags.number_of_frames ?? 0) || 0,
      sampleRate: Number(s.sample_rate ?? 0) || 0, channels: s.channels ?? 0, channelLayout: s.channel_layout ?? '', sampleFmt: s.sample_fmt ?? '',
      language: tags.language && tags.language !== 'und' ? tags.language : '', title: tags.title ?? '',
      isDefault: !!disp.default, isForced: !!disp.forced, attachedPic: !!disp.attached_pic, tags,
    };
  });
  const duration = Number(fmt.duration ?? 0) || Math.max(0, ...streams.map((s) => s.duration));
  for (const s of streams) if (s.type === 'video' && !s.frames && s.avgFps && duration) s.frames = Math.round(s.avgFps * (s.duration || duration));
  return {
    path, name: basename(path), formatName: fmt.format_name ?? '', formatLong: fmt.format_long_name ?? '',
    duration, size: Number(fmt.size ?? 0) || fileSize, bitrate: Number(fmt.bit_rate ?? 0) || 0, startTime: Number(fmt.start_time ?? 0) || 0,
    tags: lower(fmt.tags), streams,
    chapters: (raw?.chapters ?? []).map((c: any, i: number) => ({ start: Number(c.start_time) || 0, end: Number(c.end_time) || 0, title: c.tags?.title ?? `Chapter ${i + 1}` })),
  };
}
function lower(t: any): Record<string, string> {
  const o: Record<string, string> = {}; for (const k of Object.keys(t ?? {})) o[k.toLowerCase()] = String(t[k]); return o;
}

/** Parses `ffmpeg -encoders` / `-filters` listings into name lists. */
export function parseCaps(encoders: string, filters: string, version: string): Caps {
  const enc = [...encoders.matchAll(/^\s[VAS][A-Z.]{5}\s+(\S+)/gm)].map((m) => m[1]).filter((n) => n !== '=');
  const fil = [...filters.matchAll(/^\s[T.][S.][C.]?\s+(\S+)\s+\S+->\S+/gm)].map((m) => m[1]);
  return { encoders: enc, filters: fil, version: (version.match(/ffmpeg version (\S+)/)?.[1] ?? '').trim() };
}

export interface Progress { frame: number; fps: number; outTime: number; size: number; speed: number; bitrate: number; done: boolean }
/** Incremental parser for `-progress pipe:1` key=value blocks. */
export class ProgressParser {
  private buf = ''; private cur: Record<string, string> = {};
  push(chunk: string): Progress[] {
    this.buf += chunk; const out: Progress[] = []; let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      const eq = line.indexOf('='); if (eq < 0) continue;
      const k = line.slice(0, eq); const v = line.slice(eq + 1).trim(); this.cur[k] = v;
      if (k === 'progress') { out.push(toProgress(this.cur)); this.cur = {}; }
    }
    return out;
  }
}
function toProgress(c: Record<string, string>): Progress {
  const n = (v: string | undefined) => { const x = parseFloat(v ?? ''); return isFinite(x) ? x : 0; };
  // out_time_us is microseconds; out_time_ms is (historically) microseconds too.
  const us = c.out_time_us !== undefined && c.out_time_us !== 'N/A' ? n(c.out_time_us) : n(c.out_time_ms);
  return { frame: n(c.frame), fps: n(c.fps), outTime: Math.max(0, us / 1e6), size: n(c.total_size), speed: n(c.speed), bitrate: n(c.bitrate) * 1000, done: c.progress === 'end' };
}
