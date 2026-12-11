// Rabaton – frontend. Czyta data/deals.json wygenerowany przez scripts/import.mjs.

const CONFIG = window.RABATON_CONFIG || {};
const DATA_URL = 'data/deals.json';

// ---------- linki afiliacyjne ----------
const AFF_RULES = (CONFIG.affiliate?.rules || []).filter((r) => r.match && (r.template || (r.param && r.value)));

/** Zwraca link afiliacyjny dla adresu sklepu albo null, gdy żadna reguła nie pasuje. */
function affiliateUrl(url) {
  if (!AFF_RULES.length) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const rule = AFF_RULES.find((r) => host === r.match || host.endsWith(`.${r.match}`));
  if (!rule) return null;
  if (rule.template) return rule.template.replace('{url}', encodeURIComponent(url)).replace('{rawUrl}', url);
  u.searchParams.set(rule.param, rule.value);
  return u.toString();
}
const PAGE = 48;
const POLL_MS = 5 * 60 * 1000;
const HOT_MIN = 100;
const COVER_SOURCES = new Set(['epic', 'gamerpower', 'cheapshark']);
const SOURCE_COLORS = ['#ff5a36', '#ffb020', '#1f8a5b', '#3d6bff', '#a34cd6', '#00a3a3', '#d6336c', '#6b7280'];

const $ = (sel) => document.querySelector(sel);
const els = {
  q: $('#q'), sort: $('#sort'), grid: $('#grid'), empty: $('#empty'), summary: $('#summary'),
  updated: $('#updated'), refresh: $('#refresh'), sentinel: $('#sentinel'), toast: $('#toast'),
  fCategories: $('#fCategories'), fStores: $('#fStores'), fSources: $('#fSources'),
  storeSearch: $('#storeSearch'), moreStores: $('#moreStores'), fDiscount: $('#fDiscount'),
  discountOut: $('#discountOut'), fMaxPrice: $('#fMaxPrice'), reset: $('#reset'),
  fHasDiscount: $('#fHasDiscount'), fDirect: $('#fDirect'),
  filters: $('#filters'), backdrop: $('#backdrop'), activeFilters: $('#activeFilters'),
  sourceStatus: $('#sourceStatus'), tpl: $('#cardTpl'),
};

// ---------- trwały stan użytkownika ----------
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(`rabaton:${key}`)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`rabaton:${key}`, JSON.stringify(value)); } catch { /* tryb prywatny */ }
  },
};
const favorites = new Map(Object.entries(store.get('fav', {})));
const prevVisit = store.get('lastVisit', null);
setTimeout(() => store.set('lastVisit', new Date().toISOString()), 15000);

// ---------- stan filtrów (synchronizowany z adresem URL) ----------
const state = {
  view: 'all', q: '', cats: new Set(), stores: new Set(), sources: new Set(),
  minDiscount: 0, maxPrice: null, sort: 'mix', hasDiscount: false, direct: false,
};

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  state.view = p.get('v') || 'all';
  state.q = p.get('q') || '';
  state.cats = new Set(p.getAll('c'));
  state.stores = new Set(p.getAll('s'));
  state.sources = new Set(p.getAll('src'));
  state.minDiscount = +p.get('d') || 0;
  state.maxPrice = p.get('p') ? +p.get('p') : null;
  state.sort = p.get('sort') || 'mix';
  state.hasDiscount = p.get('rabat') === '1';
  state.direct = p.get('sklep') === '1';
}

function writeHash() {
  const p = new URLSearchParams();
  if (state.view !== 'all') p.set('v', state.view);
  if (state.q) p.set('q', state.q);
  state.cats.forEach((c) => p.append('c', c));
  state.stores.forEach((s) => p.append('s', s));
  state.sources.forEach((s) => p.append('src', s));
  if (state.minDiscount) p.set('d', state.minDiscount);
  if (state.maxPrice != null) p.set('p', state.maxPrice);
  if (state.sort !== 'mix') p.set('sort', state.sort);
  if (state.hasDiscount) p.set('rabat', '1');
  if (state.direct) p.set('sklep', '1');
  const hash = p.toString();
  history.replaceState(null, '', hash ? `#${hash}` : location.pathname + location.search);
}

// ---------- dane ----------
let data = { deals: [], sources: [], generatedAt: null };
let filtered = [];
let rendered = 0;
let sourceColor = {};

async function loadData({ silent = false } = {}) {
  try {
    const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const next = await res.json();
    next.deals.forEach((d) => {
      // Starsze dane bez pola `direct`: link do serwisu z okazjami to nie link do sklepu.
      if (typeof d.direct !== 'boolean') {
        const via = /pepper\.pl/.test(d.url) ? 'Pepper' : /gamerpower\.com/.test(d.url) ? 'GamerPower' : /cheapshark\.com/.test(d.url) ? 'CheapShark' : null;
        d.direct = !via;
        if (via) d.via = via;
      }
      d._t = Date.parse(d.publishedAt || d.firstSeenAt) || 0;
      d._search = `${d.title} ${d.store || ''} ${d.category} ${d.description}`.toLocaleLowerCase('pl');
    });
    return next;
  } catch (err) {
    if (!silent) {
      els.summary.innerHTML = '';
      els.summary.textContent = 'Nie udało się wczytać promocji. Uruchom import: npm run import';
    }
    console.error(err);
    return null;
  }
}

function applyData(next) {
  data = next;
  sourceColor = Object.fromEntries(data.sources.map((s, i) => [s.id, SOURCE_COLORS[i % SOURCE_COLORS.length]]));
  // odśwież zapisane ulubione aktualnymi danymi
  for (const d of data.deals) if (favorites.has(d.id)) favorites.set(d.id, slim(d));
  renderStatus();
  renderAll();
}

// ---------- filtrowanie ----------
const isNew = (d) => prevVisit && Date.parse(d.firstSeenAt) > Date.parse(prevVisit);

const VIEWS = {
  all: () => true,
  hot: (d) => (d.heat ?? 0) >= HOT_MIN,
  free: (d) => d.type === 'free',
  games: (d) => d.category === 'Gry',
  new: isNew,
  fav: (d) => favorites.has(d.id),
};

function baseList() {
  if (state.view === 'fav') {
    const current = new Map(data.deals.map((d) => [d.id, d]));
    return [...favorites.values()].map((f) => current.get(f.id) || { ...f, _t: Date.parse(f.publishedAt) || 0, _search: f.title.toLocaleLowerCase('pl'), _gone: true });
  }
  return data.deals.filter(VIEWS[state.view] || VIEWS.all);
}

function matchesQuery(d) {
  if (!state.q) return true;
  const words = state.q.toLocaleLowerCase('pl').split(/\s+/).filter(Boolean);
  return words.every((w) => d._search.includes(w));
}

function passes(d, skip) {
  if (skip !== 'cats' && state.cats.size && !state.cats.has(d.category)) return false;
  if (skip !== 'stores' && state.stores.size && !state.stores.has(d.store || '—')) return false;
  if (skip !== 'sources' && state.sources.size && !state.sources.has(d.source)) return false;
  if (state.hasDiscount && !(d.discount > 0)) return false;
  if (state.direct && d.direct === false) return false;
  if (state.minDiscount && !((d.discount ?? 0) >= state.minDiscount)) return false;
  if (state.maxPrice != null && !(d.price != null && d.price <= state.maxPrice)) return false;
  return true;
}

// „Polecane”: przeplata źródła, żeby setki gier ze Steam/GOG nie zasłoniły okazji z innych sklepów.
// W obrębie źródła: najpierw najgorętsze / największy rabat, potem najnowsze.
function mixSort(list) {
  const groups = new Map();
  for (const d of list) {
    const g = d.source.startsWith('pepper') ? 'pepper' : d.source.startsWith('shop-') ? 'shops' : d.type === 'free' ? 'free' : d.source;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(d);
  }
  const score = (d) =>
    (d.discount > 0 ? 600 : 0) + (d.direct !== false ? 1000 : 0) +
    (d.heat ?? 0) * 2 + (d.discount ?? 0) + (isNew(d) ? 50 : 0) + Math.max(0, 30 - (Date.now() - d._t) / 3600e3);
  for (const arr of groups.values()) arr.sort((a, b) => score(b) - score(a));
  // W grupie sklepów: po kolei z każdego sklepu, żeby jeden nie zajął całej góry listy.
  if (groups.has('shops')) {
    const byShop = new Map();
    for (const d of groups.get('shops')) {
      if (!byShop.has(d.source)) byShop.set(d.source, []);
      byShop.get(d.source).push(d);
    }
    const rr = [];
    const shopLists = [...byShop.values()];
    while (shopLists.some((l) => l.length)) for (const l of shopLists) if (l.length) rr.push(l.shift());
    groups.set('shops', rr);
  }
  const weights = { pepper: 3, shops: 3, free: 1 };
  const out = [];
  const order = ['pepper', 'shops', 'steam', 'free', 'gog'];
  const rank = (g) => (order.indexOf(g) + 1 || order.length + 1);
  const lanes = [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  while (out.length < list.length) {
    for (const [g, arr] of lanes) {
      for (let i = 0; i < (weights[g] || 1) && arr.length; i++) out.push(arr.shift());
    }
  }
  return out;
}

const SORTS = {
  new: (a, b) => b._t - a._t,
  hot: (a, b) => (b.heat ?? -1) - (a.heat ?? -1) || b._t - a._t,
  discount: (a, b) => (b.discount ?? -1) - (a.discount ?? -1) || b._t - a._t,
  priceAsc: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || b._t - a._t,
  ending: (a, b) => (Date.parse(a.expiresAt) || Infinity) - (Date.parse(b.expiresAt) || Infinity) || b._t - a._t,
};

function countBy(list, key) {
  const m = new Map();
  for (const d of list) {
    const k = key(d);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'pl'));
}

// ---------- renderowanie ----------
function renderAll() {
  const base = baseList().filter(matchesQuery);
  filtered = base.filter((d) => passes(d));
  filtered = state.sort === 'mix' ? mixSort(filtered) : filtered.sort(SORTS[state.sort] || SORTS.new);

  renderTabs();
  renderCategories(base.filter((d) => passes(d, 'cats')));
  renderStores(base.filter((d) => passes(d, 'stores')));
  renderSources(base.filter((d) => passes(d, 'sources')));
  renderSummary();

  els.grid.replaceChildren();
  rendered = 0;
  feedAds = 0;
  renderMore();
  els.empty.hidden = filtered.length > 0;
  writeHash();
}

function renderMore() {
  const frag = document.createDocumentFragment();
  const slice = filtered.slice(rendered, rendered + PAGE);
  const ads = [];
  slice.forEach((d, i) => {
    frag.appendChild(card(d, i));
    const n = rendered + i + 1;
    if (ADS.feedSlot && n % ADS.every === 0 && feedAds < ADS.max && n < filtered.length) {
      const cell = adUnit(ADS.feedSlot, 'ad--feed');
      frag.appendChild(cell);
      ads.push(cell);
      feedAds++;
    }
  });
  rendered += slice.length;
  els.grid.appendChild(frag);
  ads.forEach(pushAd);
}

// ---------- reklamy AdSense ----------
const ADS = {
  client: CONFIG.adsense?.client || '',
  feedSlot: CONFIG.adsense?.client ? CONFIG.adsense?.slots?.feed || '' : '',
  every: Math.max(4, CONFIG.adsense?.feedEvery || 12),
  max: CONFIG.adsense?.feedMax ?? 6,
};
let feedAds = 0;

function loadAdSense() {
  if (!ADS.client) return;
  const s = document.createElement('script');
  s.async = true;
  s.crossOrigin = 'anonymous';
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(ADS.client)}`;
  document.head.appendChild(s);
}

function adUnit(slot, cls) {
  const box = document.createElement('div');
  box.className = `ad ${cls}`;
  box.append(Object.assign(document.createElement('span'), { className: 'ad__label', textContent: 'Reklama' }));
  const ins = document.createElement('ins');
  ins.className = 'adsbygoogle';
  ins.style.display = 'block';
  ins.dataset.adClient = ADS.client;
  ins.dataset.adSlot = slot;
  ins.dataset.adFormat = 'auto';
  ins.dataset.fullWidthResponsive = 'true';
  box.append(ins);
  return box;
}

function pushAd() {
  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch { /* blokada reklam albo brak zgody – strona działa dalej */ }
}

function setupStaticAds() {
  if (!ADS.client) return;
  const { top, sidebar } = CONFIG.adsense.slots || {};
  for (const [slot, id, cls] of [[top, 'adTop', 'ad--top'], [sidebar, 'adSidebar', 'ad--sidebar']]) {
    const host = document.getElementById(id);
    if (!slot || !host) continue;
    host.replaceChildren(adUnit(slot, cls));
    host.hidden = false;
    pushAd();
  }
}

function renderTabs() {
  const q = data.deals.filter(matchesQuery);
  const counts = {
    all: q.length,
    hot: q.filter(VIEWS.hot).length,
    free: q.filter(VIEWS.free).length,
    games: q.filter(VIEWS.games).length,
    new: prevVisit ? q.filter(VIEWS.new).length : 0,
    fav: favorites.size,
  };
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('is-active', t.dataset.view === state.view);
    t.setAttribute('aria-current', t.dataset.view === state.view ? 'page' : 'false');
    t.querySelector('b').textContent = counts[t.dataset.view] || '';
  });
}

function renderCategories(list) {
  const counts = countBy(list, (d) => d.category);
  for (const c of state.cats) if (!counts.some(([k]) => k === c)) counts.push([c, 0]);
  els.fCategories.replaceChildren(
    ...counts.map(([name, n]) => {
      const b = document.createElement('button');
      b.className = `chip${state.cats.has(name) ? ' is-on' : ''}`;
      b.type = 'button';
      b.setAttribute('aria-pressed', state.cats.has(name));
      b.append(name, Object.assign(document.createElement('small'), { textContent: n }));
      b.onclick = () => { toggle(state.cats, name); renderAll(); };
      return b;
    })
  );
}

let showAllStores = false;
function renderStores(list) {
  const needle = els.storeSearch.value.trim().toLocaleLowerCase('pl');
  let counts = countBy(list, (d) => d.store || '—');
  for (const s of state.stores) if (!counts.some(([k]) => k === s)) counts.push([s, 0]);
  if (needle) counts = counts.filter(([k]) => k.toLocaleLowerCase('pl').includes(needle));
  const limit = showAllStores || needle ? Infinity : 12;
  const visible = counts.filter(([k], i) => i < limit || state.stores.has(k));
  els.moreStores.hidden = counts.length <= limit;
  els.moreStores.textContent = `Pokaż wszystkie (${counts.length})`;
  els.fStores.replaceChildren(...visible.map(([name, n]) => checkRow(name, n, state.stores, name)));
}

function renderSources(list) {
  const counts = new Map(countBy(list, (d) => d.source));
  els.fSources.replaceChildren(
    ...data.sources.map((s) => checkRow(s.name, counts.get(s.id) || 0, state.sources, s.id, sourceColor[s.id]))
  );
}

function checkRow(label, count, set, value, color) {
  const l = document.createElement('label');
  l.className = 'check';
  const input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: set.has(value) });
  input.onchange = () => { toggle(set, value); renderAll(); };
  l.append(input);
  if (color) l.append(Object.assign(document.createElement('i'), { className: 'dot', style: `background:${color}` }));
  l.append(Object.assign(document.createElement('span'), { textContent: label, title: label }));
  l.append(Object.assign(document.createElement('small'), { textContent: count }));
  return l;
}

function renderSummary() {
  const n = filtered.length;
  els.summary.innerHTML = '';
  const strong = document.createElement('strong');
  strong.textContent = n.toLocaleString('pl-PL');
  els.summary.append(strong, ` ${plural(n, 'promocja', 'promocje', 'promocji')}`);
  const active = state.cats.size + state.stores.size + state.sources.size + (state.minDiscount ? 1 : 0) + (state.maxPrice != null ? 1 : 0) +
    (state.hasDiscount ? 1 : 0) + (state.direct ? 1 : 0);
  els.activeFilters.textContent = active || '';
  if (data.generatedAt) {
    els.updated.textContent = `Aktualizacja ${timeAgo(data.generatedAt)}`;
    els.updated.title = new Date(data.generatedAt).toLocaleString('pl-PL');
  }
}

function renderStatus() {
  els.sourceStatus.replaceChildren(
    ...data.sources.map((s) => {
      const li = document.createElement('li');
      const dot = Object.assign(document.createElement('i'), { className: `st${s.ok ? '' : ' is-err'}` });
      li.append(dot, s.name);
      const small = document.createElement('small');
      small.textContent = s.ok ? `${s.count || 0} ofert` : `błąd: ${s.error}`;
      if (!s.ok && s.lastSuccessAt) small.title = `Ostatni sukces: ${new Date(s.lastSuccessAt).toLocaleString('pl-PL')}`;
      li.append(small);
      return li;
    })
  );
}

const money = new Map();
function fmtPrice(value, currency) {
  const key = currency || 'PLN';
  if (!money.has(key)) {
    try {
      money.set(key, new Intl.NumberFormat('pl-PL', { style: 'currency', currency: key, maximumFractionDigits: 2 }));
    } catch {
      money.set(key, { format: (v) => `${v} ${key}` });
    }
  }
  return money.get(key).format(value);
}

function card(d, i) {
  const node = els.tpl.content.firstElementChild.cloneNode(true);
  node.style.animationDelay = `${Math.min(i, 12) * 25}ms`;
  const media = node.querySelector('.card__media');
  const titleLink = node.querySelector('.card__title a');
  media.href = titleLink.href = d.url;
  media.setAttribute('aria-label', d.title);
  titleLink.textContent = d.title;

  const img = node.querySelector('img');
  node.querySelector('.card__ph').textContent = (d.store || d.title || '?').trim().slice(0, 2);
  if (d.image) {
    img.src = d.image;
    if (COVER_SOURCES.has(d.source)) img.classList.add('is-cover');
    img.onerror = () => img.classList.add('is-broken');
  } else {
    img.classList.add('is-broken');
  }

  const badges = node.querySelector('.card__badges');
  const addBadge = (cls, text) => badges.append(Object.assign(document.createElement('span'), { className: `badge badge--${cls}`, textContent: text }));
  if (d.type === 'free') addBadge('free', 'ZA DARMO');
  else if (d.discount) addBadge('pct', `${d.discountUpTo ? 'do ' : ''}−${d.discount}%`);
  if (d.heat != null && d.heat >= HOT_MIN) addBadge('hot', `${d.heat}°`);
  if (d._gone) addBadge('end', 'Wygasła');
  else if (isNew(d)) addBadge('new', 'NOWE');

  node.querySelector('.card__store').textContent = d.store || 'Sklep';
  node.querySelector('.card__cat').textContent = d.category;
  node.querySelector('.card__desc').textContent = d.description || '';

  const price = node.querySelector('.card__price');
  if (d.type === 'free' || d.price === 0) {
    price.append(Object.assign(document.createElement('span'), { className: 'price price--free', textContent: 'Za darmo' }));
  } else if (d.price != null) {
    price.append(Object.assign(document.createElement('span'), { className: 'price', textContent: fmtPrice(d.price, d.currency) }));
  } else {
    price.append(Object.assign(document.createElement('span'), { className: 'price price--none', textContent: 'Cena u sprzedawcy' }));
  }
  if (d.oldPrice && d.oldPrice > (d.price ?? 0)) {
    price.append(Object.assign(document.createElement('span'), { className: 'old', textContent: fmtPrice(d.oldPrice, d.currency) }));
  }

  // Ile przeceny – zawsze widoczne: kwota i procent, albo informacja, że źródło tego nie podało.
  const save = node.querySelector('.card__save');
  if (d.oldPrice > 0 && d.price != null && d.oldPrice > d.price) {
    const pct = d.discount ?? Math.round((1 - d.price / d.oldPrice) * 100);
    save.innerHTML = '';
    save.append('Oszczędzasz ', Object.assign(document.createElement('b'), { textContent: fmtPrice(d.oldPrice - d.price, d.currency) }), ` (−${pct}%)`);
  } else if (d.discount) {
    save.innerHTML = '';
    save.append('Przecena ', Object.assign(document.createElement('b'), { textContent: `${d.discountUpTo ? 'do ' : ''}−${d.discount}%` }));
  } else if (d.type === 'free') {
    save.textContent = 'Za darmo (−100%)';
  } else {
    save.textContent = 'Rabat: źródło nie podało ceny sprzed obniżki';
    save.classList.add('is-unknown');
  }

  const codeBtn = node.querySelector('.card__code');
  if (d.code) {
    codeBtn.hidden = false;
    codeBtn.textContent = `Kod: ${d.code}`;
    codeBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(d.code);
        toast(`Skopiowano kod ${d.code}`);
      } catch {
        toast(`Kod: ${d.code}`);
      }
    };
  }

  const buy = node.querySelector('.card__buy');
  buy.href = d.url;
  const aff = d.direct !== false ? affiliateUrl(d.url) : null;
  if (aff) {
    // Link partnerski: oznaczony dla wyszukiwarek (rel=sponsored) i dla użytkownika (dopisek pod przyciskiem).
    for (const a of [buy, media, titleLink]) {
      a.href = aff;
      a.rel = 'sponsored noopener noreferrer';
    }
    const note = Object.assign(document.createElement('p'), { className: 'card__aff', textContent: 'Link partnerski – możemy dostać prowizję, cena się nie zmienia' });
    buy.after(note);
  }
  if (d.direct === false) {
    buy.textContent = `Zobacz na ${d.via || 'stronie okazji'} ↗`;
    buy.classList.add('is-via');
    buy.title = `Bezpośredni link do sklepu nie jest dostępny – ${d.via || 'serwis z okazjami'} pokaże przejście do sklepu`;
  } else {
    buy.textContent = d.type === 'free' ? `Odbierz w ${d.store || 'sklepie'} ↗` : `Kup w ${d.store || 'sklepie'} ↗`;
    try { buy.title = new URL(d.url).hostname.replace(/^www\./, ''); } catch { /* zły adres */ }
  }

  const time = node.querySelector('.card__time');
  const parts = [];
  if (d.publishedAt || d.firstSeenAt) parts.push(`Dodano ${timeAgo(d.publishedAt || d.firstSeenAt)}`);
  time.textContent = parts.join(' · ');
  if (d.expiresAt) {
    const left = Date.parse(d.expiresAt) - Date.now();
    const span = document.createElement('span');
    span.textContent = left > 0 ? `${parts.length ? ' · ' : ''}kończy się ${timeAgo(d.expiresAt)}` : ' · zakończona';
    if (left < 48 * 3600e3) span.className = 'warn';
    time.append(span);
  }

  const fav = node.querySelector('.fav');
  const setFav = (on) => {
    fav.setAttribute('aria-pressed', on);
    fav.setAttribute('aria-label', on ? 'Usuń z ulubionych' : 'Dodaj do ulubionych');
  };
  setFav(favorites.has(d.id));
  fav.onclick = () => {
    if (favorites.has(d.id)) favorites.delete(d.id);
    else favorites.set(d.id, slim(d));
    store.set('fav', Object.fromEntries(favorites));
    setFav(favorites.has(d.id));
    renderTabs();
    if (state.view === 'fav') renderAll();
  };
  return node;
}

function slim(d) {
  const { _t, _search, _gone, ...rest } = d;
  return rest;
}

// ---------- pomocnicze ----------
const rtf = new Intl.RelativeTimeFormat('pl', { numeric: 'auto' });
function timeAgo(iso) {
  const diff = (Date.parse(iso) - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return diff < 0 ? 'przed chwilą' : 'za chwilę';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return new Date(iso).toLocaleDateString('pl-PL');
}

function plural(n, one, few, many) {
  if (n === 1) return one;
  const m10 = n % 10, m100 = n % 100;
  return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

function toggle(set, v) {
  set.has(v) ? set.delete(v) : set.add(v);
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function toast(message, action) {
  els.toast.replaceChildren(message);
  if (action) {
    const b = Object.assign(document.createElement('button'), { textContent: action.label });
    b.onclick = () => { els.toast.hidden = true; action.run(); };
    els.toast.append(b);
  }
  els.toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (els.toast.hidden = true), action ? 15000 : 4000);
}

function syncControls() {
  els.q.value = state.q;
  els.sort.value = state.sort;
  els.fDiscount.value = state.minDiscount;
  els.discountOut.textContent = `${state.minDiscount}%`;
  els.fMaxPrice.value = state.maxPrice ?? '';
  els.fHasDiscount.checked = state.hasDiscount;
  els.fDirect.checked = state.direct;
}

function resetFilters() {
  Object.assign(state, { q: '', cats: new Set(), stores: new Set(), sources: new Set(), minDiscount: 0, maxPrice: null, hasDiscount: false, direct: false });
  els.storeSearch.value = '';
  syncControls();
  renderAll();
}

function openFilters(open) {
  els.filters.classList.toggle('is-open', open);
  els.backdrop.hidden = !open;
}

// ---------- zdarzenia ----------
els.q.addEventListener('input', debounce(() => { state.q = els.q.value.trim(); renderAll(); }, 160));
els.sort.addEventListener('change', () => { state.sort = els.sort.value; renderAll(); });
els.fDiscount.addEventListener('input', () => { els.discountOut.textContent = `${els.fDiscount.value}%`; });
els.fDiscount.addEventListener('change', () => { state.minDiscount = +els.fDiscount.value; renderAll(); });
els.fMaxPrice.addEventListener('input', debounce(() => {
  const v = els.fMaxPrice.value;
  state.maxPrice = v === '' ? null : Math.max(0, +v);
  renderAll();
}, 300));
els.storeSearch.addEventListener('input', debounce(renderAll, 120));
els.fHasDiscount.addEventListener('change', () => { state.hasDiscount = els.fHasDiscount.checked; renderAll(); });
els.fDirect.addEventListener('change', () => { state.direct = els.fDirect.checked; renderAll(); });
els.moreStores.addEventListener('click', () => { showAllStores = true; renderAll(); });
els.reset.addEventListener('click', resetFilters);
$('#emptyReset').addEventListener('click', () => { state.view = 'all'; resetFilters(); });
$('#openFilters').addEventListener('click', () => openFilters(true));
$('#closeFilters').addEventListener('click', () => openFilters(false));
els.backdrop.addEventListener('click', () => openFilters(false));
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => { state.view = t.dataset.view; renderAll(); window.scrollTo({ top: 0, behavior: 'smooth' }); })
);
$('.brand').addEventListener('click', (e) => { e.preventDefault(); state.view = 'all'; resetFilters(); });

window.addEventListener('hashchange', () => { readHash(); syncControls(); renderAll(); });

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); els.q.focus(); }
  if (e.key === 'Escape') { openFilters(false); if (document.activeElement === els.q) els.q.blur(); }
});

new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && rendered < filtered.length) renderMore();
}, { rootMargin: '800px' }).observe(els.sentinel);

// ---------- odświeżanie ----------
async function checkForUpdates() {
  if (document.hidden) return;
  const next = await loadData({ silent: true });
  if (!next || next.generatedAt === data.generatedAt) {
    renderSummary();
    return;
  }
  const known = new Set(data.deals.map((d) => d.id));
  const added = next.deals.filter((d) => !known.has(d.id)).length;
  if (added > 0 && window.scrollY > 400) {
    toast(`${added} ${plural(added, 'nowa promocja', 'nowe promocje', 'nowych promocji')}`, {
      label: 'Pokaż', run: () => { applyData(next); window.scrollTo({ top: 0, behavior: 'smooth' }); },
    });
  } else {
    applyData(next);
    if (added > 0) toast(`Dodano ${added} ${plural(added, 'nową promocję', 'nowe promocje', 'nowych promocji')}`);
  }
}
setInterval(checkForUpdates, POLL_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdates(); });

// ---------- ręczna aktualizacja ----------
// Lokalnie (npm run dev) „Odśwież” od razu uruchamia import przez /api.
// Na GitHub Pages nie ma serwera: zwykły odwiedzający pobiera najnowsze dane, a właściciel
// (tryb administratora: wejdź raz na adres strony z #admin) uruchamia import na GitHubie.
const ADMIN_KEY = 'rabaton:admin';
if (location.hash === '#admin') {
  localStorage.setItem(ADMIN_KEY, '1');
  history.replaceState(null, '', location.pathname + location.search);
} else if (location.hash === '#admin-off') {
  localStorage.removeItem(ADMIN_KEY);
  history.replaceState(null, '', location.pathname + location.search);
}
const isAdmin = () => localStorage.getItem(ADMIN_KEY) === '1';

function setBusy(on) {
  els.refresh.classList.toggle('is-busy', on);
  els.refresh.disabled = on;
}

/** Po uruchomieniu importu na GitHubie: sprawdzaj co 30 s, aż pojawią się nowe dane (najwyżej 15 min). */
function waitForFreshData(since) {
  const started = Date.now();
  setBusy(true);
  const timer = setInterval(async () => {
    const next = await loadData({ silent: true });
    if (next && next.generatedAt !== since) {
      clearInterval(timer);
      setBusy(false);
      const known = new Set(data.deals.map((d) => d.id));
      const added = next.deals.filter((d) => !known.has(d.id)).length;
      applyData(next);
      toast(`Zaktualizowano: ${next.total} promocji${added ? `, w tym ${added} nowych` : ''}`);
    } else if (Date.now() - started > 15 * 60 * 1000) {
      clearInterval(timer);
      setBusy(false);
      toast('Aktualizacja jeszcze trwa albo się nie udała – sprawdź zakładkę Actions na GitHubie');
    }
  }, 30 * 1000);
}

function setupStaticRefresh() {
  const repo = CONFIG.github?.repo;
  const workflow = CONFIG.github?.workflow || 'update.yml';
  els.refresh.hidden = false;
  if (isAdmin() && repo) els.refresh.title = 'Uruchom pobieranie promocji na GitHubie';
  els.refresh.addEventListener('click', async () => {
    if (isAdmin() && repo) {
      // Uruchomienie wymaga zalogowania na GitHubie – token nie może trafić do kodu strony.
      window.open(`https://github.com/${repo}/actions/workflows/${workflow}`, '_blank', 'noopener');
      toast('Na GitHubie kliknij „Run workflow” → „Run workflow”. Nowe promocje pojawią się tu same za 1–3 min.');
      waitForFreshData(data.generatedAt);
      return;
    }
    setBusy(true);
    const before = data.generatedAt;
    await checkForUpdates();
    setBusy(false);
    toast(data.generatedAt !== before ? 'Wczytano najnowsze promocje' : `Masz najnowsze promocje (aktualizacja: ${timeAgo(data.generatedAt)})`);
  });
}

async function setupRefreshButton() {
  let res = null;
  try { res = await fetch('api/status', { cache: 'no-store' }); } catch { /* brak API */ }
  if (!res?.ok || !(res.headers.get('content-type') || '').includes('json')) {
    setupStaticRefresh();
    return;
  }
  {
    els.refresh.hidden = false;
    els.refresh.addEventListener('click', async () => {
      els.refresh.classList.add('is-busy');
      els.refresh.disabled = true;
      try {
        const r = await fetch('api/refresh', { method: 'POST' });
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || 'Import nie powiódł się');
        const failed = body.sources.filter((s) => !s.ok).length;
        await checkForUpdates();
        toast(failed ? `Pobrano promocje, ale ${failed} źródło(a) zwróciło błąd` : `Pobrano ${body.total} promocji`);
      } catch (err) {
        toast(`Błąd odświeżania: ${err.message}`);
      } finally {
        els.refresh.classList.remove('is-busy');
        els.refresh.disabled = false;
      }
    });
  }
}

// ---------- start ----------
(async function init() {
  loadAdSense();
  setupStaticAds();
  readHash();
  syncControls();
  els.grid.replaceChildren(...Array.from({ length: 8 }, () => Object.assign(document.createElement('div'), { className: 'skeleton' })));
  const first = await loadData();
  if (first) applyData(first);
  else els.grid.replaceChildren();
  setupRefreshButton();
  setInterval(renderSummary, 60 * 1000);
})();
