import { get, run, transaction } from './db.js';
import { hashPassword } from './lib/passwords.js';
import { APPROVED_FEEDS } from './lib/feeds.js';
import { DEFAULT_SETTINGS } from './services/settings.js';
import { config } from './config.js';

const PROJECTS = [
  {
    title: 'G11 Notícias',
    description:
      'Agregador de notícias brasileiro com personalização por interesse, ingestão de feeds e curadoria editorial. Interface rápida, leitura limpa e navegação por categorias.',
    repo_url: 'https://github.com/nvd7/g11-noticias',
    tags: 'Next.js, TypeScript, RSS, Notícias',
    accent: 'blue',
    sort_order: 1,
  },
  {
    title: 'Blog AMVOA',
    description:
      'Blog da Associação de Moradores Vizinhos de Olho do Aristocrata: notícias, avisos e conteúdo para a comunidade, com publicação simples e leitura confortável no celular.',
    repo_url: 'https://github.com/DomDuarte/Blog-Amvoa',
    tags: 'Next.js, TypeScript, Blog, Comunidade',
    accent: 'green',
    sort_order: 2,
  },
  {
    title: 'Blog Sabrina Matos',
    description:
      'Blog pessoal com artigos, apresentação profissional e publicação de conteúdo sob medida. Estrutura enxuta, boa performance e foco em legibilidade.',
    repo_url: 'https://github.com/DomDuarte/Blog-Sabrina-Matos',
    tags: 'Next.js, TypeScript, Blog',
    accent: 'purple',
    sort_order: 3,
  },
];

function seedSettings() {
  const timestamp = Date.now();
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    run(
      'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      key,
      value,
      timestamp,
    );
  }
}

function seedSources() {
  const timestamp = Date.now();
  for (const feed of APPROVED_FEEDS) {
    run(
      `INSERT OR IGNORE INTO news_sources
         (slug, name, url, homepage, category, language, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      feed.slug,
      feed.name,
      feed.url,
      feed.homepage,
      feed.category,
      feed.language,
      timestamp,
    );
  }
}

function seedProjects() {
  if (Number(get('SELECT COUNT(*) AS total FROM projects').total) > 0) return;
  const timestamp = Date.now();
  for (const project of PROJECTS) {
    run(
      `INSERT INTO projects
         (title, description, url, repo_url, tags, accent, sort_order, published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      project.title,
      project.description,
      project.url ?? null,
      project.repo_url,
      project.tags,
      project.accent,
      project.sort_order,
      timestamp,
      timestamp,
    );
  }
}

function insertAdmin({ name, email, passwordHash }) {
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
}

export async function seed() {
  const adminEmail = config.admin.email.toLowerCase();
  let admin = null;

  if (adminEmail && config.admin.password) {
    const existing = get('SELECT id FROM users WHERE email = ?', adminEmail);
    if (!existing) {
      admin = {
        name: config.admin.name.slice(0, 80),
        email: adminEmail,
        passwordHash: await hashPassword(config.admin.password),
      };
    }
  }

  transaction(() => {
    seedSettings();
    seedSources();
    seedProjects();
    if (admin) insertAdmin(admin);
  });

  console.log('[seed] pronto:', {
    fontes: Number(get('SELECT COUNT(*) AS total FROM news_sources').total),
    projetos: Number(get('SELECT COUNT(*) AS total FROM projects').total),
    configuracoes: Number(get('SELECT COUNT(*) AS total FROM settings').total),
    admins: Number(get('SELECT COUNT(*) AS total FROM users').total),
    adminCriado: Boolean(admin),
  });
}
