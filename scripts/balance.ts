// Проверка баланса: бот играет по разумной стратегии на нескольких сидах
// и печатает, на какой день он доходит до каждой стадии.
// Запуск: npm run balance  (Node 24 исполняет TypeScript без сборки)

import { buyAutomation, buyProduct, buyRecommended, upgradeStage, nextStage } from '../src/game/actions.ts';
import { AUTOMATION_BY_ID, STAGES } from '../src/game/data.ts';
import { recommendOrder } from '../src/game/forecast.ts';
import { runDay } from '../src/game/simulate.ts';
import { createAdaptation, createGame, has, unlockedProducts } from '../src/game/state.ts';
import type { AdaptationState, AutomationId, GameState } from '../src/game/types.ts';

const ORDER: AutomationId[] = ['register', 'accounting', 'autoorder', 'loyalty'];

function botMorning(game: GameState, adapt: AdaptationState, buffer: number) {
  // Покупаем автоматизацию и стадии, если после покупки остаётся запас на закупки.
  for (let changed = true; changed; ) {
    changed = false;
    const next = nextStage(game);
    if (next && next.requires.every((r) => has(game, r)) && game.cash - next.cost > buffer) {
      changed = upgradeStage(game).ok;
      continue;
    }
    const want = ORDER.find((id) => !has(game, id) && (!next || next.requires.includes(id) || id === 'register'));
    if (want && AUTOMATION_BY_ID[want].requires.every((r) => has(game, r)) && game.cash - AUTOMATION_BY_ID[want].cost > buffer) {
      changed = buyAutomation(game, want).ok;
    }
  }
  if (has(game, 'autoorder')) {
    if (!game.autoBuy) buyRecommended(game, adapt);
    return;
  }
  for (const def of unlockedProducts(game)) {
    const rec = recommendOrder(game, adapt, def.id);
    const qty = Math.max(0, Math.ceil(rec.forecast * 1.1) - rec.stock);
    if (qty > 0) buyProduct(game, adapt, def.id, Math.min(qty, Math.floor(game.cash / def.cost)), { silent: true });
  }
}

function play(seed: number, maxDays = 80) {
  const game = createGame('normal', seed);
  const adapt = createAdaptation();
  const reached: Record<string, number> = {};
  const profits: number[] = [];
  while (game.day <= maxDays && game.status === 'playing') {
    const buffer = Math.max(3000, (game.history.at(-1)?.purchases ?? 3000) * 1.5);
    botMorning(game, adapt, buffer);
    if (!reached[STAGES[game.stage].id]) reached[STAGES[game.stage].id] = game.day;
    const r = runDay(game, adapt);
    profits.push(r.netProfit);
  }
  if (game.status === 'won') reached.chain3 = game.wonOnDay ?? game.day;
  return { reached, game, adapt, profits };
}

const seeds = Array.from({ length: 12 }, (_, i) => 1000 + i * 7919);
const rows = seeds.map((s) => play(s));
const pad = (v: unknown, n = 10) => String(v).padStart(n);
console.log(['seed', ...STAGES.map((s) => s.id), 'status', 'cash'].map((h) => pad(h)).join(''));
rows.forEach((r, i) => {
  console.log(
    [seeds[i], ...STAGES.map((s) => r.reached[s.id] ?? '-'), r.game.status, r.game.cash].map((v) => pad(v)).join(''),
  );
});
const first = rows[0];
console.log('\nВеса покупателей:', first.adapt.weights);
console.log('Веса прогноза:', first.adapt.forecast, 'ошибки:', first.adapt.forecastErrors);
console.log('Страховой запас:', first.adapt.safety, 'поставщик:', first.adapt.supplier);
console.log('Лояльность:', first.game.loyalty, 'изменений адаптации:', first.adapt.changes);
const byStage: Record<number, number[]> = {};
first.game.history.forEach((h) => (byStage[h.stage] ??= []).push(h.netProfit));
for (const [st, arr] of Object.entries(byStage)) {
  console.log(`Стадия ${st}: дней ${arr.length}, средняя прибыль ${Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)}`);
}
const last = first.game.history.at(-1)!;
console.log('Последний день:', { revenue: last.revenue, net: last.netProfit, writeOff: last.writeOff, sat: last.satisfaction });
