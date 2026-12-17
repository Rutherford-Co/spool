import { contextBridge, ipcRenderer, webUtils } from 'electron';

const on = (channel: string) => (cb: (...a: any[]) => void) => {
  const h = (_e: unknown, ...a: any[]) => cb(...a);
  ipcRenderer.on(channel, h);
  return () => { ipcRenderer.removeListener(channel, h); };
};
const api = {
  init: () => ipcRenderer.invoke('sys:init'),
  setBinaries: (ffmpeg: string, ffprobe: string) => ipcRenderer.invoke('sys:setBinaries', ffmpeg, ffprobe),
  openFiles: (opts: any) => ipcRenderer.invoke('dlg:open', opts),
  saveFile: (opts: any) => ipcRenderer.invoke('dlg:save', opts),
  probe: (path: string) => ipcRenderer.invoke('probe', path),
  run: (job: any) => ipcRenderer.invoke('job:run', job),
  pause: (id: string) => ipcRenderer.invoke('job:signal', id, 'pause'),
  resume: (id: string) => ipcRenderer.invoke('job:signal', id, 'resume'),
  cancel: (id: string) => ipcRenderer.invoke('job:signal', id, 'cancel'),
  capture: (key: string, args: string[]) => ipcRenderer.invoke('capture', key, args),
  stat: (paths: string[]) => ipcRenderer.invoke('fs:stat', paths),
  writeText: (path: string, content: string, executable = false) => ipcRenderer.invoke('fs:writeText', path, content, executable),
  reveal: (path: string) => ipcRenderer.invoke('shell:reveal', path),
  copy: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  pathFor: (file: File) => webUtils.getPathForFile(file),
  onProgress: on('job:progress'),
  onLog: on('job:log'),
  onMenu: on('menu'),
  onOpenFiles: on('open-files'),
};
contextBridge.exposeInMainWorld('spool', api);
export type SpoolApi = typeof api;
