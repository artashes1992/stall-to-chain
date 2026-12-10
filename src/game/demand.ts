// Модель спроса. Здесь видно, как адаптивные параметры влияют на поведение покупателей.

import { EVENT_BY_ID, INITIAL_WEIGHTS, RULES, WEEKDAYS_FULL, WEEKDAY_FACTOR } from './data.ts';
import { clamp, has, productDef, stageDef, weekdayOf } from './state.ts';
import type { AdaptationState, GameState, ProductId } from './types.ts';

/** Цена, которую покупатели считают нормальной, с учётом конкурента. */
export function effectiveRef(adapt: AdaptationState, id: ProductId): number {
  const ref = adapt.priceMemory[id].ref;
  return adapt.competitor.active ? ref * RULES.competitor.refFactor : ref;
}

/**
 * Итоговая эластичность товара:
 * базовая × чувствительность (память о повышениях) × (вес цены / начальный вес цены).
 */
export function effectiveElasticity(adapt: AdaptationState, id: ProductId): number {
  const def = productDef(id);
  const mem = adapt.priceMemory[id];
  return def.elasticity * mem.sensitivity * (adapt.weights.price / INITIAL_WEIGHTS.price);
}

/** Во сколько раз цена меняет спрос: exp(−эластичность × (цена/ожидаемая − 1)). */
export function priceMultiplier(adapt: AdaptationState, id: ProductId, price: number): number {
  const idx = price / effectiveRef(adapt, id);
  return clamp(Math.exp(-effectiveElasticity(adapt, id) * (idx - 1)), 0.02, 3);
}

export interface TrafficPart {
  label: string;
  value: number;
}

/** Из чего складывается поток покупателей сегодня. Показывается в отчёте дня. */
export function trafficParts(game: GameState, adapt: AdaptationState): TrafficPart[] {
  const stage = stageDef(game);
  const wd = weekdayOf(game.day);
  const parts: TrafficPart[] = [
    { label: stage.short, value: stage.traffic },
    { label: `лояльность`, value: game.loyalty },
    { label: WEEKDAYS_FULL[wd], value: WEEKDAY_FACTOR[wd] },
  ];
  if (has(game, 'register')) parts.push({ label: 'оплата картой', value: 1.05 });
  if (has(game, 'loyalty')) parts.push({ label: 'программа лояльности', value: 1.08 });
  if (adapt.competitor.active) parts.push({ label: 'дискаунтер рядом', value: RULES.competitor.traffic });
  if (game.event) {
    const ev = EVENT_BY_ID[game.event];
    if (ev.traffic !== 1) parts.push({ label: ev.title.toLowerCase(), value: ev.traffic });
  }
  return parts;
}

export function trafficMultiplier(game: GameState, adapt: AdaptationState): number {
  return trafficParts(game, adapt).reduce((m, p) => m * p.value, 1);
}

/** Ожидаемый (средний) спрос на товар сегодня при заданной цене, без случайного шума. */
export function expectedDemand(game: GameState, adapt: AdaptationState, id: ProductId, price?: number): number {
  const def = productDef(id);
  if (def.stage > game.stage) return 0;
  const p = price ?? game.products[id].price;
  const eventFactor = game.event ? (EVENT_BY_ID[game.event].products[id] ?? 1) : 1;
  return def.baseDemand * trafficMultiplier(game, adapt) * eventFactor * priceMultiplier(adapt, id, p);
}

/** Реальный спрос дня: ожидаемый ± 15% случайного шума. */
export function sampleDemand(mean: number, rnd: number): number {
  return Math.max(0, Math.round(mean * (0.85 + 0.3 * rnd)));
}
