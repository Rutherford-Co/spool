// Dev loop: Vite serves the renderer with HMR, esbuild bundles main/preload, Electron loads the dev URL.
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electron from 'electron';

const server = await createServer({ configFile: 'vite.config.mts' });
await server.listen();
await import('./build-main.mjs');
const url = server.resolvedUrls.local[0];
const child = spawn(electron, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
child.on('exit', async (code) => { await server.close(); process.exit(code ?? 0); });
