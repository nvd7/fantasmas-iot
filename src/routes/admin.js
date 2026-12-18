import express from 'express';
import { config } from '../config.js';
import { all, get, run } from '../db.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { issueCsrfToken, requireCsrf } from '../lib/csrf.js';
import { createSession, destroySession, destroyUserSessions } from '../lib/sessions.js';
import { hashPassword, passwordProblems, verifyPassword } from '../lib/passwords.js';
import {
  boolean,
  email as emailValidator,
  httpsUrl,
  integer,
  oneOf,
  positiveId,
  tags,
  text,
  validate,
} from '../lib/validate.js';
import { recordAudit } from '../lib/audit.js';
import { refreshAllSources, isRefreshing, sourceCatalog } from '../services/news.js';
import { getSettings, updateSettings } from '../services/settings.js';
import { apiLimiter, loginLimiter, refreshLimiter, passwordChangeLimiter } from '../middleware/rate-limit.js';
import { requireAdminCsrf, requireAuth } from '../middleware/auth.js';
import { noStore } from '../middleware/security.js';
import { initials } from '../lib/format.js';

export const adminRouter = express.Router();

const DUMMY_HASH = await hashPassword('Dummy!Password2026');
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

function loginFailed(res) {
  return res.status(401).json({ error: 'E-mail ou senha incorretos.', code: 'invalid_credentials' });
}

function parsePage(query, size = 20) {
  const page = Number.parseInt(String(query.page ?? '1'), 10);
  const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1;
  return { page: safePage, size, offset: (safePage - 1) * size };
}

function paginated(items, total, page, size) {
  return {
    items,
    pagination: {
      page,
      size,
      total,
      totalPages: Math.max(1, Math.ceil(total / size)),
    },
  };
}

function adminContext() {
  return {
    siteUrl: config.publicOrigin,
    currentYear: new Date().getFullYear(),
  };
}

adminRouter.get('/admin', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.auth) {
    return res.render('login', {
      title: 'Área restrita',
      csrfToken: issueCsrfToken(res),
      description: 'Acesso ao painel administrativo da Fantasmas IoT.',
      ...adminContext(),
    });
  }
  return res.render('admin', {
    title: 'Painel administrativo',
    description: 'Painel administrativo da Fantasmas IoT.',
    csrfToken: req.auth.session.csrfToken,
    user: req.auth.user,
    initials,
    settings: getSettings(),
    ...adminContext(),
  });
});

adminRouter.post(
  '/api/admin/login',
  noStore,
  loginLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.email !== 'string' || typeof body.password !== 'string') {
      return loginFailed(res);
    }
    if (body.email.length > 254 || body.password.length < 1 || body.password.length > 200) {
      return loginFailed(res);
    }

    let normalizedEmail;
    try {
      normalizedEmail = emailValidator()(body.email);
    } catch {
      return loginFailed(res);
    }

    const user = get('SELECT * FROM users WHERE email = ?', normalizedEmail);
    if (!user) {
      await verifyPassword(body.password, DUMMY_HASH);
      recordAudit({ req, action: 'admin.login_failed', detail: { reason: 'unknown_user' } });
      return loginFailed(res);
    }

    // Sempre verifica a senha (inclusive em conta bloqueada) para nǜo criar
    // orǭculo de timing que diferencie "conta existe/bloqueada" de "nǜo existe".
    const locked = Number(user.locked_until ?? 0) > Date.now();
    const valid = await verifyPassword(body.password, user.password_hash);
    if (locked) {
      recordAudit({ req, action: 'admin.login_blocked', target: user.email });
      return loginFailed(res);
    }
    if (!valid) {
      const attempts = Number(user.failed_attempts) + 1;
      const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCK_MS : null;
      run(
        'UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?',
        attempts,
        lockedUntil,
        Date.now(),
        user.id,
      );
      recordAudit({ req, action: 'admin.login_failed', target: user.email, detail: { attempts } });
      return loginFailed(res);
    }

    const nowMs = Date.now();
    run(
      'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?',
      nowMs,
      nowMs,
      user.id,
    );
    // Invalida sess��es anteriores no login para reduzir janela de sequestro.
    destroyUserSessions(user.id);
    createSession(user.id, req, res);
    recordAudit({ req, user: { id: user.id, email: user.email }, action: 'admin.login', target: user.email });
    return res.json({ ok: true });
  }),
);

adminRouter.post(
  '/api/admin/logout',
  noStore,
  requireAuth,
  requireAdminCsrf,
  (req, res) => {
    recordAudit({
      req,
      user: req.auth.user,
      action: 'admin.logout',
      target: req.auth.user.email,
    });
    destroySession(req, res);
    res.json({ ok: true });
  },
);

adminRouter.use('/api/admin', noStore, apiLimiter, requireAuth);

adminRouter.get('/api/admin/overview', (_req, res) => {
  const messageCounts = get(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS unread,
       SUM(CASE WHEN status = 'read' THEN 1 ELSE 0 END) AS read,
       SUM(CASE WHEN status = 'archived' THEN 1 ELSE 0 END) AS archived
     FROM messages`,
  );
  const newsCounts = get(
    `SELECT
       COUNT(*) AS total,
       MAX(fetched_at) AS last_fetched_at
     FROM news_items`,
  );
  const sourceCounts = get(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled
       FROM news_sources`,
  );
  const projectCounts = get(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN published = 1 THEN 1 ELSE 0 END) AS published
       FROM projects`,
  );

  const recentMessages = all(
    `SELECT id, name, email, subject, status, created_at
       FROM messages ORDER BY created_at DESC LIMIT 5`,
  );
  const recentAudit = all(
    `SELECT id, actor_email, action, target, created_at
       FROM audit_log ORDER BY created_at DESC LIMIT 6`,
  );
  const sources = sourceCatalog();

  res.json({
    messages: {
      total: Number(messageCounts.total ?? 0),
      unread: Number(messageCounts.unread ?? 0),
      read: Number(messageCounts.read ?? 0),
      archived: Number(messageCounts.archived ?? 0),
    },
    news: {
      total: Number(newsCounts.total ?? 0),
      lastFetchedAt: newsCounts.last_fetched_at ?? null,
      refreshing: isRefreshing(),
      sources: Number(sourceCounts.total ?? 0),
      enabledSources: Number(sourceCounts.enabled ?? 0),
    },
    projects: {
      total: Number(projectCounts.total ?? 0),
      published: Number(projectCounts.published ?? 0),
    },
    recentMessages,
    recentAudit,
    sources: sources.map((source) => ({
      id: source.id,
      name: source.name,
      lastStatus: source.last_status,
      lastFetchedAt: source.last_fetched_at,
      enabled: Boolean(source.enabled),
    })),
  });
});

adminRouter.get('/api/admin/messages', (req, res) => {
  const status = ['new', 'read', 'archived'].includes(req.query.status) ? req.query.status : null;
  const { page, size, offset } = parsePage(req.query, 20);

  const total = status
    ? Number(get('SELECT COUNT(*) AS total FROM messages WHERE status = ?', status).total)
    : Number(get('SELECT COUNT(*) AS total FROM messages').total);

  const items = status
    ? all(
        `SELECT id, name, email, phone, subject, body, status, created_at
           FROM messages WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        status,
        size,
        offset,
      )
    : all(
        `SELECT id, name, email, phone, subject, body, status, created_at
           FROM messages ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        size,
        offset,
      );

  res.json(paginated(items, total, page, size));
});

const messageStatusSchema = { status: oneOf(['new', 'read', 'archived']) };

adminRouter.patch('/api/admin/messages/:id', requireAdminCsrf, (req, res) => {
  const id = positiveId(req.params.id);
  const exists = get('SELECT id FROM messages WHERE id = ?', id);
  if (!exists) throw new HttpError(404, 'Mensagem não encontrada.', 'not_found');

  const { status } = validate(messageStatusSchema, req.body ?? {});
  run('UPDATE messages SET status = ? WHERE id = ?', status, id);
  recordAudit({ req, user: req.auth.user, action: 'message.status', target: String(id), detail: { status } });
  res.json({ ok: true, id, status });
});

adminRouter.delete('/api/admin/messages/:id', requireAdminCsrf, (req, res) => {
  const id = positiveId(req.params.id);
  const result = run('DELETE FROM messages WHERE id = ?', id);
  if (result.changes === 0) throw new HttpError(404, 'Mensagem não encontrada.', 'not_found');
  recordAudit({ req, user: req.auth.user, action: 'message.delete', target: String(id) });
  res.json({ ok: true, id });
});

adminRouter.get('/api/admin/sources', (_req, res) => {
  res.json({ items: sourceCatalog(), refreshing: isRefreshing() });
});

adminRouter.patch('/api/admin/sources/:id', requireAdminCsrf, (req, res) => {
  const id = positiveId(req.params.id);
  const source = get('SELECT id, slug FROM news_sources WHERE id = ?', id);
  if (!source) throw new HttpError(404, 'Fonte não encontrada.', 'not_found');

  const body = req.body ?? {};
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'enabled') {
    throw new HttpError(400, 'Só é permitido ligar ou desligar fontes do catálogo.', 'validation_error', {
      body: 'A URL das fontes é fixa e definida no código.',
    });
  }
  const enabled = validate({ enabled: boolean() }, body).enabled;
  run('UPDATE news_sources SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id);
  recordAudit({ req, user: req.auth.user, action: 'source.toggle', target: source.slug, detail: { enabled } });
  res.json({ ok: true, id, enabled });
});

adminRouter.post('/api/admin/news/refresh', refreshLimiter, requireAdminCsrf, (req, res) => {
  if (isRefreshing()) {
    return res.status(202).json({ started: false, refreshing: true });
  }
  recordAudit({ req, user: req.auth.user, action: 'news.refresh' });
  refreshAllSources().catch((error) => {
    console.error('[news] falha na atualização manual:', error.message);
  });
  return res.status(202).json({ started: true, refreshing: true });
});

const projectSchema = {
  title: text({ min: 3, max: 100 }),
  description: text({ min: 10, max: 600, multiline: true }),
  url: httpsUrl({ required: false }),
  repo_url: httpsUrl({ required: false }),
  tags: tags(),
  accent: oneOf(['blue', 'green', 'purple', 'amber']),
  sort_order: integer({ min: 0, max: 999 }),
  published: boolean(),
};

adminRouter.get('/api/admin/projects', (_req, res) => {
  const items = all(
    `SELECT id, title, description, url, repo_url, tags, accent, sort_order, published, created_at, updated_at
       FROM projects ORDER BY sort_order ASC, id ASC`,
  );
  res.json({ items: items.map((item) => ({ ...item, published: Boolean(item.published) })) });
});

adminRouter.post('/api/admin/projects', requireAdminCsrf, (req, res) => {
  const data = validate(projectSchema, req.body ?? {});
  const timestamp = Date.now();
  const result = run(
    `INSERT INTO projects (title, description, url, repo_url, tags, accent, sort_order, published, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    data.title,
    data.description,
    data.url,
    data.repo_url,
    data.tags,
    data.accent,
    data.sort_order,
    data.published ? 1 : 0,
    timestamp,
    timestamp,
  );
  recordAudit({ req, user: req.auth.user, action: 'project.create', target: String(result.lastInsertRowid), detail: { title: data.title } });
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});

adminRouter.patch('/api/admin/projects/:id', requireAdminCsrf, (req, res) => {
  const id = positiveId(req.params.id);
  const exists = get('SELECT id FROM projects WHERE id = ?', id);
  if (!exists) throw new HttpError(404, 'Projeto não encontrado.', 'not_found');

  const data = validate(projectSchema, req.body ?? {});
  run(
    `UPDATE projects
        SET title = ?, description = ?, url = ?, repo_url = ?, tags = ?,
            accent = ?, sort_order = ?, published = ?, updated_at = ?
      WHERE id = ?`,
    data.title,
    data.description,
    data.url,
    data.repo_url,
    data.tags,
    data.accent,
    data.sort_order,
    data.published ? 1 : 0,
    Date.now(),
    id,
  );
  recordAudit({ req, user: req.auth.user, action: 'project.update', target: String(id), detail: { title: data.title } });
  res.json({ ok: true, id });
});

adminRouter.delete('/api/admin/projects/:id', requireAdminCsrf, (req, res) => {
  const id = positiveId(req.params.id);
  const result = run('DELETE FROM projects WHERE id = ?', id);
  if (result.changes === 0) throw new HttpError(404, 'Projeto não encontrado.', 'not_found');
  recordAudit({ req, user: req.auth.user, action: 'project.delete', target: String(id) });
  res.json({ ok: true, id });
});

adminRouter.get('/api/admin/settings', (_req, res) => {
  res.json({ settings: getSettings() });
});

adminRouter.put('/api/admin/settings', requireAdminCsrf, (req, res) => {
  const payload = req.body ?? {};
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpError(400, 'Dados inválidos.', 'validation_error');
  }
  const settings = updateSettings(payload);
  recordAudit({
    req,
    user: req.auth.user,
    action: 'settings.update',
    detail: { keys: Object.keys(payload) },
  });
  res.json({ ok: true, settings });
});

adminRouter.post('/api/admin/account/password', passwordChangeLimiter, requireAdminCsrf, asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
  const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
  const confirmation = typeof body.confirm_password === 'string' ? body.confirm_password : '';

  if (!currentPassword || !newPassword || !confirmation) {
    throw new HttpError(400, 'Preencha todos os campos de senha.', 'validation_error');
  }
  if (newPassword !== confirmation) {
    throw new HttpError(400, 'A confirmação não confere com a nova senha.', 'validation_error', {
      confirm_password: 'As senhas não são iguais.',
    });
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, 'A nova senha precisa ser diferente da atual.', 'validation_error', {
      new_password: 'Escolha outra senha.',
    });
  }

  const problems = passwordProblems(newPassword);
  if (problems.length > 0) {
    throw new HttpError(400, 'A nova senha não atende aos requisitos.', 'validation_error', {
      new_password: problems.join(' '),
    });
  }

  const user = get('SELECT id, password_hash, email FROM users WHERE id = ?', req.auth.user.id);
  if (!user) throw new HttpError(401, 'Sessão inválida.', 'unauthenticated');

  const valid = await verifyPassword(currentPassword, user.password_hash);
  if (!valid) {
    recordAudit({ req, user: req.auth.user, action: 'account.password_failed' });
    throw new HttpError(400, 'Senha atual incorreta.', 'validation_error', {
      current_password: 'Senha atual incorreta.',
    });
  }

  const passwordHash = await hashPassword(newPassword);
  run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', passwordHash, Date.now(), user.id);
  destroyUserSessions(user.id, req.auth.session.tokenHash);
  recordAudit({ req, user: req.auth.user, action: 'account.password_changed', target: user.email });
  res.json({ ok: true, message: 'Senha alterada. As outras sessões foram encerradas.' });
}));

adminRouter.get('/api/admin/audit', (req, res) => {
  const { page, size, offset } = parsePage(req.query, 30);
  const total = Number(get('SELECT COUNT(*) AS total FROM audit_log').total);
  const items = all(
    `SELECT id, actor_email, action, target, detail, created_at
       FROM audit_log ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    size,
    offset,
  );
  res.json(paginated(items, total, page, size));
});

adminRouter.use('/api/admin', (_req, _res, next) => {
  next(new HttpError(404, 'Endpoint não encontrado.', 'not_found'));
});

adminRouter.use('/admin', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).send('Página não encontrada.');
});
