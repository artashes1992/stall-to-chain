import { missingRequirements } from '../../game/actions.ts';
import { AUTOMATIONS, AUTOMATION_BY_ID, PRODUCTS, STAGES } from '../../game/data.ts';
import { fmtMoney, has } from '../../game/state.ts';
import { esc, type ViewCtx } from '../html.ts';

export function growthView({ game }: ViewCtx): string {
  return `
  <section class="panel">
    <h3 class="panel__title">Путь от ларька до сети</h3>
    <p class="muted">Каждая следующая стадия требует денег и автоматизации: чем больше оборот, тем меньше вы успеваете делать руками.</p>
    <div class="ladder">
      ${STAGES.map((s, i) => {
        const state = i < game.stage ? 'done' : i === game.stage ? 'current' : i === game.stage + 1 ? 'next' : 'locked';
        const missing = missingRequirements(game, s.requires);
        const newProducts = PRODUCTS.filter((p) => p.stage === i);
        const canBuy = state === 'next' && !missing.length && game.cash >= s.cost && game.status !== 'bankrupt';
        return `
        <article class="step step--${state}">
          <div class="step__icon">${s.icon}</div>
          <div class="step__body">
            <div class="step__name"><b>${esc(s.name)}</b>${state === 'current' ? ' <span class="tag tag--good">сейчас</span>' : state === 'done' ? ' <span class="tag">пройдено</span>' : ''}</div>
            <p class="small">${esc(s.description)}</p>
            <div class="step__facts small">
              <span>поток ×${s.traffic}</span><span>аренда ${fmtMoney(s.rent)}/день</span>${s.salary ? `<span>зарплата ${fmtMoney(s.salary)}/день</span>` : ''}
              ${newProducts.length ? `<span>товары: ${newProducts.map((p) => p.icon).join(' ')}</span>` : ''}
            </div>
            ${
              i > 0 && state !== 'done' && state !== 'current'
                ? `<div class="step__req small">
                    ${s.requires.map((r) => `<span class="req ${has(game, r) ? 'req--ok' : 'req--no'}">${has(game, r) ? '✓' : '✗'} ${esc(AUTOMATION_BY_ID[r].name)}</span>`).join('')}
                    <span class="req ${game.cash >= s.cost ? 'req--ok' : 'req--no'}">${game.cash >= s.cost ? '✓' : '✗'} ${fmtMoney(s.cost)}</span>
                  </div>`
                : ''
            }
          </div>
          ${state === 'next' ? `<button class="btn ${canBuy ? 'btn--primary' : ''}" data-action="upgrade" ${canBuy ? '' : 'disabled'}>Перейти за ${fmtMoney(s.cost)}</button>` : ''}
        </article>`;
      }).join('')}
    </div>
  </section>

  <section class="panel">
    <h3 class="panel__title">Автоматизация</h3>
    <div class="auto-grid">
      ${AUTOMATIONS.map((a) => {
        const owned = has(game, a.id);
        const missing = missingRequirements(game, a.requires);
        const affordable = game.cash >= a.cost;
        return `
        <article class="auto ${owned ? 'auto--owned' : ''}">
          <header class="auto__head"><span class="auto__icon">${a.icon}</span><div><b>${esc(a.name)}</b><div class="muted small">${esc(a.description)}</div></div></header>
          <ul class="auto__effects small">${a.effects.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
          <div class="auto__foot">
            <span class="small">${fmtMoney(a.cost)} + ${fmtMoney(a.daily)}/день</span>
            ${
              owned
                ? '<span class="tag tag--good">✓ работает</span>'
                : missing.length
                  ? `<span class="tag">сначала: ${missing.map((m) => esc(AUTOMATION_BY_ID[m].name)).join(', ')}</span>`
                  : `<button class="btn ${affordable ? 'btn--primary' : ''} btn--sm" data-action="buy-automation" data-id="${a.id}" ${affordable && game.status !== 'bankrupt' ? '' : 'disabled'}>Купить</button>`
            }
          </div>
        </article>`;
      }).join('')}
    </div>
  </section>`;
}
