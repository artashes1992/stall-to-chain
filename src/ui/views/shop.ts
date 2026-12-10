import { priceBounds, unitCost } from '../../game/actions.ts';
import { supplierDiscount } from '../../game/adaptation.ts';
import { PRODUCTS, STAGES } from '../../game/data.ts';
import { effectiveRef, expectedDemand } from '../../game/demand.ts';
import { forecastDemand, recommendOrder } from '../../game/forecast.ts';
import { fmtMoney, fmtNum, fmtPct, has, stockOf, unlockedProducts } from '../../game/state.ts';
import type { ProductDef } from '../../game/types.ts';
import { esc, type ViewCtx } from '../html.ts';

export function defaultQty(ctx: ViewCtx, id: string): number {
  const custom = ctx.ui.qty[id];
  if (custom !== undefined) return custom;
  const gap = forecastDemand(ctx.game, ctx.adapt, id) - stockOf(ctx.game, id);
  return gap > 0 ? Math.ceil(gap / 5) * 5 : 0;
}

export function shopView(ctx: ViewCtx): string {
  const { game, adapt } = ctx;
  const products = unlockedProducts(game);
  const totalForecast = products.reduce((a, p) => a + forecastDemand(game, adapt, p.id), 0);
  const totalStock = products.reduce((a, p) => a + stockOf(game, p.id), 0);
  const locked = PRODUCTS.filter((p) => p.stage > game.stage);
  const discount = supplierDiscount(adapt);
  return `
  <section class="panel panel--flat">
    <div class="shop-summary">
      <div><span class="muted">Прогноз спроса на сегодня</span><b>${Math.round(totalForecast)} ед.</b></div>
      <div><span class="muted">На складе</span><b>${totalStock} ед.</b></div>
      <div><span class="muted">Скидка поставщика</span><b class="${discount ? 'is-adapt' : ''}">${fmtPct(discount)}</b></div>
      <div><span class="muted">Закуплено сегодня</span><b>${fmtMoney(game.today.spent)}</b></div>
    </div>
    ${automationBar(ctx)}
  </section>
  <div class="cards">
    ${products.map((p) => productCard(ctx, p)).join('')}
  </div>
  ${
    locked.length
      ? `<p class="locked-note">Ещё ${locked.length} ${locked.length < 5 ? 'товара' : 'товаров'} откроются на следующих стадиях: ${locked
          .map((p) => `<span title="${esc(STAGES[p.stage].name)}">${p.icon} ${esc(p.name)}</span>`)
          .join(' · ')}.</p>`
      : ''
  }`;
}

function automationBar(ctx: ViewCtx): string {
  const { game, adapt } = ctx;
  if (!has(game, 'autoorder') && !has(game, 'pricing')) {
    return `<p class="hint">Закупки и цены сейчас ведёте вы. «Прогноз» на карточках — подсказка учёта: смесь вчерашнего спроса, среднего за неделю и того же дня недели прошлой недели. Автоматизация покупается во вкладке «Развитие».</p>`;
  }
  const parts: string[] = [];
  if (has(game, 'autoorder')) {
    const total = unlockedProducts(game).reduce(
      (a, p) => a + recommendOrder(game, adapt, p.id).qty * unitCost(adapt, p.id),
      0,
    );
    parts.push(`
      <div class="autobar__group">
        <button class="btn btn--adapt" data-action="buy-recommended" ${total > 0 ? '' : 'disabled'}>🤖 Закупить по рекомендации${total > 0 ? ` · ${fmtMoney(total)}` : ''}</button>
        <label class="switch"><input type="checkbox" data-action="toggle-autobuy" ${game.autoBuy ? 'checked' : ''}><span>Автозакупка каждое утро</span></label>
        <span class="muted small">Страховой запас: скоропортящиеся <b class="is-adapt">${fmtPct(adapt.safety.perishable)}</b>, остальное <b class="is-adapt">${fmtPct(adapt.safety.durable)}</b></span>
      </div>`);
  }
  if (has(game, 'pricing')) {
    parts.push(`
      <div class="autobar__group">
        <label class="switch"><input type="checkbox" data-action="toggle-pricing" ${game.smartPricing ? 'checked' : ''}><span>📈 Умные цены каждое утро</span></label>
      </div>`);
  }
  return `<div class="autobar">${parts.join('')}</div>`;
}

function stockBreakdown(ctx: ViewCtx, def: ProductDef): string {
  const st = ctx.game.products[def.id];
  const total = stockOf(ctx.game, def.id);
  if (total === 0) return '<span class="stock stock--empty">нет на складе</span>';
  if (def.shelfLife === null) return `<span class="stock">${total} ${def.unit}</span>`;
  const byDay = new Map<number, number>();
  for (const b of st.batches) byDay.set(b.expiresOn ?? 0, (byDay.get(b.expiresOn ?? 0) ?? 0) + b.qty);
  const parts = [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([d, q]) => {
      const left = d - ctx.game.day;
      const cls = left <= 0 ? 'exp exp--today' : left === 1 ? 'exp exp--soon' : 'exp';
      const label = left <= 0 ? 'спишется вечером' : `до дня ${d}`;
      return `<span class="${cls}">${q} ${label}</span>`;
    });
  return `<span class="stock">${total} ${def.unit}</span> <span class="batches">${parts.join(' ')}</span>`;
}

function productCard(ctx: ViewCtx, def: ProductDef): string {
  const { game, adapt } = ctx;
  const st = game.products[def.id];
  const forecast = forecastDemand(game, adapt, def.id);
  const expDemand = expectedDemand(game, adapt, def.id);
  const ref = effectiveRef(adapt, def.id);
  const mem = adapt.priceMemory[def.id];
  const idx = st.price / ref;
  const cost = unitCost(adapt, def.id);
  const markup = st.price / cost - 1;
  const qty = defaultQty(ctx, def.id);
  const { min, max } = priceBounds(def.id);
  const y = game.history.at(-1)?.products.find((p) => p.id === def.id);
  const rec = has(game, 'autoorder') ? recommendOrder(game, adapt, def.id) : null;
  const priceTone = idx > 1.1 ? 'bad' : idx > 1.02 ? 'warn' : 'good';
  const shelf = def.shelfLife === null ? 'не портится' : def.shelfLife === 1 ? 'срок 1 день' : `срок ${def.shelfLife} дн.`;
  return `
  <article class="card" data-product="${def.id}">
    <header class="card__head">
      <span class="card__icon" aria-hidden="true">${def.icon}</span>
      <div class="card__title"><b>${esc(def.name)}</b><span class="muted small">${esc(def.unit)} · ${shelf}</span></div>
      <div class="card__forecast" title="Прогноз спроса на сегодня по истории продаж">
        <span class="muted small">прогноз</span><b>≈ ${Math.round(forecast)}</b>
      </div>
    </header>
    <div class="card__row"><span class="muted">Склад</span><span>${stockBreakdown(ctx, def)}</span></div>
    ${
      rec
        ? `<div class="card__row"><span class="muted">Автозаказ</span><span class="is-adapt">${rec.qty > 0 ? `докупить ${rec.qty}` : 'хватает'} <span class="muted small">(${Math.round(rec.forecast)} × ${fmtNum(1 + rec.safety)} − ${rec.stock})</span></span></div>`
        : ''
    }
    <div class="card__block">
      <div class="card__label">Цена продажи</div>
      <div class="stepper">
        <button class="btn btn--icon" data-action="price-dec" data-id="${def.id}" aria-label="Снизить цену" ${st.price <= min ? 'disabled' : ''}>−</button>
        <label class="stepper__field"><input type="number" inputmode="numeric" min="${min}" max="${max}" value="${st.price}" data-action="price-input" data-id="${def.id}" data-focus="price-${def.id}" aria-label="Цена ${esc(def.name)}"><span>₽</span></label>
        <button class="btn btn--icon" data-action="price-inc" data-id="${def.id}" aria-label="Повысить цену" ${st.price >= max ? 'disabled' : ''}>+</button>
        <span class="pill pill--${priceTone}" title="Цена относительно ожидаемой покупателями">×${fmtNum(idx)}</span>
      </div>
      <div class="card__hints small">
        <span>рынок ${def.marketPrice} ₽</span>
        <span class="is-adapt" title="Ожидаемая цена — параметр адаптации: подтягивается к вашей цене">ждут ${fmtNum(ref, 0)} ₽</span>
        ${mem.sensitivity > 1 ? `<span class="is-adapt" title="Покупатели помнят резкое повышение">чувствит. ×${fmtNum(mem.sensitivity)}</span>` : ''}
        <span>наценка ${fmtPct(markup)}</span>
        <span>спрос при этой цене ≈ ${Math.round(expDemand)}</span>
      </div>
    </div>
    <div class="card__block">
      <div class="card__label">Закупка по ${cost} ₽${cost < def.cost ? ` <s class="muted">${def.cost}</s>` : ''}</div>
      <div class="stepper">
        <button class="btn btn--icon" data-action="qty-dec" data-id="${def.id}" aria-label="На 5 меньше">−5</button>
        <label class="stepper__field"><input type="number" inputmode="numeric" min="0" step="1" value="${qty}" data-action="qty-input" data-id="${def.id}" data-focus="qty-${def.id}" aria-label="Количество ${esc(def.name)}"><span>${esc(def.unit)}</span></label>
        <button class="btn btn--icon" data-action="qty-inc" data-id="${def.id}" aria-label="На 5 больше">+5</button>
        <button class="btn btn--buy" data-action="buy" data-id="${def.id}" ${qty > 0 && game.status !== 'bankrupt' ? '' : 'disabled'}>Купить за <span data-cost="${def.id}">${fmtMoney(qty * cost)}</span></button>
      </div>
    </div>
    ${
      y
        ? `<footer class="card__foot small">Вчера: продано <b>${y.sold}</b> из ${y.demand}${y.lost ? ` · <span class="is-bad">не хватило ${y.lost}</span>` : ''}${y.expired ? ` · <span class="is-warn">списано ${y.expired}</span>` : ''}</footer>`
        : '<footer class="card__foot small muted">Истории продаж пока нет — прогноз взят из паспортного спроса товара.</footer>'
    }
  </article>`;
}
