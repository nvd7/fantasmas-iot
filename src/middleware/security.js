import helmet from 'helmet';
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';
import { anonymizedIp } from '../lib/tokens.js';

const contentSecurityPolicy = {
  useDefaults: false,
  directives: {
    'default-src': ["'self'"],
    'base-uri': ["'none'"],
    'object-src': ["'none'"],
    'frame-src': ["'none'"],
    'script-src': ["'self'"],
    'style-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'https:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'manifest-src': ["'self'"],
    'media-src': ["'none'"],
    'worker-src': ["'none'"],
    ...(config.isProduction ? { 'upgrade-insecure-requests': [] } : {}),
  },
};

export const securityHeaders = helmet({
  contentSecurityPolicy,
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin' },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'no-referrer' },
  hsts: config.isProduction
    ? { maxAge: 31_536_000, includeSubDomains: true, preload: true }
    : false,
  frameguard: { action: 'deny' },
  noSniff: true,
  ieNoOpen: true,
  dnsPrefetchControl: { allow: false },
});

export function additionalHeaders(req, res, next) {
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), fullscreen=(), display-capture=(), picture-in-picture=(), screen-wake-lock=()',
  );
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (req.path === '/admin' || req.path.startsWith('/admin/') || req.path.startsWith('/api/admin')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Bloqueia requisições de escrita vindas de outra origem. Funciona junto com
 * o token CSRF: um formulário hospedado em outro site não consegue ler o
 * token nem enviar application/json para cá.
 */
export function originGuard(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) {
    return next(new HttpError(403, 'Origem da requisição não permitida.', 'origin_blocked'));
  }

  const origin = req.get('origin');
  if (!origin) return next();

  let normalized;
  try {
    normalized = new URL(origin).origin;
  } catch {
    return next(new HttpError(403, 'Origem da requisição não permitida.', 'origin_blocked'));
  }

  const requestOrigin = `${req.protocol}://${req.get('host')}`;
  if (normalized !== config.publicOrigin && normalized !== requestOrigin) {
    return next(new HttpError(403, 'Origem da requisição não permitida.', 'origin_blocked'));
  }
  return next();
}

export function requireJsonBody(req, res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  if (!req.is('application/json')) {
    return next(new HttpError(415, 'Envie os dados como application/json.', 'unsupported_media_type'));
  }
  return next();
}

export function noStore(_req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}

export function requestLogger(req, res, next) {
  if (config.isTest) return next();
  const startedAt = performance.now();
  res.on('finish', () => {
    if (req.path.startsWith('/assets/')) return;
    const duration = Math.round(performance.now() - startedAt);
    const ip = anonymizedIp(req).slice(0, 10);
    console.log(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${duration}ms ${ip}`);
  });
  next();
}
