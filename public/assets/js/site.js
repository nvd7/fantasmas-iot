(() => {
  'use strict';

  const header = document.querySelector('[data-header]');
  const toggle = document.querySelector('[data-nav-toggle]');
  const nav = document.getElementById('menu-principal');

  function setMenu(open) {
    if (!nav || !toggle) return;
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    document.body.classList.toggle('nav-open', open);
  }

  if (toggle && nav) {
    toggle.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
    nav.addEventListener('click', (event) => {
      if (event.target.closest('a')) setMenu(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && nav.classList.contains('is-open')) {
        setMenu(false);
        toggle.focus();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 900) setMenu(false);
    });
  }

  if (header) {
    const updateHeader = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
    updateHeader();
    window.addEventListener('scroll', updateHeader, { passive: true });
  }

  // Feed externo pode bloquear hotlink: troca por placeholder sem injetar HTML.
  const NS = 'http://www.w3.org/2000/svg';
  document.querySelectorAll('.news-thumb img').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        const fallback = document.createElement('span');
        fallback.className = 'news-thumb-fallback';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('class', 'icon');
        svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS(NS, 'use');
        use.setAttribute('href', '#i-spark');
        svg.append(use);
        fallback.append(svg);
        img.replaceWith(fallback);
      },
      { once: true },
    );
  });

  const form = document.getElementById('form-contato');
  if (!form) return;

  const feedback = form.querySelector('[data-form-feedback]');
  const submitButton = form.querySelector('[data-submit]');
  const tokenMeta = document.querySelector('meta[name="csrf-token"]');
  const token = tokenMeta ? tokenMeta.content : '';
  const startedAt = performance.now();

  function showFeedback(message, type) {
    if (!feedback) return;
    feedback.textContent = message;
    feedback.classList.remove('is-success', 'is-error');
    if (type) feedback.classList.add(`is-${type}`);
  }

  function setFieldErrors(fields) {
    form.querySelectorAll('[aria-invalid="true"]').forEach((input) => input.removeAttribute('aria-invalid'));
    if (!fields || typeof fields !== 'object') return;
    const map = {
      name: 'nome',
      email: 'email',
      phone: 'telefone',
      subject: 'assunto',
      message: 'mensagem',
      consent: 'consent',
    };
    for (const field of Object.keys(fields)) {
      const input = form.querySelector(`[name="${map[field] ?? field}"]`);
      if (input) input.setAttribute('aria-invalid', 'true');
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFieldErrors(null);
    showFeedback('', null);

    if (!form.checkValidity()) {
      form.reportValidity();
      showFeedback('Confira os campos obrigatórios antes de enviar.', 'error');
      return;
    }

    const data = new FormData(form);
    const consent = form.querySelector('[name="consent"]');

    const payload = {
      name: String(data.get('name') ?? ''),
      email: String(data.get('email') ?? ''),
      phone: String(data.get('phone') ?? ''),
      subject: String(data.get('subject') ?? ''),
      message: String(data.get('message') ?? ''),
      consent: Boolean(consent && consent.checked),
      website: String(data.get('website') ?? ''),
      elapsed: Math.round(performance.now() - startedAt),
    };

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.dataset.label = submitButton.textContent;
      submitButton.textContent = 'Enviando...';
    }

    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': token,
        },
        body: JSON.stringify(payload),
      });

      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        if (response.status === 403) {
          showFeedback('Sessão expirada. Recarregue a página e tente novamente.', 'error');
        } else if (response.status === 429) {
          showFeedback(body?.error ?? 'Muitas mensagens em pouco tempo. Tente mais tarde.', 'error');
        } else {
          showFeedback(body?.error ?? 'Não foi possível enviar. Tente novamente.', 'error');
          setFieldErrors(body?.fields);
        }
        return;
      }

      form.reset();
      showFeedback(body?.message ?? 'Mensagem enviada. Vamos responder em breve.', 'success');
    } catch {
      showFeedback('Falha de conexão. Verifique sua internet e tente novamente.', 'error');
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = submitButton.dataset.label ?? 'Enviar mensagem';
      }
    }
  });
})();
