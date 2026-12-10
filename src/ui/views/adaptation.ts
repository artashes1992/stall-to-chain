import { supplierDiscount } from '../../game/adaptation.ts';
import { FACTOR_LABEL, FACTORS, INITIAL_FORECAST, INITIAL_SAFETY, INITIAL_WEIGHTS, PRODUCTS, RULES } from '../../game/data.ts';
import { effectiveElasticity } from '../../game/demand.ts';
import { COMPONENT_KEYS, COMPONENT_LABEL } from '../../game/forecast.ts';
import { fmtValue } from '../../game/simulate.ts';
import { fmtMoney, fmtNum, fmtPct, has } from '../../game/state.ts';
import type { AdaptationChange, AdaptGroup } from '../../game/types.ts';
import { bar, delta, esc, type ViewCtx } from '../html.ts';

export const GROUP_LABEL: Record<AdaptGroup, string> = {
  customers: 'Покупатели',
  prices: 'Память о ценах',
  forecast: 'Прогноз',
  safety: 'Страховой запас',
  rules: 'Правила',
};

export function changeRow(c: AdaptationChange, showDay = true): string {
  return `<li class="change change--${c.group}">
    <div class="change__head">
      ${showDay ? `<span class="change__day">д. ${c.day}</span>` : ''}
      <span class="tag tag--adapt">${GROUP_LABEL[c.group]}</span>
      <b>${esc(c.label)}</b>
      <span class="change__value">${esc(fmtValue(c.from))} → <b>${esc(fmtValue(c.to))}</b></span>
    </div>
    <div class="change__why small"><span class="muted">Данные:</span> ${esc(c.signal)}</div>
    <div class="change__rule small muted">Правило: ${esc(c.rule)}</div>
  </li>`;
}

export function adaptationView({ game, adapt, ui }: ViewCtx): string {
  const last = game.history.at(-1);
  const todayChanges = last ? last.adaptation : [];
  const log = ui.logFilter === 'all' ? adapt.log : adapt.log.filter((c) => c.group === ui.logFilter);
  return `
  <section class="panel panel--adapt">
    <div class="adapt-intro">
      <div>
        <h3 class="panel__title">Как игра подстраивается под вас</h3>
        <p class="small">Каждый вечер игра смотрит на итоги дня и меняет свои параметры: что важно покупателям, какие цены они считают нормальными, как прогнозировать спрос, сколько держать запаса и какие правила действуют. Фиолетовым отмечено всё, что меняет адаптация; черта на шкале — начальное значение.</p>
      </div>
      <div class="adapt-intro__stats">
        <div class="stat"><span class="stat__label">Изменений с ${adapt.resetOnDay ? `сброса (день ${adapt.resetOnDay})` : 'начала'}</span><span class="stat__value is-adapt" data-watch="changes">${adapt.changes}</span></div>
        <button class="btn btn--ghost btn--sm" data-action="ask-reset-adaptation">Сбросить адаптацию</button>
      </div>
    </div>
  </section>

  <section class="panel">
    <h3 class="panel__title">Вчера изменилось ${last ? `<span class="muted">(день ${last.day})</span>` : ''}</h3>
    ${
      todayChanges.length
        ? `<ul class="changes">${todayChanges.map((c) => changeRow(c, false)).join('')}</ul>`
        : `<p class="muted">${last ? 'Вчера параметры остались прежними: сигналы были в пределах нормы.' : 'Откройте первую смену — вечером здесь появятся изменения и данные, которые к ним привели.'}</p>`
    }
  </section>

  <div class="adapt-grid">
    <section class="panel">
      <h3 class="panel__title">1. Что важно покупателям</h3>
      <p class="small muted">Вес растёт у фактора, по которому магазин подвёл сильнее остальных, и понемногу возвращается к начальному. Удовлетворённость = Σ вес × оценка; от неё зависит лояльность и поток покупателей. Вес цены ещё и усиливает реакцию спроса на цену.</p>
      <table class="table table--compact">
        <thead><tr><th>Фактор</th><th>Вес</th><th class="num">Сейчас</th><th class="num">Вчера оценка</th></tr></thead>
        <tbody>${FACTORS.map(
          (f) => `<tr><td>${FACTOR_LABEL[f]}</td><td class="cell-bar">${bar(adapt.weights[f], INITIAL_WEIGHTS[f], RULES.weights.max)}</td>
          <td class="num"><b class="is-adapt">${fmtNum(adapt.weights[f])}</b> ${delta(adapt.weights[f], INITIAL_WEIGHTS[f])}</td>
          <td class="num">${last ? fmtPct(last.satisfaction[f]) : '—'}</td></tr>`,
        ).join('')}</tbody>
      </table>
      ${last ? `<p class="small">Вчера: удовлетворённость <b>${fmtPct(last.satisfaction.total)}</b>, лояльность ${fmtNum(last.loyaltyBefore)} → <b>${fmtNum(last.loyaltyAfter)}</b>.</p>` : ''}
    </section>

    <section class="panel">
      <h3 class="panel__title">2. Прогноз спроса</h3>
      <p class="small muted">Прогноз смешивает три способа. Каждый вечер вес способа умножается на e<sup>−${RULES.forecast.learningRate}·ошибка</sup>: кто ошибся меньше, получает больший вес.</p>
      <table class="table table--compact">
        <thead><tr><th>Способ</th><th>Вес</th><th class="num">Сейчас</th><th class="num">Ошибка вчера</th></tr></thead>
        <tbody>${COMPONENT_KEYS.map(
          (k) => `<tr><td>${COMPONENT_LABEL[k]}</td><td class="cell-bar">${bar(adapt.forecast[k], INITIAL_FORECAST[k])}</td>
          <td class="num"><b class="is-adapt">${fmtNum(adapt.forecast[k])}</b> ${delta(adapt.forecast[k], INITIAL_FORECAST[k])}</td>
          <td class="num">${adapt.forecastErrors ? fmtPct(adapt.forecastErrors[k]) : '—'}</td></tr>`,
        ).join('')}</tbody>
      </table>
      ${adapt.forecastErrors ? '' : `<p class="small muted">Ошибки появятся, когда накопится ${RULES.forecast.minHistory} дня истории.</p>`}
    </section>

    <section class="panel">
      <h3 class="panel__title">3. Страховой запас автозаказа</h3>
      <p class="small muted">Автозаказ закупает прогноз × (1 + запас) − остаток. Запас меняется только по товарам, которые закупил автозаказ:
      дефицит &gt; ${fmtPct(RULES.safety.stockoutLimit)} → +${fmtPct(RULES.safety.step)}; списание скоропортящихся &gt; ${fmtPct(RULES.safety.writeoffLimit)} → −${fmtPct(RULES.safety.step)}; дефицит &lt; ${fmtPct(RULES.safety.calmLimit)} → −${fmtPct(RULES.safety.calmStep)}.</p>
      <table class="table table--compact">
        <tbody>
          <tr><td>Скоропортящиеся</td><td class="cell-bar">${bar(adapt.safety.perishable, INITIAL_SAFETY.perishable, RULES.safety.max)}</td><td class="num"><b class="is-adapt">${fmtPct(adapt.safety.perishable)}</b> ${delta(adapt.safety.perishable, INITIAL_SAFETY.perishable)}</td></tr>
          <tr><td>Долгого хранения</td><td class="cell-bar">${bar(adapt.safety.durable, INITIAL_SAFETY.durable, RULES.safety.max)}</td><td class="num"><b class="is-adapt">${fmtPct(adapt.safety.durable)}</b> ${delta(adapt.safety.durable, INITIAL_SAFETY.durable)}</td></tr>
        </tbody>
      </table>
      ${has(game, 'autoorder') ? '' : '<p class="small"><span class="tag">ждёт автозаказа</span> Пока закупаете вы, запас не меняется.</p>'}
    </section>

    <section class="panel">
      <h3 class="panel__title">4. Правила игры</h3>
      ${rulesPanel(adapt)}
    </section>
  </div>

  <section class="panel">
    <h3 class="panel__title">5. Память о ценах</h3>
    <p class="small muted">Ожидаемая цена каждый вечер сдвигается на ${fmtPct(RULES.prices.refSpeed)} к вашей, но не дальше ±${fmtPct(RULES.prices.refBand)} от рынка. Резкое повышение (&gt; ${fmtPct(RULES.prices.hikeThreshold)} за день) поднимает чувствительность; она каждый день теряет ${fmtPct(RULES.prices.sensitivityDecay)} избытка. Эластичность = базовая × чувствительность × (вес цены / ${fmtNum(INITIAL_WEIGHTS.price)}).</p>
    <div class="table-wrap"><table class="table table--compact">
      <thead><tr><th>Товар</th><th class="num">Рынок</th><th class="num">Ждут</th><th class="num">Ваша цена</th><th class="num">Чувствительность</th><th class="num">Эластичность</th></tr></thead>
      <tbody>${PRODUCTS.filter((p) => p.stage <= game.stage)
        .map((p) => {
          const m = adapt.priceMemory[p.id];
          const price = game.products[p.id].price;
          return `<tr><td>${p.icon} ${esc(p.name)}</td><td class="num">${p.marketPrice}</td>
          <td class="num"><b class="is-adapt">${fmtNum(m.ref, 0)}</b> ${delta(m.ref, p.marketPrice, 0)}</td>
          <td class="num ${price > m.ref * 1.1 ? 'is-bad' : ''}">${price}</td>
          <td class="num"><b class="${m.sensitivity > 1.001 ? 'is-adapt' : ''}">×${fmtNum(m.sensitivity)}</b></td>
          <td class="num">${fmtNum(p.elasticity)} → <b>${fmtNum(effectiveElasticity(adapt, p.id))}</b></td></tr>`;
        })
        .join('')}</tbody>
    </table></div>
  </section>

  <section class="panel">
    <div class="panel__row">
      <h3 class="panel__title">Журнал адаптации</h3>
      <div class="chips" role="group" aria-label="Фильтр журнала">
        ${(['all', 'customers', 'prices', 'forecast', 'safety', 'rules'] as const)
          .map(
            (g) =>
              `<button class="chip ${ui.logFilter === g ? 'is-active' : ''}" data-action="log-filter" data-id="${g}">${g === 'all' ? 'Все' : GROUP_LABEL[g]}</button>`,
          )
          .join('')}
      </div>
    </div>
    ${
      log.length
        ? `<ul class="changes">${log.slice(0, 60).map((c) => changeRow(c)).join('')}</ul>${log.length > 60 ? `<p class="small muted">Показаны последние 60 из ${log.length}.</p>` : ''}`
        : '<p class="muted">Записей пока нет.</p>'
    }
  </section>`;
}

function rulesPanel(adapt: ViewCtx['adapt']): string {
  const c = adapt.competitor;
  const cr = RULES.competitor;
  const tiers = RULES.supplier.tiers;
  const next = tiers[adapt.supplier.tier + 1];
  const progress = next ? Math.min(1, adapt.supplier.volume7 / next.volume) : 1;
  return `
  <div class="rule ${c.active ? 'rule--on' : ''}">
    <div class="rule__head"><b>🏷️ Дискаунтер рядом</b> <span class="tag ${c.active ? 'tag--bad' : ''}">${c.active ? `действует с дня ${c.since}` : 'не действует'}</span></div>
    <p class="small">Если ваши цены в среднем на ${fmtPct(cr.highIndex - 1)}+ выше рынка ${cr.highDays} дня подряд, рядом открывается дискаунтер: поток ×${fmtNum(cr.traffic)}, ожидаемые цены ×${fmtNum(cr.refFactor)}. Уходит после ${cr.lowDays} дней с ценами не выше рынка.</p>
    <div class="streak small">${
      c.active
        ? `Дней с ценами не выше рынка: ${dots(c.lowStreak, cr.lowDays)}`
        : `Дней с ценами выше рынка: ${dots(c.highStreak, cr.highDays)}`
    }</div>
  </div>
  <div class="rule ${adapt.supplier.tier ? 'rule--on' : ''}">
    <div class="rule__head"><b>📦 Скидка поставщика</b> <span class="tag ${adapt.supplier.tier ? 'tag--good' : ''}">${fmtPct(supplierDiscount(adapt))}</span></div>
    <p class="small">Закупки за 7 дней: <b>${fmtMoney(adapt.supplier.volume7)}</b>. ${next ? `До скидки ${fmtPct(next.discount)} нужно ${fmtMoney(next.volume)}.` : 'Максимальная скидка.'}</p>
    ${bar(progress, null, 1, 'good')}
    <div class="tiers small">${tiers.map((t, i) => `<span class="${i === adapt.supplier.tier ? 'is-current' : ''}">${t.volume ? `от ${Math.round(t.volume / 1000)} тыс.` : 'старт'} → ${fmtPct(t.discount)}</span>`).join('')}</div>
  </div>`;
}

function dots(n: number, of: number): string {
  return `<span class="dots">${Array.from({ length: of }, (_, i) => `<span class="dot ${i < n ? 'is-on' : ''}"></span>`).join('')}</span> ${n} из ${of}`;
}
