// Скриншоты основных экранов: npm run build && npm run screenshots
// Нужен установленный Chrome, Chromium или Edge. Путь можно задать переменной CHROME_PATH.
// Игра проходится настоящими кликами по интерфейсу с фиксированным seed, поэтому кадры воспроизводимы.

import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs', 'screenshots');
mkdirSync(out, { recursive: true });

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) {
  console.error('Не найден Chrome. Укажите путь: CHROME_PATH=/path/to/chrome npm run screenshots');
  process.exit(1);
}

const server = await preview({ root, preview: { port: 4179, strictPort: false }, logLevel: 'warn' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath });

async function shot(page, name, opts = {}) {
  if (!opts.keepScroll) await page.evaluate(() => window.scrollTo(0, 0));
  delete opts.keepScroll;
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${name}.png`), ...opts });
  console.log(`✓ ${name}.png`);
}

const click = (page, selector) => page.locator(selector).first().click();
const closeModal = (page) => click(page, '.modal__foot [data-action="close-modal"]');
const hideToasts = (page) => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

try {
  // ---------- Десктоп ----------
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU', colorScheme: 'light' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => {
    console.error('Ошибка на странице:', e.message);
    process.exitCode = 1;
  });
  await page.goto(`${url}?seed=7`);
  await shot(page, '01-welcome');

  // Обычная игра: первый день руками.
  await click(page, '[data-action="start"][data-id="normal"]');
  for (const id of ['bread', 'milk', 'water', 'chocolate', 'icecream']) await click(page, `[data-action="buy"][data-id="${id}"]`);
  await page.locator('[data-action="price-input"][data-id="milk"]').fill('110');
  await page.locator('[data-action="price-input"][data-id="milk"]').press('Enter');
  await page.waitForTimeout(300);
  await shot(page, '02-shop');
  await hideToasts(page);
  await click(page, '[data-action="run-day"]');
  await shot(page, '03-day-report');
  await closeModal(page);

  // Режим проверки: автоматизация, рост и несколько недель перемотки.
  await click(page, '[data-action="ask-new-game"]');
  await click(page, '[data-action="new-game"][data-id="review"]');
  await click(page, '[data-action="tab"][data-id="growth"]');
  for (const id of ['register', 'accounting', 'autoorder', 'loyalty', 'pricing']) {
    await click(page, `[data-action="buy-automation"][data-id="${id}"]`);
  }
  await click(page, '[data-action="upgrade"]');
  await click(page, '[data-action="upgrade"]');
  await click(page, '[data-action="tab"][data-id="shop"]');
  await click(page, '[data-action="buy-recommended"]');
  for (let i = 0; i < 2; i++) {
    await click(page, '[data-action="run-week"]');
    await closeModal(page);
  }
  // Резко поднимаем цену, чтобы в отчёте было видно реакцию «памяти о ценах».
  await click(page, '[data-action="toggle-pricing"]');
  await page.locator('[data-action="price-input"][data-id="cheese"]').fill('300');
  await page.locator('[data-action="price-input"][data-id="cheese"]').press('Enter');
  await click(page, '[data-action="run-week"]');
  await shot(page, '04-week-report');
  await closeModal(page);
  await hideToasts(page);

  await click(page, '[data-action="tab"][data-id="books"]');
  await shot(page, '05-accounting');
  await click(page, '[data-action="tab"][data-id="growth"]');
  await shot(page, '06-growth');
  await click(page, '[data-action="tab"][data-id="adapt"]');
  await shot(page, '07-adaptation');
  await page.evaluate(() => {
    const h = [...document.querySelectorAll('.panel__title')].find((e) => e.textContent.startsWith('5.'));
    window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 80);
  });
  await shot(page, '08-adaptation-prices-log', { keepScroll: true });
  await click(page, '[data-action="ask-reset-adaptation"]');
  await shot(page, '09-reset-adaptation');
  await ctx.close();

  // ---------- Телефон ----------
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  });
  const m = await mctx.newPage();
  await m.goto(`${url}?seed=7`);
  await click(m, '[data-action="start"][data-id="normal"]');
  for (const id of ['bread', 'milk', 'water']) await click(m, `[data-action="buy"][data-id="${id}"]`);
  await hideToasts(m);
  await shot(m, '10-mobile-shop');
  await click(m, '[data-action="run-day"]');
  await shot(m, '11-mobile-report');
  await mctx.close();
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
