import { describe, expect, it } from 'vitest';
import { resetAdaptationAction } from '../src/game/actions.ts';
import { runDay } from '../src/game/simulate.ts';
import { createAdaptation, createGame } from '../src/game/state.ts';
import { KEYS, load, memoryStore, saveAdaptation, saveGame } from '../src/game/storage.ts';
import { fresh } from './helpers.ts';

describe('сохранение в localStorage', () => {
  it('игра и адаптация переживают перезагрузку', () => {
    const store = memoryStore();
    const { game, adapt } = fresh(8);
    runDay(game, adapt);
    runDay(game, adapt);
    expect(saveGame(store, game)).toBe(true);
    expect(saveAdaptation(store, adapt)).toBe(true);
    const loaded = load(store);
    expect(loaded.fresh).toBe(false);
    expect(loaded.repaired).toEqual([]);
    expect(loaded.game).toEqual(JSON.parse(JSON.stringify(game)));
    expect(loaded.adapt).toEqual(adapt);
  });

  it('без сохранения начинает новую игру', () => {
    const loaded = load(memoryStore());
    expect(loaded.fresh).toBe(true);
    expect(loaded.game.day).toBe(1);
    expect(loaded.adapt).toEqual(createAdaptation());
  });

  it('битые данные заменяет начальными и сообщает об этом', () => {
    const store = memoryStore();
    store.setItem(KEYS.game, '{не json');
    store.setItem(KEYS.adaptation, JSON.stringify({ version: 1, weights: {} }));
    const loaded = load(store);
    expect(loaded.repaired).toEqual(['игра', 'адаптация']);
    expect(loaded.fresh).toBe(false);
    expect(loaded.adapt).toEqual(createAdaptation());
  });

  it('сброс адаптации перезаписывает только её ключ', () => {
    const store = memoryStore();
    const { game, adapt } = fresh(8);
    runDay(game, adapt);
    saveGame(store, game);
    saveAdaptation(store, adapt);
    const gameBefore = store.getItem(KEYS.game);
    const { adapt: reset } = resetAdaptationAction(game, adapt);
    saveAdaptation(store, reset);
    const loaded = load(store);
    expect(loaded.adapt.changes).toBe(0);
    expect(loaded.adapt.resetOnDay).toBe(2);
    expect(loaded.game.day).toBe(2);
    expect(JSON.parse(store.getItem(KEYS.game)!).history).toEqual(JSON.parse(gameBefore!).history);
  });

  it('без доступа к хранилищу игра работает, но сохранение возвращает false', () => {
    expect(saveGame(null, createGame())).toBe(false);
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
    expect(saveAdaptation(full, createAdaptation())).toBe(false);
    expect(load(null).fresh).toBe(true);
  });
});
