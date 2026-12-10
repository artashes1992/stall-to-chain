import { EVENT_BY_ID, FACTOR_LABEL, FACTORS, PRODUCT_BY_ID, RULES, START_CASH, WEEKDAYS_FULL } from '../../game/data.ts';
import { fmtValue, plural } from '../../game/simulate.ts';
import { fmtMoney, fmtNum, fmtPct } from '../../game/state.ts';
import type { DayReport, FeedItem } from '../../game/types.ts';
import { esc, type Modal, type ViewCtx } from '../html.ts';
import { changeRow } from './adaptation.ts';

const FEED_ICON: Record<FeedItem['kind'], string> = {
  action: '•',
  day: '🌙',
  adapt: '🧠',
  warn: '⚠️',
  good: '✅',
  win: '🏆',
  system: 'ℹ️',
};

export function feedView({ game }: ViewCtx): string {
  const items = game.feed.slice(0, 40);
  let lastDay = -1;
  return `
  <h2 class="feed__title">Что произошло</h2>
  <ol class="feed__list">
    ${items
      .map((f) => {
        const sep = f.day !== lastDay ? `<li class="feed__day">День ${f.day}</li>` : '';
        lastDay = f.day;
        return `${sep}<li class="feed__item feed__item--${f.kind}" data-feed="${f.id}">
          <span class="feed__icon" aria-hidden="true">${FEED_ICON[f.kind]}</span>
          <div><div class="feed__text">${esc(f.title)}</div>${f.detail ? `<div class="feed__detail">${esc(f.detail)}</div>` : ''}</div>
        </li>`;
      })
      .join('')}
  </ol>`;
}

export function modalView(ctx: ViewCtx, modal: Modal): string {
  switch (modal.kind) {
    case 'report':
      return modal.reports.length === 1 ? dayReport(modal.reports[0]) : weekReport(modal.reports, ctx);
    case 'welcome':
      return welcome();
    case 'reset-adaptation':
      return resetAdaptation(ctx);
    case 'new-game':
      return newGame(ctx);
    case 'help':
      return help();
  }
}

function shell(title: string, body: string, footer: string, cls = ''): string {
  return `<div class="modal__backdrop" data-action="close-modal"></div>
  <div class="modal__dialog ${cls}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <header class="modal__head"><h2 id="modal-title">${title}</h2><button class="btn btn--icon btn--ghost" data-action="close-modal" aria-label="Закрыть">×</button></header>
    <div class="modal__body">${body}</div>
    <footer class="modal__foot">${footer}</footer>
  </div>`;
}

function line(label: string, value: number, cls = ''): string {
  return `<div class="receipt__line ${cls}"><span>${label}</span><span class="money">${fmtMoney(value)}</span></div>`;
}

function dayReport(r: DayReport): string {
  const sold = r.products.reduce((a, p) => a + p.sold, 0);
  const demand = r.products.reduce((a, p) => a + p.demand, 0);
  const body = `
  <div class="report">
    <div class="receipt">
      <div class="receipt__title">Z-ОТЧЁТ · ДЕНЬ ${r.day}</div>
      <div class="receipt__sub">${WEEKDAYS_FULL[r.weekday]}${r.event ? ` · ${EVENT_BY_ID[r.event].icon} ${esc(EVENT_BY_ID[r.event].title)}` : ''}</div>
      <div class="receipt__sep"></div>
      ${r.products
        .filter((p) => p.demand > 0 || p.startStock > 0)
        .map((p) => {
          const def = PRODUCT_BY_ID[p.id];
          return `<div class="receipt__item"><span>${def.icon} ${esc(def.name)} ${p.sold}×${p.price}</span><span class="money">${fmtMoney(p.revenue)}</span></div>${
            p.lost || p.expired
              ? `<div class="receipt__note">${p.lost ? `не хватило ${p.lost}` : ''}${p.lost && p.expired ? ' · ' : ''}${p.expired ? `списано ${p.expired}` : ''}</div>`
              : ''
          }`;
        })
        .join('')}
      <div class="receipt__sep"></div>
      ${line('Выручка', r.revenue, 'is-strong')}
      ${line('Себестоимость проданного', -r.cogs)}
      ${r.writeOff ? line('Списания по сроку', -r.writeOff) : ''}
      ${r.shrinkage ? line('Недостача', -r.shrinkage) : ''}
      ${line('Аренда', -r.rent)}
      ${r.salary ? line('Зарплата', -r.salary) : ''}
      ${r.subscriptions ? line('Автоматизация', -r.subscriptions) : ''}
      <div class="receipt__sep receipt__sep--double"></div>
      ${line('Чистая прибыль', r.netProfit, r.netProfit < 0 ? 'is-strong is-bad' : 'is-strong is-good')}
      <div class="receipt__line muted"><span>Касса</span><span class="money">${fmtMoney(r.cashStart)} → ${fmtMoney(r.cashEnd)}</span></div>
    </div>
    <div class="report__side">
      <h3>Как прошёл день</h3>
      <ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <div class="kv small">
        <span>Продано</span><b>${sold} из ${demand} ед. спроса</b>
        <span>Удовлетворённость</span><b>${fmtPct(r.satisfaction.total)}</b>
        ${FACTORS.map((f) => `<span>· ${FACTOR_LABEL[f].toLowerCase()}</span><b>${fmtPct(r.satisfaction[f])} <span class="muted">× вес ${fmtNum(r.weightsUsed[f])}</span></b>`).join('')}
      </div>
    </div>
  </div>
  <section class="report__adapt">
    <h3>🧠 Адаптация: что изменилось и почему</h3>
    ${
      r.adaptation.length
        ? `<ul class="changes">${r.adaptation.map((c) => changeRow(c, false)).join('')}</ul>`
        : '<p class="muted small">Сегодня сигналы в пределах нормы — параметры не изменились.</p>'
    }
  </section>`;
  return shell(
    `Итоги дня ${r.day}: ${r.netProfit >= 0 ? 'прибыль' : 'убыток'} ${fmtMoney(r.netProfit)}`,
    body,
    `<button class="btn btn--ghost" data-action="goto-tab" data-id="adapt">Открыть вкладку «Адаптация»</button>
     <button class="btn btn--primary" data-action="close-modal" data-autofocus>Утро дня ${r.day + 1} →</button>`,
    'modal__dialog--wide',
  );
}

function weekReport(reports: DayReport[], ctx: ViewCtx): string {
  const sum = (f: (r: DayReport) => number) => reports.reduce((a, r) => a + f(r), 0);
  const changes = reports.flatMap((r) => r.adaptation);
  const byLabel = new Map<string, { first: (typeof changes)[number]; last: (typeof changes)[number]; n: number }>();
  for (const c of changes) {
    const e = byLabel.get(c.key);
    if (e) {
      e.last = c;
      e.n++;
    } else byLabel.set(c.key, { first: c, last: c, n: 1 });
  }
  const first = reports[0];
  const last = reports.at(-1)!;
  const body = `
  <div class="table-wrap"><table class="table table--compact">
    <thead><tr><th>День</th><th class="num">Выручка</th><th class="num">Прибыль</th><th class="num">Продано / спрос</th><th class="num">Списано</th><th class="num">Удовл.</th><th class="num">Адаптация</th></tr></thead>
    <tbody>${reports
      .map((r) => {
        const s = r.products.reduce((a, p) => a + p.sold, 0);
        const d = r.products.reduce((a, p) => a + p.demand, 0);
        return `<tr><td>${r.day} ${r.event ? EVENT_BY_ID[r.event].icon : ''}</td><td class="num money">${fmtMoney(r.revenue)}</td>
        <td class="num money ${r.netProfit < 0 ? 'is-bad' : 'is-good'}">${fmtMoney(r.netProfit)}</td><td class="num">${s} / ${d}</td>
        <td class="num">${r.products.reduce((a, p) => a + p.expired, 0)}</td><td class="num">${fmtPct(r.satisfaction.total)}</td><td class="num is-adapt">${r.adaptation.length}</td></tr>`;
      })
      .join('')}</tbody>
    <tfoot><tr><th>Итого</th><th class="num money">${fmtMoney(sum((r) => r.revenue))}</th><th class="num money">${fmtMoney(sum((r) => r.netProfit))}</th><th></th><th></th><th></th><th class="num is-adapt">${changes.length}</th></tr></tfoot>
  </table></div>
  <p class="small">Касса ${fmtMoney(first.cashStart)} → <b>${fmtMoney(last.cashEnd)}</b>. Лояльность ${fmtNum(first.loyaltyBefore)} → <b>${fmtNum(last.loyaltyAfter)}</b>.${ctx.game.status === 'bankrupt' ? ' <b class="is-bad">Перемотка остановлена: банкротство.</b>' : ''}</p>
  <section class="report__adapt">
    <h3>🧠 Адаптация за ${reports.length} ${plural(reports.length, 'день', 'дня', 'дней')}: итоговые сдвиги</h3>
    ${
      byLabel.size
        ? `<ul class="changes">${[...byLabel.values()]
            .map(
              ({ first: f, last: l, n }) => `<li class="change change--${l.group}">
              <div class="change__head"><b>${esc(l.label)}</b><span class="change__value">${esc(fmtValue(f.from))} → <b>${esc(fmtValue(l.to))}</b></span>${n > 1 ? `<span class="muted small">${n} ${plural(n, 'раз', 'раза', 'раз')}</span>` : ''}</div>
              <div class="change__why small"><span class="muted">Последний сигнал (день ${l.day}):</span> ${esc(l.signal)}</div></li>`,
            )
            .join('')}</ul>`
        : '<p class="muted small">Параметры не менялись.</p>'
    }
  </section>`;
  return shell(
    `Итоги ${reports.length} ${plural(reports.length, 'дня', 'дней', 'дней')}: дни ${first.day}–${last.day}`,
    body,
    `<button class="btn btn--ghost" data-action="goto-tab" data-id="books">Открыть «Учёт»</button>
     <button class="btn btn--primary" data-action="close-modal" data-autofocus>Продолжить</button>`,
    'modal__dialog--wide',
  );
}

function welcome(): string {
  return shell(
    'От ларька до торговой сети',
    `<p>Вы начинаете с ларька у остановки. Утром закупаете товар и ставите цены, днём покупатели решают, сколько купить, вечером приходит Z-отчёт.
    Чтобы вырасти до магазина, минимаркета и сети, нужно вкладываться в автоматизацию: касса, учёт, автозаказ, лояльность.</p>
    <p><b class="is-adapt">Игра подстраивается под вас.</b> Каждый вечер она меняет, что важно покупателям, какие цены они считают нормальными, как прогнозировать спрос и какие правила действуют.
    Каждое изменение видно в отчёте дня и во вкладке «Адаптация» вместе с данными, которые его вызвали.</p>
    <div class="mode-pick">
      <button class="mode" data-action="start" data-id="normal" data-autofocus>
        <b>Обычная игра</b><span>${fmtMoney(START_CASH.normal)} на старте. Путь до сети ≈ 35–40 игровых дней.</span>
      </button>
      <button class="mode mode--review" data-action="start" data-id="review">
        <b>Режим проверки</b><span>${fmtMoney(START_CASH.review)}: сразу купите автоматизацию, включите перемотку и посмотрите все экраны за пару минут.</span>
      </button>
    </div>`,
    '<span class="muted small">Прогресс и параметры адаптации сохраняются в браузере (localStorage).</span>',
  );
}

function resetAdaptation({ adapt }: ViewCtx): string {
  return shell(
    'Сбросить адаптацию?',
    `<p>Вернутся начальные значения: веса факторов покупателей, память о ценах, веса прогноза, страховой запас, правила дискаунтера и скидки поставщика.
    Будет отменено <b>${adapt.changes}</b> ${plural(adapt.changes, 'изменение', 'изменения', 'изменений')}.</p>
    <p>Магазин, деньги, товары и история продаж <b>не изменятся</b>. Журнал адаптации очистится.</p>`,
    `<button class="btn btn--ghost" data-action="close-modal" data-autofocus>Отмена</button>
     <button class="btn btn--danger" data-action="reset-adaptation">Сбросить адаптацию</button>`,
  );
}

function newGame({ adapt }: ViewCtx): string {
  return shell(
    'Начать новую игру?',
    `<p>Текущий магазин, деньги и история продаж будут удалены.</p>
    <label class="switch"><input type="checkbox" id="keep-adaptation" ${adapt.changes ? '' : 'disabled'}><span>Сохранить выученную адаптацию (${adapt.changes} ${plural(adapt.changes, 'изменение', 'изменения', 'изменений')}) — покупатели «помнят» прошлую игру</span></label>
    <div class="mode-pick">
      <button class="mode" data-action="new-game" data-id="normal"><b>Обычная игра</b><span>${fmtMoney(START_CASH.normal)} на старте</span></button>
      <button class="mode mode--review" data-action="new-game" data-id="review"><b>Режим проверки</b><span>${fmtMoney(START_CASH.review)} на старте</span></button>
    </div>`,
    `<button class="btn btn--ghost" data-action="close-modal" data-autofocus>Отмена</button>`,
  );
}

function help(): string {
  return shell(
    'Как играть',
    `<ol class="help">
      <li><b>Утро.</b> В «Торговом зале» закупите товар и поставьте цены. Под ценой видно, какую цену ждут покупатели и какой спрос будет при вашей.</li>
      <li><b>Смена.</b> Кнопка «Открыть смену» проводит день: покупатели приходят, покупают, остаток портится по сроку, вечером списываются аренда, зарплата и абонплата.</li>
      <li><b>Отчёт.</b> Z-отчёт показывает выручку, расходы, дефициты и списания и <span class="is-adapt">изменения адаптации</span> с данными, которые к ним привели.</li>
      <li><b>Развитие.</b> Покупайте автоматизацию и переходите на следующую стадию. На каждой стадии больше покупателей и товаров, но выше расходы.</li>
      <li><b>Адаптация.</b> Вкладка показывает все параметры, которые игра подстроила под вас, их начальные значения и журнал. Кнопка «Сбросить адаптацию» возвращает начальные параметры, не трогая магазин.</li>
    </ol>
    <p class="small muted">Банкротство — касса в минусе ${RULES.bankruptAfterNegativeDays} дня подряд. Победа — стадия «Торговая сеть».</p>`,
    `<button class="btn btn--primary" data-action="close-modal" data-autofocus>Понятно</button>`,
  );
}
