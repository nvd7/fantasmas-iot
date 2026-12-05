import { createApp } from './app.js';
import { config } from './config.js';
import { closeDatabase } from './db.js';
import { cleanupSessions } from './lib/sessions.js';
import { pruneAuditLog } from './lib/audit.js';
import { ensureFreshNews } from './services/news.js';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`[fantasmas-iot] ouvindo em ${config.publicOrigin} (${config.nodeEnv})`);
  console.log(`[fantasmas-iot] painel em ${config.publicOrigin}/admin`);
});

const sessionTimer = setInterval(() => {
  cleanupSessions();
  pruneAuditLog();
}, 30 * 60 * 1000);
sessionTimer.unref();

let newsTimer = null;
if (config.newsAutoFetch) {
  const warmup = setTimeout(() => ensureFreshNews(), 4000);
  warmup.unref();
  newsTimer = setInterval(() => ensureFreshNews(), 30 * 60 * 1000);
  newsTimer.unref();
}

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[fantasmas-iot] encerrando (${signal})...`);

  clearInterval(sessionTimer);
  if (newsTimer) clearInterval(newsTimer);

  try {
    pruneAuditLog();
  } catch (error) {
    console.error('[fantasmas-iot] falha ao limpar auditoria:', error.message);
  }

  const forceExit = setTimeout(() => {
    console.error('[fantasmas-iot] encerramento forçado após 10s');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close((error) => {
    if (error) {
      console.error('[fantasmas-iot] falha ao fechar servidor:', error.message);
      process.exitCode = 1;
    }
    try {
      closeDatabase();
    } catch (dbError) {
      console.error('[fantasmas-iot] falha ao fechar banco:', dbError.message);
    }
    clearTimeout(forceExit);
    console.log('[fantasmas-iot] encerrado.');
    process.exit(process.exitCode ?? 0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[fantasmas-iot] promessa rejeitada sem tratamento:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[fantasmas-iot] exceção não capturada:', error);
  shutdown('uncaughtException');
});
