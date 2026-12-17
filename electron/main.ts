import { BrowserWindow, Menu, app, clipboard, dialog, ipcMain, protocol, shell, type MenuItemConstructorOptions } from 'electron';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const isMac = process.platform === 'darwin';
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, bypassCSP: false } }]);

let win: BrowserWindow | null = null;
let tmpDir = '';
const pendingFiles: string[] = [];
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
const readCfg = (): { ffmpeg?: string; ffprobe?: string } => { try { return JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch { return {}; } };

// ------------------------------------------------------------ binaries
// Apps launched from Finder do not inherit the shell PATH, so look where Homebrew and MacPorts install.
function findBinary(name: string, configured?: string): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/usr/bin', path.join(os.homedir(), 'bin'), path.join(os.homedir(), '.local/bin')];
  const cands = [configured, ...dirs.filter(Boolean).map((d) => path.join(d, exe))].filter(Boolean) as string[];
  for (const c of cands) { try { fs.accessSync(c, fs.constants.X_OK); if (fs.statSync(c).isFile()) return c; } catch { /* keep looking */ } }
  return '';
}
const bins = { ffmpeg: '', ffprobe: '' };
function locate() { const c = readCfg(); bins.ffmpeg = findBinary('ffmpeg', c.ffmpeg); bins.ffprobe = findBinary('ffprobe', c.ffprobe); }
const out = (bin: string, args: string[]) => new Promise<string>((res) => {
  if (!bin) return res('');
  execFile(bin, args, { maxBuffer: 1 << 26 }, (_e, stdout) => res(String(stdout ?? '')));
});
async function sysInfo() {
  const [version, encoders, filters] = await Promise.all([out(bins.ffmpeg, ['-version']), out(bins.ffmpeg, ['-hide_banner', '-encoders']), out(bins.ffmpeg, ['-hide_banner', '-filters'])]);
  const fonts = ['/System/Library/Fonts/Menlo.ttc', '/System/Library/Fonts/SFNSMono.ttf', '/System/Library/Fonts/Helvetica.ttc'];
  let ui: unknown = null; try { ui = JSON.parse(flag('ui') ?? 'null'); } catch { ui = null; }
  let actions: string[] = []; try { actions = JSON.parse(flag('do') ?? '[]'); } catch { actions = []; }
  return {
    ffmpeg: bins.ffmpeg, ffprobe: bins.ffprobe, version, encoders, filters, tmpDir, platform: process.platform,
    nullDevice: process.platform === 'win32' ? 'NUL' : '/dev/null', fontFile: isMac ? fonts.find((f) => fs.existsSync(f)) ?? '' : '',
    home: os.homedir(), files: pendingFiles.splice(0), ui, actions, appVersion: app.getVersion(),
  };
}

// ------------------------------------------------------------ job runner
interface Running { proc: ChildProcess; paused: boolean; canceled: boolean }
const running = new Map<string, Running>();
const send = (channel: string, ...a: unknown[]) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...a); };

function runJob(job: { id: string; args: string[]; files?: { path: string; content: string }[]; mkdirs?: string[]; cwd?: string }) {
  return new Promise<{ code: number | null; canceled: boolean; error?: string }>((resolve) => {
    if (!bins.ffmpeg) return resolve({ code: null, canceled: false, error: 'FFmpeg was not found. Install it (brew install ffmpeg) or choose the binary in Output ▸ FFmpeg.' });
    try {
      for (const d of job.mkdirs ?? []) fs.mkdirSync(d, { recursive: true });
      for (const f of job.files ?? []) { fs.mkdirSync(path.dirname(f.path), { recursive: true }); fs.writeFileSync(f.path, f.content); }
    } catch (e) { return resolve({ code: null, canceled: false, error: `Could not prepare job files: ${(e as Error).message}` }); }
    const proc = spawn(bins.ffmpeg, ['-progress', 'pipe:1', '-nostats', ...job.args], { cwd: job.cwd || tmpDir, stdio: ['pipe', 'pipe', 'pipe'] });
    const entry: Running = { proc, paused: false, canceled: false };
    running.set(job.id, entry);
    proc.stdout!.setEncoding('utf8'); proc.stderr!.setEncoding('utf8');
    proc.stdout!.on('data', (d: string) => send('job:progress', job.id, d));
    proc.stderr!.on('data', (d: string) => send('job:log', job.id, d));
    proc.on('error', (e) => { running.delete(job.id); resolve({ code: null, canceled: entry.canceled, error: e.message }); });
    proc.on('close', (code) => { running.delete(job.id); resolve({ code, canceled: entry.canceled }); });
  });
}
function signalJob(id: string, action: 'pause' | 'resume' | 'cancel') {
  const r = running.get(id); if (!r) return false;
  if (action === 'pause' && !r.paused && process.platform !== 'win32') { r.proc.kill('SIGSTOP'); r.paused = true; }
  if (action === 'resume' && r.paused) { r.proc.kill('SIGCONT'); r.paused = false; }
  if (action === 'cancel') {
    r.canceled = true;
    if (r.paused) { r.proc.kill('SIGCONT'); r.paused = false; }
    try { r.proc.stdin?.write('q'); r.proc.stdin?.end(); } catch { /* already closed */ }
    setTimeout(() => { if (running.get(id) === r) r.proc.kill('SIGKILL'); }, 2500);
  }
  return true;
}

// One-shot ffmpeg runs whose stdout is the result (preview frames, waveforms, thumbnails).
const captures = new Map<string, ChildProcess>();
function capture(key: string, args: string[]) {
  return new Promise<{ data: string | null; error?: string }>((resolve) => {
    if (!bins.ffmpeg) return resolve({ data: null, error: 'FFmpeg not found' });
    captures.get(key)?.kill('SIGKILL');
    const proc = spawn(bins.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] }); captures.set(key, proc);
    const chunks: Buffer[] = []; let err = '';
    proc.stdout!.on('data', (d: Buffer) => chunks.push(d));
    proc.stderr!.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    proc.on('error', (e) => resolve({ data: null, error: e.message }));
    proc.on('close', (code, sig) => {
      if (captures.get(key) === proc) captures.delete(key);
      if (sig) return resolve({ data: null, error: 'superseded' });
      const buf = Buffer.concat(chunks);
      resolve(code === 0 && buf.length ? { data: buf.toString('base64') } : { data: null, error: err.trim() || `ffmpeg exited with ${code}` });
    });
  });
}

// ------------------------------------------------------------ media:// with byte ranges (seeking needs 206)
const MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac' };
function registerMedia() {
  protocol.handle('media', async (req) => {
    try {
      const file = decodeURIComponent(new URL(req.url).pathname.slice(1));
      const st = await fs.promises.stat(file);
      const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '');
      let start = 0; let end = st.size - 1;
      if (m) { if (m[1]) start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); if (!m[1] && m[2]) { start = Math.max(0, st.size - Number(m[2])); end = st.size - 1; } }
      if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
      const body = Readable.toWeb(fs.createReadStream(file, { start, end })) as unknown as ReadableStream;
      return new Response(body, { status: m ? 206 : 200, headers: {
        'Content-Type': MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...(m ? { 'Content-Range': `bytes ${start}-${end}/${st.size}` } : {}),
      } });
    } catch { return new Response(null, { status: 404 }); }
  });
}

// ------------------------------------------------------------ window & menu
function createWindow() {
  win = new BrowserWindow({
    width: Number(flag('width')) || 1560, height: Number(flag('height')) || 980, minWidth: 1120, minHeight: 700, show: false,
    title: 'Spool', backgroundColor: isMac ? '#00000000' : '#0B0B0D',
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 17 }, vibrancy: 'under-window' as const, visualEffectState: 'active' as const } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (DEV_URL) win.loadURL(DEV_URL); else win.loadFile(path.join(__dirname, '../dist/index.html'));
  win.on('closed', () => { win = null; });

  const shot = flag('screenshot');
  if (shot) win.webContents.once('did-finish-load', () => setTimeout(async () => {
    const img = await win!.webContents.capturePage(); fs.writeFileSync(shot, img.toPNG()); app.quit();
  }, Number(flag('delay')) || 4000));
}
function buildMenu() {
  const act = (label: string, accelerator: string, action: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => send('menu', action) });
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { label: 'File', submenu: [act('Add Media…', 'CmdOrCtrl+O', 'add-media'), { type: 'separator' }, act('Export', 'CmdOrCtrl+E', 'export'), act('Add to Queue', 'CmdOrCtrl+Shift+E', 'enqueue'), act('Start Queue', 'CmdOrCtrl+Return', 'start-queue'), { type: 'separator' }, act('Copy Command', 'CmdOrCtrl+Shift+C', 'copy-command'), act('Export Shell Script…', 'CmdOrCtrl+Shift+S', 'export-script'), ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }])] },
    { role: 'editMenu' },
    { label: 'View', submenu: [act('Command Palette…', 'CmdOrCtrl+K', 'palette'), act('Toggle Console', 'CmdOrCtrl+Shift+Y', 'console'), { type: 'separator' }, act('Inspector: Probe', 'CmdOrCtrl+1', 'tab-0'), act('Inspector: Video', 'CmdOrCtrl+2', 'tab-1'), act('Inspector: Audio', 'CmdOrCtrl+3', 'tab-2'), act('Inspector: Filters & Color', 'CmdOrCtrl+4', 'tab-3'), act('Inspector: Tracks & Muxing', 'CmdOrCtrl+5', 'tab-4'), act('Inspector: Output & Container', 'CmdOrCtrl+6', 'tab-5'), { type: 'separator' }, { role: 'togglefullscreen' }, ...(DEV_URL ? [{ role: 'toggleDevTools' as const }, { role: 'reload' as const }] : [])] },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------ IPC
function registerIpc() {
  ipcMain.handle('sys:init', () => sysInfo());
  ipcMain.handle('sys:setBinaries', (_e, ffmpeg: string, ffprobe: string) => {
    fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
    fs.writeFileSync(cfgPath(), JSON.stringify({ ffmpeg, ffprobe }, null, 2)); locate(); return sysInfo();
  });
  ipcMain.handle('dlg:open', async (_e, o: { title?: string; filters?: Electron.FileFilter[]; multi?: boolean; dir?: boolean }) => {
    const r = await dialog.showOpenDialog(win!, { title: o.title, filters: o.filters, properties: [o.dir ? 'openDirectory' : 'openFile', ...(o.multi ? ['multiSelections' as const] : []), ...(o.dir ? ['createDirectory' as const] : [])] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('dlg:save', async (_e, o: { defaultPath?: string; filters?: Electron.FileFilter[] }) => (await dialog.showSaveDialog(win!, o)).filePath ?? null);
  ipcMain.handle('probe', (_e, file: string) => new Promise((resolve) => {
    if (!bins.ffprobe) return resolve({ error: 'ffprobe was not found.' });
    execFile(bins.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', file], { maxBuffer: 1 << 26 }, (err, stdout, stderr) => {
      if (err) return resolve({ error: String(stderr || err.message).trim().split('\n').pop() });
      try { resolve({ raw: JSON.parse(stdout), size: fs.statSync(file).size }); } catch (e) { resolve({ error: (e as Error).message }); }
    });
  }));
  ipcMain.handle('job:run', (_e, job) => runJob(job));
  ipcMain.handle('job:signal', (_e, id: string, action: 'pause' | 'resume' | 'cancel') => signalJob(id, action));
  ipcMain.handle('capture', (_e, key: string, args: string[]) => capture(key, args));
  ipcMain.handle('fs:stat', (_e, paths: string[]) => paths.map((p) => {
    try {
      const st = fs.statSync(p); if (!st.isDirectory()) return st.size;
      let total = 0; const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const fp = path.join(d, f.name); if (f.isDirectory()) walk(fp); else total += fs.statSync(fp).size; } };
      walk(p); return total;
    } catch { return -1; }
  }));
  ipcMain.handle('fs:writeText', (_e, file: string, content: string, executable: boolean) => { fs.writeFileSync(file, content, { mode: executable ? 0o755 : 0o644 }); return true; });
  ipcMain.handle('shell:reveal', (_e, file: string) => { if (fs.existsSync(file)) shell.showItemInFolder(file); else shell.openPath(path.dirname(file)); });
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text));
}

// ------------------------------------------------------------ lifecycle
const MEDIA_RE = /\.(mp4|mov|m4v|mkv|webm|avi|ts|mts|m2ts|mxf|mpg|mpeg|wmv|flv|gif|webp|mp3|m4a|wav|flac|ogg|opus|aac|aiff?|ac3)$/i;
for (const a of process.argv.slice(1)) if (!a.startsWith('-') && MEDIA_RE.test(a) && fs.existsSync(a)) pendingFiles.push(path.resolve(a));
app.on('open-file', (e, file) => { e.preventDefault(); if (win) send('open-files', [file]); else pendingFiles.push(file); });
app.whenReady().then(() => {
  tmpDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'spool-'));
  locate(); registerMedia(); registerIpc(); buildMenu(); createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });
app.on('before-quit', () => {
  for (const r of running.values()) { if (r.paused) r.proc.kill('SIGCONT'); r.proc.kill('SIGKILL'); }
  for (const c of captures.values()) c.kill('SIGKILL');
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* temp dir already gone */ }
});
