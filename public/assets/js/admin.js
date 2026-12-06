(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const NS = 'http://www.w3.org/2000/svg';
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const csrf = csrfMeta ? csrfMeta.content : '';

  const state = {
    section: 'overview',
    messages: { page: 1, status: '' },
    auditPage: 1,
    projects: [],
    sourcesRefreshing: false,
  };

  const SECTION_META = {
    overview: ['Visão geral', 'Resumo do site e do atendimento.'],
    messages: ['Mensagens', 'Contatos recebidos pelo formulário do site.'],
    news: ['Notícias', 'Fontes aprovadas e coleta automática.'],
    projects: ['Projetos', 'Portfólio exibido na página inicial.'],
    settings: ['Configurações', 'Dados de contato e textos do site.'],
    audit: ['Auditoria', 'Histórico de ações administrativas.'],
    account: ['Minha conta', 'Senha e sessão atual.'],
  };

  const formatters = {
    date: new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    relative: new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' }),
  };

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'dataset') {
          for (const [dataKey, dataValue] of Object.entries(value)) node.dataset[dataKey] = String(dataValue);
        } else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'hidden') {
          node[key] = Boolean(value);
        } else {
          node.setAttribute(key, String(value));
        }
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  function formatDate(value) {
    const date = new Date(Number(value));
    if (Number.isNaN(date.getTime())) return '—';
    return formatters.date.format(date);
  }

  function formatRelative(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 'nunca';
    const diffMs = timestamp - Date.now();
    const minutes = Math.round(diffMs / 60000);
    if (Math.abs(minutes) < 60) return formatters.relative.format(minutes, 'minute');
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return formatters.relative.format(hours, 'hour');
    const days = Math.round(hours / 24);
    return formatters.relative.format(days, 'day');
  }

  function toast(message, type = 'success') {
    const region = $('[data-toasts]');
    if (!region) return;
    const node = el('div', { class: `toast toast--${type}`, role: 'status' }, message);
    region.append(node);
    setTimeout(() => node.classList.add('is-leaving'), 4000);
    setTimeout(() => node.remove(), 4600);
  }

  function showError(error) {
    if (error?.status === 401) {
      window.location.reload();
      return;
    }
    if (error?.fields && typeof error.fields === 'object') {
      const first = Object.values(error.fields)[0];
      if (first) {
        toast(first, 'error');
        return;
      }
    }
    toast(error?.message ?? 'Algo deu errado.', 'error');
  }

  async function api(path, options = {}) {
    const { method = 'GET', body, headers = {} } = options;
    let response;
    try {
      response = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          'x-csrf-token': csrf,
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      const error = new Error('Falha de conexão. Verifique sua internet.');
      error.status = 0;
      throw error;
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const error = new Error(data?.error ?? `Erro ${response.status}`);
      error.status = response.status;
      error.fields = data?.fields;
      throw error;
    }
    return data;
  }

  function table(headers, rows, emptyMessage) {
    const tableNode = el('table', { class: 'data-table' });
    const headRow = el('tr');
    headers.forEach((header) => headRow.append(el('th', { scope: 'col' }, header)));
    tableNode.append(el('thead', null, headRow));
    const bodyNode = el('tbody');

    if (!rows.length) {
      bodyNode.append(
        el('tr', null, el('td', { colspan: headers.length, class: 'table-empty' }, emptyMessage)),
      );
    } else {
      rows.forEach((cells) => {
        const row = el('tr');
        cells.forEach((cell) => {
          const td = el('td');
          if (cell instanceof Node) td.append(cell);
          else td.textContent = cell === null || cell === undefined ? '—' : String(cell);
          row.append(td);
        });
        bodyNode.append(row);
      });
    }

    tableNode.append(bodyNode);
    return tableNode;
  }

  function statusBadge(status) {
    const map = {
      new: ['Nova', 'badge--new'],
      read: ['Lida', 'badge--read'],
      archived: ['Arquivada', 'badge--muted'],
    };
    const [label, tone] = map[status] ?? [status, 'badge--muted'];
    return el('span', { class: `badge ${tone}` }, label);
  }

  function statCard(label, value, hint, iconName) {
    return el(
      'div',
      { class: 'stat-card' },
      el('span', { class: 'stat-card-icon' }, icon(iconName)),
      el('span', { class: 'stat-card-label' }, label),
      el('strong', null, String(value ?? 0)),
      el('small', null, hint ?? ''),
    );
  }

  function renderPagination(container, pagination, onPage) {
    container.replaceChildren();
    if (!pagination || pagination.totalPages <= 1) {
      container.hidden = true;
      return;
    }
    container.hidden = false;

    const prev = el('button', { class: 'pagination-btn', type: 'button' }, '← Anterior');
    prev.disabled = pagination.page <= 1;
    prev.addEventListener('click', () => onPage(pagination.page - 1));

    const next = el('button', { class: 'pagination-btn', type: 'button' }, 'Próxima →');
    next.disabled = pagination.page >= pagination.totalPages;
    next.addEventListener('click', () => onPage(pagination.page + 1));

    container.append(
      prev,
      el('span', { class: 'pagination-info' }, `Página ${pagination.page} de ${pagination.totalPages} · ${pagination.total} registro(s)`),
      next,
    );
  }

  function setUnreadBadge(unread) {
    const badge = $('[data-unread-badge]');
    if (!badge) return;
    const total = Number(unread) || 0;
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.hidden = total === 0;
  }

  async function refreshBadge() {
    try {
      const data = await api('/api/admin/overview');
      setUnreadBadge(data.messages.unread);
    } catch (error) {
      showError(error);
    }
  }

  /* ---------------- visão geral ---------------- */

  let overviewTimer = null;

  function renderRecentMessages(items) {
    const host = $('[data-recent-messages]');
    const rows = items.map((message) => [
      el('span', { class: 'cell-stack' }, el('strong', null, message.name), el('small', null, message.email)),
      message.subject,
      statusBadge(message.status),
      formatDate(message.created_at),
    ]);
    host.replaceChildren(table(['Contato', 'Assunto', 'Status', 'Recebido'], rows, 'Nenhuma mensagem recebida ainda.'));
  }

  function renderSourceHealth(sources) {
    const host = $('[data-source-health]');
    host.replaceChildren();
    if (!sources.length) {
      host.append(el('p', { class: 'panel-hint' }, 'Nenhuma fonte configurada.'));
      return;
    }
    for (const source of sources) {
      const tone = !source.enabled ? 'muted' : source.lastStatus === 'error' ? 'error' : source.lastStatus === 'ok' ? 'ok' : 'muted';
      host.append(
        el(
          'div',
          { class: 'health-row' },
          el('span', { class: 'health-name' }, source.name),
          el('span', { class: `health-dot health-dot--${tone}` }),
          el('span', { class: 'health-time' }, source.enabled ? formatRelative(source.lastFetchedAt) : 'desativada'),
        ),
      );
    }
  }

  function renderRecentAudit(items) {
    const host = $('[data-recent-audit]');
    const rows = items.map((entry) => [
      formatDate(entry.created_at),
      entry.action,
      entry.actor_email ?? 'sistema',
      entry.target ?? '—',
    ]);
    host.replaceChildren(table(['Quando', 'Ação', 'Ator', 'Alvo'], rows, 'Nenhuma atividade registrada.'));
  }

  async function loadOverview() {
    clearTimeout(overviewTimer);
    const data = await api('/api/admin/overview');
    const stats = $('[data-stats]');
    stats.replaceChildren(
      statCard('Mensagens novas', data.messages.unread, `${data.messages.total} no total`, 'mail'),
      statCard('Notícias no mural', data.news.total, `${data.news.enabledSources} fontes ativas`, 'spark'),
      statCard('Projetos no portfólio', data.projects.published, `${data.projects.total} cadastrados`, 'globe'),
      statCard('Última coleta', data.news.lastFetchedAt ? formatRelative(data.news.lastFetchedAt) : '—', data.news.refreshing ? 'coleta em andamento' : 'fontes de tecnologia', 'refresh'),
    );

    renderRecentMessages(data.recentMessages);
    renderSourceHealth(data.sources);
    renderRecentAudit(data.recentAudit);
    setUnreadBadge(data.messages.unread);

    const stamp = $('[data-overview-refresh]');
    if (stamp) stamp.textContent = `Lido às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`;

    if (data.news.refreshing) {
      overviewTimer = setTimeout(() => {
        if (state.section === 'overview') loadOverview().catch(showError);
      }, 4000);
    }
  }

  /* ---------------- mensagens ---------------- */

  const messageDialog = $('[data-message-dialog]');

  function openMessage(message) {
    if (!messageDialog) return;
    $('[data-message-subject]').textContent = message.subject;
    const body = $('[data-message-body]');
    body.replaceChildren(
      el(
        'dl',
        { class: 'detail-list' },
        el('div', null, el('dt', null, 'De'), el('dd', null, `${message.name} · ${message.email}`)),
        el('div', null, el('dt', null, 'Telefone'), el('dd', null, message.phone || 'não informado')),
        el('div', null, el('dt', null, 'Recebida em'), el('dd', null, formatDate(message.created_at))),
        el('div', null, el('dt', null, 'Status'), el('dd', null, statusBadge(message.status))),
      ),
      el('div', { class: 'message-text' }, message.body),
      el(
        'div',
        { class: 'message-actions' },
        el('a', { class: 'btn btn-primary btn-sm', href: `mailto:${message.email}?subject=${encodeURIComponent(`Re: ${message.subject}`)}` }, 'Responder por e-mail'),
        message.phone
          ? el('a', { class: 'btn btn-ghost btn-sm', href: `https://wa.me/${message.phone.replace(/\D/g, '')}`, target: '_blank', rel: 'noopener noreferrer' }, 'Chamar no WhatsApp')
          : null,
      ),
    );
    if (messageDialog.open) messageDialog.close();
    messageDialog.showModal();
  }

  async function updateMessageStatus(id, status) {
    await api(`/api/admin/messages/${id}`, { method: 'PATCH', body: { status } });
    toast('Status atualizado.');
    await loadMessages();
    await refreshBadge();
  }

  async function deleteMessage(id) {
    if (!window.confirm('Excluir esta mensagem definitivamente?')) return;
    await api(`/api/admin/messages/${id}`, { method: 'DELETE' });
    toast('Mensagem excluída.');
    await loadMessages();
    await refreshBadge();
  }

  function messageActions(message, reload) {
    const select = el('select', { class: 'status-select', 'aria-label': 'Status da mensagem' });
    [
      ['new', 'Nova'],
      ['read', 'Lida'],
      ['archived', 'Arquivada'],
    ].forEach(([value, label]) => {
      const option = el('option', { value }, label);
      if (message.status === value) option.selected = true;
      select.append(option);
    });
    select.addEventListener('change', () => {
      select.disabled = true;
      updateMessageStatus(message.id, select.value)
        .catch((error) => {
          showError(error);
          select.value = message.status;
        })
        .finally(() => {
          select.disabled = false;
        });
    });

    const open = el('button', { class: 'text-button', type: 'button' }, 'Abrir');
    open.addEventListener('click', () => openMessage(message));

    const remove = el('button', { class: 'text-button text-button--danger', type: 'button' }, 'Excluir');
    remove.addEventListener('click', () => {
      deleteMessage(message.id).catch(showError);
    });

    return el('div', { class: 'row-actions' }, open, select, remove);
  }

  async function loadMessages() {
    const params = new URLSearchParams({ page: String(state.messages.page) });
    if (state.messages.status) params.set('status', state.messages.status);
    const data = await api(`/api/admin/messages?${params}`);

    const rows = data.items.map((message) => [
      el('span', { class: 'cell-stack' }, el('strong', null, message.name), el('small', null, message.email)),
      message.subject,
      statusBadge(message.status),
      formatDate(message.created_at),
      messageActions(message, loadMessages),
    ]);
    $('[data-messages-table]').replaceChildren(
      table(['Contato', 'Assunto', 'Status', 'Recebida em', 'Ações'], rows, 'Nenhuma mensagem neste filtro.'),
    );
    renderPagination($('[data-messages-pagination]'), data.pagination, (page) => {
      state.messages.page = page;
      loadMessages().catch(showError);
    });
  }

  /* ---------------- notícias ---------------- */

  function renderSources(items) {
    const host = $('[data-sources]');
    host.replaceChildren();
    const status = $('[data-news-status]');
    const last = items.reduce((max, item) => Math.max(max, Number(item.last_fetched_at) || 0), 0);

    if (state.sourcesRefreshing) {
      status.textContent = 'Coleta em andamento... isso pode levar alguns segundos.';
    } else {
      status.textContent = last ? `Última coleta: ${formatDate(last)} (${formatRelative(last)}).` : 'Nenhuma coleta realizada ainda.';
    }

    if (!items.length) {
      host.append(el('p', { class: 'panel-hint' }, 'Nenhuma fonte cadastrada.'));
      return;
    }

    for (const source of items) {
      const toggleInput = el('input', { type: 'checkbox', role: 'switch' });
      toggleInput.checked = Boolean(source.enabled);
      toggleInput.disabled = state.sourcesRefreshing;
      toggleInput.addEventListener('change', async () => {
        toggleInput.disabled = true;
        try {
          await api(`/api/admin/sources/${source.id}`, { method: 'PATCH', body: { enabled: toggleInput.checked } });
          toast(`${source.name} ${toggleInput.checked ? 'ativada' : 'desativada'}.`);
          source.enabled = toggleInput.checked ? 1 : 0;
          $('[data-news-status]').textContent = 'Preferência salva. O mural será atualizado na próxima coleta.';
        } catch (error) {
          toggleInput.checked = !toggleInput.checked;
          showError(error);
        } finally {
          toggleInput.disabled = false;
        }
      });

      const errorText = source.last_status === 'error' && source.last_error
        ? el('small', { class: 'source-error', title: source.last_error }, `Falha na última coleta: ${source.last_error}`)
        : null;

      host.append(
        el(
          'div',
          { class: 'source-row' },
          el(
            'div',
            { class: 'source-info' },
            el('strong', null, source.name),
            el('span', { class: 'source-meta' }, `${source.category} · ${source.item_count} item(ns) · ${source.last_fetched_at ? formatRelative(source.last_fetched_at) : 'nunca coletada'}`),
            errorText,
          ),
          el('div', { class: 'source-control' }, el('span', { class: 'source-url' }, new URL(source.url).hostname), el('label', { class: 'switch' }, toggleInput, el('span', { class: 'switch-track' }))),
        ),
      );
    }
  }

  async function loadSources() {
    const data = await api('/api/admin/sources');
    state.sourcesRefreshing = Boolean(data.refreshing);
    renderSources(data.items);
    return data.refreshing;
  }

  async function pollSources(attempt = 0) {
    try {
      const refreshing = await loadSources();
      if (refreshing && attempt < 40) {
        setTimeout(() => pollSources(attempt + 1), 3000);
      } else if (!refreshing && attempt > 0) {
        toast('Coleta concluída.');
        if (state.section === 'overview') loadOverview().catch(showError);
      }
    } catch (error) {
      showError(error);
    }
  }

  async function triggerNewsRefresh() {
    const button = $('[data-news-refresh]');
    if (button) button.disabled = true;
    try {
      const result = await api('/api/admin/news/refresh', { method: 'POST', body: {} });
      if (result.refreshing) {
        toast(result.started ? 'Coleta iniciada.' : 'Uma coleta já está em andamento.');
        state.sourcesRefreshing = true;
        $('[data-news-status]').textContent = 'Coleta em andamento...';
        setTimeout(() => pollSources(0), 1500);
      }
    } catch (error) {
      showError(error);
    } finally {
      if (button) button.disabled = false;
    }
  }

  /* ---------------- projetos ---------------- */

  const projectDialog = $('[data-project-dialog]');
  const projectForm = $('[data-project-form]');

  function projectFormFields() {
    return {
      id: $('[name="id"]', projectForm),
      title: $('#pr-title'),
      description: $('#pr-description'),
      repo: $('#pr-repo'),
      url: $('#pr-url'),
      tags: $('#pr-tags'),
      accent: $('#pr-accent'),
      order: $('#pr-order'),
      published: $('[name="published"]', projectForm),
    };
  }

  function openProjectDialog(project) {
    if (!projectDialog || !projectForm) return;
    const fields = projectFormFields();
    const editing = Boolean(project);
    $('[data-project-title]').textContent = editing ? 'Editar projeto' : 'Novo projeto';
    fields.id.value = project ? String(project.id) : '';
    fields.title.value = project?.title ?? '';
    fields.description.value = project?.description ?? '';
    fields.repo.value = project?.repo_url ?? '';
    fields.url.value = project?.url ?? '';
    fields.tags.value = project?.tags ?? '';
    fields.accent.value = project?.accent ?? 'blue';
    fields.order.value = String(project?.sort_order ?? 0);
    fields.published.checked = project ? Boolean(project.published) : true;
    const error = $('[data-project-error]');
    if (error) error.hidden = true;
    projectDialog.showModal();
  }

  function projectPayload() {
    const fields = projectFormFields();
    return {
      title: fields.title.value.trim(),
      description: fields.description.value.trim(),
      url: fields.url.value.trim(),
      repo_url: fields.repo.value.trim(),
      tags: fields.tags.value.trim(),
      accent: fields.accent.value,
      sort_order: Number(fields.order.value || 0),
      published: fields.published.checked,
    };
  }

  async function loadProjects() {
    const data = await api('/api/admin/projects');
    state.projects = data.items;
    const rows = data.items.map((project) => [
      String(project.sort_order).padStart(2, '0'),
      el('span', { class: 'cell-stack' }, el('strong', null, project.title), el('small', null, project.tags || 'sem tags')),
      project.repo_url
        ? el('a', { href: project.repo_url, target: '_blank', rel: 'noopener noreferrer', class: 'table-link' }, 'GitHub')
        : '—',
      el('span', { class: `badge ${project.published ? 'badge--ok' : 'badge--muted'}` }, project.published ? 'Publicado' : 'Rascunho'),
      (() => {
        const edit = el('button', { class: 'text-button', type: 'button' }, 'Editar');
        edit.addEventListener('click', () => openProjectDialog(project));
        const remove = el('button', { class: 'text-button text-button--danger', type: 'button' }, 'Excluir');
        remove.addEventListener('click', async () => {
          if (!window.confirm(`Excluir o projeto “${project.title}”?`)) return;
          try {
            await api(`/api/admin/projects/${project.id}`, { method: 'DELETE' });
            toast('Projeto excluído.');
            await loadProjects();
          } catch (error) {
            showError(error);
          }
        });
        return el('div', { class: 'row-actions' }, edit, remove);
      })(),
    ]);
    $('[data-projects-table]').replaceChildren(
      table(['Ordem', 'Projeto', 'Repositório', 'Status', 'Ações'], rows, 'Nenhum projeto cadastrado.'),
    );
  }

  if (projectForm) {
    projectForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorBox = $('[data-project-error]');
      const payload = projectPayload();
      const id = $('[name="id"]', projectForm).value;
      const button = $('[type="submit"]', projectForm);
      if (button) button.disabled = true;
      try {
        if (id) {
          await api(`/api/admin/projects/${id}`, { method: 'PATCH', body: payload });
          toast('Projeto atualizado.');
        } else {
          await api('/api/admin/projects', { method: 'POST', body: payload });
          toast('Projeto criado.');
        }
        projectDialog.close();
        await loadProjects();
      } catch (error) {
        if (errorBox) {
          const detail = error.fields ? Object.values(error.fields).join(' ') : error.message;
          errorBox.textContent = detail;
          errorBox.hidden = false;
        } else {
          showError(error);
        }
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  $$('[data-project-close]').forEach((button) => {
    button.addEventListener('click', () => projectDialog?.close());
  });

  $('[data-project-new]')?.addEventListener('click', () => openProjectDialog(null));

  /* ---------------- configurações ---------------- */

  const settingsForm = $('[data-settings-form]');
  if (settingsForm) {
    settingsForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(settingsForm);
      const payload = {};
      for (const [key, value] of data.entries()) payload[key] = String(value);
      const button = $('[type="submit"]', settingsForm);
      if (button) button.disabled = true;
      try {
        await api('/api/admin/settings', { method: 'PUT', body: payload });
        toast('Configurações salvas.');
      } catch (error) {
        showError(error);
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  /* ---------------- auditoria ---------------- */

  async function loadAudit() {
    const data = await api(`/api/admin/audit?page=${state.auditPage}`);
    const rows = data.items.map((entry) => [
      formatDate(entry.created_at),
      entry.action,
      entry.actor_email ?? 'sistema',
      entry.target ?? '—',
      entry.detail ? el('code', { class: 'detail-code' }, entry.detail) : '—',
    ]);
    $('[data-audit-table]').replaceChildren(
      table(['Quando', 'Ação', 'Ator', 'Alvo', 'Detalhe'], rows, 'Nenhum evento registrado.'),
    );
    renderPagination($('[data-audit-pagination]'), data.pagination, (page) => {
      state.auditPage = page;
      loadAudit().catch(showError);
    });
  }

  /* ---------------- conta ---------------- */

  const passwordForm = $('[data-password-form]');
  if (passwordForm) {
    passwordForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(passwordForm);
      const button = $('[type="submit"]', passwordForm);
      if (button) button.disabled = true;
      try {
        const result = await api('/api/admin/account/password', {
          method: 'POST',
          body: {
            current_password: String(data.get('current_password') ?? ''),
            new_password: String(data.get('new_password') ?? ''),
            confirm_password: String(data.get('confirm_password') ?? ''),
          },
        });
        passwordForm.reset();
        toast(result.message ?? 'Senha alterada.');
      } catch (error) {
        showError(error);
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  /* ---------------- navegação ---------------- */

  const loaders = {
    overview: loadOverview,
    messages: loadMessages,
    news: loadSources,
    projects: loadProjects,
    settings: async () => {},
    audit: loadAudit,
    account: async () => {},
  };

  function closeSidebar() {
    document.body.classList.remove('sidebar-open');
    const toggle = $('[data-menu-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  function show(section, { updateHash = true } = {}) {
    if (!SECTION_META[section]) section = 'overview';
    state.section = section;

    $$('.admin-nav-item').forEach((item) => {
      const active = item.dataset.section === section;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-current', active ? 'page' : 'false');
    });
    $$('.admin-panel').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.panel === section));

    const [title, subtitle] = SECTION_META[section];
    $('[data-page-title]').textContent = title;
    $('[data-page-subtitle]').textContent = subtitle;

    if (updateHash && window.location.hash !== `#${section}`) {
      history.replaceState(null, '', `#${section}`);
    }
    closeSidebar();
    loaders[section]?.().catch(showError);
  }

  $$('.admin-nav-item').forEach((item) => {
    item.addEventListener('click', () => show(item.dataset.section));
  });

  $$('[data-goto]').forEach((button) => {
    button.addEventListener('click', () => show(button.dataset.goto));
  });

  $('[data-overview-reload]')?.addEventListener('click', () => loadOverview().catch(showError));
  $('[data-messages-reload]')?.addEventListener('click', () => loadMessages().catch(showError));
  $('[data-audit-reload]')?.addEventListener('click', () => loadAudit().catch(showError));
  $('[data-news-refresh]')?.addEventListener('click', () => triggerNewsRefresh());

  $('[data-message-filter]')?.addEventListener('change', (event) => {
    state.messages.status = event.target.value;
    state.messages.page = 1;
    loadMessages().catch(showError);
  });

  $$('[data-message-close]').forEach((button) => {
    button.addEventListener('click', () => messageDialog?.close());
  });

  messageDialog?.addEventListener('click', (event) => {
    if (event.target === messageDialog) messageDialog.close();
  });
  projectDialog?.addEventListener('click', (event) => {
    if (event.target === projectDialog) projectDialog.close();
  });

  $('[data-menu-toggle]')?.addEventListener('click', () => {
    const open = document.body.classList.toggle('sidebar-open');
    $('[data-menu-toggle]').setAttribute('aria-expanded', String(open));
  });

  $$('[data-logout]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!window.confirm('Sair do painel administrativo?')) return;
      button.disabled = true;
      try {
        await api('/api/admin/logout', { method: 'POST', body: {} });
      } catch {
        /* sessão pode já ter expirado */
      } finally {
        window.location.href = '/admin';
      }
    });
  });

  window.addEventListener('hashchange', () => {
    const section = window.location.hash.replace('#', '');
    if (section && section !== state.section) show(section, { updateHash: false });
  });

  const initial = window.location.hash.replace('#', '');
  show(SECTION_META[initial] ? initial : 'overview', { updateHash: false });
  refreshBadge();
})();
