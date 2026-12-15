import { config } from '../config.js';
import { HttpError } from './errors.js';
import { hmac, randomToken, safeEqualStrings } from './tokens.js';
import { parseCookies, setCookie } from './cookies.js';

const CSRF_TTL_SECONDS = 2 * 60 * 60;

function sign(raw) {
  return hmac(`csrf:${raw}`, config.sessionSecret);
}

export function issueCsrfToken(res) {
  const raw = randomToken(24);
  const token = `${raw}.${sign(raw)}`;
  // HttpOnly: o cliente recebe o token no body/meta, nǜo precisa ler o cookie.
  // O cookie s�� viaja automaticamente para a compara��ǜo double-submit no servidor.
  setCookie(res, config.session.csrfCookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Strict',
    maxAge: CSRF_TTL_SECONDS,
    path: '/',
  });
  return token;
}

export function isValidCsrfToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return false;
  const separator = token.indexOf('.');
  if (separator < 1) return false;
  const raw = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(raw) || !/^[A-Za-z0-9_-]+$/.test(signature)) return false;
  return safeEqualStrings(signature, sign(raw));
}

/**
 * Formulários públicos usam double-submit: o token assinado vive no cookie
 * e precisa voltar no cabeçalho X-CSRF-Token. O SameSite=Strict do cookie
 * e a checagem de Origin tornam o ataque cross-site inviável.
 */
export function requireCsrf(req, _res, next) {
  const header = req.get('x-csrf-token');
  const cookie = parseCookies(req)[config.session.csrfCookieName];

  if (!isValidCsrfToken(header) || !safeEqualStrings(header, cookie ?? '')) {
    return next(new HttpError(403, 'Sessão do formulário expirada. Recarregue a página.', 'csrf_failed'));
  }
  return next();
}
