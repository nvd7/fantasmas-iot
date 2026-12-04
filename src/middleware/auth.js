import { HttpError } from '../lib/errors.js';
import { loadSession } from '../lib/sessions.js';
import { safeEqualStrings } from '../lib/tokens.js';

export function attachSession(req, _res, next) {
  req.auth = loadSession(req);
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.auth) {
    return next(new HttpError(401, 'Acesso restrito. Faça login para continuar.', 'unauthenticated'));
  }
  return next();
}

export function requireAdminCsrf(req, _res, next) {
  if (!req.auth) {
    return next(new HttpError(401, 'Acesso restrito. Faça login para continuar.', 'unauthenticated'));
  }
  const token = req.get('x-csrf-token');
  if (!token || !safeEqualStrings(token, req.auth.session.csrfToken)) {
    return next(new HttpError(403, 'Token de segurança inválido. Recarregue o painel.', 'csrf_failed'));
  }
  return next();
}
