import { config } from '../config.js';
import { get, run } from '../db.js';
import { anonymizedIp, randomToken, sha256 } from './tokens.js';
import { clearCookie, parseCookies, setCookie } from './cookies.js';

const MAX_SESSIONS_PER_USER = 10;

export function createSession(userId, req, res) {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const createdAt = Date.now();
  const expiresAt = createdAt + config.session.absoluteTtlMs;

  run(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen_at, expires_at, ip_hash, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256(token),
    userId,
    csrfToken,
    createdAt,
    createdAt,
    expiresAt,
    anonymizedIp(req),
    String(req.get('user-agent') ?? '').slice(0, 300),
  );

  run(
    `DELETE FROM sessions
     WHERE user_id = ?
       AND token_hash NOT IN (
         SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC LIMIT ?
       )`,
    userId,
    userId,
    MAX_SESSIONS_PER_USER,
  );

  setCookie(res, config.session.cookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Strict',
    maxAge: Math.floor(config.session.absoluteTtlMs / 1000),
    path: '/',
  });

  return { token, csrfToken, expiresAt };
}

export function loadSession(req) {
  const raw = parseCookies(req)[config.session.cookieName];
  if (!raw || raw.length < 20 || raw.length > 200) return null;

  const row = get(
    `SELECT s.token_hash, s.csrf_token, s.expires_at, s.last_seen_at,
            u.id AS user_id, u.name, u.email, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
    sha256(raw),
  );
  if (!row) return null;

  const nowMs = Date.now();
  if (row.expires_at <= nowMs || nowMs - row.last_seen_at > config.session.idleTtlMs) {
    run('DELETE FROM sessions WHERE token_hash = ?', row.token_hash);
    return null;
  }

  if (nowMs - row.last_seen_at > config.session.touchIntervalMs) {
    run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', nowMs, row.token_hash);
  }

  return {
    session: {
      tokenHash: row.token_hash,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at,
    },
    user: {
      id: row.user_id,
      name: row.name,
      email: row.email,
      role: row.role,
    },
  };
}

export function destroySession(req, res) {
  const raw = parseCookies(req)[config.session.cookieName];
  if (raw) run('DELETE FROM sessions WHERE token_hash = ?', sha256(raw));
  clearCookie(res, config.session.cookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Strict',
  });
}

export function destroyUserSessions(userId, keepTokenHash = null) {
  if (keepTokenHash) {
    run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, keepTokenHash);
  } else {
    run('DELETE FROM sessions WHERE user_id = ?', userId);
  }
}

export function cleanupSessions() {
  run('DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ?', Date.now(), Date.now() - config.session.idleTtlMs);
}
