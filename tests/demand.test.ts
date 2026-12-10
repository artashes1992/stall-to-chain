import { describe, expect, it } from 'vitest';
import { RULES } from '../src/game/data.ts';
import {
  effectiveElasticity,
  effectiveRef,
  expectedDemand,
  priceMultiplier,
  sampleDemand,
  trafficParts,
} from '../src/game/demand.ts';
import { fresh } from './helpers.ts';

describe('модель спроса', () => {
  it('при ожидаемой цене множитель цены равен 1, выше цены — спрос ниже', () => {
    const { game, adapt } = fresh();
    expect(priceMultiplier(adapt, 'bread', 50)).toBeCloseTo(1, 10);
    const cheap = expectedDemand(game, adapt, 'bread', 45);
    const normal = expectedDemand(game, adapt, 'bread', 50);
    const pricey = expectedDemand(game, adapt, 'bread', 60);
    expect(cheap).toBeGreaterThan(normal);
    expect(normal).toBeGreaterThan(pricey);
  });

  it('эластичность растёт вместе с чувствительностью и весом цены', () => {
    const { adapt } = fresh();
    const base = effectiveElasticity(adapt, 'milk');
    adapt.priceMemory.milk.sensitivity = 1.5;
    expect(effectiveElasticity(adapt, 'milk')).toBeCloseTo(base * 1.5, 10);
    adapt.weights.price = 0.7;
    expect(effectiveElasticity(adapt, 'milk')).toBeCloseTo(base * 1.5 * 2, 10);
  });

  it('дискаунтер рядом снижает ожидаемую цену и поток покупателей', () => {
    const { game, adapt } = fresh();
    const before = expectedDemand(game, adapt, 'water');
    adapt.competitor.active = true;
    expect(effectiveRef(adapt, 'water')).toBeCloseTo(45 * RULES.competitor.refFactor, 10);
    expect(trafficParts(game, adapt).map((p) => p.label)).toContain('дискаунтер рядом');
    expect(expectedDemand(game, adapt, 'water')).toBeLessThan(before * RULES.competitor.traffic);
  });

  it('товары следующих стадий в ларьке не продаются', () => {
    const { game, adapt } = fresh();
    expect(expectedDemand(game, adapt, 'cheese')).toBe(0);
  });

  it('случайный шум спроса укладывается в ±15%', () => {
    expect(sampleDemand(100, 0)).toBe(85);
    expect(sampleDemand(100, 0.5)).toBe(100);
    expect(sampleDemand(100, 0.999)).toBe(115);
    expect(sampleDemand(0, 0.7)).toBe(0);
  });
});
