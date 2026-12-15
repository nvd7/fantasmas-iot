import { rateLimit } from 'express-rate-limit';

function jsonLimit(message) {
  return (_req, res) => {
    res.status(429).json({ error: message, code: 'rate_limited' });
  };
}

function base(windowMs, limit, message, extra = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: jsonLimit(message),
    ...extra,
  });
}

export const apiLimiter = base(15 * 60 * 1000, 600, 'Muitas requisições. Tente novamente em alguns minutos.');

export const contactLimiter = base(
  60 * 60 * 1000,
  5,
  'Você já enviou várias mensagens. Aguarde um pouco ou chame no WhatsApp.',
);

export const loginLimiter = base(
  15 * 60 * 1000,
  10,
  'Muitas tentativas de acesso. Aguarde 15 minutos antes de tentar novamente.',
  { skipSuccessfulRequests: true },
);

export const refreshLimiter = base(
  60 * 60 * 1000,
  20,
  'Limite de atualizações atingido. Tente novamente mais tarde.',
);

export const passwordChangeLimiter = base(
  15 * 60 * 1000,
  5,
  'Muitas tentativas de troca de senha. Aguarde 15 minutos.',
);

export const csrfLimiter = base(15 * 60 * 1000, 120, 'Muitas solicitações de formulário. Recarregue a página.');
