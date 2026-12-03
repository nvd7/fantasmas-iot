const SAFE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

export function parseCookies(req) {
  const header = req.headers?.cookie;
  if (!header || typeof header !== 'string') return Object.create(null);
  const cookies = Object.create(null);
  for (const pair of header.split(';')) {
    const index = pair.indexOf('=');
    if (index < 1) continue;
    const name = pair.slice(0, index).trim();
    if (!SAFE_NAME.test(name) || name in cookies) continue;
    let value = pair.slice(index + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function serializeCookie(name, value, options = {}) {
  if (!SAFE_NAME.test(name)) throw new Error('nome de cookie inválido');
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? '/'}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  if (options.expires instanceof Date) parts.push(`Expires=${options.expires.toUTCString()}`);
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  return parts.join('; ');
}

export function appendCookie(res, cookie) {
  const current = res.getHeader('Set-Cookie');
  if (!current) {
    res.setHeader('Set-Cookie', cookie);
  } else if (Array.isArray(current)) {
    res.setHeader('Set-Cookie', [...current, cookie]);
  } else {
    res.setHeader('Set-Cookie', [current, cookie]);
  }
}

export function setCookie(res, name, value, options) {
  appendCookie(res, serializeCookie(name, value, options));
}

export function clearCookie(res, name, options = {}) {
  appendCookie(
    res,
    serializeCookie(name, '', {
      path: options.path ?? '/',
      maxAge: 0,
      expires: new Date(0),
      httpOnly: options.httpOnly,
      secure: options.secure,
      sameSite: options.sameSite,
    }),
  );
}
