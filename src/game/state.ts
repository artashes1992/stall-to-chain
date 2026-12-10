// Создание состояния и общие помощники.

import {
  AUTOMATION_BY_ID,
  INITIAL_FORECAST,
  INITIAL_SAFETY,
  INITIAL_WEIGHTS,
  PRODUCTS,
  PRODUCT_BY_ID,
  STAGES,
  START_CASH,
} from './data.ts';
import type {
  AdaptationState,
  AutomationId,
  FeedItem,
  GameMode,
  GameState,
  LedgerEntry,
  ProductDef,
  ProductId,
} from './types.ts';

export const FEED_LIMIT = 60;
export const LEDGER_LIMIT = 400;
export const HISTORY_LIMIT = 90;
export const ADAPT_LOG_LIMIT = 300;

export function createGame(mode: GameMode = 'normal', seed = 20261213): GameState {
  const products: GameState['products'] = {};
  for (const p of PRODUCTS) {
    products[p.id] = { price: p.marketPrice, prevPrice: p.marketPrice, batches: [] };
  }
  const cash = START_CASH[mode];
  const game: GameState = {
    version: 1,
    mode,
    seed,
    rng: seed,
    day: 1,
    cash,
    stage: 0,
    automation: [],
    autoBuy: true,
    smartPricing: true,
    products,
    loyalty: 1,
    event: null,
    history: [],
    ledger: [{ day: 1, kind: 'start', text: 'Стартовый капитал', amount: cash, balance: cash }],
    feed: [],
    feedSeq: 0,
    today: { bought: {}, autoBought: {}, spent: 0, cashOpen: cash },
    negativeDays: 0,
    status: 'playing',
    wonOnDay: null,
  };
  pushFeed(game, {
    kind: 'system',
    title: mode === 'review' ? 'Новая игра в режиме проверки' : 'Новая игра',
    detail:
      mode === 'review'
        ? `Стартовый капитал ${fmtMoney(cash)}: можно сразу купить автоматизацию и посмотреть все экраны.`
        : `У вас ларёк у остановки и ${fmtMoney(cash)}. Закупите товар и откройте смену.`,
  });
  return game;
}

export function createAdaptation(): AdaptationState {
  const priceMemory: AdaptationState['priceMemory'] = {};
  for (const p of PRODUCTS) priceMemory[p.id] = { ref: p.marketPrice, sensitivity: 1 };
  return {
    version: 1,
    weights: { ...INITIAL_WEIGHTS },
    priceMemory,
    forecast: { ...INITIAL_FORECAST },
    forecastErrors: null,
    safety: { ...INITIAL_SAFETY },
    competitor: { active: false, highStreak: 0, lowStreak: 0, since: null },
    supplier: { tier: 0, volume7: 0 },
    log: [],
    changes: 0,
    resetOnDay: null,
  };
}

export function has(game: GameState, id: AutomationId): boolean {
  return game.automation.includes(id);
}

export function stageDef(game: GameState) {
  return STAGES[game.stage];
}

export function unlockedProducts(game: GameState): ProductDef[] {
  return PRODUCTS.filter((p) => p.stage <= game.stage);
}

export function productDef(id: ProductId): ProductDef {
  const def = PRODUCT_BY_ID[id];
  if (!def) throw new Error(`Неизвестный товар: ${id}`);
  return def;
}

export function stockOf(game: GameState, id: ProductId): number {
  return game.products[id].batches.reduce((s, b) => s + b.qty, 0);
}

export function stockValue(game: GameState): number {
  let v = 0;
  for (const p of Object.values(game.products)) for (const b of p.batches) v += b.qty * b.unitCost;
  return v;
}

/** День недели: день 1 — понедельник, 0..6. */
export function weekdayOf(day: number): number {
  return (day - 1) % 7;
}

export function dailyFixedCosts(game: GameState) {
  const stage = stageDef(game);
  const subscriptions = game.automation.reduce((s, id) => s + AUTOMATION_BY_ID[id].daily, 0);
  return { rent: stage.rent, salary: stage.salary, subscriptions, total: stage.rent + stage.salary + subscriptions };
}

export function pushFeed(game: GameState, item: Omit<FeedItem, 'id' | 'day'> & { day?: number }): FeedItem {
  // Склеиваем повторные правки одного и того же (например, цену нажимали «+» пять раз).
  if (item.key) {
    const last = game.feed[0];
    if (last && last.key === item.key && last.day === (item.day ?? game.day)) {
      last.title = item.title;
      last.detail = item.detail;
      return last;
    }
  }
  const full: FeedItem = { id: ++game.feedSeq, day: item.day ?? game.day, ...item };
  game.feed.unshift(full);
  if (game.feed.length > FEED_LIMIT) game.feed.length = FEED_LIMIT;
  return full;
}

export function addLedger(game: GameState, entry: Omit<LedgerEntry, 'balance' | 'day'> & { day?: number }) {
  game.cash += entry.amount;
  game.ledger.push({ day: entry.day ?? game.day, ...entry, balance: game.cash });
  if (game.ledger.length > LEDGER_LIMIT) game.ledger.splice(0, game.ledger.length - LEDGER_LIMIT);
}

export function fmtMoney(v: number): string {
  const sign = v < 0 ? '−' : '';
  return `${sign}${groupThousands(Math.abs(Math.round(v)))} ₽`;
}

/** 12345 → «12 345» с узким неразрывным пробелом, независимо от локали браузера. */
export function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function fmtPct(v: number, digits = 0): string {
  return `${(v * 100).toFixed(digits).replace('.', ',')}%`;
}

export function fmtNum(v: number, digits = 2): string {
  return v.toFixed(digits).replace('.', ',');
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
