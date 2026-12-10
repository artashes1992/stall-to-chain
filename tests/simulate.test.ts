import { describe, expect, it } from 'vitest';
import { buyAutomation, buyProduct, setPrice } from '../src/game/actions.ts';
import { playBot } from '../src/game/bot.ts';
import { RULES } from '../src/game/data.ts';
import { runDay, runDays, takeFromBatches } from '../src/game/simulate.ts';
import { stockOf } from '../src/game/state.ts';
import type { Batch } from '../src/game/types.ts';
import { fresh } from './helpers.ts';

describe('склад: FIFO и LIFO', () => {
  const batches = (): Batch[] => [
    { qty: 10, expiresOn: 5, unitCost: 32, boughtOn: 4 },
    { qty: 10, expiresOn: 3, unitCost: 30, boughtOn: 2 },
  ];

  it('с учётной программой сначала уходит партия, которая испортится раньше', () => {
    const b = batches();
    expect(takeFromBatches(b, 12, true)).toEqual({ taken: 12, cost: 10 * 30 + 2 * 32 });
    expect(b).toEqual([{ qty: 8, expiresOn: 5, unitCost: 32, boughtOn: 4 }]);
  });

  it('без неё покупатели берут свежее, старая партия остаётся', () => {
    const b = batches();
    expect(takeFromBatches(b, 12, false)).toEqual({ taken: 12, cost: 10 * 32 + 2 * 30 });
    expect(b).toEqual([{ qty: 8, expiresOn: 3, unitCost: 30, boughtOn: 2 }]);
  });

  it('не продаёт больше, чем есть', () => {
    expect(takeFromBatches(batches(), 50, true).taken).toBe(20);
  });

  it('в игре FIFO уменьшает списания хлеба', () => {
    const expiredOnDay2 = (fifo: boolean) => {
      const { game, adapt } = fresh(7);
      // Только учётная программа без кассы: поток покупателей одинаковый, отличается лишь порядок продажи.
      if (fifo) game.automation.push('accounting');
      buyProduct(game, adapt, 'bread', 100);
      runDay(game, adapt);
      buyProduct(game, adapt, 'bread', 40);
      return runDay(game, adapt).products.find((p) => p.id === 'bread')!.expired;
    };
    expect(expiredOnDay2(true)).toBeLessThan(expiredOnDay2(false));
  });
});

describe('день магазина', () => {
  it('сохраняет товар: начало дня = продано + списано + остаток', () => {
    const run = playBot(1000, 30);
    const history = run.game.history;
    for (const r of history) {
      for (const p of r.products) {
        expect(p.startStock - p.sold - p.expired).toBe(p.endStock);
        expect(p.sold + p.lost).toBe(p.demand);
      }
    }
    for (let i = 1; i < history.length; i++) {
      for (const p of history[i].products) {
        const prev = history[i - 1].products.find((q) => q.id === p.id);
        expect(p.startStock).toBe((prev?.endStock ?? 0) + p.bought);
      }
    }
  });

  it('деньги сходятся с журналом операций и с отчётом', () => {
    const { game, adapt } = fresh(3);
    buyProduct(game, adapt, 'bread', 30);
    buyProduct(game, adapt, 'water', 25);
    const r = runDay(game, adapt);
    expect(r.cashEnd).toBe(game.cash);
    expect(r.cashEnd).toBe(r.cashStart - r.purchases + r.revenue - r.shrinkage - r.rent - r.salary - r.subscriptions);
    expect(r.netProfit).toBe(r.revenue - r.cogs - r.writeOff - r.shrinkage - r.rent - r.salary - r.subscriptions);
    expect(game.ledger.reduce((s, e) => s + e.amount, 0)).toBe(game.cash);
    expect(game.ledger.at(-1)!.balance).toBe(game.cash);
    expect(r.shrinkage).toBe(Math.round(r.revenue * RULES.shrinkage.withoutRegister));
  });

  it('просроченный товар списывается в свой срок', () => {
    const { game, adapt } = fresh(5);
    buyProduct(game, adapt, 'bread', 200);
    const day1 = runDay(game, adapt).products.find((p) => p.id === 'bread')!;
    expect(day1.expired).toBe(0);
    const day2 = runDay(game, adapt).products.find((p) => p.id === 'bread')!;
    expect(day2.expired).toBe(day2.startStock - day2.sold);
    expect(day2.endStock).toBe(0);
    expect(stockOf(game, 'bread')).toBe(0);
  });

  it('с одним сидом и одними действиями игра повторяется в точности', () => {
    expect(playBot(555, 20).profits).toEqual(playBot(555, 20).profits);
  });

  it('три дня с кассой в минусе — банкротство', () => {
    const { game, adapt } = fresh();
    game.cash = 100;
    game.today.cashOpen = 100;
    const reports = runDays(game, adapt, 10);
    expect(reports).toHaveLength(RULES.bankruptAfterNegativeDays);
    expect(game.status).toBe('bankrupt');
    expect(() => runDay(game, adapt)).toThrow();
  });
});

describe('адаптация внутри дня', () => {
  it('пустые полки поднимают вес наличия и ассортимента, и в отчёте видно почему', () => {
    const { game, adapt } = fresh(11);
    buyProduct(game, adapt, 'bread', 10);
    const r = runDay(game, adapt);
    expect(adapt.weights.availability).toBeGreaterThan(0.3);
    expect(adapt.weights.assortment).toBeGreaterThan(0.2);
    const avail = r.adaptation.find((c) => c.key === 'weights.availability')!;
    expect(avail.signal).toMatch(/продано \d+ из \d+ ед\. спроса/);
    expect(r.weightsUsed.availability).toBe(0.3);
    expect(adapt.log[0].day).toBe(r.day);
  });

  it('резкое повышение цены видно в отчёте и снижает спрос в следующие дни', () => {
    const { game, adapt } = fresh(12);
    buyProduct(game, adapt, 'milk', 60);
    setPrice(game, adapt, 'milk', 120);
    const r = runDay(game, adapt);
    const sens = r.adaptation.find((c) => c.key === 'priceMemory.milk.sensitivity')!;
    expect(sens.signal).toContain('95 → 120');
    expect(adapt.priceMemory.milk.sensitivity).toBeGreaterThan(1.3);
    expect(adapt.priceMemory.milk.ref).toBeGreaterThan(95);
  });

  it('все изменения за игру объяснены данными и правилом', () => {
    const run = playBot(2024, 40);
    expect(run.adapt.changes).toBeGreaterThan(20);
    const groups = new Set(run.adapt.log.map((c) => c.group));
    // Бот не меняет цены, поэтому память о ценах здесь не двигается — она проверена отдельно.
    for (const g of ['customers', 'forecast', 'safety', 'rules']) expect(groups).toContain(g);
    for (const c of run.adapt.log) {
      expect(c.signal.length).toBeGreaterThan(10);
      expect(c.rule.length).toBeGreaterThan(5);
      expect(c.from).not.toEqual(c.to);
    }
  });

  it('автозаказ утром закупает товар со страховым запасом', () => {
    const { game, adapt } = fresh(9, 'review');
    for (const id of ['register', 'accounting', 'autoorder'] as const) expect(buyAutomation(game, id).ok).toBe(true);
    buyProduct(game, adapt, 'bread', 40);
    runDay(game, adapt);
    expect(Object.keys(game.today.autoBought).length).toBeGreaterThan(0);
    expect(game.feed.some((f) => f.title.startsWith('Автозаказ утром'))).toBe(true);
  });
});
