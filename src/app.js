import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import compression from 'compression';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { databaseHealth, getPublicSettings } from './services/settings.js';
import { whatsappLink } from './lib/format.js';
import { recordAudit } from './lib/audit.js';
import {
  additionalHeaders,
  originGuard,
  requestLogger,
  requireJsonBody,
  securityHeaders,
} from './middleware/security.js';
import { attachSession } from './middleware/auth.js';
import { apiLimiter } from './middleware/rate-limit.js';
import { adminRouter } from './routes/admin.js';
import { publicRouter } from './routes/public.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.rootDir, 'src', 'views'));
  app.set('trust proxy', config.trustProxy);

  app.use(requestLogger);
  app.use(securityHeaders);
  app.use(additionalHeaders);
  app.use(compression());

  app.use((req, res, next) => {
    res.setHeader('X-Request-Id', crypto.randomUUID());
    next();
  });

  app.use(originGuard);
  app.use(requireJsonBody);
  app.use(express.json({ limit: '64kb', strict: true }));
  app.use(attachSession);

  app.use(
    '/assets',
    express.static(path.join(config.rootDir, 'public', 'assets'), {
      maxAge: '1h',
      etag: true,
      dotfiles: 'deny',
      index: false,
      redirect: false,
      fallthrough: true,
    }),
  );

  app.use('/api', apiLimiter);

  // admin antes do catch-all do site público
  app.use(adminRouter);
  app.use(publicRouter);

  app.get('/api/health', (_req, res) => {
    const database = databaseHealth();
    res.status(database ? 200 : 503).json({
      ok: database,
      database,
      uptime: Math.round(process.uptime()),
    });
  });

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'Recurso não encontrado.', code: 'not_found' });
    }
    if (req.path.startsWith('/admin')) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).send('Página não encontrada.');
    }
    const settings = getPublicSettings();
    return res.status(404).render('404', {
      title: 'Página não encontrada',
      description: 'A página que você procurou não existe ou mudou de endereço.',
      settings,
      whatsappUrl: whatsappLink(settings.whatsapp, 'Olá! Vim pelo site da Fantasmas IoT e quero um orçamento.'),
      siteUrl: config.publicOrigin,
      currentPath: req.path,
      currentYear: new Date().getFullYear(),
    });
  });

  app.use(errorHandler);
  return app;
}

function errorHandler(error, req, res, _next) {
  if (res.headersSent) return;

  let status = Number(error?.status) || 500;
  let message = status < 500 ? error.message : 'Erro interno. Tente novamente em instantes.';
  let code = error?.code ?? 'internal_error';
  let fields = error?.fields;

  if (error?.type === 'entity.parse.failed') {
    status = 400;
    message = 'JSON inválido na requisição.';
    code = 'invalid_json';
    fields = undefined;
  } else if (error?.type === 'entity.too.large') {
    status = 413;
    message = 'Corpo da requisição muito grande.';
    code = 'payload_too_large';
    fields = undefined;
  }

  if (status >= 500) {
    console.error(`[erro] ${req.method} ${req.path}:`, error);
    if (!config.isProduction) message = String(error?.message ?? message);
    recordAudit({
      req,
      action: 'server.error',
      target: req.path,
      detail: { message: String(error?.message ?? '').slice(0, 300) },
    });
  }

  if (status >= 500 && !(error instanceof HttpError)) {
    status = 500;
    message = 'Erro interno. Tente novamente em instantes.';
    code = 'internal_error';
    if (!config.isProduction) message = String(error?.message ?? message);
  }

  if (req.path.startsWith('/api/')) {
    return res.status(status).json({ error: message, ...(code ? { code } : {}), ...(fields ? { fields } : {}) });
  }

  return res.status(status).render('error', {
    title: status === 404 ? 'Página não encontrada' : 'Algo deu errado',
    status,
    message,
    siteUrl: config.publicOrigin,
    currentYear: new Date().getFullYear(),
  });
}
