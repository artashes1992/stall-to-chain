import { describe, expect, it } from 'vitest';
import {
  adaptCompetitor,
  adaptForecast,
  adaptPriceMemory,
  adaptSafety,
  adaptSupplier,
  adaptWeights,
  normalizeBounded,
  recordChanges,
  resetAdaptation,
  tierForVolume,
  type SafetyEvidence,
} from '../src/game/adaptation.ts';
import { INITIAL_FORECAST, INITIAL_SAFETY, INITIAL_WEIGHTS, RULES } from '../src/game/data.ts';
import { createAdaptation } from '../src/game/state.ts';
import { evidence, sum } from './helpers.ts';

describe('нормировка весов', () => {
  it('даёт сумму 1 и держит каждый вес в границах', () => {
    const out = normalizeBounded({ a: 5, b: 0.001, c: 0.3, d: 0.2 }, 0.05, 0.6);
    expect(sum(out)).toBeCloseTo(1, 9);
    for (const v of Object.values(out)) {
      expect(v).toBeGreaterThanOrEqual(0.05 - 1e-12);
      expect(v).toBeLessThanOrEqual(0.6 + 1e-12);
    }
  });
});

describe('1. веса факторов покупателей', () => {
  it('вес фактора, по которому магазин подвёл, растёт, остальные снижаются', () => {
    const adapt = createAdaptation();
    const changes = adaptWeights(adapt, 1, evidence({ availability: 0.5 }));
    expect(adapt.weights.availability).toBeCloseTo(0.345, 3);
    expect(adapt.weights.price).toBeLessThan(INITIAL_WEIGHTS.price);
    expect(adapt.weights.assortment).toBeLessThan(INITIAL_WEIGHTS.assortment);
    expect(sum(adapt.weights)).toBeCloseTo(1, 2);
    const avail = changes.find((c) => c.key === 'weights.availability');
    expect(avail).toMatchObject({ from: 0.3, to: adapt.weights.availability, group: 'customers' });
    expect(avail!.signal).toContain('хуже среднего');
    expect(avail!.signal).toContain('данные по availability');
  });

  it('при постоянных провалах вес упирается в 0,6, а не растёт бесконечно', () => {
    const adapt = createAdaptation();
    for (let d = 1; d <= 100; d++) adaptWeights(adapt, d, evidence({ availability: 0 }));
    expect(adapt.weights.availability).toBeCloseTo(RULES.weights.max, 2);
    for (const w of Object.values(adapt.weights)) expect(w).toBeGreaterThanOrEqual(RULES.weights.min - 0.001);
    expect(sum(adapt.weights)).toBeCloseTo(1, 2);
  });

  it('когда всё в порядке, веса возвращаются к начальным', () => {
    const adapt = createAdaptation();
    adapt.weights = { price: 0.15, availability: 0.55, freshness: 0.1, assortment: 0.2 };
    for (let d = 1; d <= 60; d++) adaptWeights(adapt, d, evidence({}));
    for (const [f, w] of Object.entries(adapt.weights)) {
      expect(w).toBeCloseTo(INITIAL_WEIGHTS[f as keyof typeof INITIAL_WEIGHTS], 1);
    }
  });

  it('мелкие сдвиги не засоряют журнал', () => {
    const adapt = createAdaptation();
    expect(adaptWeights(adapt, 1, evidence({}))).toEqual([]);
  });
});

describe('2. память покупателей о ценах', () => {
  it('резкое повышение цены повышает чувствительность, затем она затухает', () => {
    const adapt = createAdaptation();
    const hike = adaptPriceMemory(adapt, 1, [{ id: 'bread', price: 60, prevPrice: 50, onShelf: true }]);
    expect(adapt.priceMemory.bread.sensitivity).toBeCloseTo(1 + 1.5 * (0.2 - 0.05), 3);
    const sens = hike.find((c) => c.key === 'priceMemory.bread.sensitivity');
    expect(sens?.signal).toContain('50 → 60');

    adaptPriceMemory(adapt, 2, [{ id: 'bread', price: 60, prevPrice: 60, onShelf: true }]);
    expect(adapt.priceMemory.bread.sensitivity).toBeCloseTo(1 + 0.225 * 0.9, 2);
    for (let d = 3; d < 80; d++) adaptPriceMemory(adapt, d, [{ id: 'bread', price: 60, prevPrice: 60, onShelf: true }]);
    expect(adapt.priceMemory.bread.sensitivity).toBe(1);
  });

  it('повышение до 10% и цена на пустой полке чувствительность не меняют', () => {
    const adapt = createAdaptation();
    adaptPriceMemory(adapt, 1, [{ id: 'bread', price: 55, prevPrice: 50, onShelf: true }]);
    expect(adapt.priceMemory.bread.sensitivity).toBe(1);
    const changes = adaptPriceMemory(adapt, 2, [{ id: 'milk', price: 150, prevPrice: 95, onShelf: false }]);
    expect(changes).toEqual([]);
    expect(adapt.priceMemory.milk).toEqual({ ref: 95, sensitivity: 1 });
  });

  it('ожидаемая цена тянется к вашей, но не дальше ±15% от рынка', () => {
    const adapt = createAdaptation();
    adaptPriceMemory(adapt, 1, [{ id: 'milk', price: 120, prevPrice: 120, onShelf: true }]);
    expect(adapt.priceMemory.milk.ref).toBeCloseTo(95 + 0.15 * 25, 1);
    for (let d = 2; d < 60; d++) adaptPriceMemory(adapt, d, [{ id: 'milk', price: 190, prevPrice: 190, onShelf: true }]);
    expect(adapt.priceMemory.milk.ref).toBeLessThanOrEqual(95 * 1.15 + 0.05);
    for (let d = 60; d < 120; d++) adaptPriceMemory(adapt, d, [{ id: 'milk', price: 50, prevPrice: 50, onShelf: true }]);
    expect(adapt.priceMemory.milk.ref).toBeGreaterThanOrEqual(95 * 0.85 - 0.05);
  });
});

describe('3. веса прогноза', () => {
  const sample = (actual: number, c: { lastDay: number; avg7: number; sameWeekday: number }) => ({
    id: 'bread',
    components: c,
    actual,
  });

  it('у способа, который ошибся меньше, вес растёт', () => {
    const adapt = createAdaptation();
    const changes = adaptForecast(adapt, 3, [sample(100, { lastDay: 60, avg7: 70, sameWeekday: 100 })]);
    expect(adapt.forecast.sameWeekday).toBeGreaterThan(INITIAL_FORECAST.sameWeekday);
    expect(adapt.forecast.lastDay).toBeLessThan(INITIAL_FORECAST.lastDay);
    expect(adapt.forecastErrors).toEqual({ lastDay: 0.4, avg7: 0.3, sameWeekday: 0 });
    expect(changes.every((c) => c.signal.includes('Точнее всех — «тот же день недели»'))).toBe(true);
  });

  it('выучивает недельный узор, но не обнуляет остальные способы', () => {
    const adapt = createAdaptation();
    for (let d = 8; d < 40; d++) {
      adaptForecast(adapt, d, [
        sample(130, { lastDay: 100, avg7: 105, sameWeekday: 128 }),
        sample(40, { lastDay: 55, avg7: 50, sameWeekday: 41 }),
      ]);
    }
    expect(adapt.forecast.sameWeekday).toBeGreaterThan(0.85);
    expect(adapt.forecast.lastDay).toBeGreaterThanOrEqual(RULES.forecast.min - 0.001);
    expect(adapt.forecast.avg7).toBeGreaterThanOrEqual(RULES.forecast.min - 0.001);
    expect(sum(adapt.forecast)).toBeCloseTo(1, 2);
  });

  it('без истории ничего не меняет', () => {
    const adapt = createAdaptation();
    expect(adaptForecast(adapt, 1, [])).toEqual([]);
    expect(adapt.forecast).toEqual(INITIAL_FORECAST);
  });
});

describe('4. страховой запас', () => {
  const ev = (e: Partial<SafetyEvidence>): SafetyEvidence => ({
    demand: 100,
    sold: 100,
    lost: 0,
    expired: 0,
    endStock: 10,
    autoBought: 100,
    ...e,
  });
  const none = ev({ autoBought: 0 });

  it('дефицит больше 5% увеличивает запас на 5 п.п.', () => {
    const adapt = createAdaptation();
    const [c] = adaptSafety(adapt, 1, { perishable: ev({ sold: 90, lost: 10 }), durable: none });
    expect(adapt.safety.perishable).toBeCloseTo(INITIAL_SAFETY.perishable + 0.05, 3);
    expect(c.signal).toContain('10 из 100');
  });

  it('списания скоропортящегося больше 6% уменьшают запас на 5 п.п.', () => {
    const adapt = createAdaptation();
    adaptSafety(adapt, 1, { perishable: ev({ sold: 98, lost: 2, expired: 10 }), durable: none });
    expect(adapt.safety.perishable).toBeCloseTo(INITIAL_SAFETY.perishable - 0.05, 3);
  });

  it('без дефицита запас понемногу снижается, а без автозаказа не меняется', () => {
    const adapt = createAdaptation();
    adaptSafety(adapt, 1, { perishable: none, durable: ev({}) });
    expect(adapt.safety.durable).toBeCloseTo(INITIAL_SAFETY.durable - 0.02, 3);
    expect(adapt.safety.perishable).toBe(INITIAL_SAFETY.perishable);
  });

  it('держится в границах 0–60%', () => {
    const adapt = createAdaptation();
    for (let d = 1; d < 30; d++) adaptSafety(adapt, d, { perishable: ev({ sold: 50, lost: 50 }), durable: ev({}) });
    expect(adapt.safety.perishable).toBe(RULES.safety.max);
    expect(adapt.safety.durable).toBe(RULES.safety.min);
  });
});

describe('5. правило «Дискаунтер рядом»', () => {
  it('включается после 3 дней цен выше рынка на 12% и выключается после 4 дней без завышения', () => {
    const adapt = createAdaptation();
    expect(adaptCompetitor(adapt, 1, 1.15)).toEqual([]);
    expect(adaptCompetitor(adapt, 2, 1.13)).toEqual([]);
    const [on] = adaptCompetitor(adapt, 3, 1.2);
    expect(on).toMatchObject({ key: 'competitor.active', from: 'выключено', to: 'включено' });
    expect(on.signal).toContain('3 дня подряд');
    expect(adapt.competitor).toMatchObject({ active: true, since: 3 });

    for (let d = 4; d <= 6; d++) expect(adaptCompetitor(adapt, d, 0.98)).toEqual([]);
    const [off] = adaptCompetitor(adapt, 7, 1.0);
    expect(off).toMatchObject({ from: 'включено', to: 'выключено' });
    expect(adapt.competitor.active).toBe(false);
  });

  it('серия сбрасывается, если цены хоть день были нормальными', () => {
    const adapt = createAdaptation();
    adaptCompetitor(adapt, 1, 1.2);
    adaptCompetitor(adapt, 2, 1.2);
    adaptCompetitor(adapt, 3, 1.05);
    adaptCompetitor(adapt, 4, 1.2);
    adaptCompetitor(adapt, 5, 1.2);
    expect(adapt.competitor.active).toBe(false);
    expect(adaptCompetitor(adapt, 6, null)).toEqual([]);
  });
});

describe('6. правило «Скидка поставщика»', () => {
  it('уровень зависит от закупок за 7 дней', () => {
    expect(tierForVolume(0)).toBe(0);
    expect(tierForVolume(39_999)).toBe(0);
    expect(tierForVolume(40_000)).toBe(1);
    expect(tierForVolume(120_000)).toBe(2);
    expect(tierForVolume(1_000_000)).toBe(3);
  });

  it('повышает и понижает скидку с объяснением', () => {
    const adapt = createAdaptation();
    const [up] = adaptSupplier(adapt, 5, 130_000);
    expect(adapt.supplier).toEqual({ tier: 2, volume7: 130_000 });
    expect(up.signal).toContain('достигли порога');
    expect(adaptSupplier(adapt, 6, 125_000)).toEqual([]);
    const [down] = adaptSupplier(adapt, 7, 10_000);
    expect(adapt.supplier.tier).toBe(0);
    expect(down.signal).toContain('ниже порога');
  });
});

describe('журнал и сброс', () => {
  it('журнал хранит новые изменения первыми и считает их', () => {
    const adapt = createAdaptation();
    const a = adaptSupplier(adapt, 1, 50_000);
    const b = adaptSupplier(adapt, 2, 150_000);
    recordChanges(adapt, a);
    recordChanges(adapt, b);
    expect(adapt.log.map((c) => c.day)).toEqual([2, 1]);
    expect(adapt.changes).toBe(2);
  });

  it('сброс возвращает все параметры к начальным и запоминает день', () => {
    const adapt = resetAdaptation(17);
    const initial = createAdaptation();
    expect({ ...adapt, resetOnDay: null }).toEqual(initial);
    expect(adapt.resetOnDay).toBe(17);
  });
});
