import { describe, expect, it } from 'vitest';
import {
  buyAutomation,
  buyProduct,
  buyRecommended,
  priceBounds,
  resetAdaptationAction,
  setPrice,
  smartPrice,
  unitCost,
  upgradeStage,
} from '../src/game/actions.ts';
import { runDay } from '../src/game/simulate.ts';
import { stockOf } from '../src/game/state.ts';
import { fresh } from './helpers.ts';

describe('закупка', () => {
  it('списывает деньги, кладёт партию со сроком и пишет в ленту', () => {
    const { game, adapt } = fresh();
    const r = buyProduct(game, adapt, 'milk', 10);
    expect(r.ok).toBe(true);
    expect(game.cash).toBe(15_000 - 620);
    expect(game.products.milk.batches).toEqual([{ qty: 10, expiresOn: 4, unitCost: 62, boughtOn: 1 }]);
    expect(game.ledger.at(-1)).toMatchObject({ kind: 'purchase', amount: -620 });
    expect(game.feed[0].title).toBe(r.message);
    expect(r.detail).toContain('Годен до дня 4');
  });

  it('отказывает понятным сообщением и ничего не меняет', () => {
    const { game, adapt } = fresh();
    const cases = [
      buyProduct(game, adapt, 'chocolate', 1000),
      buyProduct(game, adapt, 'cheese', 1),
      buyProduct(game, adapt, 'bread', 0),
      buyProduct(game, adapt, 'bread', 2.5),
    ];
    for (const r of cases) {
      expect(r.ok).toBe(false);
      expect(r.message.length).toBeGreaterThan(5);
    }
    expect(cases[0].detail).toContain('Можно купить до');
    expect(game.cash).toBe(15_000);
    expect(stockOf(game, 'chocolate')).toBe(0);
  });

  it('скидка поставщика снижает закупочную цену', () => {
    const { adapt } = fresh();
    expect(unitCost(adapt, 'milk')).toBe(62);
    adapt.supplier.tier = 3;
    expect(unitCost(adapt, 'milk')).toBe(Math.round(62 * 0.9));
  });
});

describe('цены', () => {
  it('держит цену в допустимом диапазоне и объясняет последствия', () => {
    const { game, adapt } = fresh();
    const { min, max } = priceBounds('bread');
    setPrice(game, adapt, 'bread', 10_000);
    expect(game.products.bread.price).toBe(max);
    const r = setPrice(game, adapt, 'bread', 0);
    expect(game.products.bread.price).toBe(min);
    expect(r.detail).toContain('Цена ограничена диапазоном');
    const up = setPrice(game, adapt, 'bread', 60);
    expect(up.message).toContain('50 → 60');
    expect(up.detail).toContain('вырастет чувствительность');
    expect(setPrice(game, adapt, 'bread', 55).detail).not.toContain('вырастет чувствительность');
  });

  it('«умные цены» не поднимают цену больше чем на 8% за день и не уходят ниже закупки', () => {
    const { game, adapt } = fresh();
    for (const id of ['bread', 'milk', 'water', 'chocolate', 'icecream']) {
      const p = smartPrice(game, adapt, id);
      expect(p).toBeLessThanOrEqual(Math.round(game.products[id].price * 1.08));
      expect(p).toBeGreaterThanOrEqual(Math.round(unitCost(adapt, id) * 1.05));
    }
  });
});

describe('автоматизация и стадии', () => {
  it('проверяет зависимости, деньги и повторную покупку', () => {
    const { game } = fresh();
    expect(buyAutomation(game, 'accounting').message).toContain('Онлайн-касса');
    expect(buyAutomation(game, 'register').ok).toBe(true);
    expect(game.cash).toBe(15_000 - 6_000);
    expect(buyAutomation(game, 'register').ok).toBe(false);
    expect(buyAutomation(game, 'accounting').message).toContain('Не хватает денег');
  });

  it('стадия требует автоматизацию, последняя стадия — победа', () => {
    const { game } = fresh(1, 'review');
    game.cash = 1_000_000;
    expect(upgradeStage(game).ok).toBe(false);
    for (const id of ['register', 'accounting', 'autoorder', 'loyalty'] as const) buyAutomation(game, id);
    for (let i = 0; i < 4; i++) expect(upgradeStage(game).ok).toBe(true);
    expect(game.status).toBe('won');
    expect(game.wonOnDay).toBe(1);
    expect(upgradeStage(game).ok).toBe(false);
  });

  it('закупка по рекомендации доступна только с автозаказом', () => {
    const { game, adapt } = fresh(1, 'review');
    expect(buyRecommended(game, adapt).ok).toBe(false);
    for (const id of ['register', 'accounting', 'autoorder'] as const) buyAutomation(game, id);
    const r = buyRecommended(game, adapt);
    expect(r.ok).toBe(true);
    expect(r.detail).toContain('Страховой запас');
    expect(stockOf(game, 'bread')).toBeGreaterThan(0);
  });

  it('после банкротства действия не выполняются', () => {
    const { game, adapt } = fresh();
    game.status = 'bankrupt';
    expect(buyProduct(game, adapt, 'bread', 1).ok).toBe(false);
    expect(setPrice(game, adapt, 'bread', 60).ok).toBe(false);
    expect(upgradeStage(game).ok).toBe(false);
  });
});

describe('сброс адаптации', () => {
  it('возвращает параметры к начальным и не трогает магазин', () => {
    const { game, adapt } = fresh(4);
    buyProduct(game, adapt, 'bread', 5);
    setPrice(game, adapt, 'milk', 130);
    runDay(game, adapt);
    runDay(game, adapt);
    expect(adapt.changes).toBeGreaterThan(0);
    const snapshot = JSON.stringify({ cash: game.cash, day: game.day, history: game.history, stage: game.stage });
    const { adapt: next, result } = resetAdaptationAction(game, adapt);
    expect(next.changes).toBe(0);
    expect(next.log).toEqual([]);
    expect(next.weights).toEqual({ price: 0.35, availability: 0.3, freshness: 0.15, assortment: 0.2 });
    expect(next.priceMemory.milk).toEqual({ ref: 95, sensitivity: 1 });
    expect(next.resetOnDay).toBe(game.day);
    expect(JSON.stringify({ cash: game.cash, day: game.day, history: game.history, stage: game.stage })).toBe(snapshot);
    expect(result.detail).toContain(`Отменено ${adapt.changes}`);
  });
});
