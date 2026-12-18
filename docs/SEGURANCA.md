# Fantasmas IoT — Política de segurança e decisões de pentest

## Controles implementados

- **Transporte:** HSTS (produção), TLS via proxy reverso recomendado, CSP sem `unsafe-inline`/`unsafe-eval`, frameguard DENY, nosniff, referrer no-referrer.
- **Autenticação:** sessão com cookie `HttpOnly; SameSite=Strict; Secure` (produção), rotação a cada login, idle timeout de 2h, TTL absoluto de 12h, limites de tentativas (5 falhas → 15min) e rate limit de login (10/15min).
- **CSRF:** token público com assinatura (cookie + header); token de sessão para painel; exigência de `Origin` e `Content-Type: application/json`.
- **Validação:** validadores centralizados (texto, e-mail, URL https, telefone, boolean, inteiro, tags, `oneOf`); IDs numéricos validados; sem concatenação de query.
- **Armazenamento:** SQLite nativo com prepared statements e foreign keys; senhas com scrypt; IP armazenado como HMAC-SHA-256 com segredo do servidor (não enumerável sem o segredo).
- **Rede:** catálogo fechado de feeds aprovados (8 fontes), redirect revalidado, limite de tamanho de feed (2MB), timeout de 12s, dedupe por GUID.
- **Configuração:** `NODE_ENV` validado por allowlist (`production`, `development`, `test`); valor inválido aborta o boot em vez de cair silenciosamente em modo desenvolvimento.

## Decisões de pentest

- **SSRF:** bloqueio por allowlist de domínios (`src/lib/feeds.js`) — insira uma fonte nova apenas editando o catálogo.
- **XSS:** EJS com escaping, CSP sem inline, JSON-LD não injetado, JS admin sem `innerHTML` com dados vindos do servidor.
- **Injection:** prepared statements + validadores antes de qualquer uso.
- **Rate limit:** global / contato (5/h) / login / refresh / csrf.
- **Métodos:** overrides via `X-HTTP-Method-Override` não suportados (roteamento nativo do Express).

## Escopo dos três pentests

1. Superfície e injeção — 25 checks.
2. Sessão e credenciais — sessão, logout, senha.
3. Cache e arquivos públicos — cache, robots, sitemap, security.txt.

Resultado agregado: sem achados críticos; correções aplicadas no ciclo (handler de erro de JSON, fluxo de logout).
