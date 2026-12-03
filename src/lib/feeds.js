/**
 * Catálogo fechado de feeds. O painel administrativo só pode ligar/desligar
 * fontes desta lista — nunca informar uma URL arbitrária. Isso elimina SSRF
 * por configuração: não existe caminho de entrada para 127.0.0.1, metadata
 * de nuvem ou esquemas como file://.
 */
export const APPROVED_FEEDS = Object.freeze([
  {
    slug: 'g1-tecnologia',
    name: 'G1 Tecnologia',
    url: 'https://g1.globo.com/rss/g1/tecnologia/',
    homepage: 'https://g1.globo.com/tecnologia/',
    category: 'Brasil',
    language: 'pt-BR',
  },
  {
    slug: 'canaltech',
    name: 'Canaltech',
    url: 'https://canaltech.com.br/rss/',
    homepage: 'https://canaltech.com.br/',
    category: 'Brasil',
    language: 'pt-BR',
  },
  {
    slug: 'olhar-digital',
    name: 'Olhar Digital',
    url: 'https://olhardigital.com.br/feed/',
    homepage: 'https://olhardigital.com.br/',
    category: 'Brasil',
    language: 'pt-BR',
  },
  {
    slug: 'the-verge',
    name: 'The Verge',
    url: 'https://www.theverge.com/rss/index.xml',
    homepage: 'https://www.theverge.com/',
    category: 'Mundo',
    language: 'en',
  },
  {
    slug: 'ars-technica',
    name: 'Ars Technica',
    url: 'https://feeds.arstechnica.com/arstechnica/technology-lab',
    homepage: 'https://arstechnica.com/',
    category: 'Mundo',
    language: 'en',
  },
  {
    slug: 'mit-technology-review',
    name: 'MIT Technology Review',
    url: 'https://www.technologyreview.com/feed/',
    homepage: 'https://www.technologyreview.com/',
    category: 'Mundo',
    language: 'en',
  },
  {
    slug: 'wired',
    name: 'WIRED',
    url: 'https://www.wired.com/feed/rss',
    homepage: 'https://www.wired.com/',
    category: 'Mundo',
    language: 'en',
  },
  {
    slug: 'hacker-news',
    name: 'Hacker News',
    url: 'https://news.ycombinator.com/rss',
    homepage: 'https://news.ycombinator.com/',
    category: 'Comunidade',
    language: 'en',
  },
]);

export const APPROVED_HOSTS = Object.freeze(
  [...new Set(APPROVED_FEEDS.map((feed) => new URL(feed.url).hostname))],
);

const approvedBySlug = new Map(APPROVED_FEEDS.map((feed) => [feed.slug, feed]));

export function feedBySlug(slug) {
  return approvedBySlug.get(slug) ?? null;
}

export function isApprovedHost(hostname) {
  return APPROVED_HOSTS.includes(String(hostname).toLowerCase());
}

export function isApprovedFeedUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    !parsed.username &&
    !parsed.password &&
    (parsed.port === '' || parsed.port === '443') &&
    isApprovedHost(parsed.hostname)
  );
}
