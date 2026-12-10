// Прогноз спроса для автозаказа: смесь трёх простых прогнозов с адаптивными весами.

import { expectedDemand } from './demand.ts';
import { productDef, stockOf } from './state.ts';
import type { AdaptationState, DayReport, ForecastWeights, GameState, ProductId } from './types.ts';

export type ForecastComponents = ForecastWeights;

export const COMPONENT_LABEL: Record<keyof ForecastWeights, string> = {
  lastDay: 'Вчерашний спрос',
  avg7: 'Среднее за 7 дней',
  sameWeekday: 'Тот же день недели',
};

export const COMPONENT_KEYS: (keyof ForecastWeights)[] = ['lastDay', 'avg7', 'sameWeekday'];

export function demandOn(history: DayReport[], id: ProductId, day: number): number | undefined {
  const report = history.find((r) => r.day === day);
  return report?.products.find((p) => p.id === id)?.demand;
}

/** Три прогноза на день `day` по истории до него. `fallback` — если истории нет. */
export function forecastComponents(
  history: DayReport[],
  id: ProductId,
  day: number,
  fallback: number,
): ForecastComponents {
  const recent: number[] = [];
  for (let d = day - 7; d < day; d++) {
    const v = demandOn(history, id, d);
    if (v !== undefined) recent.push(v);
  }
  const lastDay = demandOn(history, id, day - 1) ?? fallback;
  const avg7 = recent.length ? recent.reduce((s, v) => s + v, 0) / recent.length : fallback;
  const sameWeekday = demandOn(history, id, day - 7) ?? avg7;
  return { lastDay, avg7, sameWeekday };
}

export function combineForecast(c: ForecastComponents, w: ForecastWeights): number {
  return c.lastDay * w.lastDay + c.avg7 * w.avg7 + c.sameWeekday * w.sameWeekday;
}

/** Прогноз спроса на текущий день игры. */
export function forecastDemand(game: GameState, adapt: AdaptationState, id: ProductId): number {
  const fallback = expectedDemand(game, adapt, id);
  const c = forecastComponents(game.history, id, game.day, fallback);
  return combineForecast(c, adapt.forecast);
}

export interface Recommendation {
  forecast: number;
  safety: number;
  target: number;
  stock: number;
  qty: number;
}

/** Сколько закупить: прогноз × (1 + страховой запас) − остаток. */
export function recommendOrder(game: GameState, adapt: AdaptationState, id: ProductId): Recommendation {
  const def = productDef(id);
  const forecast = forecastDemand(game, adapt, id);
  const safety = def.shelfLife === null ? adapt.safety.durable : adapt.safety.perishable;
  const target = Math.ceil(forecast * (1 + safety));
  const stock = stockOf(game, id);
  return { forecast, safety, target, stock, qty: Math.max(0, target - stock) };
}

/** WAPE: сумма абсолютных ошибок / сумма факта. */
export function wape(pairs: { predicted: number; actual: number }[]): number {
  const actual = pairs.reduce((s, p) => s + p.actual, 0);
  if (actual <= 0) return 0;
  return pairs.reduce((s, p) => s + Math.abs(p.predicted - p.actual), 0) / actual;
}
