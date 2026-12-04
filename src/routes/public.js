import express from 'express';
import { config } from '../config.js';
import { all, get, run } from '../db.js';
import { HttpError, asyncHandler } from '../lib/errors.js';
import { issueCsrfToken, requireCsrf } from '../lib/csrf.js';
import { validate, text, email, phone, boolean } from '../lib/validate.js';
import { anonymizedIp } from '../lib/tokens.js';
import { recordAudit } from '../lib/audit.js';
import { latestNews, newsStats } from '../services/news.js';
import { getPublicSettings } from '../services/settings.js';
import { formatDate, formatDateTime, relativeTime, hostOf, tagsList, whatsappLink, initials } from '../lib/format.js';
import { contactLimiter, csrfLimiter, apiLimiter } from '../middleware/rate-limit.js';
import { noStore } from '../middleware/security.js';

export const publicRouter = express.Router();

const PAGE_SIZE = 12;

function viewHelpers(res) {
  res.locals.formatDate = formatDate;
  res.locals.formatDateTime = formatDateTime;
  res.locals.relativeTime = relativeTime;
  res.locals.hostOf = hostOf;
  res.locals.tagsList = tagsList;
  res.locals.whatsappLink = whatsappLink;
  res.locals.initials = initials;
  res.locals.currentYear = new Date().getFullYear();
  res.locals.siteUrl = config.publicOrigin;
  res.locals.currentPath = res.req.path;
}

function pageLocals(req, res, extra = {}) {
  const settings = getPublicSettings();
  viewHelpers(res);
  return {
    settings,
    whatsappUrl: whatsappLink(settings.whatsapp, 'Olá! Vim pelo site da Fantasmas IoT e quero um orçamento.'),
    ...extra,
  };
}

function publishedProjects() {
  return all(
    `SELECT id, title, description, url, repo_url, tags, accent
       FROM projects
      WHERE published = 1
      ORDER BY sort_order ASC, id ASC`,
  );
}

publicRouter.get('/', (req, res) => {
  const news = latestNews({ limit: 6 });
  const projects = publishedProjects();
  res.setHeader('Cache-Control', 'no-store');
  res.render(
    'index',
    pageLocals(req, res, {
      title: 'Manutenção de computadores e criação de sites',
      description:
        'Manutenção de computadores e notebooks, montagem, upgrades, formatação e criação de sites profissionais. Notícias de tecnologia e atendimento em Curitiba e região.',
      projects,
      news,
      csrfToken: issueCsrfToken(res),
      newsStats: newsStats(),
    }),
  );
});

publicRouter.get('/noticias', (req, res, next) => {
  const sources = all(
    `SELECT s.slug, s.name, s.category,
            (SELECT COUNT(*) FROM news_items n WHERE n.source_id = s.id) AS total
       FROM news_sources s
      WHERE s.enabled = 1
      ORDER BY s.category, s.name`,
  );

  const sourceSlug = typeof req.query.fonte === 'string' ? req.query.fonte.slice(0, 60) : '';
  let activeSource = null;
  if (sourceSlug) {
    activeSource = sources.find((source) => source.slug === sourceSlug) ?? null;
    if (!activeSource) return next();
  }

  const requestedPage = Number.parseInt(String(req.query.pagina ?? '1'), 10);
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 20) : 1;

  const total = activeSource
    ? Number(get('SELECT COUNT(*) AS total FROM news_items WHERE source_id = (SELECT id FROM news_sources WHERE slug = ?)', activeSource.slug).total)
    : Number(get('SELECT COUNT(*) AS total FROM news_items').total);

  const news = latestNews({
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
    sourceSlug: activeSource?.slug ?? null,
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.render(
    'noticias',
    pageLocals(req, res, {
      title: activeSource ? `${activeSource.name} — notícias de tecnologia` : 'Notícias de tecnologia',
      description:
        'Notícias de tecnologia selecionadas de fontes confiáveis: G1, Canaltech, Olhar Digital, The Verge, Ars Technica, MIT Technology Review, WIRED e Hacker News.',
      news,
      sources,
      activeSource,
      page,
      totalPages,
      total,
    }),
  );
});

publicRouter.get('/privacidade', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.render(
    'privacidade',
    pageLocals(req, res, {
      title: 'Política de privacidade',
      description: 'Como a Fantasmas IoT trata os dados enviados pelo formulário de contato.',
    }),
  );
});

publicRouter.get('/api/news', apiLimiter, (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? '9'), 10) || 9, 1), 24);
  const slug = typeof req.query.fonte === 'string' ? req.query.fonte.slice(0, 60) : null;
  const items = latestNews({ limit, sourceSlug: slug });
  res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
  res.json({
    items: items.map((item) => ({
      title: item.title,
      link: item.link,
      summary: item.summary,
      image: item.image_url,
      publishedAt: item.published_at,
      source: { name: item.source_name, slug: item.source_slug, homepage: item.source_homepage },
    })),
    stats: newsStats(),
  });
});

publicRouter.get('/api/csrf', csrfLimiter, noStore, (_req, res) => {
  res.json({ token: issueCsrfToken(res) });
});

const contactSchema = {
  name: text({ min: 2, max: 80 }),
  email: email(),
  phone: phone({ required: false }),
  subject: text({ min: 3, max: 120 }),
  message: text({ min: 10, max: 4000, multiline: true }),
  consent: boolean(),
};

publicRouter.post(
  '/api/contact',
  contactLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const body = req.body ?? {};

    // honeypot: bots preenchem, humanos não. Responde 201 para não ensinar o caminho.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      recordAudit({ req, action: 'contact.honeypot', detail: { blocked: true } });
      return res.status(201).json({ ok: true });
    }

    const elapsed = Number(body.elapsed);
    if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 1200) {
      recordAudit({ req, action: 'contact.too_fast', detail: { elapsed } });
      return res.status(201).json({ ok: true });
    }

    const data = validate(contactSchema, body);
    if (!data.consent) {
      throw new HttpError(400, 'É necessário concordar com o uso dos dados para contato.', 'validation_error', {
        consent: 'Confirme o consentimento para enviar.',
      });
    }

    const createdAt = Date.now();
    const result = run(
      `INSERT INTO messages (name, email, phone, subject, body, consent, status, ip_hash, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 'new', ?, ?, ?)`,
      data.name,
      data.email,
      data.phone,
      data.subject,
      data.message,
      anonymizedIp(req),
      String(req.get('user-agent') ?? '').slice(0, 300),
      createdAt,
    );

    recordAudit({
      req,
      action: 'contact.received',
      target: String(result.lastInsertRowid),
      detail: { subject: data.subject },
    });

    res.status(201).json({
      ok: true,
      message: 'Mensagem enviada. Vamos responder no e-mail ou telefone informado.',
    });
  }),
);

publicRouter.get('/sitemap.xml', (_req, res) => {
  const lastmod = new Date().toISOString().slice(0, 10);
  const pages = ['/', '/noticias', '/privacidade'];
  const urls = pages
    .map((page) => `  <url><loc>${config.publicOrigin}${page}</loc><lastmod>${lastmod}</lastmod></url>`)
    .join('\n');
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );
});

publicRouter.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /api/',
      '',
      `Sitemap: ${config.publicOrigin}/sitemap.xml`,
      '',
    ].join('\n'),
  );
});

publicRouter.get('/.well-known/security.txt', (_req, res) => {
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const settings = getPublicSettings();
  res.type('text/plain').send(
    [
      `Contact: mailto:${settings.email}`,
      `Contact: tel:${settings.phoneE164}`,
      `Expires: ${expires}`,
      'Preferred-Languages: pt-BR, en',
      `Canonical: ${config.publicOrigin}/.well-known/security.txt`,
      '',
    ].join('\n'),
  );
});