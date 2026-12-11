#!/usr/bin/env node
// Importer promocji: pobiera wszystkie włączone źródła, scala z poprzednim
// stanem i zapisuje public/data/deals.json, który czyta strona.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import rss from './sources/rss.mjs';
import cheapshark from './sources/cheapshark.mjs';
import epic from './sources/epic.mjs';
import gamerpower from './sources/gamerpower.mjs';
import steam from './sources/steam.mjs';
import gog from './sources/gog.mjs';
import shopify from './sources/shopify.mjs';
import woocommerce from './sources/woocommerce.mjs';
import { setUserAgent } from './lib/util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = join(ROOT, 'sources.config.json');
// Opublikowane dane (commitowane przez GitHub Actions) i lokalna kopia robocza.
// Lokalny import nie rusza pliku w repozytorium, więc `git pull` nie ma konfliktów.
export const PUBLIC_DATA = join(ROOT, 'public', 'data', 'deals.json');
export const LOCAL_DATA = join(ROOT, '.data', 'deals.json');
export const OUTPUT_PATH = process.argv.includes('--publish') ? PUBLIC_DATA : LOCAL_DATA;

const ADAPTERS = { rss, cheapshark, epic, gamerpower, steam, gog, shopify, woocommerce };
const DAY = 24 * 60 * 60 * 1000;

export async function loadConfig() {
  return JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
}

async function loadPrevious() {
  // Lokalnie przy pierwszym imporcie zacznij od opublikowanych danych.
  for (const path of new Set([OUTPUT_PATH, PUBLIC_DATA])) {
    try {
      return JSON.parse(await readFile(path, 'utf8'));
    } catch { /* brak pliku – spróbuj następnego */ }
  }
  return { deals: [], sources: [] };
}

const INTERMEDIARIES = [
  [/(^|\.)pepper\.pl$/i, 'Pepper'],
  [/(^|\.)gamerpower\.com$/i, 'GamerPower'],
  [/(^|\.)cheapshark\.com$/i, 'CheapShark'],
];

/** Okazje zapisane starszą wersją importera nie mają pola `direct` – ustal je z adresu. */
function normalizeOld(d) {
  if (typeof d.direct === 'boolean') return d;
  let host = '';
  try { host = new URL(d.url).hostname; } catch { /* zły adres */ }
  const hit = INTERMEDIARIES.find(([re]) => re.test(host));
  return { ...d, direct: !hit, via: hit ? hit[1] : undefined };
}

function isValidDeal(d) {
  return d && d.id && d.title && /^https?:\/\//.test(d.url || '');
}

export async function runImport({ log = console.log } = {}) {
  const started = Date.now();
  const config = await loadConfig();
  const settings = { maxDeals: 1500, maxAgeDays: 10, timeoutMs: 20000, ...config.settings };
  setUserAgent(settings.userAgent);
  const previous = await loadPrevious();
  const prevBySource = new Map();
  for (const d of previous.deals || []) {
    if (!prevBySource.has(d.source)) prevBySource.set(d.source, []);
    prevBySource.get(d.source).push(d);
  }
  const prevStatus = Object.fromEntries((previous.sources || []).map((s) => [s.id, s]));
  const prevById = new Map((previous.deals || []).map((d) => [d.id, d]));
  const prevFirstSeen = new Map((previous.deals || []).map((d) => [d.id, d.firstSeenAt]));

  const enabled = config.sources.filter((s) => s.enabled !== false);
  const nowIso = new Date().toISOString();

  const results = await Promise.all(
    enabled.map(async (source) => {
      const t0 = Date.now();
      const adapter = ADAPTERS[source.type];
      try {
        if (!adapter) throw new Error(`Nieznany typ źródła: ${source.type}`);
        const deals = (await adapter(source, { timeoutMs: settings.timeoutMs, previous: prevById })).filter(isValidDeal);
        log(`  ✓ ${source.name.padEnd(28)} ${String(deals.length).padStart(4)} promocji  (${Date.now() - t0} ms)`);
        return { source, deals, ok: true, ms: Date.now() - t0 };
      } catch (err) {
        log(`  ✗ ${source.name.padEnd(28)} BŁĄD: ${err.message}`);
        return { source, deals: [], ok: false, error: err.message, ms: Date.now() - t0 };
      }
    })
  );

  const now = Date.now();
  const merged = new Map();
  const sourcesStatus = [];

  for (const r of results) {
    const { source } = r;
    const retainMs = (source.retainDays ?? 3) * DAY;
    const fresh = new Map(r.deals.map((d) => [d.id, d]));
    const kept = [];

    for (const old of prevBySource.get(source.id) || []) {
      if (fresh.has(old.id)) continue;
      // Gdy źródło padło – zachowaj jego poprzednie promocje, żeby strona nie opustoszała.
      const lastSeen = Date.parse(old.lastSeenAt || old.firstSeenAt || 0);
      if (!r.ok || now - lastSeen < retainMs) kept.push(old);
    }

    for (const d of r.deals) {
      // Ta sama okazja może przyjść z dwóch kanałów (np. Pepper „gorące” i „nowe”) – scal je.
      const same = merged.get(d.id);
      merged.set(d.id, {
        ...same,
        ...d,
        source: same?.source || d.source,
        heat: d.heat ?? same?.heat ?? null,
        discount: d.discount ?? same?.discount ?? null,
        firstSeenAt: prevFirstSeen.get(d.id) || nowIso,
        lastSeenAt: nowIso,
      });
    }
    for (const d of kept) if (!merged.has(d.id)) merged.set(d.id, normalizeOld(d));

    sourcesStatus.push({
      id: source.id,
      name: source.name,
      type: source.type,
      ok: r.ok,
      error: r.error || null,
      fetched: r.deals.length,
      durationMs: r.ms,
      lastSuccessAt: r.ok ? nowIso : prevStatus[source.id]?.lastSuccessAt || null,
    });
  }

  // Odrzuć wygasłe i zbyt stare, usuń duplikaty po adresie URL.
  const maxAge = settings.maxAgeDays * DAY;
  const seenUrls = new Set();
  const deals = [...merged.values()]
    .filter((d) => !d.expiresAt || Date.parse(d.expiresAt) > now)
    // Limit wieku dotyczy tylko promocji, których źródło już nie zwraca.
    .filter((d) => d.lastSeenAt === nowIso || now - Date.parse(d.publishedAt || d.firstSeenAt) < maxAge)
    .sort((a, b) => Date.parse(b.publishedAt || b.firstSeenAt) - Date.parse(a.publishedAt || a.firstSeenAt))
    .filter((d) => {
      // Ta sama gra z dwóch źródeł (np. Epic i GamerPower) różni się tylko segmentem języka w adresie.
      const key = d.url
        .replace(/#.*$/, '')
        .replace(/\/(pl|pl-pl|en|en-us|en-gb)(?=\/)/i, '')
        .replace(/\/$/, '')
        .toLowerCase();
      if (seenUrls.has(key)) return false;
      seenUrls.add(key);
      return true;
    })
    .slice(0, settings.maxDeals);

  for (const d of deals) {
    const s = sourcesStatus.find((x) => x.id === d.source);
    if (s) s.count = (s.count || 0) + 1;
  }

  const output = {
    generatedAt: nowIso,
    tookMs: Date.now() - started,
    total: deals.length,
    sources: sourcesStatus,
    deals,
  };

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  const tmp = `${OUTPUT_PATH}.tmp`;
  await writeFile(tmp, JSON.stringify(output));
  await rename(tmp, OUTPUT_PATH);

  const failed = sourcesStatus.filter((s) => !s.ok).length;
  log(`Zapisano ${deals.length} promocji z ${sourcesStatus.length - failed}/${sourcesStatus.length} źródeł w ${output.tookMs} ms.`);
  return output;
}

// Uruchomione bezpośrednio: `node scripts/import.mjs`
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  console.log('Rabaton – import promocji');
  runImport()
    .then((out) => {
      process.exitCode = out.sources.every((s) => !s.ok) ? 1 : 0;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
