import type { Ctx, FilterItem, Settings, StreamInfo, Warning } from './types';
import { even, fval, num } from './util';

interface Chain { ins: string[]; f: string[]; outs: string[] }
export type Dims = { w: number; h: number } | null;

/**
 * A filtergraph under construction. Filters are appended linearly; branching
 * filters (blurred pad, overlays, palettes) close the running chain with labels
 * and open a new one. Rendered as a simple graph (-vf) when it has one input,
 * or as -filter_complex when it pulls in extra inputs.
 */
export class Graph {
  chains: Chain[] = [];
  cur: Chain = { ins: [], f: [], outs: [] };
  inputs: string[] = [];
  private n = 0;
  constructor(private nextInput = 1, private main = '[0:v:0]') {}

  add(...f: string[]): this { this.cur.f.push(...f.filter(Boolean)); return this; }
  label(p: string): string { return `[${p}${this.n++}]`; }
  /** Ends the running chain and starts another fed by `ins`. */
  branch(outs: string[], ins: string[]): this {
    this.cur.outs = outs; this.chains.push(this.cur); this.cur = { ins, f: [], outs: [] }; return this;
  }
  /** A side chain that does not touch the running one. */
  side(ins: string[], f: string[], outs: string[]): this { this.chains.push({ ins, f, outs }); return this; }
  /** Labels that address the current stream, closing the running chain if it has filters. */
  tap(): string[] {
    if (this.cur.f.length === 0) return this.cur.ins.length ? this.cur.ins : [this.main];
    const l = this.label('t'); this.cur.outs = [l]; this.chains.push(this.cur); this.cur = { ins: [l], f: [], outs: [] };
    return [l];
  }
  addInput(path: string): number { this.inputs.push(path); return this.nextInput + this.inputs.length - 1; }
  get complex(): boolean { return this.inputs.length > 0; }
  get empty(): boolean { return this.chains.length === 0 && this.cur.f.length === 0; }
  names(): string[] {
    return [...this.chains, this.cur].flatMap((c) => c.f.map((x) => x.split('=')[0]));
  }
  /** Simple form: one implicit input, one implicit output. */
  simple(): string {
    return [...this.chains, this.cur].filter((c) => c.f.length).map((c) => c.ins.join('') + c.f.join(',') + c.outs.join('')).join(';');
  }
  /** Complex form: explicit input pad on the first chain and `out` on the last. */
  full(out: string): string {
    const all = [...this.chains, this.cur].filter((c) => c.f.length);
    if (!all.length) return `${this.main}null${out}`;
    return all.map((c, i) => (c.ins.length ? c.ins.join('') : this.main) + c.f.join(',') + (i === all.length - 1 ? out : c.outs.join(''))).join(';');
  }
}

const hex = (c: string) => `0x${String(c || '#000000').replace('#', '').toUpperCase()}`;
const anchorXY = (a: string, m: number, W: string, w: string, H: string, h: string): [string, string] => {
  const x = a[1] === 'l' ? `${m}` : a[1] === 'c' ? `(${W}-${w})/2` : `${W}-${w}-${m}`;
  const y = a[0] === 't' ? `${m}` : a[0] === 'm' ? `(${H}-${h})/2` : `${H}-${h}-${m}`;
  return [x, y];
};
export const active = (s: Settings): FilterItem[] => s.filters.filter((f) => f.enabled && !isNoop(f));
function isNoop(f: FilterItem): boolean {
  const p = f.p;
  switch (f.type) {
    case 'scale': return !p.w && !p.h;
    case 'flip': return !p.h && !p.v;
    case 'eq': return p.brightness === 0 && p.contrast === 1 && p.saturation === 1 && p.gamma === 1;
    case 'lut3d': case 'watermark': case 'subtitles': return !p.file;
    case 'sharpen': return !p.amount;
    default: return false;
  }
}
export function sourceDims(v: StreamInfo | undefined | null): Dims {
  if (!v || !v.width || !v.height) return null;
  const rot = Math.abs(v.rotation) % 180 === 90;
  return rot ? { w: v.height, h: v.width } : { w: v.width, h: v.height };
}

export interface ChainResult { dims: Dims; burnsTimedText: boolean }

/** Appends the user's filter stack (and optionally the time-remap filters) to `g`. */
export function videoChain(s: Settings, ctx: Ctx, g: Graph, start: Dims, w: Warning[], opts: { time: boolean; fps?: string }): ChainResult {
  let d: Dims = start ? { ...start } : null;
  let timed = false;
  for (const f of s.filters) {
    if (!f.enabled) continue;
    if (isNoop(f)) {
      if (['lut3d', 'watermark', 'subtitles'].includes(f.type)) w.push({ level: 'warn', code: 'filter-file', message: `${f.type === 'lut3d' ? '3D LUT' : f.type === 'watermark' ? 'Watermark' : 'Subtitles'} filter has no file selected and was skipped.` });
      continue;
    }
    const p = f.p;
    switch (f.type) {
      case 'scale': {
        const W = Math.round(p.w) || 0, H = Math.round(p.h) || 0; const fl = `flags=${p.algo}`;
        const cw = p.noUpscale ? `'min(${W},iw)'` : `${W}`, ch = p.noUpscale ? `'min(${H},ih)'` : `${H}`;
        if (p.lock && W && !H) g.add(`scale=${cw}:-2:${fl}`);
        else if (p.lock && H && !W) g.add(`scale=-2:${ch}:${fl}`);
        else if (p.lock) g.add(`scale=${cw}:${ch}:force_original_aspect_ratio=decrease:force_divisible_by=2:${fl}`);
        else g.add(`scale=${W ? cw : 'iw'}:${H ? ch : 'ih'}:${fl}`, 'setsar=1');
        if (d) {
          const tw = W ? (p.noUpscale ? Math.min(W, d.w) : W) : 0, th = H ? (p.noUpscale ? Math.min(H, d.h) : H) : 0;
          if (p.lock) {
            const r = Math.min(tw ? tw / d.w : Infinity, th ? th / d.h : Infinity);
            d = { w: even(d.w * r), h: even(d.h * r) };
          } else d = { w: tw || d.w, h: th || d.h };
        }
        break;
      }
      case 'crop': {
        let cw = even(p.w), ch = even(p.h), x = Math.max(0, Math.round(p.x)), y = Math.max(0, Math.round(p.y));
        if (d) { cw = Math.min(cw, even(d.w)); ch = Math.min(ch, even(d.h)); x = Math.min(x, d.w - cw); y = Math.min(y, d.h - ch); }
        g.add(`crop=${cw}:${ch}:${Math.max(0, x)}:${Math.max(0, y)}`); d = { w: cw, h: ch };
        break;
      }
      case 'pad': {
        const W = even(p.w), H = even(p.h);
        if (p.mode === 'blur') {
          const bg = g.label('bg'), fg = g.label('fg'), bgo = g.label('bgb'), fgo = g.label('fgs');
          g.add('split').branch([bg, fg], [bgo, fgo]);
          g.side([bg], [`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `gblur=sigma=${num(p.blur)}`], [bgo]);
          g.side([fg], [`scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`], [fgo]);
          g.add(`overlay=(W-w)/2:(H-h)/2`, 'setsar=1');
        } else {
          g.add(`scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${hex(p.color)}`, 'setsar=1');
        }
        d = { w: W, h: H };
        break;
      }
      case 'rotate':
        if (p.angle === '180') g.add('hflip', 'vflip');
        else { g.add(`transpose=${p.angle === '90' ? 1 : 2}`); if (d) d = { w: d.h, h: d.w }; }
        break;
      case 'flip': g.add(p.h ? 'hflip' : '', p.v ? 'vflip' : ''); break;
      case 'eq': {
        const parts = [['brightness', 0], ['contrast', 1], ['saturation', 1], ['gamma', 1]].filter(([k, def]) => p[k as string] !== def).map(([k]) => `${k}=${num(p[k as string])}`);
        g.add(`eq=${parts.join(':')}`);
        break;
      }
      case 'temperature': g.add(`colortemperature=temperature=${Math.round(p.kelvin)}:mix=${num(p.mix)}`); break;
      case 'lut3d': g.add(`lut3d=file=${fval(p.file)}:interp=${p.interp}`); break;
      case 'tonemap':
        g.add(`zscale=t=linear:npl=${Math.round(p.npl)}`, 'format=gbrpf32le', 'zscale=p=bt709', `tonemap=tonemap=${p.algo}:desat=${num(p.desat)}`, 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p');
        break;
      case 'deinterlace': g.add(`bwdif=mode=${p.mode}:parity=${p.parity}:deint=all`); break;
      case 'denoise': {
        const st = Number(p.strength);
        g.add(p.method === 'nlmeans' ? `nlmeans=s=${num(st)}` : `hqdn3d=${num(st)}:${num(st * 0.75)}:${num(st * 1.5)}:${num(st * 1.125)}`);
        break;
      }
      case 'sharpen': g.add(p.method === 'cas' ? `cas=strength=${num(Math.min(1, p.amount))}` : `unsharp=5:5:${num(p.amount)}:5:5:0`); break;
      case 'watermark': {
        const idx = g.addInput(p.file); const wm = g.label('wm');
        const sc = d ? `scale=${even(d.w * p.scale / 100)}:-1` : `scale=iw*${num(p.scale / 100)}:-1`;
        g.side([`[${idx}:v]`], ['format=rgba', sc, ...(p.opacity < 1 ? [`colorchannelmixer=aa=${num(p.opacity)}`] : [])], [wm]);
        const base = g.tap();
        g.cur = { ins: [...base, wm], f: [], outs: [] };
        const [x, y] = anchorXY(p.anchor, Math.round(p.margin), 'W', 'w', 'H', 'h');
        g.add(`overlay=${x}:${y}`);
        break;
      }
      case 'subtitles': {
        timed = true;
        const isAss = /\.(ass|ssa)$/i.test(p.file);
        if (isAss && !p.restyle) g.add(`ass=${fval(p.file)}`);
        else if (p.restyle) {
          const c = String(p.color).replace('#', '').toUpperCase(); const bgr = c.slice(4, 6) + c.slice(2, 4) + c.slice(0, 2);
          g.add(`subtitles=filename=${fval(p.file)}:force_style=${fval(`FontName=${p.font},FontSize=${Math.round(p.size)},PrimaryColour=&H00${bgr},Outline=${num(p.outline)}`)}`);
        } else g.add(`subtitles=filename=${fval(p.file)}`);
        break;
      }
      case 'timecode': {
        timed = true;
        const [x, y] = anchorXY(p.anchor, 24, 'w', 'text_w', 'h', 'text_h');
        const rate = opts.fps || '30';
        g.add(`drawtext=${ctx.fontFile ? `fontfile=${fval(ctx.fontFile)}:` : ''}timecode=${fval(p.start)}:rate=${rate}:fontsize=${Math.round(p.size)}:fontcolor=${hex(p.color)}:x=${x}:y=${y}${p.box ? ':box=1:boxcolor=black@0.55:boxborderw=10' : ''}`);
        break;
      }
    }
  }
  if (opts.time) {
    if (s.speed !== 1) g.add(`setpts=PTS/${num(s.speed, 4)}`);
    if (s.reverse) g.add('reverse');
    if (s.interpolate.enabled) g.add(`minterpolate=fps=${num(s.interpolate.fps)}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`);
  }
  return { dims: d, burnsTimedText: timed };
}

/** atempo accepts 0.5–2.0 per instance on every ffmpeg version; chain for anything beyond. */
export function atempoChain(speed: number): string[] {
  const out: string[] = []; let s = speed;
  if (!(s > 0) || s === 1) return out;
  while (s > 2 + 1e-9) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5 - 1e-9) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${num(s, 6)}`);
  return out;
}

export function audioChain(s: Settings, outDuration: number, w: Warning[]): string[] {
  const a = s.audio; const f: string[] = [];
  if (a.channels === 'center') f.push('pan=mono|c0=FC');
  if (a.highpass > 0) f.push(`highpass=f=${Math.round(a.highpass)}`);
  if (a.lowpass > 0) f.push(`lowpass=f=${Math.round(a.lowpass)}`);
  if (a.silenceTrim) f.push(`silenceremove=start_periods=1:start_threshold=${num(a.silenceDb)}dB:stop_periods=-1:stop_duration=0.5:stop_threshold=${num(a.silenceDb)}dB`);
  f.push(...atempoChain(s.speed));
  if (s.reverse) f.push('areverse');
  if (a.gainDb !== 0) f.push(`volume=${num(a.gainDb)}dB`);
  if (a.loudness === 'loudnorm') f.push(`loudnorm=I=${num(a.lufs)}:TP=${num(a.truePeak)}:LRA=${num(a.lra)}`);
  if (a.loudness === 'dynaudnorm') f.push('dynaudnorm=f=250:g=15:p=0.95');
  if (a.fadeIn > 0) f.push(`afade=t=in:st=0:d=${num(a.fadeIn)}`);
  if (a.fadeOut > 0) {
    if (outDuration > 0) f.push(`afade=t=out:st=${num(Math.max(0, outDuration - a.fadeOut))}:d=${num(a.fadeOut)}`);
    else w.push({ level: 'warn', code: 'fade-duration', message: 'Fade out needs a known duration; it was skipped.' });
  }
  return f;
}
export const audioFiltersActive = (s: Settings) => {
  const a = s.audio;
  return a.loudness !== 'off' || a.gainDb !== 0 || a.fadeIn > 0 || a.fadeOut > 0 || a.highpass > 0 || a.lowpass > 0 || a.silenceTrim || a.channels === 'center';
};
