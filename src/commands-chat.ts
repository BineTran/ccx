import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listProfiles, readAccount } from './profiles.ts';
import { json, startServer } from './chat/server.ts';
import type { Api } from './chat/server.ts';
import { t } from './i18n.ts';
import { bold, cyan, dim } from './format.ts';

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'ui');

export const chatApi: Api = (req, res) => {
  if (req.method === 'GET' && req.path === '/api/state') {
    const profiles = listProfiles().map((p) => ({ name: p.name, email: readAccount(p).email ?? null, isMain: p.isMain }));
    return json(res, 200, { profiles });
  }
};

export async function cmdChat(args: string[]): Promise<number> {
  const noOpen = args.includes('--no-open');
  const i = args.indexOf('--port');
  const port = i >= 0 ? Number(args[i + 1]) : 0;
  const dev = process.env.CCX_CHAT_DEV_ORIGIN; // e.g. http://localhost:5173 for `npm --prefix ui run dev`
  const srv = await startServer({ uiDir: UI_DIR, api: chatApi, port, origins: dev ? [dev] : [] });
  console.log(`${bold('ccx chat')} ${t('đang chạy:', 'running at:')} ${cyan(srv.url)}`);
  console.log(dim(t('Ctrl+C để dừng.', 'Ctrl+C to stop.')));
  if (!noOpen) spawn('open', [srv.url], { stdio: 'ignore', detached: true }).unref();
  await new Promise<void>((r) => {
    process.once('SIGINT', r);
    process.once('SIGTERM', r);
  });
  await srv.close();
  return 0;
}
