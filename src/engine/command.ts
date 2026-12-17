import type { ACodec, Ctx, Plan, Settings, Step, StreamInfo, TrackSel, VCodec, Warning } from './types';
import { CONTAINERS, LOSSY_AUDIO, PRORES_VT, VCODEC_LABEL, X_PRESETS, isProRes, isVT, supports2Pass, tracksFor } from './defs';
import { Graph, active, audioChain, audioFiltersActive, sourceDims, videoChain, type Dims } from './graph';
import { basename, dirname, extname, formatCommand, fval, join, num, sec, shq, stem, tokenize } from './util';

// ------------------------------------------------------------------ context
interface P {
  s: Settings; ctx: Ctx; w: Warning[]; badges: Set<string>; steps: Step[]; outputs: string[];
  eff: Plan['effective']; dims: Dims;
}
const warn = (p: P, level: Warning['level'], code: string, message: string) => {
  if (!p.w.some((x) => x.code === code)) p.w.push({ level, code, message });
};
const vStream = (p: P): StreamInfo | undefined => p.ctx.media?.streams.find((x) => x.type === 'video' && !x.attachedPic);
const aStreams = (p: P): StreamInfo[] => p.ctx.media?.streams.filter((x) => x.type === 'audio') ?? [];
const tmp = (p: P) => p.ctx.tmpDir || '/tmp';
const jid = (p: P) => p.ctx.jobId || 'job';
const head = (p: P) => ['-hide_banner', p.s.output.overwrite ? '-y' : '-n'];

export function trimRange(s: Settings, duration: number): { a: number; b: number } | null {
  if (!s.trim.enabled) return null;
  const a = Math.max(0, s.trim.in); const b = s.trim.out > a ? s.trim.out : duration;
  if (!(b > a)) return null;
  if (a === 0 && duration > 0 && b >= duration) return null;
  return { a, b };
}
/** Output duration after trim and speed. 0 when unknown. */
export function outDuration(s: Settings, duration: number): number {
  const t = trimRange(s, duration); const base = t ? t.b - t.a : duration;
  return base > 0 ? base / (s.speed || 1) : 0;
}
function outFile(p: P, ext: string, suffix = ''): string {
  const dir = p.s.output.dir || dirname(p.ctx.input);
  const name = (p.s.output.name || stem(p.ctx.input)) + suffix;
  let out = join(dir, `${name}.${ext}`);
  if (out === p.ctx.input) out = join(dir, `${name}_out.${ext}`);
  return out;
}
function selected(p: P): TrackSel[] | null {
  if (p.s.tracks.length) return p.s.tracks.filter((t) => t.enabled);
  return p.ctx.media ? tracksFor(p.ctx.media).filter((t) => t.enabled) : null;
}
const srcOf = (p: P, t: TrackSel) => p.ctx.media?.streams.find((x) => x.type === t.type && x.typeIndex === t.typeIndex);
function capCheck(p: P, kind: 'encoders' | 'filters', names: string[]) {
  const caps = p.ctx.caps; if (!caps) return;
  for (const n of names) if (n && n !== 'copy' && !caps[kind].includes(n)) warn(p, 'error', `missing-${n}`, `This FFmpeg build has no ${kind === 'encoders' ? 'encoder' : 'filter'} “${n}”.`);
}

// ------------------------------------------------------------------ video encoder args
function pixFmt(p: P, codec: VCodec): string {
  const v = p.s.video;
  if (codec === 'prores_ks') {
    if (v.proresProfile >= 4) return v.alpha ? 'yuva444p10le' : 'yuv444p10le';
    return 'yuv422p10le';
  }
  if (codec === 'prores_videotoolbox') return '';
  return v.pixFmt === 'auto' ? '' : v.pixFmt;
}
function presetArgs(p: P, codec: VCodec): string[] {
  const v = p.s.video; const i = Math.max(0, X_PRESETS.indexOf(v.preset || 'medium'));
  if (codec === 'libx264' || codec === 'libx265') {
    const out = ['-preset', X_PRESETS[i]];
    if (v.tune) {
      if (codec === 'libx265' && v.tune === 'film') warn(p, 'info', 'tune-x265', 'x265 has no “film” tune; it was left out.');
      else out.push('-tune', v.tune);
    }
    return out;
  }
  if (codec === 'libsvtav1') return ['-preset', String([12, 11, 10, 9, 8, 6, 4, 3, 2][i])];
  if (codec === 'libvpx-vp9') return ['-deadline', 'good', '-cpu-used', String([5, 5, 4, 4, 3, 2, 1, 1, 0][i]), '-row-mt', '1'];
  return [];
}
function rateArgs(p: P, codec: VCodec, vK: number, pass: 0 | 1 | 2): string[] {
  const v = p.s.video; const mode = v.rateMode; const k = (n: number) => `${Math.round(n)}k`;
  const caps = () => [...(v.maxrateK > 0 ? ['-maxrate', k(v.maxrateK)] : []), ...(v.bufsizeK > 0 ? ['-bufsize', k(v.bufsizeK)] : [])];
  const log = join(tmp(p), `spool-${jid(p)}`);
  if (isProRes(codec)) {
    return codec === 'prores_ks' ? ['-profile:v', String(v.proresProfile), '-vendor', 'apl0'] : ['-profile:v', PRORES_VT[v.proresProfile]];
  }
  if (isVT(codec)) {
    const q = mode === 'crf' ? ['-q:v', String(Math.round(v.vtQuality))] : ['-b:v', k(vK), ...caps()];
    return [...q, '-allow_sw', '1'];
  }
  let out: string[];
  if (mode === 'crf') out = codec === 'libvpx-vp9' ? ['-crf', String(v.crf), '-b:v', '0'] : ['-crf', String(v.crf)];
  else if (mode === 'cbr') out = codec === 'libx265' || codec === 'libsvtav1'
    ? ['-b:v', k(vK), '-maxrate', k(vK), '-bufsize', k(vK * 2)]
    : ['-b:v', k(vK), '-minrate', k(vK), '-maxrate', k(vK), '-bufsize', k(vK * 2)];
  else out = ['-b:v', k(vK), ...caps()];
  if (pass) {
    if (codec === 'libx265') out.push('-x265-params', `pass=${pass}:stats=spool-${jid(p)}.x265.log`); // relative: the step runs with cwd = temp dir
    else out.push('-pass', String(pass), '-passlogfile', log);
  }
  return out;
}
function colorTags(p: P, tonemapped: boolean, fmt: string): string[] {
  const v = vStream(p);
  if (tonemapped) return ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
  if (!v?.hdr) return [];
  const ten = fmt ? /10|12|p010/.test(fmt) : v.bitDepth >= 10;
  if (!ten) { warn(p, 'warn', 'hdr-8bit', 'HDR source is being encoded to 8-bit without tone mapping. Add “HDR → SDR Tone Map” or choose a 10-bit pixel format.'); return []; }
  const ok = (x: string) => x && x !== 'unknown';
  return [...(ok(v.colorPrimaries) ? ['-color_primaries', v.colorPrimaries] : []), ...(ok(v.colorTransfer) ? ['-color_trc', v.colorTransfer] : []), ...(ok(v.colorSpace) ? ['-colorspace', v.colorSpace] : [])];
}
function encoderArgs(p: P, codec: VCodec, vK: number, pass: 0 | 1 | 2, tonemapped: boolean): string[] {
  const v = p.s.video; const out = ['-c:v', codec, ...rateArgs(p, codec, vK, pass), ...presetArgs(p, codec)];
  const fmt = pixFmt(p, codec);
  if (fmt) out.push('-pix_fmt', fmt);
  if (!isProRes(codec)) {
    if (v.profile) out.push('-profile:v', v.profile);
    if (v.level) out.push('-level', v.level);
  }
  if (v.gop > 0 && !isProRes(codec)) out.push('-g', String(Math.round(v.gop)));
  out.push(...colorTags(p, tonemapped, fmt));
  return out;
}

// ------------------------------------------------------------------ target size
export interface SizeBudget { videoK: number; audioK: number; duration: number; ok: boolean }
export function estimateAudioK(s: Settings, streams: StreamInfo[], count: number): number {
  const a = s.audio; if (a.disabled || count === 0) return 0;
  let each: number;
  if (a.codec === 'copy') each = streams.length ? streams.reduce((n, x) => n + (x.bitrate || 128000), 0) / streams.length / 1000 : 128;
  else if (LOSSY_AUDIO.includes(a.codec)) each = a.bitrateK;
  else {
    const sr = a.sampleRate === 'source' ? streams[0]?.sampleRate || 48000 : Number(a.sampleRate);
    const ch = a.channels === 'mono' || a.channels === 'center' ? 1 : a.channels === 'stereo' ? 2 : a.channels === '5.1' ? 6 : streams[0]?.channels || 2;
    const bits = a.codec === 'pcm_s16le' ? 16 : a.codec === 'pcm_f32le' ? 32 : 24;
    each = (sr * ch * bits) / 1000 * (a.codec === 'flac' || a.codec === 'alac' ? 0.6 : 1);
  }
  return each * count;
}
/** Share of the target left after container overhead and rate-control drift. */
export const SIZE_SAFETY = 0.95;
/** Video bitrate that lands the file under `targetMB` megabytes (10^6 bytes). */
export function sizeBudget(s: Settings, duration: number, streams: StreamInfo[], audioCount: number): SizeBudget {
  const d = outDuration(s, duration); const audioK = estimateAudioK(s, streams, audioCount);
  if (!(d > 0)) return { videoK: s.video.bitrateK, audioK, duration: 0, ok: false };
  const total = (s.video.targetMB * 8000 * SIZE_SAFETY) / d;
  const videoK = Math.floor(total - audioK);
  return { videoK: Math.max(50, videoK), audioK, duration: d, ok: videoK >= 50 };
}

// ------------------------------------------------------------------ transcode
const SINGLE_AUDIO = ['mp3', 'wav', 'flac'];
interface Resolved {
  hasVideo: boolean; hasAudio: boolean; v: VCodec; a: ACodec; trim: { a: number; b: number } | null; keyframe: boolean;
  sel: TrackSel[] | null; primary: TrackSel | null;
}
function resolve(p: P): Resolved {
  const { s, ctx } = p; const c = CONTAINERS[s.container];
  const sel = selected(p);
  const isPic = (t: TrackSel) => !!srcOf(p, t)?.attachedPic;
  const vids = sel ? sel.filter((t) => t.type === 'video' && !isPic(t)) : null;
  const hasVideo = !c.audioOnly && (vids ? vids.length > 0 : true);
  const auds = sel ? sel.filter((t) => t.type === 'audio') : null;
  const hasAudio = !s.audio.disabled && ((auds ? auds.length > 0 : true) || s.externals.some((e) => e.type === 'audio'));
  const trim = trimRange(s, ctx.media?.duration ?? 0);

  let v = s.video.codec;
  if (hasVideo) {
    const why: string[] = [];
    if (active(s).length) why.push('video filters');
    if (s.speed !== 1) why.push('speed change'); if (s.reverse) why.push('reverse'); if (s.interpolate.enabled) why.push('frame interpolation');
    if (s.video.fps) why.push('frame-rate change'); if (s.video.cfr) why.push('CFR conform');
    if (trim && s.trim.mode === 'accurate') why.push('frame-accurate trim');
    if (v === 'copy' && why.length) {
      v = c.v.includes('libx264') ? 'libx264' : c.defV;
      warn(p, 'warn', 'copy-video', `Stream copy cannot apply ${why.join(', ')}. Video switched to ${VCODEC_LABEL[v]}.${why.includes('frame-accurate trim') ? ' Choose Lossless Keyframe Cut to keep stream copy.' : ''}`);
    }
    if (!c.v.includes(v)) warn(p, 'error', 'container-video', `${c.label} cannot hold ${VCODEC_LABEL[v]}. Pick a compatible codec or container.`);
    if (v === 'copy') {
      const src = vStream(p);
      if (src && c.copyV !== '*' && !c.copyV.includes(src.codec)) warn(p, 'error', 'copy-container-video', `${c.label} cannot hold the source video codec (${src.codec}) as a stream copy.`);
    } else capCheck(p, 'encoders', [v]);
  }
  let a = s.audio.codec;
  if (hasAudio) {
    const why: string[] = [];
    if (audioFiltersActive(s)) why.push('audio filters'); if (s.speed !== 1) why.push('speed change'); if (s.reverse) why.push('reverse');
    if (s.audio.channels !== 'source') why.push('channel remap'); if (s.audio.sampleRate !== 'source') why.push('sample-rate conversion');
    if (a === 'copy' && why.length) {
      a = c.defA;
      warn(p, 'warn', 'copy-audio', `Stream copy cannot apply ${why.join(', ')}. Audio switched to ${a}.`);
    }
    if (!c.a.includes(a)) warn(p, 'error', 'container-audio', `${c.label} cannot hold ${a} audio. Pick a compatible codec or container.`);
    if (a === 'copy') {
      for (const src of aStreams(p)) if (c.copyA !== '*' && !c.copyA.includes(src.codec)) warn(p, 'error', 'copy-container-audio', `${c.label} cannot hold the source audio codec (${src.codec}) as a stream copy.`);
    } else capCheck(p, 'encoders', [a]);
  }
  const keyframe = !!trim && s.trim.mode === 'keyframe' && (!hasVideo || v === 'copy');
  if (trim && s.trim.mode === 'keyframe' && !keyframe) warn(p, 'info', 'trim-accurate', 'Video is being re-encoded, so the cut is frame-accurate rather than keyframe-aligned.');
  if (keyframe) warn(p, 'info', 'trim-keyframe', 'Lossless cut starts on the nearest keyframe at or before the In point.');
  return { hasVideo, hasAudio, v, a, trim, keyframe, sel, primary: vids?.[0] ?? null };
}

function chaptersFile(p: P, r: Resolved): { path: string; content: string } | null {
  const { s } = p; const marks = s.markers.filter((m) => m.kind === 'chapter').sort((x, y) => x.time - y.time);
  if (!s.meta.writeChapters || !marks.length) return null;
  const off = r.trim?.a ?? 0; const end = outDuration(s, p.ctx.media?.duration ?? 0);
  const pts = marks.map((m) => ({ t: (m.time - off) / (s.speed || 1), title: m.title })).filter((m) => m.t >= 0 && (!end || m.t < end));
  if (!pts.length) return null;
  const esc = (t: string) => t.replace(/([=;#\\\n])/g, '\\$1');
  const body = pts.map((m, i) => {
    const stop = i + 1 < pts.length ? pts[i + 1].t : end || m.t + 1;
    return `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(m.t * 1000)}\nEND=${Math.round(stop * 1000)}\ntitle=${esc(m.title || `Chapter ${i + 1}`)}`;
  }).join('\n');
  return { path: join(tmp(p), `spool-${jid(p)}-chapters.ffmeta`), content: `;FFMETADATA1\n${body}\n` };
}

function transcode(p: P): void {
  const { s, ctx } = p; const c = CONTAINERS[s.container]; const r = resolve(p);
  const out = outFile(p, c.ext); const dur = outDuration(s, ctx.media?.duration ?? 0);
  p.eff = { vcodec: r.hasVideo ? r.v : 'none', acodec: r.hasAudio ? r.a : 'none', trim: r.trim ? (r.keyframe ? 'keyframe' : 'accurate') : 'none' };
  const encV = r.hasVideo && r.v !== 'copy'; const encA = r.hasAudio && r.a !== 'copy';

  // rate control plan
  let vK = s.video.bitrateK; let twoPass = false;
  if (encV && !isProRes(r.v)) {
    if (s.video.rateMode === 'size') {
      const audioCount = r.hasAudio ? Math.max(1, (r.sel?.filter((t) => t.type === 'audio').length ?? 1) + s.externals.filter((e) => e.type === 'audio').length) : 0;
      const b = sizeBudget({ ...s, audio: { ...s.audio, codec: r.a } }, ctx.media?.duration ?? 0, aStreams(p), audioCount);
      vK = b.videoK;
      if (!b.duration) warn(p, 'error', 'size-duration', 'Target file size needs a known duration. Probe the file first.');
      else if (!b.ok) warn(p, 'error', 'size-small', `Target of ${s.video.targetMB} MB is too small for ${Math.round(b.duration)} s once audio (${Math.round(b.audioK)} kb/s) is counted. Lower the audio bitrate, trim, or raise the target.`);
      twoPass = supports2Pass(r.v);
    } else if (s.video.rateMode === '2pass') {
      twoPass = supports2Pass(r.v);
      if (!twoPass) warn(p, 'info', 'no-2pass', `${VCODEC_LABEL[r.v]} has no two-pass mode here; encoding single-pass at the target bitrate.`);
    }
    if (isVT(r.v) && s.video.rateMode === 'cbr') warn(p, 'info', 'vt-cbr', 'VideoToolbox has no strict CBR; using average bitrate.');
  }

  const build = (pass: 0 | 1 | 2): Step => {
    const a: string[] = [...head(p)];
    if (pass === 1) a[1] = '-y';
    if (s.meta.fixTimestamps) a.push('-fflags', '+genpts+igndts');
    if (s.video.hwDecode && encV) a.push('-hwaccel', 'videotoolbox');

    // video graph first: it decides where the seek goes and which extra inputs exist
    const nExt = s.externals.length;
    const g = new Graph(1 + nExt);
    let chain = { dims: sourceDims(vStream(p)), burnsTimedText: false };
    if (encV) chain = videoChain(s, ctx, g, sourceDims(vStream(p)), p.w, { time: true, fps: s.video.fps || vStream(p)?.fpsStr });
    p.dims = chain.dims;
    const outputSeek = !!r.trim && !r.keyframe && chain.burnsTimedText;
    const seek = r.trim ? ['-ss', sec(r.trim.a), '-to', sec(r.trim.b)] : [];
    if (r.trim && !outputSeek) a.push(...seek);
    a.push('-i', ctx.input);
    for (const e of s.externals) a.push('-i', e.path);
    for (const i of g.inputs) a.push('-i', i);
    const chap = pass === 1 ? null : chaptersFile(p, r);
    const chapIdx = 1 + nExt + g.inputs.length;
    if (chap) a.push('-f', 'ffmetadata', '-i', chap.path);
    if (r.trim && outputSeek) a.push(...seek);

    // filters
    const tonemapped = active(s).some((f) => f.type === 'tonemap');
    if (encV && !g.empty) {
      capCheck(p, 'filters', g.names());
      if (g.complex) a.push('-filter_complex', g.full('[vout]')); else a.push('-vf', g.simple());
    }

    // mapping
    const counts = { video: 0, audio: 0, subtitle: 0, attachment: 0, data: 0 };
    const post: string[] = []; const L = { video: 'v', audio: 'a', subtitle: 's', attachment: 't', data: 'd' } as const;
    let subsOut = 0; let picOut: number[] = [];
    const subsOk = (pass !== 1) && c.subs !== null;
    if (r.sel) {
      for (const t of r.sel) {
        const src = srcOf(p, t);
        if (t.type === 'video') {
          if (c.audioOnly) continue;
          if (src?.attachedPic && pass === 1) continue;
          if (t === r.primary && encV && g.complex) a.push('-map', '[vout]'); else a.push('-map', `0:v:${t.typeIndex}`);
          if (src?.attachedPic) picOut.push(counts.video);
        } else if (pass === 1) continue;
        else if (t.type === 'audio') {
          if (!r.hasAudio) continue;
          if (SINGLE_AUDIO.includes(s.container) && counts.audio >= 1) { warn(p, 'info', 'single-audio', `${c.label} holds one audio stream; only the first enabled track is written. Use Extract Audio Tracks for one file per track.`); continue; }
          a.push('-map', `0:a:${t.typeIndex}`);
        }
        else if (t.type === 'subtitle') {
          if (!subsOk) { warn(p, 'warn', 'subs-container', `${c.label} cannot carry subtitle tracks; they were left out.`); continue; }
          if (src && ['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle'].includes(src.codec) && c.subs !== 'copy') { warn(p, 'warn', 'subs-bitmap', `Bitmap subtitles (${src.codec}) cannot be converted for ${c.label}; they were left out.`); continue; }
          a.push('-map', `0:s:${t.typeIndex}`); subsOut++;
        } else if (t.type === 'attachment') { if (s.container !== 'mkv') continue; a.push('-map', `0:t:${t.typeIndex}`); }
        else { a.push('-map', `0:d:${t.typeIndex}`); }
        const n = counts[t.type]++;
        if (src && pass !== 1) {
          if (t.language !== src.language) post.push(`-metadata:s:${L[t.type]}:${n}`, `language=${t.language || 'und'}`);
          if (t.title !== src.title) post.push(`-metadata:s:${L[t.type]}:${n}`, `title=${t.title}`);
          if ((t.isDefault !== src.isDefault || t.isForced !== src.isForced) && !src.attachedPic) post.push(`-disposition:${L[t.type]}:${n}`, [t.isDefault ? 'default' : '', t.isForced ? 'forced' : ''].filter(Boolean).join('+') || '0');
        }
      }
    } else if (pass === 1) a.push('-map', encV && g.complex ? '[vout]' : '0:v:0');
    else if (encV && g.complex) { a.push('-map', '[vout]'); if (r.hasAudio) a.push('-map', '0:a?'); }
    else if (nExt || chap) a.push('-map', '0');
    if (pass !== 1) s.externals.forEach((e, i) => {
      if (e.type === 'subtitle' && !subsOk) { warn(p, 'warn', 'subs-container', `${c.label} cannot carry subtitle tracks; they were left out.`); return; }
      if (e.type === 'audio' && (!r.hasAudio || (SINGLE_AUDIO.includes(s.container) && counts.audio >= 1))) return;
      a.push('-map', `${i + 1}:${e.type === 'audio' ? 'a:0' : '0'}`);
      const k = e.type === 'audio' ? 'a' : 's'; const n = counts[e.type]++; if (e.type === 'subtitle') subsOut++;
      post.push(`-metadata:s:${k}:${n}`, `language=${e.language || 'und'}`);
      if (e.title) post.push(`-metadata:s:${k}:${n}`, `title=${e.title}`);
      post.push(`-disposition:${k}:${n}`, [e.isDefault ? 'default' : '', e.isForced ? 'forced' : ''].filter(Boolean).join('+') || '0');
    });

    // video
    if (!r.hasVideo) a.push('-vn');
    else if (encV) {
      a.push(...encoderArgs(p, r.v, vK, twoPass ? pass : 0, tonemapped));
      if (s.video.fps) a.push('-r', s.video.fps);
      if (s.video.cfr) a.push('-fps_mode', 'cfr');
    } else a.push('-c:v', 'copy');
    if (pass !== 1) for (const n of picOut) a.push(`-c:v:${n}`, 'copy', `-disposition:v:${n}`, 'attached_pic');
    if (r.hasVideo && s.video.hvc1 && (s.container === 'mp4' || s.container === 'mov') && (r.v.includes('265') || r.v.includes('hevc') || (r.v === 'copy' && vStream(p)?.codec === 'hevc'))) a.push('-tag:v', 'hvc1');

    const cwd = twoPass && r.v === 'libx265' ? tmp(p) : undefined;
    if (pass === 1) { a.push('-an', '-sn', '-dn', '-f', 'null', ctx.nullDevice || '/dev/null'); return { label: 'Pass 1 · analysis', args: a, duration: dur, cwd }; }

    // audio
    if (!r.hasAudio) a.push('-an');
    else if (encA) {
      a.push('-c:a', r.a);
      if (LOSSY_AUDIO.includes(r.a)) a.push('-b:a', `${Math.round(s.audio.bitrateK)}k`);
      const af = audioChain(s, dur, p.w);
      if (af.length) { capCheck(p, 'filters', af.map((x) => x.split('=')[0])); a.push('-af', af.join(',')); }
      if (s.audio.sampleRate !== 'source') a.push('-ar', s.audio.sampleRate);
      else if (s.audio.loudness === 'loudnorm') a.push('-ar', String(aStreams(p)[0]?.sampleRate || 48000));
      if (s.audio.channels === 'mono') a.push('-ac', '1'); else if (s.audio.channels === 'stereo') a.push('-ac', '2'); else if (s.audio.channels === '5.1') a.push('-ac', '6');
    } else a.push('-c:a', 'copy');
    if (subsOut && c.subs) a.push('-c:s', c.subs);

    // metadata & container
    if (s.meta.strip) a.push('-map_metadata', '-1');
    if (chap) a.push('-map_chapters', String(chapIdx));
    const tags: [string, string][] = [['title', s.meta.title], ['artist', s.meta.artist], ['copyright', s.meta.copyright], ['comment', s.meta.comment], ['creation_time', s.meta.creationTime]];
    for (const [k, val] of tags) if (val) a.push('-metadata', `${k}=${val}`);
    a.push(...post);
    if (r.keyframe) a.push('-avoid_negative_ts', 'make_zero');
    if (s.meta.faststart && ['mp4', 'mov', 'm4a'].includes(s.container)) a.push('-movflags', '+faststart');
    if (s.extraArgs.trim()) a.push(...tokenize(s.extraArgs));
    a.push(out);
    return { label: pass === 2 ? 'Pass 2 · encode' : encV || encA ? 'Encode' : 'Remux', args: a, files: chap ? [chap] : undefined, duration: dur, cwd };
  };

  if (twoPass) p.steps.push(build(1), build(2)); else p.steps.push(build(0));
  p.outputs.push(out);

  // badges
  const v = vStream(p); const fmt = encV ? pixFmt(p, r.v) : '';
  if (r.hasVideo && (isVT(r.v) || (s.video.hwDecode && encV))) p.badges.add('VideoToolbox');
  if (r.hasVideo && (encV ? (fmt ? /10|p010/.test(fmt) : (v?.bitDepth ?? 8) >= 10) : (v?.bitDepth ?? 8) >= 10)) p.badges.add('10-Bit');
  if ((!r.hasVideo || r.v === 'copy') && (!r.hasAudio || r.a === 'copy')) p.badges.add('Lossless Copy');
  if (r.hasVideo && v?.hdr && !active(s).some((f) => f.type === 'tonemap') && (!encV || p.badges.has('10-Bit'))) p.badges.add(v.hdr === 'HLG' ? 'HLG' : 'HDR10');
  if (twoPass) p.badges.add('2-Pass');
  if (r.hasVideo && v?.vfr && !s.video.cfr && encV) warn(p, 'info', 'vfr', 'Source is variable frame rate. Enable “Conform to CFR” for editing or broadcast delivery.');
}

// ------------------------------------------------------------------ specialized tools
function seekIn(p: P): string[] {
  const t = trimRange(p.s, p.ctx.media?.duration ?? 0);
  return t ? ['-ss', sec(t.a), '-to', sec(t.b)] : [];
}
/** Builds the user's video graph and pushes inputs + the -vf / -filter_complex flags. */
function videoOnly(p: P, a: string[], tail: (g: Graph, d: Dims) => void, opts = { time: true }): void {
  const g = new Graph(1);
  const ch = videoChain(p.s, p.ctx, g, sourceDims(vStream(p)), p.w, { time: opts.time, fps: vStream(p)?.fpsStr });
  p.dims = ch.dims; tail(g, ch.dims);
  for (const i of g.inputs) a.push('-i', i);
  capCheck(p, 'filters', g.names());
  if (g.empty) return;
  if (g.complex) a.push('-filter_complex', g.full('[vout]'), '-map', '[vout]'); else a.push('-vf', g.simple());
}

function gif(p: P): void {
  const { s, ctx } = p; const o = s.gif; const out = outFile(p, 'gif');
  const a = [...head(p), ...seekIn(p), '-i', ctx.input];
  videoOnly(p, a, (g, d) => {
    const s0 = g.label('s'), s1 = g.label('s'), pal = g.label('p');
    g.add(`fps=${num(o.fps)}`, `scale=${Math.round(o.width)}:-1:flags=lanczos`, 'split').branch([s0, s1], [s1, pal]);
    g.side([s0], [`palettegen=stats_mode=${o.statsMode}`], [pal]);
    g.add(`paletteuse=dither=${o.dither}${o.dither === 'bayer' ? `:bayer_scale=${Math.round(o.bayerScale)}` : ''}${o.statsMode === 'diff' ? ':diff_mode=rectangle' : ''}`);
    if (d) p.dims = { w: Math.round(o.width), h: Math.round((d.h * o.width) / d.w) };
  });
  a.push('-an', '-loop', String(Math.round(o.loop)), out);
  p.steps.push({ label: 'Render GIF', args: a, duration: outDuration(s, ctx.media?.duration ?? 0) }); p.outputs.push(out);
}
function webp(p: P): void {
  const { s, ctx } = p; const o = s.webp; const out = outFile(p, 'webp');
  const a = [...head(p), ...seekIn(p), '-i', ctx.input];
  videoOnly(p, a, (g) => g.add(`fps=${num(o.fps)}`, `scale=${Math.round(o.width)}:-1:flags=lanczos`));
  capCheck(p, 'encoders', ['libwebp']);
  a.push('-c:v', 'libwebp', '-lossless', o.lossless ? '1' : '0', '-q:v', String(Math.round(o.quality)), '-compression_level', '4', '-loop', String(Math.round(o.loop)), '-an', out);
  p.steps.push({ label: 'Render WebP', args: a, duration: outDuration(s, ctx.media?.duration ?? 0) }); p.outputs.push(out);
}
const stillArgs = (fmt: string) => (fmt === 'jpg' ? ['-q:v', '2'] : fmt === 'tiff' ? ['-compression_algo', 'lzw'] : []);
function frame(p: P): void {
  const { s, ctx } = p; const t = Math.max(0, s.frame.time);
  const out = outFile(p, s.frame.format, `_${sec(t).replace('.', '-')}s`);
  const a = [...head(p), '-ss', sec(t), '-i', ctx.input];
  videoOnly(p, a, () => undefined, { time: false });
  a.push('-frames:v', '1', '-update', '1', ...stillArgs(s.frame.format), out);
  p.steps.push({ label: 'Export frame', args: a, duration: 0 }); p.outputs.push(out);
}
function sequence(p: P): void {
  const { s, ctx } = p; const dir = join(s.output.dir || dirname(ctx.input), `${s.output.name || stem(ctx.input)}_frames`);
  const out = join(dir, `frame_%04d.${s.sequence.format}`);
  const a = [...head(p), ...seekIn(p), '-i', ctx.input];
  videoOnly(p, a, (g) => { if (s.sequence.fps > 0) g.add(`fps=${num(s.sequence.fps)}`); });
  a.push('-an', '-start_number', '1', ...stillArgs(s.sequence.format), out);
  p.steps.push({ label: 'Export image sequence', args: a, mkdirs: [dir], duration: outDuration(s, ctx.media?.duration ?? 0) }); p.outputs.push(dir);
}
function contact(p: P): void {
  const { s, ctx } = p; const o = s.contact; const n = Math.max(1, o.cols * o.rows);
  const t = trimRange(s, ctx.media?.duration ?? 0); const span = t ? t.b - t.a : ctx.media?.duration ?? 0;
  if (!(span > 0)) warn(p, 'error', 'contact-duration', 'A contact sheet needs a known duration.');
  const step = span > 0 ? span / n : 10; const cellW = Math.max(64, Math.floor((o.width - 4 * (o.cols + 1)) / o.cols / 2) * 2);
  const out = outFile(p, o.format, '_contact');
  const a = [...head(p), ...seekIn(p), '-i', ctx.input];
  videoOnly(p, a, (g) => {
    g.add(`select='isnan(prev_selected_t)+gte(t-prev_selected_t,${num(step)})'`, `scale=${cellW}:-2:flags=lanczos`);
    if (o.timestamps) g.add(`drawtext=${ctx.fontFile ? `fontfile=${fval(ctx.fontFile)}:` : ''}text='%{pts\\:hms}':x=8:y=h-th-8:fontsize=${Math.max(12, Math.round(cellW / 22))}:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=5`);
    g.add(`tile=${o.cols}x${o.rows}:padding=4:margin=4:color=0x0B0B0D`);
  }, { time: false });
  a.push('-an', '-frames:v', '1', '-update', '1', '-fps_mode', 'vfr', ...stillArgs(o.format), out);
  p.steps.push({ label: 'Render contact sheet', args: a, duration: span }); p.outputs.push(out);
}

function packager(p: P, kind: 'hls' | 'dash'): void {
  const { s, ctx } = p; const o = s.stream; const rungs = o.ladder.filter((x) => x.on && x.height > 0);
  if (!rungs.length) { warn(p, 'error', 'ladder-empty', 'Enable at least one rendition in the bitrate ladder.'); return; }
  const v = vStream(p); const hasAudio = !s.audio.disabled && (ctx.media ? aStreams(p).length > 0 : true);
  const codec: VCodec = ['libx264', 'h264_videotoolbox', 'libx265', 'hevc_videotoolbox'].includes(s.video.codec) ? s.video.codec : 'libx264';
  if (codec !== s.video.codec) warn(p, 'info', 'pkg-codec', 'Adaptive packages use H.264 or HEVC; encoding with H.264 · x264.');
  capCheck(p, 'encoders', [codec, 'aac']);
  const fps = Number(s.video.fps) || v?.fps || 30; const gop = Math.max(1, Math.round(fps * o.segment));
  const dir = join(s.output.dir || dirname(ctx.input), `${s.output.name || stem(ctx.input)}_${kind}`);
  const n = rungs.length; const a = [...head(p), ...seekIn(p), '-i', ctx.input];
  const g = new Graph(1);
  const ch = videoChain(s, ctx, g, sourceDims(v), p.w, { time: true, fps: v?.fpsStr });
  for (const i of g.inputs) a.push('-i', i);
  const src = g.tap(); const labels = rungs.map((_, i) => `[r${i}]`);
  g.cur = { ins: src, f: [`split=${n}`], outs: labels }; g.chains.push(g.cur);
  rungs.forEach((x, i) => g.chains.push({ ins: [labels[i]], f: [`scale=-2:${x.height}:flags=lanczos`], outs: [`[v${i}]`] }));
  g.cur = { ins: [], f: [], outs: [] };
  capCheck(p, 'filters', g.names());
  a.push('-filter_complex', g.chains.map((c) => (c.ins.length ? c.ins.join('') : '[0:v:0]') + c.f.join(',') + c.outs.join('')).join(';'));
  rungs.forEach((_, i) => { a.push('-map', `[v${i}]`); if (hasAudio && kind === 'hls') a.push('-map', '0:a:0'); });
  if (hasAudio && kind === 'dash') a.push('-map', '0:a:0');
  a.push('-c:v', codec);
  if (codec === 'libx264' || codec === 'libx265') a.push('-preset', s.video.preset || 'medium');
  if (codec === 'libx264') a.push('-pix_fmt', 'yuv420p');
  if (codec.includes('265') || codec.includes('hevc')) a.push('-tag:v', 'hvc1');
  rungs.forEach((x, i) => a.push(`-b:v:${i}`, `${x.videoK}k`, `-maxrate:v:${i}`, `${Math.round(x.videoK * 1.07)}k`, `-bufsize:v:${i}`, `${Math.round(x.videoK * 1.5)}k`));
  a.push('-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0');
  if (hasAudio) {
    a.push('-c:a', 'aac', '-ac', '2');
    const af = audioChain(s, 0, []); if (af.length) a.push('-af', af.join(','));
    if (kind === 'hls') rungs.forEach((x, i) => a.push(`-b:a:${i}`, `${x.audioK}k`)); else a.push('-b:a', `${rungs[0].audioK}k`);
  } else a.push('-an');
  const mkdirs = [dir];
  if (kind === 'hls') {
    const ext = o.hlsType === 'fmp4' ? 'm4s' : 'ts';
    a.push('-f', 'hls', '-hls_time', num(o.segment), '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments', '-hls_segment_type', o.hlsType,
      '-hls_segment_filename', join(dir, `v%v`, `seg_%03d.${ext}`), '-master_pl_name', 'master.m3u8',
      '-var_stream_map', rungs.map((_, i) => (hasAudio ? `v:${i},a:${i}` : `v:${i}`)).join(' '), join(dir, 'v%v', 'index.m3u8'));
    rungs.forEach((_, i) => mkdirs.push(join(dir, `v${i}`)));
    p.outputs.push(join(dir, 'master.m3u8'));
  } else {
    a.push('-f', 'dash', '-seg_duration', num(o.segment), '-use_template', '1', '-use_timeline', '1',
      '-adaptation_sets', hasAudio ? 'id=0,streams=v id=1,streams=a' : 'id=0,streams=v', join(dir, 'manifest.mpd'));
    p.outputs.push(join(dir, 'manifest.mpd'));
  }
  p.dims = ch.dims;
  p.steps.push({ label: kind === 'hls' ? 'Package HLS' : 'Package DASH', args: a, mkdirs, duration: outDuration(s, ctx.media?.duration ?? 0) });
}

const AUDIO_EXT: Record<string, string> = { aac: 'm4a', alac: 'm4a', mp3: 'mp3', ac3: 'ac3', eac3: 'eac3', flac: 'flac', opus: 'opus', vorbis: 'ogg', pcm_s16le: 'wav', pcm_s24le: 'wav', pcm_f32le: 'wav', dts: 'mka', truehd: 'mka' };
const ENC_EXT: Record<string, string> = { aac: 'm4a', alac: 'm4a', libmp3lame: 'mp3', libopus: 'opus', flac: 'flac', pcm_s16le: 'wav', pcm_s24le: 'wav', pcm_f32le: 'wav', ac3: 'ac3', eac3: 'eac3' };
function extractAudio(p: P): void {
  const { s, ctx } = p; const sel = selected(p)?.filter((t) => t.type === 'audio') ?? [{ typeIndex: 0, language: '' } as TrackSel];
  if (!sel.length) { warn(p, 'error', 'no-audio', 'No audio tracks are enabled to extract.'); return; }
  const filtered = audioFiltersActive(s) || s.speed !== 1 || s.reverse || s.audio.channels !== 'source' || s.audio.sampleRate !== 'source';
  let codec: ACodec = s.audio.codec;
  if (codec === 'copy' && filtered) { codec = 'aac'; warn(p, 'warn', 'copy-audio', 'Stream copy cannot apply audio processing. Audio switched to AAC.'); }
  const dur = outDuration(s, ctx.media?.duration ?? 0); const a = [...head(p), ...seekIn(p), '-i', ctx.input];
  sel.forEach((t, i) => {
    const src = aStreams(p).find((x) => x.typeIndex === t.typeIndex);
    const ext = codec === 'copy' ? AUDIO_EXT[src?.codec ?? ''] ?? 'mka' : ENC_EXT[codec];
    const out = outFile(p, ext, sel.length > 1 ? `_a${i + 1}${t.language ? `_${t.language}` : ''}` : '_audio');
    a.push('-map', `0:a:${t.typeIndex}`, '-vn', '-c:a', codec);
    if (codec !== 'copy') {
      if (LOSSY_AUDIO.includes(codec)) a.push('-b:a', `${Math.round(s.audio.bitrateK)}k`);
      const af = audioChain(s, dur, p.w); if (af.length) a.push('-af', af.join(','));
      if (s.audio.sampleRate !== 'source') a.push('-ar', s.audio.sampleRate);
      if (s.audio.channels === 'mono') a.push('-ac', '1'); else if (s.audio.channels === 'stereo') a.push('-ac', '2'); else if (s.audio.channels === '5.1') a.push('-ac', '6');
    }
    a.push(out); p.outputs.push(out);
  });
  if (codec !== 'copy') capCheck(p, 'encoders', [codec]);
  p.eff = { vcodec: 'none', acodec: codec, trim: trimRange(s, ctx.media?.duration ?? 0) ? 'accurate' : 'none' };
  if (codec === 'copy') p.badges.add('Lossless Copy');
  p.steps.push({ label: 'Extract audio', args: a, duration: dur });
}

function concat(p: P): void {
  const { s, ctx } = p; const c = CONTAINERS[s.container];
  const inputs = s.concat.inputs.length ? s.concat.inputs : [ctx.input];
  if (inputs.length < 2) warn(p, 'error', 'concat-count', 'Add at least two clips to concatenate.');
  const info = (path: string) => (path === ctx.media?.path ? ctx.media : ctx.others?.[path]) ?? null;
  const total = inputs.reduce((n, x) => n + (info(x)?.duration ?? 0), 0);
  const out = join(s.output.dir || dirname(inputs[0]), `${s.output.name || `${stem(inputs[0])}_joined`}.${c.ext}`);
  if (s.concat.mode === 'demuxer') {
    const first = info(inputs[0])?.streams.find((x) => x.type === 'video');
    for (const x of inputs.slice(1)) {
      const v = info(x)?.streams.find((y) => y.type === 'video');
      if (first && v && (v.codec !== first.codec || v.width !== first.width || v.height !== first.height)) warn(p, 'warn', 'concat-mismatch', 'Clips differ in codec or resolution. Lossless join needs identical streams; switch to Re-encode Join.');
    }
    const list = join(tmp(p), `spool-${jid(p)}-concat.txt`);
    const content = inputs.map((x) => `file '${x.replace(/'/g, `'\\''`)}'`).join('\n') + '\n';
    const a = [...head(p), '-f', 'concat', '-safe', '0', '-i', list, '-map', '0', '-c', 'copy'];
    if (s.meta.faststart && ['mp4', 'mov', 'm4a'].includes(s.container)) a.push('-movflags', '+faststart');
    a.push(out);
    p.badges.add('Lossless Copy'); p.eff = { vcodec: 'copy', acodec: 'copy', trim: 'none' };
    p.steps.push({ label: 'Join (lossless)', args: a, files: [{ path: list, content }], duration: total });
  } else {
    const ref = info(inputs[0])?.streams.find((x) => x.type === 'video');
    const d = sourceDims(ref) ?? { w: 1920, h: 1080 }; const fps = s.video.fps || ref?.fpsStr || '30';
    const allAudio = !s.audio.disabled && inputs.every((x) => !info(x) || info(x)!.streams.some((y) => y.type === 'audio'));
    if (!allAudio && !s.audio.disabled) warn(p, 'warn', 'concat-audio', 'At least one clip has no audio; the joined file will be silent.');
    const codec: VCodec = s.video.codec === 'copy' ? (c.v.includes('libx264') ? 'libx264' : c.defV) : s.video.codec;
    const acodec: ACodec = s.audio.codec === 'copy' ? c.defA : s.audio.codec;
    if (s.video.codec === 'copy') warn(p, 'info', 'copy-video', `Re-encode Join cannot stream copy. Video set to ${VCODEC_LABEL[codec]}.`);
    const a = [...head(p)]; inputs.forEach((x) => a.push('-i', x));
    const parts: string[] = []; let pads = '';
    inputs.forEach((_, i) => {
      parts.push(`[${i}:v:0]scale=${d.w}:${d.h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${d.w}:${d.h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${i}]`);
      if (allAudio) parts.push(`[${i}:a:0]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`);
      pads += `[v${i}]${allAudio ? `[a${i}]` : ''}`;
    });
    parts.push(`${pads}concat=n=${inputs.length}:v=1:a=${allAudio ? 1 : 0}[vout]${allAudio ? '[aout]' : ''}`);
    a.push('-filter_complex', parts.join(';'), '-map', '[vout]'); if (allAudio) a.push('-map', '[aout]');
    a.push(...encoderArgs(p, codec, s.video.bitrateK, 0, false));
    if (allAudio) { a.push('-c:a', acodec); if (LOSSY_AUDIO.includes(acodec)) a.push('-b:a', `${Math.round(s.audio.bitrateK)}k`); } else a.push('-an');
    if (s.meta.faststart && ['mp4', 'mov', 'm4a'].includes(s.container)) a.push('-movflags', '+faststart');
    a.push(out); capCheck(p, 'encoders', [codec, allAudio ? acodec : '']);
    p.dims = d; p.eff = { vcodec: codec, acodec: allAudio ? acodec : 'none', trim: 'none' };
    p.steps.push({ label: 'Join (re-encode)', args: a, duration: total });
  }
  p.outputs.push(out);
}

function split(p: P): void {
  const { s, ctx } = p; const dur = ctx.media?.duration ?? 0; const ext = extname(ctx.input).slice(1) || CONTAINERS[s.container].ext;
  const dir = s.output.dir || dirname(ctx.input); const name = s.output.name || stem(ctx.input);
  p.badges.add('Lossless Copy'); p.eff = { vcodec: 'copy', acodec: 'copy', trim: 'keyframe' };
  if (s.split.mode === 'duration' || s.split.mode === 'count') {
    let t = s.split.seconds;
    if (s.split.mode === 'count') { if (!(dur > 0)) warn(p, 'error', 'split-duration', 'Splitting into equal parts needs a known duration.'); t = dur > 0 ? dur / Math.max(1, s.split.count) : 60; }
    const out = join(dir, `${name}_part%03d.${ext}`);
    p.steps.push({ label: 'Split into chunks', duration: dur, args: [...head(p), '-i', ctx.input, '-map', '0', '-c', 'copy', '-f', 'segment', '-segment_time', sec(t), '-reset_timestamps', '1', '-segment_start_number', '1', out] });
    p.outputs.push(out);
    warn(p, 'info', 'split-keyframe', 'Lossless split cuts on keyframes, so chunk lengths can differ slightly from the requested time.');
    return;
  }
  let cuts: { a: number; b: number; title: string }[] = [];
  if (s.split.mode === 'chapters') cuts = (ctx.media?.chapters ?? []).map((c) => ({ a: c.start, b: c.end, title: c.title }));
  else {
    const pts = [0, ...s.markers.filter((m) => m.kind === 'split').map((m) => m.time).sort((x, y) => x - y), dur].filter((t, i, arr) => i === 0 || t > arr[i - 1] + 0.001);
    for (let i = 0; i + 1 < pts.length; i++) cuts.push({ a: pts[i], b: pts[i + 1], title: '' });
  }
  if (cuts.length < 2 && s.split.mode === 'markers') warn(p, 'error', 'split-markers', 'Add split markers on the timeline (M) to define the cut points.');
  if (!cuts.length && s.split.mode === 'chapters') warn(p, 'error', 'split-chapters', 'This file has no chapters to split on.');
  cuts.forEach((c, i) => {
    const safe = c.title.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 60);
    const out = join(dir, `${name}_${String(i + 1).padStart(2, '0')}${safe ? ` ${safe}` : ''}.${ext}`);
    p.steps.push({ label: `Segment ${i + 1} of ${cuts.length}`, duration: c.b - c.a, args: [...head(p), '-ss', sec(c.a), '-to', sec(c.b), '-i', ctx.input, '-map', '0', '-c', 'copy', '-avoid_negative_ts', 'make_zero', out] });
    p.outputs.push(out);
  });
}

// ------------------------------------------------------------------ public API
export function buildPlan(s: Settings, ctx: Ctx): Plan {
  const p: P = { s, ctx, w: [], badges: new Set(), steps: [], outputs: [], eff: { vcodec: 'none', acodec: 'none', trim: 'none' }, dims: sourceDims(ctx.media?.streams.find((x) => x.type === 'video' && !x.attachedPic)) };
  if (!ctx.input && s.tool !== 'concat') return { steps: [], warnings: [{ level: 'info', code: 'no-input', message: 'Add media to build a command.' }], outputs: [], badges: [], effective: p.eff, dims: null };
  const needsVideo: Settings['tool'][] = ['gif', 'webp', 'frame', 'sequence', 'contact', 'hls', 'dash'];
  if (ctx.media && needsVideo.includes(s.tool) && !vStream(p)) warn(p, 'error', 'no-video', 'This tool needs a video stream, and the source has none.');
  switch (s.tool) {
    case 'transcode': transcode(p); break;
    case 'gif': gif(p); break;
    case 'webp': webp(p); break;
    case 'frame': frame(p); break;
    case 'sequence': sequence(p); break;
    case 'contact': contact(p); break;
    case 'hls': packager(p, 'hls'); break;
    case 'dash': packager(p, 'dash'); break;
    case 'extractAudio': extractAudio(p); break;
    case 'concat': concat(p); break;
    case 'split': split(p); break;
  }
  if (s.tool !== 'transcode' && p.s.video.codec.includes('videotoolbox') && (s.tool === 'hls' || s.tool === 'dash')) p.badges.add('VideoToolbox');
  const order = { error: 0, warn: 1, info: 2 };
  return { steps: p.steps, warnings: p.w.sort((a, b) => order[a.level] - order[b.level]), outputs: p.outputs, badges: [...p.badges], effective: p.eff, dims: p.dims };
}

/** One processed frame at `t` as MJPEG on stdout, for the viewer's output side. */
export function previewArgs(s: Settings, ctx: Ctx, t: number, maxW = 1280): string[] {
  const w: Warning[] = []; const g = new Graph(1);
  const v = ctx.media?.streams.find((x) => x.type === 'video' && !x.attachedPic);
  videoChain(s, ctx, g, sourceDims(v), w, { time: false, fps: v?.fpsStr });
  g.add(`scale='min(${maxW},iw)':-2`);
  const a = ['-hide_banner', '-loglevel', 'error', '-ss', sec(t), '-copyts', '-i', ctx.input];
  for (const i of g.inputs) a.push('-i', i);
  if (g.complex) a.push('-filter_complex', g.full('[vout]'), '-map', '[vout]'); else a.push('-vf', g.simple());
  a.push('-frames:v', '1', '-an', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4', 'pipe:1');
  return a;
}

export function planToScript(plan: Plan, bin = 'ffmpeg'): string {
  const out = ['#!/bin/sh', '# Generated by Spool', 'set -e', ''];
  for (const st of plan.steps) {
    out.push(`# ${st.label}`);
    for (const d of st.mkdirs ?? []) out.push(`mkdir -p ${shq(d)}`);
    for (const f of st.files ?? []) out.push(`cat > ${shq(f.path)} <<'SPOOL_EOF'`, f.content.replace(/\n$/, ''), 'SPOOL_EOF');
    out.push(st.cwd ? `(cd ${shq(st.cwd)} && ${formatCommand(bin, st.args)})` : formatCommand(bin, st.args), '');
  }
  return out.join('\n');
}
export { basename };
