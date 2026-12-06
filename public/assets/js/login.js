(() => {
  'use strict';

  const form = document.querySelector('[data-login-form]');
  if (!form) return;

  const errorBox = document.querySelector('[data-login-error]');
  const submit = document.querySelector('[data-login-submit]');
  const tokenMeta = document.querySelector('meta[name="csrf-token"]');
  const token = tokenMeta ? tokenMeta.content : '';

  function showError(message) {
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (errorBox) errorBox.hidden = true;

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const data = new FormData(form);
    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Entrando...';
    }

    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': token,
        },
        body: JSON.stringify({
          email: String(data.get('email') ?? ''),
          password: String(data.get('password') ?? ''),
        }),
      });

      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        showError(body?.error ?? 'Não foi possível entrar. Tente novamente.');
        return;
      }

      window.location.reload();
    } catch {
      showError('Falha de conexão. Tente novamente.');
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = 'Entrar';
      }
    }
  });
})();
