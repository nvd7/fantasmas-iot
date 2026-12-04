import { XMLParser } from 'fast-xml-parser';
import { decodeHTML } from 'entities';
import { all, get, run } from '../db.js';
import { isApprovedFeedUrl } from '../lib/feeds.js';
import { sha256 } from '../lib/tokens.js';

const FETCH_TIMEOUT_MS = 12_000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS_PER_FEED = 25;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'FantasmasIoT/1.0 (agregador de noticias; contato: fantasmas.iot.br@gmail.com)';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
  processEntities: true,
});

let refreshing = false;
let lastRefreshStartedAt = 0;

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function localName(key) {
  const index = key.indexOf(':');
  return index === -1 ? key : key.slice(index + 1);
}

function pick(object, name) {
  if (!object || typeof object !== 'object') return undefined;
  if (object[name] !== undefined) return object[name];
  for (const [key, value] of Object.entries(object)) {
    if (localName(key) === name) return value;
  }
  return undefined;
}

function textOf(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(textOf).find(Boolean) ?? '';
  if (typeof value === 'object') {
    const text = value['#text'];
    if (text !== undefined) return textOf(text);
  }
  return '';
}

function decodeEntities(value) {
  try {
    return decodeHTML(String(value));
  } catch {
    return String(value);
  }
}

function cleanText(value, maxLength = 320) {
  let text = decodeEntities(textOf(value))
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  text = decodeEntities(text)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength - 1).trimEnd()}…`;
  }
  return text;
}

function safeEpoch(value) {
  const parsed = Date.parse(textOf(value));
  const nowMs = Date.now();
  if (!Number.isFinite(parsed)) return nowMs;
  if (parsed > nowMs + 36 * 60 * 60 * 1000) return nowMs;
  if (parsed < Date.UTC(2000, 0, 1)) return nowMs;
  return parsed;
}

function safeLink(value) {
  const raw = textOf(value).trim();
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function safeImage(value) {
  const link = safeLink(value);
  if (!link) return null;
  // CSP só libera imagens https; descartar http evita mixed content.
  return link.startsWith('https://') ? link : null;
}

function linkFromAtom(entry) {
  const links = asArray(pick(entry, 'link'));
  for (const link of links) {
    if (typeof link === 'string') return safeLink(link);
    const rel = link?.['@_rel'];
    if (!rel || rel === 'alternate') {
      const href = safeLink(link?.['@_href']);
      if (href) return href;
    }
  }
  return null;
}

function imageFromEntry(entry, summary) {
  const mediaContent = asArray(pick(entry, 'content'));
  for (const media of mediaContent) {
    const medium = media?.['@_medium'];
    if (!medium || medium === 'image') {
      const url = safeImage(media?.['@_url']);
      if (url) return url;
    }
  }

  for (const thumbnail of asArray(pick(entry, 'thumbnail'))) {
    const url = safeImage(typeof thumbnail === 'string' ? thumbnail : thumbnail?.['@_url']);
    if (url) return url;
  }

  for (const enclosure of asArray(pick(entry, 'enclosure'))) {
    const type = enclosure?.['@_type'] ?? '';
    if (!type || type.startsWith('image/')) {
      const url = safeImage(enclosure?.['@_url']);
      if (url) return url;
    }
  }

  for (const image of asArray(pick(entry, 'image'))) {
    const url = safeImage(typeof image === 'string' ? image : pick(image, 'url'));
    if (url) return url;
  }

  for (const candidate of [
    pick(entry, 'encoded'),
    pick(entry, 'content'),
    pick(entry, 'description'),
  ]) {
    const html = typeof candidate === 'string' ? candidate : textOf(candidate);
    if (!html || !html.includes('<img')) continue;
    const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (match) {
      const url = safeImage(decodeEntities(match[1]));
      if (url) return url;
    }
  }

  return null;
}
async function readLimitedBody(response) {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > MAX_FEED_BYTES) {
    throw new Error('feed maior que o limite permitido');
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FEED_BYTES) {
      await reader.cancel();
      throw new Error('feed maior que o limite permitido');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Busca com allowlist de host, limite de tamanho, timeout e redirects revalidados. */
export async function fetchFeed(url) {
  let current = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isApprovedFeedUrl(current)) {
      throw new Error('host de feed não autorizado');
    }

    const response = await fetch(current, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'user-agent': USER_AGENT,
        accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1',
      },
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`redirect ${response.status} sem destino`);
      current = new URL(location, current).href;
      continue;
    }

    if (!response.ok) {
      throw new Error(`resposta HTTP ${response.status}`);
    }

    const contentType = String(response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType && !/(xml|rss|atom|text\/plain)/.test(contentType)) {
      throw new Error(`content-type inesperado: ${contentType.slice(0, 60)}`);
    }

    return { body: await readLimitedBody(response), finalUrl: current };
  }

  throw new Error('redirecionamentos em excesso');
}

export function parseFeed(xml, source) {
  let document;
  try {
    document = parser.parse(xml);
  } catch {
    throw new Error('XML inválido');
  }

  const channel = document?.rss?.channel ?? document?.feed ?? document?.RDF ?? null;
  if (!channel) throw new Error('formato de feed desconhecido');

  const entries = asArray(channel.item ?? channel.entry).slice(0, MAX_ITEMS_PER_FEED);
  const items = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;

    const rawTitle = cleanText(pick(entry, 'title'), 220);
    const link = safeLink(textOf(pick(entry, 'link')) || linkFromAtom(entry));
    if (!rawTitle || !link) continue;

    const rawGuid =
      cleanText(pick(entry, 'guid') ?? pick(entry, 'id') ?? link, 500) || link;
    const guid = sha256(`${source.id}|${rawGuid}`);
    let summary = cleanText(
      pick(entry, 'description') ??
        pick(entry, 'summary') ??
        pick(entry, 'encoded') ??
        pick(entry, 'subtitle'),
      300,
    );

    // muitos feeds repetem o título no começo da descrição; e o Hacker News
    // manda apenas "Comments" como resumo, que não agrega nada.
    if (summary.toLowerCase().startsWith(rawTitle.toLowerCase())) {
      summary = summary.slice(rawTitle.length).replace(/^[\s:–—-]+/, '').trim();
    }
    if (/^comments?$/i.test(summary)) summary = '';

    const imageUrl = imageFromEntry(entry, summary);
    const publishedAt = safeEpoch(
      pick(entry, 'pubDate') ??
        pick(entry, 'published') ??
        pick(entry, 'updated') ??
        pick(entry, 'date'),
    );

    items.push({
      guid,
      title: rawTitle,
      link,
      summary,
      imageUrl,
      publishedAt,
      language: source.language,
      sourceName: source.name,
    });
  }

  return items;
}

function saveItems(source, items) {
  const fetchedAt = Date.now();
  let inserted = 0;

  for (const item of items) {
    const result = run(
      `INSERT INTO news_items (source_id, guid, title, link, summary, image_url, published_at, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_id, guid) DO UPDATE SET
         title = excluded.title,
         summary = excluded.summary,
         image_url = excluded.image_url,
         published_at = excluded.published_at,
         fetched_at = excluded.fetched_at`,
      source.id,
      item.guid,
      item.title,
      item.link,
      item.summary,
      item.imageUrl,
      item.publishedAt,
      fetchedAt,
    );
    if (result.changes > 0) inserted += 1;
  }

  return inserted;
}

function prune() {
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  run('DELETE FROM news_items WHERE published_at < ?', cutoff);
  run(
    `DELETE FROM news_items
      WHERE id NOT IN (SELECT id FROM news_items ORDER BY published_at DESC LIMIT 1200)`,
  );
}

async function refreshSource(source) {
  const startedAt = Date.now();
  try {
    const { body } = await fetchFeed(source.url);
    const items = parseFeed(body, source);
    const saved = saveItems(source, items);
    run(
      'UPDATE news_sources SET last_fetched_at = ?, last_status = ?, last_error = NULL WHERE id = ?',
      startedAt,
      'ok',
      source.id,
    );
    return { source: source.slug, ok: true, items: items.length, saved };
  } catch (error) {
    const message = String(error?.message ?? 'erro desconhecido').slice(0, 300);
    run(
      'UPDATE news_sources SET last_fetched_at = ?, last_status = ?, last_error = ? WHERE id = ?',
      startedAt,
      'error',
      message,
      source.id,
    );
    return { source: source.slug, ok: false, error: message };
  }
}

export async function refreshAllSources() {
  if (refreshing) return { skipped: true, reason: 'atualização já em andamento' };

  refreshing = true;
  lastRefreshStartedAt = Date.now();
  const results = [];

  try {
    const sources = all('SELECT * FROM news_sources WHERE enabled = 1 ORDER BY id');
    const queue = [...sources];

    // Quatro conexões simultâneas: rápido o suficiente sem martelar as fontes.
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length > 0) {
        const source = queue.shift();
        if (source) results.push(await refreshSource(source));
      }
    });
    await Promise.all(workers);
    prune();
  } finally {
    refreshing = false;
  }

  return {
    skipped: false,
    startedAt: lastRefreshStartedAt,
    results,
    ok: results.filter((result) => result.ok).length,
    failed: results.filter((result) => !result.ok).length,
  };
}

export function isRefreshing() {
  return refreshing;
}

export function latestNews({ limit = 12, sourceSlug = null, offset = 0 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 60);
  const safeOffset = Math.min(Math.max(Number(offset) || 0, 0), 2000);

  if (sourceSlug) {
    return all(
      `SELECT n.id, n.title, n.link, n.summary, n.image_url, n.published_at,
              s.name AS source_name, s.slug AS source_slug, s.homepage AS source_homepage
         FROM news_items n
         JOIN news_sources s ON s.id = n.source_id
        WHERE s.enabled = 1 AND s.slug = ?
        ORDER BY n.published_at DESC
        LIMIT ? OFFSET ?`,
      sourceSlug,
      safeLimit,
      safeOffset,
    );
  }

  return all(
    `SELECT n.id, n.title, n.link, n.summary, n.image_url, n.published_at,
            s.name AS source_name, s.slug AS source_slug, s.homepage AS source_homepage
       FROM news_items n
       JOIN news_sources s ON s.id = n.source_id
      WHERE s.enabled = 1
      ORDER BY n.published_at DESC
      LIMIT ? OFFSET ?`,
    safeLimit,
    safeOffset,
  );
}

export function newsStats() {
  return {
    total: Number(get('SELECT COUNT(*) AS total FROM news_items').total),
    latest: get('SELECT MAX(published_at) AS latest FROM news_items').latest ?? null,
    sources: Number(get('SELECT COUNT(*) AS total FROM news_sources WHERE enabled = 1').total),
  };
}

export function sourceCatalog() {
  return all(
    `SELECT s.id, s.slug, s.name, s.url, s.homepage, s.category, s.language, s.enabled,
            s.last_fetched_at, s.last_status, s.last_error,
            (SELECT COUNT(*) FROM news_items n WHERE n.source_id = s.id) AS item_count
       FROM news_sources s
      ORDER BY s.category, s.name`,
  );
}

export function ensureFreshNews() {
  if (refreshing) return;
  const latest = get('SELECT MAX(fetched_at) AS last FROM news_items').last ?? 0;
  if (Date.now() - Number(latest) < 15 * 60 * 1000) return;
  refreshAllSources().catch((error) => {
    console.error('[news] atualização em segundo plano falhou:', error.message);
  });
}
