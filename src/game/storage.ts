// Сохранение в localStorage. Игра и адаптация лежат под разными ключами,
// чтобы адаптацию можно было сбросить, не трогая прогресс магазина, и наоборот.

import { PRODUCTS } from './data.ts';
import { createAdaptation, createGame } from './state.ts';
import type { AdaptationState, GameState } from './types.ts';

export const KEYS = {
  game: 'stall2chain:v1:game',
  adaptation: 'stall2chain:v1:adaptation',
  ui: 'stall2chain:v1:ui',
} as const;

/** Минимальный интерфейс хранилища: localStorage в браузере, Map-обёртка в тестах. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function browserStore(): KeyValueStore | null {
  try {
    const s = globalThis.localStorage;
    const probe = '__stall2chain_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

/** Метка для сохранения, которое есть, но не читается как JSON. */
const CORRUPT = Symbol('corrupt');

/** null — сохранения нет; CORRUPT — есть, но битое; иначе разобранный JSON. */
function readJson(store: KeyValueStore | null, key: string): unknown {
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return CORRUPT;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Проверяет форму сохранённой игры. Битое или старое сохранение не загружаем. */
export function isValidGame(v: unknown): v is GameState {
  if (!isObject(v) || v.version !== 1) return false;
  if (typeof v.day !== 'number' || typeof v.cash !== 'number' || typeof v.stage !== 'number') return false;
  if (!isObject(v.products) || !Array.isArray(v.history) || !Array.isArray(v.feed) || !isObject(v.today)) return false;
  return PRODUCTS.every((p) => isObject((v.products as Record<string, unknown>)[p.id]));
}

export function isValidAdaptation(v: unknown): v is AdaptationState {
  if (!isObject(v) || v.version !== 1) return false;
  if (!isObject(v.weights) || !isObject(v.priceMemory) || !isObject(v.forecast) || !isObject(v.safety)) return false;
  if (!isObject(v.competitor) || !isObject(v.supplier) || !Array.isArray(v.log)) return false;
  return PRODUCTS.every((p) => isObject((v.priceMemory as Record<string, unknown>)[p.id]));
}

export interface Loaded {
  game: GameState;
  adapt: AdaptationState;
  /** true, если сохранения не было и игра создана заново. */
  fresh: boolean;
  /** Что пришлось восстановить из-за битых данных. */
  repaired: string[];
}

export function load(store: KeyValueStore | null): Loaded {
  const rawGame = readJson(store, KEYS.game);
  const rawAdapt = readJson(store, KEYS.adaptation);
  const repaired: string[] = [];
  let game: GameState;
  let fresh = false;
  if (isValidGame(rawGame)) game = rawGame;
  else {
    if (rawGame !== null) repaired.push('игра');
    game = createGame();
    fresh = rawGame === null;
  }
  let adapt: AdaptationState;
  if (isValidAdaptation(rawAdapt)) adapt = rawAdapt;
  else {
    if (rawAdapt !== null) repaired.push('адаптация');
    adapt = createAdaptation();
  }
  return { game, adapt, fresh, repaired };
}

export function saveGame(store: KeyValueStore | null, game: GameState): boolean {
  if (!store) return false;
  try {
    store.setItem(KEYS.game, JSON.stringify(game));
    return true;
  } catch {
    return false;
  }
}

export function saveAdaptation(store: KeyValueStore | null, adapt: AdaptationState): boolean {
  if (!store) return false;
  try {
    store.setItem(KEYS.adaptation, JSON.stringify(adapt));
    return true;
  } catch {
    return false;
  }
}

export function clearAll(store: KeyValueStore | null): void {
  if (!store) return;
  for (const k of Object.values(KEYS)) {
    try {
      store.removeItem(k);
    } catch {
      /* хранилище недоступно — нечего чистить */
    }
  }
}
