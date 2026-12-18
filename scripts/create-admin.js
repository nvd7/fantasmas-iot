import readline from 'node:readline';
import { get, run, closeDatabase } from '../src/db.js';
import { hashPassword, passwordProblems } from '../src/lib/passwords.js';
import { config } from '../src/config.js';

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(answer.trim());
  }));
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('sem terminal interativo; defina ADMIN_PASSWORD no ambiente'));
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';

    const cleanup = () => {
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stdout.write('\n');
    };

    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          cleanup();
          process.exit(130);
        }
        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += char;
      }
    };

    stdin.on('data', onData);
  });
}

async function main() {
  const email = (process.argv[2] ?? process.env.ADMIN_EMAIL ?? '').toLowerCase().trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('uso: npm run admin:create -- email@dominio.com');
  }

  // Senha nunca por argv: argumentos ficam visíveis na lista de processos.
  let password = process.env.ADMIN_PASSWORD ?? '';
  if (!password) {
    password = await askHidden('Senha do administrador (não aparece): ');
  }
  const problems = passwordProblems(password);
  if (problems.length > 0) throw new Error(problems.join(' '));

  const existing = get('SELECT id FROM users WHERE email = ?', email);
  if (existing) {
    const answer = (await ask(`O usuário ${email} já existe. Redefinir a senha? [s/N] `)).toLowerCase();
    if (answer !== 's' && answer !== 'sim') {
      console.log('Nada alterado.');
      return;
    }
    const passwordHash = await hashPassword(password);
    run('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', passwordHash, Date.now(), existing.id);
    run('DELETE FROM sessions WHERE user_id = ?', existing.id);
    console.log(`Senha de ${email} redefinida e sessões encerradas.`);
    return;
  }

  const name = (process.env.ADMIN_NAME ?? 'Administrador').slice(0, 80);
  const passwordHash = await hashPassword(password);
  const timestamp = Date.now();
  run(
    `INSERT INTO users (name, email, password_hash, role, created_at, updated_at)
     VALUES (?, ?, ?, 'admin', ?, ?)`,
    name,
    email,
    passwordHash,
    timestamp,
    timestamp,
  );
  console.log(`Administrador ${email} criado.`);
  console.log(`Acesse ${config.publicOrigin}/admin`);
}

try {
  await main();
} catch (error) {
  console.error('[admin:create]', error.message);
  process.exitCode = 1;
} finally {
  closeDatabase();
}
