import type { FactorEvidence } from '../src/game/adaptation.ts';
import { FACTORS } from '../src/game/data.ts';
import { createAdaptation, createGame } from '../src/game/state.ts';
import type { Factor } from '../src/game/types.ts';

export function fresh(seed = 42, mode: 'normal' | 'review' = 'normal') {
  return { game: createGame(mode, seed), adapt: createAdaptation() };
}

/** Данные для адаптации весов: удовлетворённость по факторам, остальные — 100%. */
export function evidence(sat: Partial<Record<Factor, number>>): FactorEvidence {
  const full = Object.fromEntries(FACTORS.map((f) => [f, sat[f] ?? 1])) as Record<Factor, number>;
  const details = Object.fromEntries(FACTORS.map((f) => [f, `данные по ${f}`])) as Record<Factor, string>;
  return { sat: full, details };
}

export function sum(values: object): number {
  return (Object.values(values) as number[]).reduce((s, v) => s + v, 0);
}
