#!/usr/bin/env node
// Lokalny serwer strony + API do ręcznego odświeżania.
//   npm start                 – sama strona
//   npm run dev               – strona + automatyczny import co N minut (settings.autoImportMinutes)

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_DATA, loadConfig, runImport } from './import.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';
const AUTO = process.argv.includes('--auto-import');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

let importing = null;
let lastRun = null;

function doImport(reason) {
  if (importing) return importing;
  const time = new Date().toLocaleTimeString('pl-PL');
  console.log(`\n[${time}] Import promocji (${reason})…`);
  importing = runImport({ log: (m) => console.log(m) })
    .then((out) => {
      lastRun = { at: out.generatedAt, total: out.total, ok: true };
      return out;
    })
    .catch((err) => {
      lastRun = { at: new Date().toISOString(), ok: false, error: err.message };
      console.error('Import nie powiódł się:', err);
      throw err;
    })
    .finally(() => {
      importing = null;
    });
  return importing;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/api/status') {
    return send(res, 200, { ok: true, importing: Boolean(importing), lastRun, autoImport: AUTO });
  }
  if (url.pathname === '/api/refresh') {
    if (req.method !== 'POST') return send(res, 405, { error: 'Użyj POST' });
    try {
      const out = await doImport('ręcznie ze strony');
      return send(res, 200, { total: out.total, generatedAt: out.generatedAt, sources: out.sources });
    } catch (err) {
      return send(res, 500, { error: err.message });
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });

  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = normalize(join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + sep)) return send(res, 403, 'Forbidden', 'text/plain');
  // Lokalne dane z importu mają pierwszeństwo przed opublikowanymi.
  if (rel === '/data/deals.json') {
    try {
      await stat(LOCAL_DATA);
      file = LOCAL_DATA;
    } catch { /* brak lokalnego importu – serwuj opublikowane */ }
  }

  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': file.endsWith('deals.json') ? 'no-store' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    send(res, 404, 'Nie znaleziono', 'text/plain; charset=utf-8');
  }
});

server.listen(PORT, HOST, async () => {
  console.log(`Rabaton działa: http://localhost:${PORT}`);
  if (!AUTO) {
    console.log('Automatyczny import wyłączony (uruchom `npm run dev`, żeby go włączyć).');
    return;
  }
  const { settings = {} } = await loadConfig();
  const minutes = Math.max(5, settings.autoImportMinutes || 30);
  console.log(`Automatyczny import co ${minutes} min.`);
  doImport('start').catch(() => {});
  setInterval(() => doImport('harmonogram').catch(() => {}), minutes * 60 * 1000);
});
