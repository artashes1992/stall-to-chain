import { describe, expect, it } from 'vitest';
import { playBot } from '../src/game/bot.ts';

describe('баланс', () => {
  it('разумная стратегия доходит до торговой сети за 30–60 дней без банкротства', () => {
    for (const seed of [1000, 24757, 88109]) {
      const run = playBot(seed, 80);
      expect(run.game.status).toBe('won');
      expect(run.game.wonOnDay).toBeGreaterThanOrEqual(30);
      expect(run.game.wonOnDay).toBeLessThanOrEqual(60);
      expect(run.reached.shop).toBeLessThan(run.reached.minimarket);
    }
  });

  it('каждая следующая стадия приносит больше прибыли в день', () => {
    const run = playBot(1000, 80);
    const avg = (stage: number) => {
      const days = run.game.history.filter((r) => r.stage === stage);
      return days.reduce((sum, r) => sum + r.netProfit, 0) / days.length;
    };
    expect(avg(0)).toBeGreaterThan(0);
    expect(avg(1)).toBeGreaterThan(avg(0));
    expect(avg(2)).toBeGreaterThan(avg(1));
    expect(avg(3)).toBeGreaterThan(avg(2));
  });
});
