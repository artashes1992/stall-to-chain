import { PRODUCT_BY_ID } from '../../game/data.ts';
import { fmtMoney, fmtPct, has, stockValue } from '../../game/state.ts';
import type { LedgerKind } from '../../game/types.ts';
import { esc, revenueChart, type ViewCtx } from '../html.ts';

const KIND_LABEL: Record<LedgerKind, string> = {
  start: 'капитал',
  purchase: 'закупка',
  sales: 'выручка',
  rent: 'аренда',
  salary: 'зарплата',
  subscription: 'абонплата',
  shrinkage: 'недостача',
  automation: 'автоматизация',
  upgrade: 'развитие',
};

export function accountingView({ game }: ViewCtx): string {
  const last7 = game.history.slice(-7);
  const sum = (f: (r: (typeof last7)[number]) => number) => last7.reduce((a, r) => a + f(r), 0);
  const revenue7 = sum((r) => r.revenue);
  const profit7 = sum((r) => r.netProfit);
  const writeOff7 = sum((r) => r.writeOff);
  const gross7 = sum((r) => r.grossProfit);
  const stock = stockValue(game);
  return `
  <div class="kpis">
    <div class="kpi"><span class="kpi__label">Деньги в кассе</span><span class="kpi__value money" data-watch="cash2">${fmtMoney(game.cash)}</span></div>
    <div class="kpi"><span class="kpi__label">Товар на складе (по закупке)</span><span class="kpi__value money">${fmtMoney(stock)}</span></div>
    <div class="kpi"><span class="kpi__label">Выручка за 7 дней</span><span class="kpi__value money">${fmtMoney(revenue7)}</span></div>
    <div class="kpi"><span class="kpi__label">Чистая прибыль за 7 дней</span><span class="kpi__value money ${profit7 < 0 ? 'is-bad' : 'is-good'}">${fmtMoney(profit7)}</span></div>
    <div class="kpi"><span class="kpi__label">Валовая маржа</span><span class="kpi__value">${revenue7 ? fmtPct(gross7 / revenue7) : '—'}</span></div>
    <div class="kpi"><span class="kpi__label">Списания за 7 дней</span><span class="kpi__value money ${writeOff7 ? 'is-warn' : ''}">${fmtMoney(writeOff7)}</span></div>
  </div>

  <section class="panel">
    <h3 class="panel__title">Выручка и чистая прибыль по дням</h3>
    <div class="legend small"><span class="legend__bar"></span> выручка <span class="legend__line"></span> чистая прибыль</div>
    ${revenueChart(game.history.slice(-21))}
  </section>

  <section class="panel">
    <h3 class="panel__title">Отчёт о прибылях и убытках</h3>
    ${pnlTable(game.history.slice(-10).reverse())}
  </section>

  <section class="panel">
    <h3 class="panel__title">Товары за 7 дней ${has(game, 'accounting') ? '' : '<span class="tag">нужна учётная программа</span>'}</h3>
    ${has(game, 'accounting') ? productTable(last7) : `<p class="muted">В тетрадке видно только общую выручку. Учётная программа покажет, какие товары приносят деньги, где теряется спрос и что уходит в списание.</p>`}
  </section>

  <section class="panel">
    <h3 class="panel__title">Журнал операций по кассе</h3>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>День</th><th>Операция</th><th>Тип</th><th class="num">Сумма</th><th class="num">Остаток</th></tr></thead>
      <tbody>
      ${game.ledger
        .slice(-40)
        .reverse()
        .map(
          (e) => `<tr><td>${e.day}</td><td>${esc(e.text)}</td><td><span class="tag tag--${e.kind}">${KIND_LABEL[e.kind]}</span></td>
            <td class="num money ${e.amount < 0 ? 'is-bad' : 'is-good'}">${e.amount > 0 ? '+' : ''}${fmtMoney(e.amount)}</td><td class="num money">${fmtMoney(e.balance)}</td></tr>`,
        )
        .join('')}
      </tbody>
    </table></div>
  </section>`;
}

function pnlTable(rows: ViewCtx['game']['history']): string {
  if (!rows.length) return '<p class="muted">Отчёт появится после первой смены.</p>';
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>День</th><th class="num">Выручка</th><th class="num">Себестоимость</th><th class="num">Валовая прибыль</th>
    <th class="num">Аренда и зарплата</th><th class="num">Автоматизация</th><th class="num">Списания</th><th class="num">Недостача</th><th class="num">Чистая прибыль</th></tr></thead>
    <tbody>${rows
      .map(
        (r) => `<tr>
        <td>${r.day}</td>
        <td class="num money">${fmtMoney(r.revenue)}</td>
        <td class="num money">${fmtMoney(-r.cogs)}</td>
        <td class="num money">${fmtMoney(r.grossProfit)}</td>
        <td class="num money">${fmtMoney(-(r.rent + r.salary))}</td>
        <td class="num money">${fmtMoney(-r.subscriptions)}</td>
        <td class="num money ${r.writeOff ? 'is-warn' : ''}">${fmtMoney(-r.writeOff)}</td>
        <td class="num money ${r.shrinkage ? 'is-warn' : ''}">${fmtMoney(-r.shrinkage)}</td>
        <td class="num money ${r.netProfit < 0 ? 'is-bad' : 'is-good'}"><b>${fmtMoney(r.netProfit)}</b></td></tr>`,
      )
      .join('')}</tbody></table></div>`;
}

function productTable(reports: ViewCtx['game']['history']): string {
  if (!reports.length) return '<p class="muted">Данных пока нет.</p>';
  const agg = new Map<string, { sold: number; demand: number; lost: number; expired: number; revenue: number; cogs: number; expiredCost: number }>();
  for (const r of reports) {
    for (const p of r.products) {
      const a = agg.get(p.id) ?? { sold: 0, demand: 0, lost: 0, expired: 0, revenue: 0, cogs: 0, expiredCost: 0 };
      a.sold += p.sold;
      a.demand += p.demand;
      a.lost += p.lost;
      a.expired += p.expired;
      a.revenue += p.revenue;
      a.cogs += p.cogs;
      a.expiredCost += p.expiredCost;
      agg.set(p.id, a);
    }
  }
  const totalGross = [...agg.values()].reduce((s, a) => s + a.revenue - a.cogs - a.expiredCost, 0) || 1;
  const rows = [...agg.entries()].sort((a, b) => b[1].revenue - b[1].cogs - (a[1].revenue - a[1].cogs));
  return `<div class="table-wrap"><table class="table">
    <thead><tr><th>Товар</th><th class="num">Продано</th><th class="num">Спрос</th><th class="num">Упущено</th><th class="num">Списано</th>
    <th class="num">Выручка</th><th class="num">Прибыль после списаний</th><th class="num">Доля прибыли</th></tr></thead>
    <tbody>${rows
      .map(([id, a]) => {
        const def = PRODUCT_BY_ID[id];
        const gross = a.revenue - a.cogs - a.expiredCost;
        return `<tr><td>${def.icon} ${esc(def.name)}</td><td class="num">${a.sold}</td><td class="num">${a.demand}</td>
          <td class="num ${a.lost ? 'is-bad' : ''}">${a.lost}</td><td class="num ${a.expired ? 'is-warn' : ''}">${a.expired}</td>
          <td class="num money">${fmtMoney(a.revenue)}</td><td class="num money">${fmtMoney(gross)}</td><td class="num">${fmtPct(gross / totalGross)}</td></tr>`;
      })
      .join('')}</tbody></table></div>`;
}
