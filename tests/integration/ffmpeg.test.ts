// Runs generated commands through the real ffmpeg binary on synthetic media.
// Everything lives under a directory whose name stresses every escaping path.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildPlan, defaultSettings, newFilter, normalizeProbe, parseCaps, planToScript, previewArgs, tracksFor, type Caps, type Ctx, type MediaInfo, type Plan, type Settings } from '../../src/engine';

const FF = process.env.FFMPEG || 'ffmpeg'; const FP = process.env.FFPROBE || 'ffprobe';
const have = spawnSync(FF, ['-version']).status === 0;
const run = (a: string[]) => spawnSync(FF, a, { encoding: 'utf8', maxBuffer: 1 << 26 });
const probe = (p: string): MediaInfo => normalizeProbe(JSON.parse(spawnSync(FP, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', p], { encoding: 'utf8' }).stdout), p, statSync(p).size);

let root = ''; let src = ''; let src2 = ''; let hdr = ''; let srt = ''; let png = ''; let cube = ''; let media: MediaInfo; let caps: Caps;
const S = (fn?: (s: Settings) => void, m: MediaInfo = media): Settings => { const s = defaultSettings(); s.tracks = tracksFor(m); s.output.dir = join(root, 'out'); s.video.preset = 'ultrafast'; fn?.(s); return s; };
const ctx = (m: MediaInfo = media, extra: Partial<Ctx> = {}): Ctx => ({ input: m.path, media: m, tmpDir: root, jobId: `j${Math.random().toString(36).slice(2, 8)}`, caps, ...extra });
function exec(plan: Plan): void {
  expect(plan.warnings.filter((w) => w.level === 'error'), JSON.stringify(plan.warnings)).toEqual([]);
  expect(plan.steps.length).toBeGreaterThan(0);
  for (const st of plan.steps) {
    for (const d of st.mkdirs ?? []) mkdirSync(d, { recursive: true });
    for (const f of st.files ?? []) writeFileSync(f.path, f.content);
    const r = spawnSync(FF, st.args, { encoding: 'utf8', maxBuffer: 1 << 26, cwd: st.cwd });
    expect(r.status, `${st.label}\n${st.args.join(' ')}\n${r.stderr.slice(-1500)}`).toBe(0);
  }
}
const go = (fn?: (s: Settings) => void, m?: MediaInfo, extra?: Partial<Ctx>) => { const plan = buildPlan(S(fn, m ?? media), ctx(m ?? media, extra)); exec(plan); return plan; };
const needs = (kind: 'encoders' | 'filters', ...n: string[]) => n.every((x) => caps[kind].includes(x));

describe.skipIf(!have)('generated commands run on real ffmpeg', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "spool it's [t]; a,b: "));
    mkdirSync(join(root, 'out'));
    caps = parseCaps(run(['-hide_banner', '-encoders']).stdout, run(['-hide_banner', '-filters']).stdout, run(['-version']).stdout);
    src = join(root, 'source clip.mp4'); src2 = join(root, "second 'clip'.mp4"); hdr = join(root, 'hdr.mkv');
    const gen = (out: string, size: string, extra: string[] = []) => expect(run(['-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=25:d=4`, '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-f', 'lavfi', '-i', 'sine=f=880:d=4',
      '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=spa', ...extra, out]).status).toBe(0);
    gen(src, '640x360'); gen(src2, '320x240');
    srt = join(root, "subs, it's: [x].srt"); writeFileSync(srt, '1\n00:00:00,500 --> 00:00:03,500\nHello, world\n');
    png = join(root, 'logo [1].png'); expect(run(['-y', '-f', 'lavfi', '-i', 'color=c=red@0.8:s=200x80,format=rgba', '-frames:v', '1', png]).status).toBe(0);
    cube = join(root, "look: a'b.cube");
    const rows = ['LUT_3D_SIZE 2']; for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) rows.push(`${r} ${g} ${b}`);
    writeFileSync(cube, rows.join('\n') + '\n');
    media = probe(src);
    if (needs('encoders', 'libx265')) run(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=1', '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', hdr]);
  });

  it('default transcode keeps both audio tracks and their languages', () => {
    const m = probe(go().outputs[0]);
    expect(m.streams.map((s) => s.codec)).toEqual(['h264', 'aac', 'aac']); expect(m.streams[2].language).toBe('spa');
  });
  it('full filter stack with hostile file names', () => {
    const plan = go((s) => {
      s.filters.push(newFilter('deinterlace'), newFilter('crop', { w: 600, h: 320, x: 20, y: 20 }), newFilter('eq', { brightness: 0.05, contrast: 1.1, saturation: 1.2, gamma: 0.95 }),
        newFilter('temperature', { kelvin: 5200 }), newFilter('lut3d', { file: cube }), newFilter('denoise'), newFilter('sharpen'), newFilter('flip'), newFilter('rotate', { angle: '90' }),
        newFilter('scale', { w: 0, h: 480, noUpscale: false }), newFilter('subtitles', { file: srt, restyle: true }), newFilter('timecode'), newFilter('watermark', { file: png, anchor: 'tl' }), newFilter('sharpen', { method: 'cas', amount: 0.3 }));
      s.output.name = 'stack';
    });
    const v = probe(plan.outputs[0]).streams[0];
    expect([v.width, v.height]).toEqual([plan.dims!.w, plan.dims!.h]); expect([v.width, v.height]).toEqual([256, 480]);
  });
  it('blurred 9:16 pad and solid pad land on the canvas size', () => {
    expect(probe(go((s) => { s.filters.push(newFilter('pad')); s.output.name = 'vertical'; }).outputs[0]).streams[0]).toMatchObject({ width: 1080, height: 1920 });
    expect(probe(go((s) => { s.filters.push(newFilter('pad', { w: 640, h: 640, mode: 'color', color: '#102030' })); s.output.name = 'square'; }).outputs[0]).streams[0]).toMatchObject({ width: 640, height: 640 });
  });
  it('speed, reverse, interpolation and the audio chain change duration as predicted', () => {
    const plan = go((s) => { s.speed = 2; s.reverse = true; s.interpolate = { enabled: true, fps: 50 }; s.audio.loudness = 'loudnorm'; s.audio.gainDb = -3; s.audio.fadeIn = 0.2; s.audio.fadeOut = 0.5; s.audio.highpass = 80; s.audio.lowpass = 12000; s.audio.channels = 'mono'; s.audio.sampleRate = '44100'; s.output.name = 'retime'; });
    const m = probe(plan.outputs[0]);
    expect(m.duration).toBeGreaterThan(1.8); expect(m.duration).toBeLessThan(2.3);
    expect(m.streams[1]).toMatchObject({ channels: 1, sampleRate: 44100 }); expect(m.streams[0].fps).toBe(50);
  });
  it('slow motion below 0.5× chains atempo', () => {
    const m = probe(go((s) => { s.speed = 0.25; s.trim = { enabled: true, in: 0, out: 1, mode: 'accurate' }; s.audio.loudness = 'dynaudnorm'; s.output.name = 'slow'; }).outputs[0]);
    expect(m.duration).toBeGreaterThan(3.8); expect(m.duration).toBeLessThan(4.3);
  });
  it('lossless keyframe cut and frame-accurate cut', () => {
    const k = go((s) => { s.video.codec = 'copy'; s.audio.codec = 'copy'; s.trim = { enabled: true, in: 1, out: 3, mode: 'keyframe' }; s.output.name = 'kf'; });
    expect(k.badges).toContain('Lossless Copy'); expect(probe(k.outputs[0]).duration).toBeCloseTo(2, 0);
    const a = probe(go((s) => { s.trim = { enabled: true, in: 0.52, out: 2.52, mode: 'accurate' }; s.audio.disabled = true; s.output.name = 'acc'; }).outputs[0]);
    expect(a.streams[0].frames).toBe(50);
  });
  it('target file size lands under the target with two passes', () => {
    const plan = go((s) => { s.video.rateMode = 'size'; s.video.targetMB = 0.25; s.video.preset = 'medium'; s.audio.bitrateK = 64; s.tracks[2].enabled = false; s.output.name = 'sized'; });
    expect(plan.steps).toHaveLength(2);
    const size = statSync(plan.outputs[0]).size; expect(size).toBeLessThan(250000); expect(size).toBeGreaterThan(150000);
  });
  it('two-pass VBR and CBR', () => {
    go((s) => { s.video.rateMode = '2pass'; s.video.bitrateK = 500; s.video.maxrateK = 800; s.video.bufsizeK = 1000; s.output.name = 'vbr2'; });
    go((s) => { s.video.rateMode = 'cbr'; s.video.bitrateK = 600; s.container = 'ts'; s.video.gop = 25; s.video.cfr = true; s.video.fps = '30000/1001'; s.video.profile = 'high'; s.video.level = '4.0'; s.video.tune = 'film'; s.output.name = 'cbr'; });
  });
  it.runIf(have)('HEVC (1-pass, 2-pass, hvc1), AV1, VP9, ProRes', () => {
    if (needs('encoders', 'libx265')) {
      const m = probe(go((s) => { s.video.codec = 'libx265'; s.video.pixFmt = 'yuv420p10le'; s.video.tune = 'grain'; s.output.name = 'hevc'; }).outputs[0]);
      expect(m.streams[0].tags).toBeDefined(); expect(m.streams[0].bitDepth).toBe(10);
      expect(spawnSync(FP, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_tag_string', '-of', 'csv=p=0', m.path], { encoding: 'utf8' }).stdout.trim()).toBe('hvc1');
      go((s) => { s.video.codec = 'libx265'; s.video.rateMode = '2pass'; s.video.bitrateK = 400; s.output.name = 'hevc2'; });
    }
    if (needs('encoders', 'libsvtav1', 'libopus')) go((s) => { s.video.codec = 'libsvtav1'; s.audio.codec = 'libopus'; s.video.crf = 40; s.output.name = 'av1'; });
    if (needs('encoders', 'libvpx-vp9', 'libopus')) go((s) => { s.container = 'webm'; s.video.codec = 'libvpx-vp9'; s.audio.codec = 'libopus'; s.video.crf = 40; s.output.name = 'vp9'; });
    for (const [i, alpha, fmt] of [[0, false, 'yuv422p10le'], [3, false, 'yuv422p10le'], [4, true, 'yuva444p10le']] as const) {
      const m = probe(go((s) => { s.container = 'mov'; s.video.codec = 'prores_ks'; s.video.proresProfile = i; s.video.alpha = alpha; s.audio.codec = 'pcm_s24le'; s.output.name = `prores${i}`; }).outputs[0]);
      expect(m.streams[0].codec).toBe('prores'); expect(m.streams[0].pixFmt.slice(0, 8)).toBe(fmt.slice(0, 8)); // the decoder reports 4444 as 12-bit
    }
  });
  it('every audio codec in a container that holds it', () => {
    const pairs: [Settings['container'], Settings['audio']['codec']][] = [['m4a', 'aac'], ['m4a', 'alac'], ['mp3', 'libmp3lame'], ['ogg', 'libopus'], ['flac', 'flac'], ['wav', 'pcm_s16le'], ['wav', 'pcm_s24le'], ['wav', 'pcm_f32le'], ['mkv', 'ac3'], ['mkv', 'eac3']];
    for (const [container, codec] of pairs) {
      if (!needs('encoders', codec)) continue;
      const m = probe(go((s) => { s.container = container; s.audio.codec = codec; s.audio.silenceTrim = codec === 'flac'; s.audio.channels = codec === 'ac3' ? '5.1' : 'stereo'; s.output.name = `aud_${codec}`; }).outputs[0]);
      if (container !== 'mkv') expect(m.streams.map((x) => x.type), codec).toEqual(m.streams.map(() => 'audio'));
      expect(m.streams.at(-1)!.type).toBe('audio');
    }
  });
  it('track matrix: reorder, retag, external subtitle and audio, metadata, chapters', () => {
    const plan = go((s) => {
      const [v, a0, a1] = s.tracks; a1.isDefault = true; a0.isDefault = false; a0.title = 'Commentary'; s.tracks = [v, a1, a0]; s.container = 'mkv';
      s.externals.push({ id: '1', path: srt, type: 'subtitle', language: 'eng', title: 'English', isDefault: true, isForced: false }, { id: '2', path: src2, type: 'audio', language: 'fra', title: '', isDefault: false, isForced: false });
      s.video.codec = 'copy'; s.audio.codec = 'copy'; s.meta.title = "It's: a = test"; s.meta.artist = 'Mac'; s.meta.fixTimestamps = true;
      s.markers = [{ id: 'a', time: 0, kind: 'chapter', title: 'Start' }, { id: 'b', time: 2, kind: 'chapter', title: 'Second; half=1' }]; s.output.name = 'mux';
    });
    const m = probe(plan.outputs[0]);
    expect(m.streams.map((s) => `${s.type}:${s.language}`)).toEqual(['video:', 'audio:spa', 'audio:eng', 'subtitle:eng', 'audio:fra']);
    expect(m.streams[1].isDefault).toBe(true); expect(m.streams[2].isDefault).toBe(false); expect(m.streams[2].title).toBe('Commentary');
    expect(m.tags.title).toBe("It's: a = test"); expect(m.chapters.map((c) => c.title)).toEqual(['Start', 'Second; half=1']);
  });
  it('external subtitle into MP4 becomes mov_text; metadata strip removes tags', () => {
    const m = probe(go((s) => { s.externals.push({ id: '1', path: srt, type: 'subtitle', language: 'eng', title: '', isDefault: false, isForced: true }); s.meta.strip = true; s.output.name = 'subs'; }).outputs[0]);
    expect(m.streams.at(-1)).toMatchObject({ codec: 'mov_text', isForced: true }); expect(m.tags.encoder ?? m.tags.title).toBe(m.tags.encoder);
  });
  it('GIF, animated WebP, frame, sequence, contact sheet', () => {
    const g = probe(go((s) => { s.tool = 'gif'; s.gif.width = 240; s.filters.push(newFilter('watermark', { file: png })); }).outputs[0]);
    expect(g.streams[0]).toMatchObject({ codec: 'gif', width: 240 });
    go((s) => { s.tool = 'gif'; s.gif.dither = 'sierra2_4a'; s.gif.statsMode = 'full'; s.output.name = 'g2'; });
    if (needs('encoders', 'libwebp')) expect(existsSync(go((s) => { s.tool = 'webp'; s.webp.width = 200; }).outputs[0])).toBe(true);
    for (const format of ['png', 'tiff', 'jpg'] as const) expect(probe(go((s) => { s.tool = 'frame'; s.frame = { format, time: 1.5 }; }).outputs[0]).streams[0].width).toBe(640);
    const seq = go((s) => { s.tool = 'sequence'; s.sequence.fps = 5; s.trim = { enabled: true, in: 0, out: 2, mode: 'accurate' }; });
    expect(readdirSync(seq.outputs[0]).length).toBe(10);
    const cs = probe(go((s) => { s.tool = 'contact'; s.contact = { cols: 3, rows: 2, width: 900, timestamps: needs('filters', 'drawtext'), format: 'jpg' }; }).outputs[0]).streams[0];
    expect(cs.width).toBe(3 * 294 + 4 * 2 + 4 * 2);
  });
  it('HLS (ts + fmp4) and DASH packages', () => {
    for (const hlsType of ['mpegts', 'fmp4'] as const) {
      const plan = go((s) => { s.tool = 'hls'; s.stream.segment = 2; s.stream.hlsType = hlsType; s.stream.ladder = [{ height: 360, videoK: 600, audioK: 96, on: true }, { height: 180, videoK: 250, audioK: 64, on: true }]; s.output.name = `pkg_${hlsType}`; });
      expect(existsSync(plan.outputs[0])).toBe(true); expect(readdirSync(join(plan.outputs[0], '..', 'v1')).length).toBeGreaterThan(2);
    }
    const d = go((s) => { s.tool = 'dash'; s.stream.segment = 2; s.stream.ladder = [{ height: 360, videoK: 600, audioK: 96, on: true }, { height: 180, videoK: 250, audioK: 64, on: true }]; });
    expect(existsSync(d.outputs[0])).toBe(true);
  });
  it('extract audio, concat (both modes), split (chunks, markers)', () => {
    const ex = go((s) => { s.tool = 'extractAudio'; s.audio.codec = 'copy'; });
    expect(ex.outputs).toHaveLength(2); for (const o of ex.outputs) expect(probe(o).streams[0].codec).toBe('aac');
    const others = { [src2]: probe(src2) };
    const lossless = go((s) => { s.tool = 'concat'; s.concat.inputs = [src, src]; s.output.name = 'joined'; });
    expect(probe(lossless.outputs[0]).duration).toBeCloseTo(8, 0);
    const re = go((s) => { s.tool = 'concat'; s.concat = { mode: 'filter', inputs: [src, src2] }; s.output.name = 'joined_re'; }, media, { others });
    const m = probe(re.outputs[0]); expect(m.duration).toBeCloseTo(8, 0); expect(m.streams[0].width).toBe(640);
    const chunks = go((s) => { s.tool = 'split'; s.split = { mode: 'duration', seconds: 2, count: 2 }; s.output.name = 'chunk'; });
    expect(readdirSync(join(root, 'out')).filter((f) => f.startsWith('chunk_part')).length).toBe(2); expect(chunks.badges).toContain('Lossless Copy');
    const marks = go((s) => { s.tool = 'split'; s.split.mode = 'markers'; s.markers = [{ id: 'a', time: 1, kind: 'split', title: '' }, { id: 'b', time: 3, kind: 'split', title: '' }]; s.output.name = 'mark'; });
    expect(marks.outputs).toHaveLength(3);
  });
  it.runIf(have)('HDR source: tone map to SDR, or keep HDR tags at 10-bit', () => {
    if (!existsSync(hdr)) return;
    const h = probe(hdr); expect(h.streams[0].hdr).toBe('HDR10');
    if (needs('filters', 'zscale', 'tonemap')) {
      const sdr = probe(go((s) => { s.filters.push(newFilter('tonemap')); s.output.name = 'sdr'; }, h).outputs[0]).streams[0];
      expect([sdr.colorTransfer, sdr.pixFmt]).toEqual(['bt709', 'yuv420p']);
    }
    const keep = buildPlan(S((s) => { s.video.codec = 'libx265'; s.video.pixFmt = 'yuv420p10le'; s.output.name = 'hdrkeep'; }, h), ctx(h));
    exec(keep); expect(keep.badges).toEqual(expect.arrayContaining(['HDR10', '10-Bit']));
    expect(probe(keep.outputs[0]).streams[0].colorTransfer).toBe('smpte2084');
    expect(buildPlan(S(undefined, h), ctx(h)).warnings.map((w) => w.code)).toContain('hdr-8bit');
  });
  it('preview frames render with the same graph, including subtitles and overlays', () => {
    const s = S((x) => { x.filters.push(newFilter('eq', { saturation: 0 }), newFilter('subtitles', { file: srt }), newFilter('watermark', { file: png }), newFilter('pad', { w: 360, h: 640 })); });
    const r = spawnSync(FF, previewArgs(s, ctx(), 1.2, 320), { maxBuffer: 1 << 26 });
    expect(r.status, r.stderr.toString().slice(-800)).toBe(0); expect(r.stdout.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });
  it('exported shell script reproduces the job under /bin/sh', () => {
    const plan = buildPlan(S((s) => { s.tool = 'concat'; s.concat.inputs = [src, src2]; s.concat.mode = 'filter'; s.filters = []; s.output.name = "from 'script'"; }), ctx(media, { others: { [src2]: probe(src2) } }));
    const sh = join(root, 'job.sh'); writeFileSync(sh, planToScript(plan, FF));
    const r = spawnSync('/bin/sh', [sh], { encoding: 'utf8' }); expect(r.status, r.stderr.slice(-800)).toBe(0);
    expect(existsSync(plan.outputs[0])).toBe(true);
  });
});
