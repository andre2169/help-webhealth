const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.UI_TEST_BASE_URL || 'http://localhost:5183';
const output = path.resolve(process.env.UI_TEST_OUTPUT || path.join(__dirname, '../../test-results/email-verification'));
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname), 'Tests require a local address');

async function fixture(browser, { width = 390, theme = 'dark', verified = false, clock = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 950 }, locale: 'pt-BR', serviceWorkers: 'block' });
  await context.addInitScript(theme => {
    localStorage.setItem('helpwebhealth_theme', theme);
    Object.defineProperty(navigator, 'standalone', { value: true });
  }, theme);
  const page = await context.newPage();
  if (clock) await page.clock.install();
  const errors = [];
  const state = { sends: 0, confirms: 0, failure: 0, verified, lastCode: '' };
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const suffix = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    let status = 200, body, headers = { 'Access-Control-Expose-Headers': 'Retry-After' };
    if (suffix === '/auth/me') body = { id: 1, role: 'user', name: 'Conta de teste', email: 'test@example.invalid', email_verified: state.verified };
    else if (suffix === '/auth/csrf') body = { csrf_token: 'test-csrf' };
    else if (suffix === '/notifications/') body = { items: [], unread_count: 0 };
    else if (suffix === '/maintenance-notices/') body = [];
    else if (suffix === '/auth/me/email-verification/request') {
      assert.equal(request.method(), 'POST');
      assert.equal(request.headers()['x-csrf-token'], 'test-csrf');
      state.sends++;
      await new Promise(resolve => setTimeout(resolve, 80));
      if (state.failure) {
        status = state.failure; state.failure = 0;
        body = { detail: status === 429 ? 'Aguarde antes de solicitar outro codigo.' : 'Envio temporariamente indisponivel.' };
        if (status === 429) headers['Retry-After'] = '37';
      } else body = { status: 'verification_required', expires_in_minutes: 15, resend_after_seconds: 300, message: 'Novo codigo enviado.' };
    } else if (suffix === '/auth/me/email-verification/confirm') {
      assert.equal(request.method(), 'POST');
      assert.equal(request.headers()['x-csrf-token'], 'test-csrf');
      state.confirms++; state.lastCode = request.postDataJSON().code;
      state.verified = true; body = { status: 'ok' };
    } else throw new Error(`Unexpected request: ${request.method()} ${suffix}`);
    await route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(`${base}/perfil`);
  if (!verified) await page.getByRole('form', { name: 'Confirmar email', exact: true }).waitFor();
  else await page.locator('.profile-identity').waitFor();
  return { context, page, errors, state, panel: page.getByRole('form', { name: 'Confirmar email', exact: true }) };
}

async function waitEnabled(button) { await button.page().waitForFunction(element => !element.disabled, await button.elementHandle()); }

(async () => {
  let server, browser, activePage, scenarios = 0;
  await fs.mkdir(output, { recursive: true });
  try {
    if (process.env.UI_TEST_SERVE_DIST) {
      const modulePath = process.env.UI_TEST_SERVER_MODULE || path.join(__dirname, '../../index.js');
      const { createWebServer } = await import(pathToFileURL(path.resolve(modulePath)).href);
      server = createWebServer({ documentRoot: process.env.UI_TEST_SERVE_DIST });
      const address = new URL(base);
      server.listen(Number(address.port || 5183), address.hostname);
      await once(server, 'listening');
    }
    browser = await chromium.launch({ channel: process.env.UI_TEST_BROWSER || 'msedge', headless: true });
    for (const theme of ['dark', 'light']) for (const width of [320, 390, 768, 1440]) {
      const fixtureState = await fixture(browser, { theme, width });
      const { page, panel, context, state, errors } = fixtureState;
      activePage = page;
      await panel.getByRole('button', { name: 'Reenviar código', exact: true }).click();
      await panel.getByRole('status').getByText(/Novo codigo enviado/).waitFor();
      assert.equal(state.sends, 1);
      assert.equal(await panel.getByRole('button', { name: 'Reenviar código', exact: true }).isDisabled(), true);
      const fit = await panel.evaluate(element => {
        const box = element.getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth && [...element.querySelectorAll('input, button, .code-timer')].every(node => {
          const rect = node.getBoundingClientRect();
          return rect.left >= box.left && rect.right <= box.right + 1 && node.scrollWidth <= node.clientWidth + 1;
        });
      });
      assert.ok(fit, `Confirmation controls fit ${theme} ${width}`);
      await panel.screenshot({ path: path.join(output, `${theme}-${width}.png`) });
      assert.deepEqual(errors, []);
      await context.close(); scenarios++;
      console.log(`PASS email verification ${theme} ${width} emulated PWA`);
    }
    {
      const { page, panel, context, state, errors } = await fixture(browser, { clock: true });
      activePage = page;
      const resend = panel.getByRole('button', { name: 'Reenviar código', exact: true });
      await resend.evaluate(button => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      await panel.getByRole('status').waitFor();
      assert.equal(state.sends, 1, 'Double click sends only once');
      await panel.locator('input').fill('123456');
      await page.clock.fastForward(901000);
      await panel.getByText('Código expirado. Solicite um novo código.', { exact: true }).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Confirmar', exact: true }).isDisabled(), true);
      await waitEnabled(resend);
      await resend.click();
      await panel.getByRole('status').waitFor();
      assert.equal(state.sends, 2, 'Resend works after the 15-minute expiry');
      assert.equal(await panel.locator('input').inputValue(), '', 'Successful resend clears the old code');
      await panel.locator('input').fill('654321');
      await panel.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await panel.waitFor({ state: 'detached' });
      assert.equal(state.confirms, 1); assert.equal(state.lastCode, '654321');
      assert.deepEqual(errors, []);
      await context.close(); scenarios++;
    }
    {
      const { page, panel, context, state } = await fixture(browser, { clock: true });
      activePage = page;
      await panel.locator('input').fill('123456');
      state.failure = 429;
      const resend = panel.getByRole('button', { name: 'Reenviar código', exact: true });
      await resend.click();
      await panel.getByRole('alert').waitFor();
      await panel.getByText('Reenvio em 0:37', { exact: true }).waitFor();
      assert.equal(await resend.isDisabled(), true);
      assert.equal(await panel.locator('input').inputValue(), '123456', 'Rate limit preserves the entered code');
      await page.clock.fastForward(38000);
      await waitEnabled(resend);
      state.failure = 503;
      await resend.click();
      await panel.getByRole('alert').getByText('Envio temporariamente indisponivel.', { exact: true }).waitFor();
      await waitEnabled(resend);
      assert.equal(await panel.locator('input').inputValue(), '123456');
      await resend.click();
      await panel.getByRole('status').waitFor();
      assert.equal(state.sends, 3);
      await page.reload();
      await page.getByRole('form', { name: 'Confirmar email', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Reenviar código', exact: true }).waitFor();
      await context.close(); scenarios++;
    }
    {
      const { context, panel, state } = await fixture(browser, { verified: true });
      assert.equal(await panel.count(), 0); assert.equal(state.sends, 0);
      await context.close(); scenarios++;
    }
    console.log(`PASS ${scenarios} email verification scenarios; screenshots: ${output}`);
  } catch (error) {
    if (activePage && !activePage.isClosed()) await activePage.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
    console.error(error); process.exitCode = 1;
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})();
