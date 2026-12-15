const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = new URL(process.env.UI_TEST_BASE_URL || 'http://localhost:5179');
const output = path.resolve(process.env.UI_TEST_OUTPUT || path.join(__dirname, '../../test-results/comment-actions'));
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
assert.ok(loopback.has(base.hostname) && ['http:', 'https:'].includes(base.protocol), 'Only loopback test servers are allowed');
assert.ok(!base.username && !base.password && base.pathname === '/' && !base.search && !base.hash);
const csrf = 'qa-comment-actions-csrf';
const removed = 'Coment\u00e1rio removido';
const labels = {
  edit: 'Editar coment\u00e1rio', delete: 'Excluir coment\u00e1rio',
  input: 'Conte\u00fado do coment\u00e1rio', save: 'Salvar altera\u00e7\u00f5es',
  updated: 'Coment\u00e1rio atualizado.', deleted: 'Coment\u00e1rio removido.',
};
const people = {
  owner: { id: 1, role: 'user', name: 'Solicitante QA' },
  technician: { id: 2, role: 'technician', name: 'Tecnico QA' },
  admin: { id: 3, role: 'admin', name: 'Administrador QA' },
  former: { id: 4, role: 'technician', name: 'Ex Tecnico QA' },
  other: { id: 5, role: 'user', name: 'Outro Autor QA' },
};
const hostile = '<img src=x onerror="window.commentAttackExecuted=true">';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function eventually(check) {
  const end = Date.now() + 10000;
  for (;;) {
    try { return await check(); } catch (error) {
      if (Date.now() >= end) throw error;
      await pause(40);
    }
  }
}

async function fixture(browser, { viewer = 'owner', status = 'in_progress', archived = false, width = 390, theme = 'dark', long = false, standalone = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width >= 768 ? 1000 : 844 }, locale: 'pt-BR', serviceWorkers: 'block' });
  await context.addInitScript(({ theme, standalone }) => {
    localStorage.setItem('helpwebhealth_theme', theme);
    if (standalone) Object.defineProperty(navigator, 'standalone', { value: true });
  }, { theme, standalone });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const user = { ...people[viewer], email: `${viewer}@example.invalid`, email_verified: true };
  const ticket = {
    id: 42, title: 'Equipamento QA', description: 'Sem conexao na sala de teste.',
    user_id: 1, owner_name: people.owner.name, technician_id: 2, technician_name: people.technician.name,
    status, priority: 'medium', operational_impact: 'medium', category: 'Rede', sector: 'Sala QA',
    equipment: 'Computador', sla_hours: 24, can_cancel: false,
    created_at: '2026-10-03T12:00:00Z', due_at: '2060-10-04T12:00:00Z',
    deleted_at: archived ? '2026-10-03T15:00:00Z' : null,
  };
  const comments = Object.values(people).map((author, index) => ({
    id: 101 + index, type: 'comment', author, content: author.id === 5 ? hostile : `Mensagem inicial de ${author.name}.`,
    version: 1, created_at: `2026-10-03T12:0${index + 1}:00Z`, edited_at: null, deleted_at: null, is_deleted: false,
  }));
  if (long) for (let index = 0; index < 30; index++) comments.push({
    id: 200 + index, type: 'comment', author: index === 29 ? people.owner : { id: 1000 + index, role: 'user', name: `Autor QA ${index}` },
    content: `Registro longo ${index}: ` + 'Atualizacao operacional de teste. '.repeat(4),
    version: 1, created_at: `2026-10-03T13:${String(index).padStart(2, '0')}:00Z`, edited_at: null, deleted_at: null, is_deleted: false,
  });
  const requests = [], errors = [], failures = [];
  page.on('pageerror', error => errors.push(error.message));
  const readonly = archived || ['closed', 'cancelled'].includes(status);
  const eligible = viewer !== 'former';
  function serialize(item) {
    const available = !readonly && eligible && !item.is_deleted;
    return { ...item, can_edit: available && item.author.id === user.id,
      can_delete: available && (item.author.id === user.id || user.role === 'admin') };
  }
  function history() {
    return [{ id: 101, type: 'event', event_type: 'CREATED', created_at: ticket.created_at, author: people.owner }, ...comments.map(serialize)];
  }
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (!loopback.has(url.hostname)) return route.abort('blockedbyclient');
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const suffix = url.pathname.slice('/api/v1'.length);
    const json = (statusCode, body) => route.fulfill({ status: statusCode, contentType: 'application/json', body: JSON.stringify(body) });
    try {
      if (suffix === '/auth/me') return json(200, user);
      if (suffix === '/auth/csrf') return json(200, { csrf_token: csrf });
      if (suffix === '/notifications/') return json(200, { items: [], unread_count: 0 });
      if (suffix === '/maintenance-notices/') return json(200, []);
      if (suffix === '/ticket-catalog/') return json(200, [{ id: 1, kind: 'sector', name: 'Sala QA', active: true }, { id: 2, kind: 'category', name: 'Rede', active: true }]);
      if (suffix === '/tickets/42' || suffix === '/tickets/42/deleted') return json(200, ticket);
      if (suffix === '/tickets/42/timeline' || suffix === '/tickets/42/deleted/timeline') return json(200, history());
      const match = suffix.match(/^\/tickets\/42\/comments\/(\d+)$/);
      assert.ok(match, `Unexpected mock request: ${request.method()} ${suffix}`);
      const method = request.method(), item = comments.find(entry => entry.id === Number(match[1]));
      assert.ok(item, 'Comment exists');
      assert.ok(['PATCH', 'DELETE'].includes(method), 'Only PATCH/DELETE may mutate comments');
      const body = method === 'PATCH' ? request.postDataJSON() : null;
      const record = { method, path: suffix, query: Object.fromEntries(url.searchParams), body,
        csrf: request.headers()['x-csrf-token'], version: method === 'PATCH' ? body.version : Number(url.searchParams.get('version')), status: null };
      requests.push(record);
      assert.equal(record.csrf, csrf, 'Mutation sends the mock session CSRF token');
      assert.ok(Number.isInteger(record.version) && record.version > 0, 'Version is a positive integer');
      if (method === 'PATCH') {
        assert.deepEqual(Object.keys(body).sort(), ['content', 'version']);
        assert.equal(typeof body.version, 'number');
        assert.equal(typeof body.content, 'string');
        assert.ok(body.content.trim() && body.content.length <= 250);
        assert.equal(body.content, body.content.trim(), 'Client normalizes surrounding whitespace');
        assert.ok(!body.content.includes('\r'), 'Client normalizes line endings');
      } else {
        assert.deepEqual([...url.searchParams.keys()], ['version']);
        assert.equal(request.postData(), null, 'DELETE has no request body');
      }
      await pause(240);
      const caps = serialize(item);
      if (!(method === 'PATCH' ? caps.can_edit : caps.can_delete)) {
        record.status = 403; return json(403, { detail: 'Acao nao permitida.' });
      }
      const failureIndex = failures.findIndex(failure => failure.method === method);
      if (failureIndex >= 0) {
        const failure = failures.splice(failureIndex, 1)[0];
        if (failure.status === 409) {
          item.content = 'Conteudo remoto mais recente.';
          item.version += 1; item.edited_at = '2026-10-03T14:00:00Z';
        }
        record.status = failure.status;
        return json(failure.status, { detail: failure.message });
      }
      if (record.version !== item.version) { record.status = 409; return json(409, { detail: 'Versao desatualizada.' }); }
      item.version += 1;
      if (method === 'DELETE') {
        item.content = null; item.deleted_at = '2026-10-03T14:01:00Z'; item.is_deleted = true;
        record.status = 204; return route.fulfill({ status: 204 });
      }
      item.content = body.content; item.edited_at = '2026-10-03T14:00:00Z'; record.status = 200;
      return json(200, serialize(item));
    } catch (error) {
      errors.push(error.stack || error.message);
      return json(500, { detail: 'Falha no mock de comentarios.' });
    }
  });
  return { context, page, requests, errors, comments, user, history, viewer,
    failNext: (method, statusCode, message) => failures.push({ method, status: statusCode, message }),
    async open() {
      await page.goto(new URL(`/tickets/42${archived ? '?deleted=1' : ''}`, base).href);
      await page.getByRole('region', { name: 'Hist\u00f3rico e coment\u00e1rios do chamado', exact: true }).waitFor();
      await page.locator('.timeline-body').getByText(comments[0].content || removed, { exact: true }).waitFor();
    },
  };
}

function cardFor(state, author = 'owner') {
  return state.page.locator('.timeline-card').filter({ has: state.page.getByText(`${people[author].name} comentou`, { exact: true }) });
}
function triggerFor(card) { return card.getByRole('button', { name: /^A\u00e7\u00f5es do coment\u00e1rio de / }); }
function dialogFor(state, mode) { return state.page.getByRole('dialog', { name: labels[mode], exact: true }); }
async function openAction(state, mode, card = cardFor(state)) {
  await triggerFor(card).click();
  await state.page.getByRole('menuitem', { name: mode === 'edit' ? 'Editar' : 'Excluir', exact: true }).click();
  const dialog = dialogFor(state, mode);
  await dialog.waitFor();
  return dialog;
}
async function doubleSubmit(button) {
  await button.evaluate(element => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}
async function success(state, mode) {
  await state.page.getByText(mode === 'edit' ? labels.updated : labels.deleted, { exact: true }).waitFor();
  await dialogFor(state, mode).waitFor({ state: 'hidden' });
  await eventually(async () => assert.equal(await state.page.locator('.timeline').getAttribute('aria-busy'), 'false'));
}
async function fits(state, locator) {
  const viewport = await state.page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth }));
  assert.ok(viewport.scrollWidth <= viewport.width + 1, `Page fits horizontally: ${JSON.stringify(viewport)}`);
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'Surface is visible');
  assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1,
    `Surface fits viewport: ${JSON.stringify({ box, viewport })}`);
  assert.ok(await locator.evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'Surface has no clipped horizontal content');
}
async function screenshot(state, name) {
  // Full-page capture can resize/scroll the page and close anchored menus.
  await state.page.screenshot({ path: path.join(output, `${name}.png`), fullPage: false, animations: 'disabled' });
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  let server, browser, activeState, scenarioName = 'startup', passed = 0;
  const results = [];
  async function scenario(name, callback) {
    scenarioName = name;
    const states = [];
    async function setup(options) {
      const state = await fixture(browser, options);
      states.push(state); activeState = state;
      await state.open();
      return state;
    }
    try {
      await callback(setup);
      for (const state of states) assert.deepEqual(state.errors, [], 'No browser/mock errors');
      passed++; results.push({ name, passed: true, requests: states.flatMap(state => state.requests) }); console.log(`PASS ${name}`);
    } catch (error) {
      results.push({ name, passed: false, error: error.stack || error.message });
      if (activeState) {
        await screenshot(activeState, `FAIL-${name}`).catch(() => {});
        await fs.writeFile(path.join(output, `FAIL-${name}.json`), JSON.stringify({ error: error.stack || error.message,
          url: activeState.page.url(), requests: activeState.requests, browserErrors: activeState.errors }, null, 2));
      }
      console.error(`FAIL ${name}: ${error.stack || error.message}`);
      process.exitCode = 1;
    } finally {
      for (const state of states) await state.context.close();
      activeState = null;
    }
  }
  try {
    if (process.env.UI_TEST_SERVE_DIST) {
      assert.equal(base.protocol, 'http:', 'The managed static server uses HTTP');
      const modulePath = process.env.UI_TEST_SERVER_MODULE || path.join(__dirname, '../../index.js');
      const { createWebServer } = await import(pathToFileURL(path.resolve(modulePath)).href);
      server = createWebServer({ documentRoot: path.resolve(process.env.UI_TEST_SERVE_DIST) });
      server.listen(Number(base.port || 80), base.hostname.replace(/^\[|\]$/g, ''));
      await once(server, 'listening');
    }
    browser = await chromium.launch({ channel: process.env.UI_TEST_BROWSER || 'msedge', headless: true });

    await scenario('01-edit-save-reload', async setup => {
      const state = await setup();
      const originalTime = await cardFor(state).locator('time').innerText();
      const dialog = await openAction(state, 'edit');
      const input = dialog.getByRole('textbox', { name: labels.input, exact: true });
      await input.fill('  Atualizacao QA.\n\tSem falha.\n  ');
      const submit = dialog.getByRole('button', { name: labels.save, exact: true });
      await doubleSubmit(submit);
      await eventually(() => assert.equal(state.requests.length, 1));
      assert.equal(await input.isDisabled(), true, 'Draft is locked while saving');
      await success(state, 'edit');
      assert.deepEqual(state.requests[0].body, { content: 'Atualizacao QA.\n\tSem falha.', version: 1 });
      assert.equal(state.requests[0].status, 200);
      assert.equal(state.comments[0].version, 2);
      assert.equal(await cardFor(state).locator('time').innerText(), originalTime);
      await cardFor(state).getByText('Editado', { exact: true }).waitFor();
      await state.page.reload();
      await cardFor(state).locator('.timeline-body').getByText(state.comments[0].content, { exact: true }).waitFor();
      await cardFor(state).getByText('Editado', { exact: true }).waitFor();
      assert.equal(state.requests.length, 1);
    });

    await scenario('02-delete-reload', async setup => {
      const state = await setup();
      const original = state.comments[0].content, ids = state.history().map(item => `${item.type}-${item.id}`);
      const count = await state.page.locator('.timeline-card').count();
      const dialog = await openAction(state, 'delete');
      assert.equal(await dialog.locator('.comment-delete-preview').innerText(), original);
      await doubleSubmit(dialog.getByRole('button', { name: labels.delete, exact: true }));
      await success(state, 'delete');
      assert.equal(state.requests.length, 1);
      assert.deepEqual(state.requests[0].query, { version: '1' });
      assert.equal(state.requests[0].status, 204);
      assert.equal(state.comments[0].content, null);
      assert.deepEqual(state.history().map(item => `${item.type}-${item.id}`), ids);
      assert.equal(await state.page.locator('.timeline-card').count(), count);
      await cardFor(state).getByText(removed, { exact: true }).waitFor();
      assert.equal(await triggerFor(cardFor(state)).count(), 0);
      assert.equal(await state.page.locator('.timeline').getByText(original, { exact: true }).count(), 0);
      await state.page.reload();
      await cardFor(state).getByText(removed, { exact: true }).waitFor();
      assert.equal(await triggerFor(cardFor(state)).count(), 0);
      assert.equal(state.requests.length, 1);
      assert.ok(await state.page.evaluate(() => document.activeElement?.isConnected));
    });

    await scenario('03-cancel-escape-focus', async setup => {
      const state = await setup(), before = JSON.stringify(state.comments);
      for (const close of ['button', 'escape']) {
        const dialog = await openAction(state, 'delete');
        if (close === 'button') await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
        else await state.page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.ok(await triggerFor(cardFor(state)).evaluate(element => document.activeElement === element), 'Cancel restores trigger focus');
      }
      const dialog = await openAction(state, 'edit');
      await dialog.getByRole('textbox', { name: labels.input }).fill('Rascunho cancelado');
      await state.page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(state.requests.length, 0);
      assert.equal(JSON.stringify(state.comments), before);
    });

    await scenario('04-permissions-events-html', async setup => {
      for (const viewer of ['owner', 'technician', 'admin', 'former']) {
        const state = await setup({ viewer });
        const event = state.page.locator('.timeline-card').filter({ has: state.page.getByText('Chamado criado', { exact: true }) });
        assert.equal(await triggerFor(event).count(), 0, 'Events never expose comment actions, even with a colliding ID');
        const htmlCard = cardFor(state, 'other');
        assert.equal(await htmlCard.locator('.timeline-body').innerText(), hostile);
        assert.equal(await htmlCard.locator('img, script').count(), 0);
        assert.equal(await state.page.evaluate(() => window.commentAttackExecuted), undefined);
        if (viewer === 'former') assert.equal(await state.page.getByRole('button', { name: /^A\u00e7\u00f5es do coment\u00e1rio de / }).count(), 0);
        else {
          await triggerFor(cardFor(state, viewer)).click();
          assert.equal(await state.page.getByRole('menuitem', { name: 'Editar', exact: true }).count(), 1);
          assert.equal(await state.page.getByRole('menuitem', { name: 'Excluir', exact: true }).count(), 1);
          await state.page.keyboard.press('Escape');
          if (viewer !== 'admin') assert.equal(await triggerFor(cardFor(state, 'other')).count(), 0);
          else {
            const dialog = await openAction(state, 'delete', cardFor(state, 'other'));
            assert.equal(await dialog.locator('.comment-delete-preview').innerText(), hostile);
            assert.equal(await dialog.locator('.comment-delete-preview img').count(), 0);
            await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
            await triggerFor(cardFor(state, 'other')).click();
            assert.equal(await state.page.getByRole('menuitem', { name: 'Editar', exact: true }).count(), 0, 'Admin cannot edit another author');
            await state.page.keyboard.press('Escape');
          }
        }
        assert.equal(state.requests.length, 0);
      }
    });

    await scenario('05-readonly', async setup => {
      for (const options of [{ status: 'closed' }, { status: 'cancelled' }, { archived: true }]) {
        const state = await setup({ viewer: 'admin', ...options });
        assert.equal(await state.page.getByRole('button', { name: /^A\u00e7\u00f5es do coment\u00e1rio de / }).count(), 0);
        assert.equal(await state.page.getByRole('textbox', { name: 'Adicionar coment\u00e1rio', exact: true }).count(), 0);
        assert.equal(state.requests.length, 0);
      }
    });

    await scenario('06-conflict-keeps-draft', async setup => {
      const state = await setup();
      state.failNext('PATCH', 409, 'Versao desatualizada.');
      const dialog = await openAction(state, 'edit'), draft = 'Nao sobrescrever o conteudo remoto.';
      await dialog.getByRole('textbox', { name: labels.input }).fill(draft);
      await dialog.getByRole('button', { name: labels.save, exact: true }).click();
      await dialog.locator('#comment-action-error').waitFor();
      await eventually(async () => assert.equal(await dialog.getAttribute('aria-busy'), 'false'));
      assert.equal(await dialog.getByRole('textbox', { name: labels.input }).inputValue(), draft);
      assert.equal(state.requests.length, 1);
      assert.equal(state.requests[0].status, 409);
      assert.equal(state.comments[0].content, 'Conteudo remoto mais recente.');
      assert.equal(state.comments[0].version, 2);
      assert.match(await dialog.locator('#comment-action-error').innerText(), /fech/i);
      await screenshot(state, 'conflict-draft');
      await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
      const reopened = await openAction(state, 'edit');
      assert.equal(await reopened.getByRole('textbox', { name: labels.input }).inputValue(), 'Conteudo remoto mais recente.');
      await reopened.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await state.page.reload();
      await cardFor(state).getByText('Conteudo remoto mais recente.', { exact: true }).waitFor();
      assert.equal(state.requests.length, 1);
    });

    await scenario('07-service-error-keeps-draft', async setup => {
      const state = await setup(), original = state.comments[0].content;
      state.failNext('PATCH', 503, 'Servico QA temporariamente indisponivel.');
      const dialog = await openAction(state, 'edit'), draft = 'Rascunho preservado apos falha.';
      await dialog.getByRole('textbox', { name: labels.input }).fill(draft);
      await dialog.getByRole('button', { name: labels.save, exact: true }).click();
      await dialog.locator('#comment-action-error').getByText('Servico QA temporariamente indisponivel.', { exact: true }).waitFor();
      await eventually(async () => assert.equal(await dialog.getAttribute('aria-busy'), 'false'));
      assert.equal(await dialog.getByRole('textbox', { name: labels.input }).inputValue(), draft);
      assert.equal(state.comments[0].content, original);
      assert.equal(state.comments[0].version, 1);
      await screenshot(state, 'service-error-draft');
      await dialog.getByRole('button', { name: labels.save, exact: true }).click();
      await success(state, 'edit');
      assert.deepEqual(state.requests.map(request => [request.status, request.version]), [[503, 1], [200, 1]]);
      assert.equal(state.comments[0].content, draft);
    });

    await scenario('08-limit-validation', async setup => {
      const state = await setup(), dialog = await openAction(state, 'edit');
      const input = dialog.getByRole('textbox', { name: labels.input });
      const submit = dialog.getByRole('button', { name: labels.save, exact: true });
      assert.equal(await input.getAttribute('maxlength'), '250');
      assert.match(await input.getAttribute('aria-describedby'), /edit-comment-counter/);
      await input.fill('   '); assert.equal(await submit.isDisabled(), true);
      await input.fill(hostile); await submit.click();
      await dialog.locator('#comment-action-error').waitFor();
      assert.equal(await input.inputValue(), hostile);
      assert.equal(await input.getAttribute('aria-invalid'), 'true');
      assert.equal(state.requests.length, 0);
      assert.equal(await state.page.evaluate(() => window.commentAttackExecuted), undefined);
      await input.fill('a'.repeat(250)); await input.press('End'); await state.page.keyboard.insertText('b');
      assert.equal((await input.inputValue()).length, 250);
      assert.equal(await dialog.locator('#edit-comment-counter').innerText(), '250/250');
      await submit.click(); await success(state, 'edit');
      assert.equal(state.requests.length, 1);
      assert.equal(state.requests[0].body.content.length, 250);
    });

    await scenario('09-scroll-menu', async setup => {
      const state = await setup({ long: true, width: 390 });
      const timeline = state.page.locator('.timeline');
      const last = state.comments.at(-1);
      const card = state.page.locator('.timeline-card').filter({ has: state.page.getByText(last.content, { exact: true }) });
      await triggerFor(card).click();
      await state.page.getByRole('menu').waitFor();
      await timeline.evaluate(element => { element.scrollTop = 0; });
      await state.page.getByRole('menu').waitFor({ state: 'hidden' });
      assert.equal(state.requests.length, 0, 'Scrolling closes the clipped menu without mutation');
      const count = await state.page.locator('.timeline-card').count();
      const element = await timeline.elementHandle();
      const dialog = await openAction(state, 'delete', card);
      await dialog.getByRole('button', { name: labels.delete, exact: true }).click();
      await success(state, 'delete');
      assert.equal(await element.evaluate(node => node.isConnected), true, 'History remains mounted');
      assert.ok(await timeline.evaluate(node => node.scrollTop > 0), 'History does not jump to the start');
      assert.equal(await state.page.locator('.timeline-card').count(), count);
      await state.page.locator('.timeline').getByText(removed, { exact: true }).waitFor();
      assert.equal(last.content, null);
      await screenshot(state, 'long-history-removed');
    });

    await scenario('10-responsive-pwa', async setup => {
      for (const theme of ['dark', 'light']) for (const width of [320, 390, 768, 1440]) {
        const state = await setup({ theme, width, standalone: true });
        assert.equal(await state.page.evaluate(() => navigator.standalone), true);
        assert.equal(await state.page.locator('html').getAttribute('data-theme'), theme);
        const card = cardFor(state), trigger = triggerFor(card);
        await trigger.scrollIntoViewIfNeeded(); await trigger.focus(); await state.page.keyboard.press('ArrowDown');
        const menu = state.page.getByRole('menu');
        await menu.waitFor(); await fits(state, menu);
        assert.equal(await state.page.getByRole('menuitem', { name: 'Editar', exact: true }).evaluate(node => document.activeElement === node), true);
        await screenshot(state, `menu-${theme}-${width}`);
        await state.page.keyboard.press('End');
        assert.equal(await state.page.getByRole('menuitem', { name: 'Excluir', exact: true }).evaluate(node => document.activeElement === node), true);
        await state.page.keyboard.press('Escape');
        assert.equal(await trigger.evaluate(node => document.activeElement === node), true);
        const edit = await openAction(state, 'edit');
        await edit.getByRole('textbox', { name: labels.input }).fill('Atualizacao responsiva QA.');
        await fits(state, edit);
        await screenshot(state, `edit-${theme}-${width}`);
        await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
        const deletion = await openAction(state, 'delete');
        await fits(state, deletion);
        await screenshot(state, `delete-${theme}-${width}`);
        await deletion.getByRole('button', { name: 'Cancelar', exact: true }).click();
        const head = await card.locator('.timeline-head').boundingBox(), body = await card.locator('.timeline-body').boundingBox();
        assert.ok(head && body && body.y >= head.y + head.height - 1, 'Heading does not overlap comment content');
        assert.equal(state.requests.length, 0);
        console.log(`PASS layout ${theme} ${width} emulated PWA`);
      }
    });
  } catch (error) {
    console.error(`FAIL ${scenarioName}: ${error.stack || error.message}`);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ passed, total: results.length, results }, null, 2));
    console.log(`${passed}/${results.length} comment-action scenarios passed; screenshots: ${output}`);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
