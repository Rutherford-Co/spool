import { describe, expect, it } from 'vitest';
import {
  ProgressParser, SIZE_SAFETY, applyCommand, atempoChain, buildPlan, defaultSettings, formatCommand, fval, highlight, newFilter, normalizeProbe,
  parseCaps, planToScript, sameArgs, shq, sizeBudget, timecode, tokenize, tracksFor, parseTime,
  type Ctx, type MediaInfo, type Settings,
} from '../../src/engine';

const RAW = {
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '120.000000', size: '150000000', bit_rate: '10000000', tags: { Title: 'Demo' } },
  streams: [
    { index: 0, codec_type: 'video', codec_name: 'h264', profile: 'High', width: 1920, height: 1080, pix_fmt: 'yuv420p', r_frame_rate: '30000/1001', avg_frame_rate: '30000/1001', bit_rate: '9800000', disposition: { default: 1 }, tags: { language: 'und' } },
    { index: 1, codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, channel_layout: 'stereo', bit_rate: '192000', disposition: { default: 1 }, tags: { language: 'eng' } },
    { index: 2, codec_type: 'audio', codec_name: 'ac3', sample_rate: '48000', channels: 6, channel_layout: '5.1', bit_rate: '448000', disposition: {}, tags: { language: 'spa' } },
    { index: 3, codec_type: 'subtitle', codec_name: 'mov_text', disposition: {}, tags: { language: 'eng' } },
  ],
  chapters: [{ start_time: '0.0', end_time: '60.0', tags: { title: 'Intro' } }, { start_time: '60.0', end_time: '120.0', tags: { title: 'Main: Part/2' } }],
};
const media: MediaInfo = normalizeProbe(RAW, '/Media/In Put/clip.mp4');
const ctx = (over: Partial<Ctx> = {}): Ctx => ({ input: media.path, media, tmpDir: '/tmp', jobId: 't', ...over });
const S = (fn?: (s: Settings) => void): Settings => { const s = defaultSettings(); s.tracks = tracksFor(media); fn?.(s); return s; };
const args = (s: Settings, c = ctx()) => buildPlan(s, c).steps[0].args;
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];
const codes = (s: Settings, c = ctx()) => buildPlan(s, c).warnings.map((w) => w.code);

describe('transcode', () => {
  it('builds the default H.264/AAC command deterministically', () => {
    expect(args(S())).toEqual(['-hide_banner', '-y', '-i', '/Media/In Put/clip.mp4', '-map', '0:v:0', '-map', '0:a:0', '-map', '0:a:1', '-map', '0:s:0',
      '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-c:s', 'mov_text', '-movflags', '+faststart', '/Media/In Put/clip_out.mp4']);
  });
  it('never overwrites the source: same dir + same container gets a suffix', () => {
    expect(buildPlan(S(), ctx()).outputs[0]).toBe('/Media/In Put/clip_out.mp4');
    expect(buildPlan(S((s) => { s.container = 'mkv'; }), ctx()).outputs[0]).toBe('/Media/In Put/clip.mkv');
  });
  it('switches -c:v copy to re-encode when filters are active, and says so', () => {
    const s = S((x) => { x.video.codec = 'copy'; x.filters.push(newFilter('scale', { w: 1280 })); });
    const plan = buildPlan(s, ctx());
    expect(after(plan.steps[0].args, '-c:v')).toBe('libx264');
    expect(plan.warnings.find((w) => w.code === 'copy-video')?.message).toMatch(/video filters/);
    expect(plan.steps[0].args).toContain('-vf');
  });
  it('keeps copy when filters exist but are disabled or no-ops', () => {
    const s = S((x) => { x.video.codec = 'copy'; x.audio.codec = 'copy'; const f = newFilter('eq'); x.filters.push(f, { ...newFilter('scale'), enabled: false }); });
    const plan = buildPlan(s, ctx());
    expect(after(plan.steps[0].args, '-c:v')).toBe('copy');
    expect(plan.steps[0].args).not.toContain('-vf');
    expect(plan.badges).toContain('Lossless Copy');
  });
  it('switches -c:a copy when audio processing is requested', () => {
    const s = S((x) => { x.audio.codec = 'copy'; x.audio.loudness = 'loudnorm'; });
    const a = args(s);
    expect(after(a, '-c:a')).toBe('aac');
    expect(after(a, '-af')).toBe('loudnorm=I=-16:TP=-1.5:LRA=11');
    expect(after(a, '-ar')).toBe('48000'); // loudnorm resamples internally; pin the rate back
    expect(codes(s)).toContain('copy-audio');
  });
  it('lossless keyframe cut: input seek, copy, make_zero', () => {
    const s = S((x) => { x.video.codec = 'copy'; x.audio.codec = 'copy'; x.trim = { enabled: true, in: 10.5, out: 42, mode: 'keyframe' }; });
    const a = args(s);
    expect(a.slice(2, 8)).toEqual(['-ss', '10.5', '-to', '42', '-i', media.path]);
    expect(after(a, '-avoid_negative_ts')).toBe('make_zero');
    expect(buildPlan(s, ctx()).effective.trim).toBe('keyframe');
  });
  it('frame-accurate cut with copy forces a re-encode', () => {
    const s = S((x) => { x.video.codec = 'copy'; x.trim = { enabled: true, in: 10, out: 20, mode: 'accurate' }; });
    expect(after(args(s), '-c:v')).toBe('libx264');
    expect(args(s)).not.toContain('-avoid_negative_ts');
  });
  it('uses output seeking when subtitles are burned in, so cues stay in sync', () => {
    const s = S((x) => { x.trim = { enabled: true, in: 10, out: 20, mode: 'accurate' }; x.filters.push(newFilter('subtitles', { file: '/s/a.srt' })); });
    const a = args(s);
    expect(a.indexOf('-ss')).toBeGreaterThan(a.indexOf('-i'));
  });
  it('a trim spanning the whole file is not a trim', () => {
    const s = S((x) => { x.trim = { enabled: true, in: 0, out: 120, mode: 'accurate' }; });
    expect(args(s)).not.toContain('-ss');
  });
  it('target size: computes bitrate, runs two passes, first pass is video-only to the null muxer', () => {
    const s = S((x) => { x.video.rateMode = 'size'; x.video.targetMB = 25; x.audio.bitrateK = 96; x.tracks[2].enabled = false; });
    const plan = buildPlan(s, ctx());
    const budget = sizeBudget(s, 120, media.streams.filter((x) => x.type === 'audio'), 1);
    expect(budget.videoK).toBe(Math.floor((25 * 8000 * SIZE_SAFETY) / 120 - 96));
    expect(plan.steps).toHaveLength(2);
    const [p1, p2] = plan.steps.map((x) => x.args);
    expect(p1.slice(-5)).toEqual(['-an', '-sn', '-dn', '-f', 'null'].concat('/dev/null').slice(-5));
    expect(after(p1, '-pass')).toBe('1'); expect(after(p2, '-pass')).toBe('2');
    expect(after(p2, '-b:v')).toBe(`${budget.videoK}k`);
    expect(p1).not.toContain('-c:a');
  });
  it('target size that cannot fit reports an error', () => {
    const s = S((x) => { x.video.rateMode = 'size'; x.video.targetMB = 1; x.audio.bitrateK = 320; });
    expect(codes(s)).toContain('size-small');
  });
  it('x265 two-pass goes through -x265-params; hvc1 tag only on HEVC in MP4/MOV', () => {
    const s = S((x) => { x.video.codec = 'libx265'; x.video.rateMode = '2pass'; });
    const [p1] = buildPlan(s, ctx()).steps.map((x) => x.args);
    expect(after(p1, '-x265-params')).toBe('pass=1:stats=spool-t.x265.log'); expect(buildPlan(s, ctx()).steps[0].cwd).toBe('/tmp');
    expect(after(p1, '-tag:v')).toBe('hvc1');
    expect(args(S())).not.toContain('-tag:v');
    expect(args(S((x) => { x.video.codec = 'libx265'; x.container = 'mkv'; }))).not.toContain('-tag:v');
  });
  it('single-pass fallback for encoders with no two-pass', () => {
    const s = S((x) => { x.video.codec = 'libsvtav1'; x.audio.codec = 'libopus'; x.video.rateMode = '2pass'; });
    expect(buildPlan(s, ctx()).steps).toHaveLength(1);
    expect(codes(s)).toContain('no-2pass');
  });
  it('rejects codec/container pairs that cannot mux', () => {
    const s = S((x) => { x.container = 'webm'; });
    expect(codes(s)).toEqual(expect.arrayContaining(['container-video', 'container-audio']));
  });
  it('ProRes: profile index, Apple vendor tag, pixel format by profile and alpha', () => {
    const mk = (i: number, alpha: boolean) => args(S((x) => { x.container = 'mov'; x.video.codec = 'prores_ks'; x.audio.codec = 'pcm_s24le'; x.video.proresProfile = i; x.video.alpha = alpha; }));
    expect(after(mk(3, false), '-pix_fmt')).toBe('yuv422p10le');
    expect(after(mk(4, true), '-pix_fmt')).toBe('yuva444p10le');
    expect(after(mk(5, false), '-pix_fmt')).toBe('yuv444p10le');
    expect(after(mk(3, false), '-vendor')).toBe('apl0');
    expect(mk(3, false)).not.toContain('-crf');
  });
  it('VP9 constant quality needs -b:v 0', () => {
    const a = args(S((x) => { x.container = 'webm'; x.video.codec = 'libvpx-vp9'; x.audio.codec = 'libopus'; x.video.crf = 31; }));
    expect(a.slice(a.indexOf('-crf'), a.indexOf('-crf') + 4)).toEqual(['-crf', '31', '-b:v', '0']);
    expect(after(a, '-c:s')).toBe('webvtt');
  });
  it('audio-only containers drop video and skip video options', () => {
    const a = args(S((x) => { x.container = 'mp3'; x.audio.codec = 'libmp3lame'; }));
    expect(a).toContain('-vn'); expect(a).not.toContain('-c:v'); expect(a).not.toContain('0:v:0');
  });
  it('strip audio emits -an and no audio maps', () => {
    const a = args(S((x) => { x.audio.disabled = true; }));
    expect(a).toContain('-an'); expect(a).not.toContain('0:a:0');
  });
});

describe('filters and time', () => {
  it('speed chains setpts with pitch-preserving atempo inside the 0.5–2 range', () => {
    const a = args(S((x) => { x.speed = 8; }));
    expect(after(a, '-vf')).toBe('setpts=PTS/8');
    expect(after(a, '-af')).toBe('atempo=2,atempo=2,atempo=2');
    for (const sp of [0.1, 0.25, 0.75, 1.5, 3, 100]) {
      const prod = atempoChain(sp).reduce((n, f) => n * Number(f.split('=')[1]), 1);
      expect(prod).toBeCloseTo(sp, 4);
      for (const f of atempoChain(sp)) { const v = Number(f.split('=')[1]); expect(v).toBeGreaterThanOrEqual(0.5); expect(v).toBeLessThanOrEqual(2); }
    }
  });
  it('fade out lands at the end of the trimmed, retimed output', () => {
    const a = args(S((x) => { x.trim = { enabled: true, in: 20, out: 60, mode: 'accurate' }; x.speed = 2; x.audio.fadeOut = 3; }));
    expect(after(a, '-af')).toBe('atempo=2,afade=t=out:st=17:d=3');
  });
  it('watermark becomes -filter_complex with its own input, placed after external tracks', () => {
    const s = S((x) => {
      x.externals.push({ id: 'e', path: '/s/es.srt', type: 'subtitle', language: 'spa', title: 'Español', isDefault: false, isForced: true });
      x.filters.push(newFilter('eq', { contrast: 1.1 }), newFilter('watermark', { file: '/art/logo.png', anchor: 'tr', margin: 40, scale: 10, opacity: 0.5 }));
    });
    const a = args(s);
    expect(a.filter((x, i) => a[i - 1] === '-i')).toEqual([media.path, '/s/es.srt', '/art/logo.png']);
    expect(after(a, '-filter_complex')).toBe('[2:v]format=rgba,scale=192:-1,colorchannelmixer=aa=0.5[wm0];[0:v:0]eq=contrast=1.1[t1];[t1][wm0]overlay=W-w-40:40[vout]');
    expect(a).toContain('[vout]'); expect(a).not.toContain('0:v:0');
    const tail = a.slice(a.indexOf('-metadata:s:s:1'));
    expect(tail.slice(0, 6)).toEqual(['-metadata:s:s:1', 'language=spa', '-metadata:s:s:1', 'title=Español', '-disposition:s:1', 'forced']);
  });
  it('blurred pad stays a simple -vf graph with internal labels', () => {
    const a = args(S((x) => { x.filters.push(newFilter('pad', { w: 1080, h: 1920, mode: 'blur', blur: 24 })); }));
    expect(after(a, '-vf')).toBe('split[bg0][fg1];[bg0]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=24[bgb2];[fg1]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[fgs3];[bgb2][fgs3]overlay=(W-w)/2:(H-h)/2,setsar=1');
    expect(buildPlan(S((x) => { x.filters.push(newFilter('pad')); }), ctx()).dims).toEqual({ w: 1080, h: 1920 });
  });
  it('scale honours aspect lock and upscale prevention; crop is clamped to the frame', () => {
    const vf = (f: any) => after(args(S((x) => { x.filters.push(f); })), '-vf');
    expect(vf(newFilter('scale', { w: 1280, h: 0, noUpscale: true }))).toBe("scale='min(1280,iw)':-2:flags=lanczos");
    expect(vf(newFilter('scale', { w: 0, h: 720, noUpscale: false, algo: 'spline' }))).toBe('scale=-2:720:flags=spline');
    expect(vf(newFilter('scale', { w: 640, h: 640, lock: false, noUpscale: false }))).toBe('scale=640:640:flags=lanczos,setsar=1');
    expect(vf(newFilter('crop', { w: 4000, h: 500, x: 100, y: 900 }))).toBe('crop=1920:500:0:580');
  });
  it('filter stack order is the stack order', () => {
    const s = S((x) => { x.filters.push(newFilter('deinterlace'), newFilter('rotate', { angle: '90' }), newFilter('sharpen', { method: 'cas', amount: 0.4 })); });
    expect(after(args(s), '-vf')).toBe('bwdif=mode=send_frame:parity=auto:deint=all,transpose=1,cas=strength=0.4');
    s.filters.reverse();
    expect(after(args(s), '-vf')).toBe('cas=strength=0.4,transpose=1,bwdif=mode=send_frame:parity=auto:deint=all');
    expect(buildPlan(s, ctx()).dims).toEqual({ w: 1080, h: 1920 });
  });
  it('reports filters and encoders the local FFmpeg build lacks', () => {
    const s = S((x) => { x.filters.push(newFilter('tonemap')); });
    const c = ctx({ caps: { encoders: ['libx264', 'aac'], filters: ['tonemap', 'format'], version: '7' } });
    expect(codes(s, c)).toContain('missing-zscale');
    expect(after(args(s), '-colorspace')).toBe('bt709');
  });
  it('escapes filter option values at both parsing levels', () => {
    expect(fval("/a b/it's [x], y: z;.srt")).toBe("/a b/it\\\\\\'s \\[x\\]\\, y\\\\: z\\;.srt");
  });
});

describe('tracks, metadata, chapters', () => {
  it('maps tracks in matrix order with changed language and disposition only', () => {
    const s = S((x) => { const [v, a0, a1, sub] = x.tracks; a1.isDefault = true; a0.isDefault = false; a0.language = 'fra'; x.tracks = [v, a1, a0, { ...sub, enabled: false }]; });
    const a = args(s);
    expect(a.filter((x, i) => a[i - 1] === '-map')).toEqual(['0:v:0', '0:a:1', '0:a:0']);
    expect(a.join(' ')).toContain('-disposition:a:0 default -metadata:s:a:1 language=fra -disposition:a:1 0');
    expect(a).not.toContain('-c:s');
  });
  it('strips metadata and writes tags', () => {
    const a = args(S((x) => { x.meta.strip = true; x.meta.title = 'A = B'; }));
    expect(after(a, '-map_metadata')).toBe('-1'); expect(after(a, '-metadata')).toBe('title=A = B');
  });
  it('chapter markers become an ffmetadata input, shifted by trim and speed', () => {
    const s = S((x) => { x.trim = { enabled: true, in: 10, out: 110, mode: 'accurate' }; x.speed = 2; x.markers = [{ id: 'a', time: 10, kind: 'chapter', title: 'One' }, { id: 'b', time: 70, kind: 'chapter', title: 'Two=;#' }, { id: 'c', time: 5, kind: 'chapter', title: 'cut' }]; });
    const st = buildPlan(s, ctx()).steps[0];
    expect(st.files![0].content).toBe(';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=30000\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=30000\nEND=50000\ntitle=Two\\=\\;\\#\n');
    expect(after(st.args, '-map_chapters')).toBe('1');
    expect(st.args.slice(st.args.indexOf('-f'), st.args.indexOf('-f') + 4)).toEqual(['-f', 'ffmetadata', '-i', '/tmp/spool-t-chapters.ffmeta']);
  });
  it('fix timestamps goes before the input', () => {
    const a = args(S((x) => { x.meta.fixTimestamps = true; }));
    expect(a.indexOf('-fflags')).toBeLessThan(a.indexOf('-i')); expect(after(a, '-fflags')).toBe('+genpts+igndts');
  });
});

describe('specialized tools', () => {
  it('GIF uses the split → palettegen → paletteuse pipeline', () => {
    const a = args(S((x) => { x.tool = 'gif'; }));
    expect(after(a, '-vf')).toBe('fps=15,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p2];[s1][p2]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle');
    expect(a.slice(-4)).toEqual(['-an', '-loop', '0', '/Media/In Put/clip.gif']);
  });
  it('contact sheet selects evenly spaced frames and tiles them', () => {
    const a = args(S((x) => { x.tool = 'contact'; x.contact.timestamps = false; }));
    expect(after(a, '-vf')).toBe("select='isnan(prev_selected_t)+gte(t-prev_selected_t,7.5)',scale=474:-2:flags=lanczos,tile=4x4:padding=4:margin=4:color=0x0B0B0D");
  });
  it('HLS ladder: split/scale graph, per-variant bitrates, fixed GOP, variant map', () => {
    const a = args(S((x) => { x.tool = 'hls'; }));
    expect(after(a, '-filter_complex')).toBe('[0:v:0]split=3[r0][r1][r2];[r0]scale=-2:1080:flags=lanczos[v0];[r1]scale=-2:720:flags=lanczos[v1];[r2]scale=-2:480:flags=lanczos[v2]');
    expect(after(a, '-var_stream_map')).toBe('v:0,a:0 v:1,a:1 v:2,a:2');
    expect(after(a, '-g')).toBe('180'); expect(after(a, '-b:v:1')).toBe('2800k');
    expect(a[a.length - 1]).toBe('/Media/In Put/clip_hls/v%v/index.m3u8');
  });
  it('concat demuxer writes an escaped list file; filter mode conforms every clip', () => {
    const s = S((x) => { x.tool = 'concat'; x.concat.inputs = [media.path, "/Media/it's b.mp4"]; x.video.codec = 'copy'; });
    const st = buildPlan(s, ctx()).steps[0];
    expect(st.files![0].content).toBe("file '/Media/In Put/clip.mp4'\nfile '/Media/it'\\''s b.mp4'\n");
    expect(st.args.slice(2, 8)).toEqual(['-f', 'concat', '-safe', '0', '-i', '/tmp/spool-t-concat.txt']);
    s.concat.mode = 'filter';
    const fc = after(buildPlan(s, ctx()).steps[0].args, '-filter_complex');
    expect(fc).toMatch(/\[v0\]\[a0\]\[v1\]\[a1\]concat=n=2:v=1:a=1\[vout\]\[aout\]$/);
    expect(fc).toContain('fps=30000/1001');
  });
  it('split by markers yields one lossless step per segment; by chapters uses titles', () => {
    const s = S((x) => { x.tool = 'split'; x.split.mode = 'markers'; x.markers = [{ id: 'a', time: 30, kind: 'split', title: '' }, { id: 'b', time: 90, kind: 'split', title: '' }]; });
    const steps = buildPlan(s, ctx()).steps;
    expect(steps.map((x) => [after(x.args, '-ss'), after(x.args, '-to')])).toEqual([['0', '30'], ['30', '90'], ['90', '120']]);
    s.split.mode = 'chapters';
    expect(buildPlan(s, ctx()).outputs).toEqual(['/Media/In Put/clip_01 Intro.mp4', '/Media/In Put/clip_02 Main Part2.mp4']);
  });
  it('extract audio writes one file per track with a container that fits the codec', () => {
    const s = S((x) => { x.tool = 'extractAudio'; x.audio.codec = 'copy'; });
    expect(buildPlan(s, ctx()).outputs).toEqual(['/Media/In Put/clip_a1_eng.m4a', '/Media/In Put/clip_a2_spa.ac3']);
  });
});

describe('shell, dock and parsers', () => {
  it('quotes for POSIX shells and tokenizes back to the same arguments', () => {
    const a = ['-i', "/A b/it's $HOME `x`.mov", '-vf', "scale='min(1280,iw)':-2", '-metadata', 'title=', '', 'out file.mp4'];
    expect(shq("it's")).toBe(`'it'\\''s'`);
    expect(tokenize(formatCommand('ffmpeg', a))).toEqual(['ffmpeg', ...a]);
    expect(tokenize('ffmpeg -i "a \\"b\\".mp4" c\\ d.mp4')).toEqual(['ffmpeg', '-i', 'a "b".mp4', 'c d.mp4']);
  });
  it('script export includes list files and directories', () => {
    const sh = planToScript(buildPlan(S((x) => { x.tool = 'concat'; x.concat.inputs = [media.path, '/b.mp4']; }), ctx()));
    expect(sh).toContain("cat > /tmp/spool-t-concat.txt <<'SPOOL_EOF'"); expect(sh.startsWith('#!/bin/sh')).toBe(true);
    expect(planToScript(buildPlan(S((x) => { x.tool = 'sequence'; }), ctx()))).toContain("mkdir -p '/Media/In Put/clip_frames'");
  });
  it('hand edits fold back into settings and regenerate the same command', () => {
    const s = S(); const cmd = formatCommand('ffmpeg', args(s)).replace('-crf 20', '-crf 27').replace('-preset medium', '-preset slow').replace('192k', '128k').replace('clip_out.mp4', 'final cut.mkv').replace(" \\\n  -movflags +faststart", '').replace(' \\\n  -c:s mov_text', ' \\\n  -c:s copy');
    const next = structuredClone(s); const edited = applyCommand(cmd, next);
    expect([next.video.crf, next.video.preset, next.audio.bitrateK, next.container, next.output.name]).toEqual([27, 'slow', 128, 'mkv', 'final cut']);
    expect(sameArgs(edited, args(next))).toBe(true);
  });
  it('unknown options keep the edit as a manual override', () => {
    const s = S(); const next = structuredClone(s);
    const edited = applyCommand(formatCommand('ffmpeg', args(s)).replace('-crf 20', '-crf 20 -x264-params keyint=48'), next);
    expect(sameArgs(edited, args(next))).toBe(false); expect(edited).toContain('keyint=48');
  });
  it('highlights flags with explanations', () => {
    const lines = highlight('ffmpeg', args(S((x) => { x.filters.push(newFilter('scale')); })));
    const vf = lines.find((l) => l[0].text === '-vf')!;
    expect(vf[1].kind).toBe('filter'); expect(vf[1].tip).toContain('scale: resize');
    expect(lines.find((l) => l[0].text === '-crf')![0].tip).toMatch(/Constant Rate Factor/);
    expect(lines.find((l) => l[0].text === '-map')![0].tip).toMatch(/Select a stream/);
  });
  it('parses -progress blocks split across chunks', () => {
    const p = new ProgressParser();
    expect(p.push('frame=120\nfps=59.9\ntotal_size=1048576\nout_time_us=4000')).toEqual([]);
    const [a, b] = p.push('000\nspeed=4.2x\nprogress=continue\nframe=240\nout_time_us=8000000\nspeed=N/A\nprogress=end\n');
    expect(a).toMatchObject({ frame: 120, fps: 59.9, outTime: 4, size: 1048576, speed: 4.2, done: false });
    expect(b).toMatchObject({ frame: 240, outTime: 8, speed: 0, done: true });
  });
  it('normalizes ffprobe output', () => {
    expect(media.duration).toBe(120); expect(media.tags.title).toBe('Demo');
    const v = media.streams[0];
    expect([v.fpsStr, v.vfr, v.bitDepth, v.frames]).toEqual(['30000/1001', false, 8, 3596]);
    expect(media.streams[2]).toMatchObject({ type: 'audio', typeIndex: 1, language: 'spa', channels: 6 });
    const hdr = normalizeProbe({ streams: [{ codec_type: 'video', codec_name: 'hevc', pix_fmt: 'yuv420p10le', color_transfer: 'smpte2084', r_frame_rate: '60/1', avg_frame_rate: '5994/100', width: 3840, height: 2160 }] }, '/x.mkv').streams[0];
    expect([hdr.hdr, hdr.bitDepth, hdr.vfr]).toEqual(['HDR10', 10, false]);
    expect(normalizeProbe({ streams: [{ codec_type: 'video', r_frame_rate: '60/1', avg_frame_rate: '41/1' }] }, '/x').streams[0].vfr).toBe(true);
  });
  it('reads encoder and filter listings', () => {
    const caps = parseCaps(' V....D libx264              libx264 H.264\n A....D aac                  AAC\n V....D = ignored', ' T.C scale             V->V       Scale.\n ... loudnorm          A->A       EBU\n', 'ffmpeg version 7.1 Copyright');
    expect(caps).toEqual({ encoders: ['libx264', 'aac'], filters: ['scale', 'loudnorm'], version: '7.1' });
  });
  it('formats and parses timecode', () => {
    expect(timecode(3661.5, 30)).toBe('01:01:01:15'); expect(timecode(1.001, 29.97)).toBe('00:00:01:00');
    expect(parseTime('1:30')).toBe(90); expect(parseTime('00:00:10:15', 30)).toBe(10.5); expect(parseTime('abc')).toBeNull();
  });
});
