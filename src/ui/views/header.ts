import { EVENT_BY_ID, RULES, STAGES, WEEKDAYS_FULL } from '../../game/data.ts';
import { dailyFixedCosts, fmtMoney, fmtNum, fmtPct, has, weekdayOf } from '../../game/state.ts';
import { esc, type ViewCtx } from '../html.ts';
import { plural } from '../../game/simulate.ts';

export function headerView({ game }: ViewCtx): string {
  const wd = WEEKDAYS_FULL[weekdayOf(game.day)];
  const loyaltyTone = game.loyalty >= 1.1 ? 'good' : game.loyalty < 0.9 ? 'bad' : '';
  return `
  <div class="topbar__brand">
    <span class="logo" aria-hidden="true">${STAGES[game.stage].icon}</span>
    <div>
      <div class="topbar__title">От ларька до сети</div>
      <div class="topbar__sub">${esc(STAGES[game.stage].name)}${game.mode === 'review' ? ' · режим проверки' : ''}</div>
    </div>
  </div>
  <ol class="stages" aria-label="Стадии развития">
    ${STAGES.map(
      (s, i) => `<li class="stages__item ${i < game.stage ? 'is-done' : ''} ${i === game.stage ? 'is-current' : ''}" title="${esc(s.name)}">
        <span class="stages__icon">${s.icon}</span><span class="stages__name">${esc(s.short)}</span></li>`,
    ).join('')}
  </ol>
  <div class="topbar__stats">
    <div class="stat"><span class="stat__label">День</span><span class="stat__value" data-watch="day">${game.day} · ${wd}</span></div>
    <div class="stat"><span class="stat__label">Касса</span><span class="stat__value money ${game.cash < 0 ? 'is-bad' : ''}" data-watch="cash">${fmtMoney(game.cash)}</span></div>
    <div class="stat" title="Множитель потока покупателей. Растёт, когда покупатели довольны, и падает, когда нет.">
      <span class="stat__label">Лояльность</span><span class="stat__value is-${loyaltyTone}" data-watch="loyalty">×${fmtNum(game.loyalty)}</span>
    </div>
  </div>
  <div class="topbar__actions">
    <button class="btn btn--ghost btn--sm" data-action="help" title="Как играть">?</button>
    <button class="btn btn--ghost btn--sm" data-action="ask-reset-adaptation">Сбросить адаптацию</button>
    <button class="btn btn--ghost btn--sm" data-action="ask-new-game">Новая игра</button>
  </div>`;
}

/** Баннеры над вкладками: событие дня, конкурент, предупреждения. */
export function bannersView({ game, adapt, ui }: ViewCtx): string {
  const out: string[] = [];
  if (!ui.storageOk) {
    out.push(
      `<div class="banner banner--warn">⚠️ Браузер не даёт сохранять данные (приватный режим или запрет cookies). Играть можно, но после перезагрузки прогресс и адаптация пропадут.</div>`,
    );
  }
  if (game.status === 'bankrupt') {
    out.push(
      `<div class="banner banner--bad">💸 Банкротство: касса ${RULES.bankruptAfterNegativeDays} дня подряд в минусе. <button class="btn btn--sm" data-action="ask-new-game">Начать заново</button></div>`,
    );
  }
  if (game.status === 'won') {
    out.push(
      `<div class="banner banner--win">🏆 Вы построили торговую сеть за ${game.wonOnDay} ${plural(game.wonOnDay ?? 0, 'день', 'дня', 'дней')}. Можно играть дальше.</div>`,
    );
  }
  if (game.event) {
    const ev = EVENT_BY_ID[game.event];
    out.push(`<div class="banner banner--event">${ev.icon} <b>Сегодня: ${esc(ev.title)}.</b> ${esc(ev.description)}</div>`);
  }
  const c = adapt.competitor;
  if (c.active) {
    out.push(
      `<div class="banner banner--adapt"><span class="tag tag--adapt">правило</span> 🏷️ <b>Рядом работает дискаунтер</b> (с дня ${c.since}): покупателей −15%, ожидаемые цены −5%. Он уйдёт, если ${RULES.competitor.lowDays} дня подряд держать цены не выше рынка (сейчас ${c.lowStreak} из ${RULES.competitor.lowDays}).</div>`,
    );
  } else if (c.highStreak > 0) {
    out.push(
      `<div class="banner banner--warn"><span class="tag tag--adapt">правило</span> Ваши цены выше рынка на 12% и больше уже ${c.highStreak} ${c.highStreak === 1 ? 'день' : 'дня'} подряд. После ${RULES.competitor.highDays}-го рядом откроется дискаунтер.</div>`,
    );
  }
  if (game.negativeDays > 0 && game.status !== 'bankrupt') {
    out.push(
      `<div class="banner banner--bad">Касса в минусе ${game.negativeDays} ${game.negativeDays === 1 ? 'день' : 'дня'} подряд. На ${RULES.bankruptAfterNegativeDays}-й — банкротство.</div>`,
    );
  }
  return out.join('');
}

export function footerView({ game }: ViewCtx): string {
  const fixed = dailyFixedCosts(game);
  const wd = WEEKDAYS_FULL[weekdayOf(game.day)];
  const disabled = game.status === 'bankrupt' ? 'disabled' : '';
  const canFf = has(game, 'autoorder');
  return `
  <div class="footer__info">
    <b>Вечером спишется ${fmtMoney(fixed.total)}</b>: аренда ${fmtMoney(fixed.rent)}${fixed.salary ? `, зарплата ${fmtMoney(fixed.salary)}` : ''}${fixed.subscriptions ? `, автоматизация ${fmtMoney(fixed.subscriptions)}` : ''}${has(game, 'register') ? '' : `, недостача ≈ ${fmtPct(RULES.shrinkage.withoutRegister)} выручки`}.
    Закуплено сегодня на ${fmtMoney(game.today.spent)}.
  </div>
  <div class="footer__buttons">
    <button class="btn btn--ghost" data-action="run-week" ${canFf && !disabled ? '' : 'disabled'} title="${canFf ? 'Провести 7 дней подряд: закупки сделает автозаказ' : 'Перемотка доступна после покупки автозаказа'}">⏩ 7 дней</button>
    <button class="btn btn--primary btn--lg" data-action="run-day" ${disabled}>Открыть смену: день ${game.day}, ${wd} →</button>
  </div>`;
}
