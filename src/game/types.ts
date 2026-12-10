// Типы игрового состояния. Деньги везде в целых рублях.

export type ProductId = string;

export type AutomationId = 'register' | 'accounting' | 'autoorder' | 'loyalty' | 'pricing';

/** Факторы, по которым покупатели оценивают магазин. */
export type Factor = 'price' | 'availability' | 'freshness' | 'assortment';

export type EventId = 'heat' | 'rain' | 'holiday' | 'payday';

export interface ProductDef {
  id: ProductId;
  name: string;
  icon: string;
  unit: string;
  /** Закупочная цена у поставщика, ₽ за единицу. */
  cost: number;
  /** Рыночная цена в районе, ₽. От неё начинается «ожидаемая цена» покупателей. */
  marketPrice: number;
  /** Срок годности в днях; null — не портится. */
  shelfLife: number | null;
  /** Спрос в ларьке при рыночной цене, единиц в день (до множителей). */
  baseDemand: number;
  /** Базовая эластичность спроса по цене. */
  elasticity: number;
  /** С какой стадии товар доступен (индекс в STAGES). */
  stage: number;
}

export interface StageDef {
  id: string;
  name: string;
  short: string;
  icon: string;
  /** Множитель покупательского потока. */
  traffic: number;
  rent: number;
  salary: number;
  /** Сколько стоит перейти на эту стадию. */
  cost: number;
  /** Какая автоматизация нужна для перехода. */
  requires: AutomationId[];
  outlets: number;
  description: string;
}

export interface AutomationDef {
  id: AutomationId;
  name: string;
  icon: string;
  cost: number;
  /** Абонентская плата в день. */
  daily: number;
  requires: AutomationId[];
  description: string;
  effects: string[];
}

export interface EventDef {
  id: EventId;
  title: string;
  icon: string;
  description: string;
  traffic: number;
  products: Partial<Record<ProductId, number>>;
}

/** Партия товара на складе. */
export interface Batch {
  qty: number;
  /** Последний день, когда партию можно продать; null — без срока. */
  expiresOn: number | null;
  /** Себестоимость единицы в этой партии. */
  unitCost: number;
  /** День закупки. */
  boughtOn: number;
}

export interface ProductState {
  price: number;
  /** Цена на конец прошлого дня: от неё считается «резкое повышение». */
  prevPrice: number;
  batches: Batch[];
}

export interface DayProductStat {
  id: ProductId;
  price: number;
  /** Цена относительно ожидаемой покупателями. */
  priceIndex: number;
  demand: number;
  sold: number;
  lost: number;
  expired: number;
  expiredCost: number;
  revenue: number;
  cogs: number;
  startStock: number;
  endStock: number;
  bought: number;
  autoBought: number;
  forecast: number;
}

export interface Satisfaction {
  price: number;
  availability: number;
  freshness: number;
  assortment: number;
  total: number;
}

export interface DayReport {
  day: number;
  weekday: number;
  stage: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  rent: number;
  salary: number;
  subscriptions: number;
  writeOff: number;
  shrinkage: number;
  netProfit: number;
  purchases: number;
  cashStart: number;
  cashEnd: number;
  customers: number;
  trafficParts: { label: string; value: number }[];
  products: DayProductStat[];
  satisfaction: Satisfaction;
  weightsUsed: Record<Factor, number>;
  loyaltyBefore: number;
  loyaltyAfter: number;
  priceIndex: number;
  event: EventId | null;
  notes: string[];
  adaptation: AdaptationChange[];
}

export type LedgerKind =
  | 'start'
  | 'purchase'
  | 'sales'
  | 'rent'
  | 'salary'
  | 'subscription'
  | 'shrinkage'
  | 'automation'
  | 'upgrade';

export interface LedgerEntry {
  day: number;
  kind: LedgerKind;
  text: string;
  amount: number;
  balance: number;
}

export type FeedKind = 'action' | 'day' | 'adapt' | 'warn' | 'good' | 'win' | 'system';

export interface FeedItem {
  id: number;
  day: number;
  kind: FeedKind;
  title: string;
  detail?: string;
  /** Ключ для склейки однотипных сообщений (например, правка одной цены). */
  key?: string;
}

export type GameMode = 'normal' | 'review';

export interface GameState {
  version: 1;
  mode: GameMode;
  seed: number;
  rng: number;
  day: number;
  cash: number;
  stage: number;
  automation: AutomationId[];
  autoBuy: boolean;
  smartPricing: boolean;
  products: Record<ProductId, ProductState>;
  loyalty: number;
  /** Событие текущего дня, известно с утра. */
  event: EventId | null;
  history: DayReport[];
  ledger: LedgerEntry[];
  feed: FeedItem[];
  feedSeq: number;
  /** Закупки текущего дня: сколько куплено вручную и автозаказом. */
  today: { bought: Record<ProductId, number>; autoBought: Record<ProductId, number>; spent: number; cashOpen: number };
  negativeDays: number;
  status: 'playing' | 'won' | 'bankrupt';
  wonOnDay: number | null;
}

// ---------- Адаптация ----------

export type AdaptGroup = 'customers' | 'prices' | 'forecast' | 'safety' | 'rules';

export interface AdaptationChange {
  day: number;
  group: AdaptGroup;
  key: string;
  label: string;
  from: number | string;
  to: number | string;
  /** Какие данные вызвали изменение, человеческим языком. */
  signal: string;
  /** Какое правило сработало. */
  rule: string;
}

export interface PriceMemory {
  /** Цена, которую покупатели считают нормальной. */
  ref: number;
  /** Множитель чувствительности к цене (растёт после резких повышений). */
  sensitivity: number;
}

export interface ForecastWeights {
  lastDay: number;
  avg7: number;
  sameWeekday: number;
}

export interface AdaptationState {
  version: 1;
  weights: Record<Factor, number>;
  priceMemory: Record<ProductId, PriceMemory>;
  forecast: ForecastWeights;
  /** Ошибки компонентов прогноза за последний день (WAPE), для показа. */
  forecastErrors: ForecastWeights | null;
  safety: { perishable: number; durable: number };
  competitor: { active: boolean; highStreak: number; lowStreak: number; since: number | null };
  supplier: { tier: number; volume7: number };
  log: AdaptationChange[];
  /** Сколько раз адаптация менялась с последнего сброса. */
  changes: number;
  resetOnDay: number | null;
}
