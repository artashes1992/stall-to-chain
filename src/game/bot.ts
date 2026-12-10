// Бот для проверки баланса: играет по простой разумной стратегии.
// Используется скриптом scripts/balance.ts и тестом баланса.

import { buyAutomation, buyProduct, buyRecommended, nextStage, upgradeStage } from './actions.ts';
import { AUTOMATION_BY_ID, STAGES } from './data.ts';
import { recommendOrder } from './forecast.ts';
import { runDay } from './simulate.ts';
import { createAdaptation, createGame, has, unlockedProducts } from './state.ts';
import type { AdaptationState, AutomationId, GameState } from './types.ts';

const ORDER: AutomationId[] = ['register', 'accounting', 'autoorder', 'loyalty'];

/** Утро бота: покупает автоматизацию и стадии с запасом денег, затем закупает товар. */
export function botMorning(game: GameState, adapt: AdaptationState, buffer: number): void {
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

export interface BotRun {
  /** День, когда бот впервые открыл смену на каждой стадии. */
  reached: Record<string, number>;
  game: GameState;
  adapt: AdaptationState;
  profits: number[];
}

/** Играет обычную игру с заданным сидом, пока не победит, не обанкротится или не кончатся дни. */
export function playBot(seed: number, maxDays = 80): BotRun {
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
