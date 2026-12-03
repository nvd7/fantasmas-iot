import { run } from '../db.js';
import { anonymizedIp } from './tokens.js';

export function recordAudit({ req, user = null, action, target = null, detail = null }) {
  try {
    run(
      `INSERT INTO audit_log (actor_id, actor_email, action, target, detail, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      user?.id ?? null,
      user?.email ?? null,
      String(action).slice(0, 80),
      target === null ? null : String(target).slice(0, 160),
      detail === null ? null : JSON.stringify(detail).slice(0, 4000),
      req ? anonymizedIp(req) : null,
      Date.now(),
    );
  } catch (error) {
    console.error('[audit] falha ao registrar evento:', error.message);
  }
}
