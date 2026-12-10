// Справочники игры и начальные параметры адаптации.
// Все числа подобраны скриптом scripts/balance.ts (см. README, раздел «Баланс»).

import type {
  AutomationDef,
  EventDef,
  Factor,
  ForecastWeights,
  ProductDef,
  StageDef,
} from './types.ts';

export const PRODUCTS: ProductDef[] = [
  // Ларёк
  { id: 'bread', name: 'Хлеб', icon: '🍞', unit: 'шт.', cost: 32, marketPrice: 50, shelfLife: 2, baseDemand: 34, elasticity: 2.2, stage: 0 },
  { id: 'milk', name: 'Молоко', icon: '🥛', unit: 'л', cost: 62, marketPrice: 95, shelfLife: 4, baseDemand: 20, elasticity: 2.2, stage: 0 },
  { id: 'water', name: 'Вода', icon: '💧', unit: 'бут.', cost: 22, marketPrice: 45, shelfLife: null, baseDemand: 28, elasticity: 1.7, stage: 0 },
  { id: 'chocolate', name: 'Шоколад', icon: '🍫', unit: 'шт.', cost: 55, marketPrice: 95, shelfLife: null, baseDemand: 14, elasticity: 1.9, stage: 0 },
  { id: 'icecream', name: 'Мороженое', icon: '🍦', unit: 'шт.', cost: 40, marketPrice: 75, shelfLife: null, baseDemand: 11, elasticity: 1.8, stage: 0 },
  // Магазин у дома
  { id: 'eggs', name: 'Яйца', icon: '🥚', unit: 'дес.', cost: 85, marketPrice: 130, shelfLife: 10, baseDemand: 12, elasticity: 2.0, stage: 1 },
  { id: 'bananas', name: 'Бананы', icon: '🍌', unit: 'кг', cost: 90, marketPrice: 145, shelfLife: 4, baseDemand: 11, elasticity: 2.0, stage: 1 },
  { id: 'pasta', name: 'Макароны', icon: '🍝', unit: 'пач.', cost: 60, marketPrice: 99, shelfLife: null, baseDemand: 9, elasticity: 1.8, stage: 1 },
  { id: 'cheese', name: 'Сыр', icon: '🧀', unit: 'шт.', cost: 160, marketPrice: 240, shelfLife: 7, baseDemand: 7, elasticity: 2.4, stage: 1 },
  // Минимаркет
  { id: 'chicken', name: 'Курица', icon: '🍗', unit: 'кг', cost: 230, marketPrice: 330, shelfLife: 3, baseDemand: 7, elasticity: 2.6, stage: 2 },
  { id: 'salad', name: 'Салат', icon: '🥗', unit: 'шт.', cost: 110, marketPrice: 190, shelfLife: 1, baseDemand: 9, elasticity: 2.0, stage: 2 },
  { id: 'coffee', name: 'Кофе', icon: '☕', unit: 'пач.', cost: 290, marketPrice: 450, shelfLife: null, baseDemand: 4, elasticity: 2.2, stage: 2 },
];

export const PRODUCT_BY_ID: Record<string, ProductDef> = Object.fromEntries(PRODUCTS.map((p) => [p.id, p]));

export const STAGES: StageDef[] = [
  {
    id: 'stall', name: 'Ларёк у остановки', short: 'Ларёк', icon: '🏪',
    traffic: 1, rent: 400, salary: 0, cost: 0, requires: [], outlets: 1,
    description: 'Вы сами стоите за прилавком. Пять ходовых товаров, учёт в тетрадке.',
  },
  {
    id: 'shop', name: 'Магазин у дома', short: 'Магазин', icon: '🏬',
    traffic: 2.2, rent: 1200, salary: 1500, cost: 20000, requires: ['register'], outlets: 1,
    description: 'Отдельное помещение, продавец на смене, +4 товара. Без кассы торговать нельзя.',
  },
  {
    id: 'minimarket', name: 'Минимаркет', icon: '🛒', short: 'Минимаркет',
    traffic: 4, rent: 2500, salary: 3500, cost: 50000, requires: ['accounting'], outlets: 1,
    description: 'Зал самообслуживания, +3 товара, в том числе скоропортящиеся. Тетрадки уже не хватает.',
  },
  {
    id: 'chain2', name: 'Сеть из двух магазинов', short: '2 магазина', icon: '🏙️',
    traffic: 7.5, rent: 5000, salary: 7000, cost: 120000, requires: ['autoorder'], outlets: 2,
    description: 'Вторая точка. Вы не можете быть в двух местах сразу, поэтому закупки должен вести автозаказ.',
  },
  {
    id: 'chain3', name: 'Торговая сеть', short: 'Сеть', icon: '🏆',
    traffic: 11, rent: 7500, salary: 10500, cost: 250000, requires: ['loyalty'], outlets: 3,
    description: 'Три магазина под одной вывеской и общая программа лояльности. Это победа.',
  },
];

export const AUTOMATIONS: AutomationDef[] = [
  {
    id: 'register', name: 'Онлайн-касса', icon: '🧾', cost: 6000, daily: 50, requires: [],
    description: 'Пробивает чеки и принимает карты.',
    effects: ['Недостача в кассе 3% → 0,5% выручки', 'Оплата картой: +5% покупателей', 'Нужна для переезда в магазин'],
  },
  {
    id: 'accounting', name: 'Учётная программа', icon: '📒', cost: 12000, daily: 100, requires: ['register'],
    description: 'Ведёт остатки по партиям и срокам годности.',
    effects: ['Продажа по FIFO: сначала старые партии, меньше списаний', 'Аналитика по товарам во вкладке «Учёт»', 'Нужна для минимаркета'],
  },
  {
    id: 'autoorder', name: 'Автозаказ', icon: '🤖', cost: 20000, daily: 150, requires: ['accounting'],
    description: 'Сам считает, сколько закупить, по прогнозу спроса и страховому запасу.',
    effects: ['Кнопка «Закупить по рекомендации» и автозакупка утром', 'Перемотка «7 дней» без ручных закупок', 'Страховой запас подстраивается под дефициты и списания', 'Нужен для второй точки'],
  },
  {
    id: 'loyalty', name: 'Программа лояльности', icon: '💳', cost: 15000, daily: 200, requires: ['register'],
    description: 'Карты постоянного покупателя и персональные скидки.',
    effects: ['+8% покупателей', 'Лояльность растёт быстрее и падает медленнее', 'Нужна для торговой сети'],
  },
  {
    id: 'pricing', name: 'Умные цены', icon: '📈', cost: 25000, daily: 250, requires: ['accounting'],
    description: 'Каждое утро ставит цены по выученной памяти покупателей о ценах.',
    effects: ['Цена ≈ оптимум прибыли с учётом эластичности и ожидаемой цены', 'Не поднимает цену больше чем на 8% за день, чтобы не пугать покупателей'],
  },
];

export const AUTOMATION_BY_ID = Object.fromEntries(AUTOMATIONS.map((a) => [a.id, a])) as Record<
  AutomationDef['id'],
  AutomationDef
>;

export const EVENTS: EventDef[] = [
  { id: 'heat', title: 'Жара +32°', icon: '☀️', description: 'Вода и мороженое уходят в 2 раза быстрее.', traffic: 1, products: { water: 2, icecream: 2.2 } },
  { id: 'rain', title: 'Ливень', icon: '🌧️', description: 'Покупателей на 20% меньше.', traffic: 0.8, products: {} },
  { id: 'holiday', title: 'Праздник в районе', icon: '🎉', description: 'Покупателей на 30% больше, шоколад в 1,5 раза.', traffic: 1.3, products: { chocolate: 1.5 } },
  { id: 'payday', title: 'День зарплаты', icon: '💰', description: 'Покупателей на 15% больше.', traffic: 1.15, products: {} },
];

export const EVENT_BY_ID = Object.fromEntries(EVENTS.map((e) => [e.id, e])) as Record<EventDef['id'], EventDef>;
/** Вероятность события в день. */
export const EVENT_CHANCE = 0.25;

export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
/** Сезонность по дням недели: в выходные покупателей больше. */
export const WEEKDAY_FACTOR = [0.9, 0.95, 1, 1, 1.15, 1.3, 1.15];

export const START_CASH = { normal: 15000, review: 400000 } as const;

export const FACTORS: Factor[] = ['price', 'availability', 'freshness', 'assortment'];
export const FACTOR_LABEL: Record<Factor, string> = {
  price: 'Цена',
  availability: 'Наличие',
  freshness: 'Свежесть',
  assortment: 'Ассортимент',
};

// ---------- Начальные параметры адаптации ----------

export const INITIAL_WEIGHTS: Record<Factor, number> = {
  price: 0.35,
  availability: 0.3,
  freshness: 0.15,
  assortment: 0.2,
};

export const INITIAL_FORECAST: ForecastWeights = { lastDay: 0.3, avg7: 0.5, sameWeekday: 0.2 };

export const INITIAL_SAFETY = { perishable: 0.1, durable: 0.25 };

/** Константы правил адаптации. Вынесены отдельно, чтобы README и тесты ссылались на одно место. */
export const RULES = {
  weights: {
    /** Скорость сдвига веса к фактору, по которому магазин подвёл. */
    learningRate: 0.12,
    /** Скорость возврата к начальному весу. */
    reversion: 0.08,
    min: 0.05,
    max: 0.6,
    /** Изменения меньше этого не пишем в журнал. */
    logThreshold: 0.01,
  },
  prices: {
    /** Повышение больше этого за один день считается резким. */
    hikeThreshold: 0.1,
    /** Прирост чувствительности: k × (повышение − 5%). */
    hikeImpact: 1.5,
    /** Доля «лишней» чувствительности, которая уходит за день. */
    sensitivityDecay: 0.1,
    sensitivityMax: 2,
    /** Скорость, с которой ожидаемая цена тянется к вашей. */
    refSpeed: 0.15,
    /** Ожидаемая цена не уходит дальше ±15% от рыночной. */
    refBand: 0.15,
  },
  forecast: {
    /** Скорость обучения весов прогноза (экспоненциальные веса). */
    learningRate: 1.5,
    min: 0.05,
    logThreshold: 0.01,
    minHistory: 2,
  },
  safety: {
    step: 0.05,
    min: 0,
    max: 0.6,
    stockoutLimit: 0.05,
    writeoffLimit: 0.06,
    /** Если дефицит меньше этого, запас понемногу снижается. */
    calmLimit: 0.01,
    calmStep: 0.02,
  },
  competitor: {
    /** Средний индекс цен к рынку, после которого копится «серия». */
    highIndex: 1.12,
    highDays: 3,
    lowIndex: 1.0,
    lowDays: 4,
    traffic: 0.85,
    refFactor: 0.95,
  },
  supplier: {
    /** Пороги закупок за 7 дней и скидка поставщика. */
    tiers: [
      { volume: 0, discount: 0 },
      { volume: 40000, discount: 0.03 },
      { volume: 120000, discount: 0.06 },
      { volume: 300000, discount: 0.1 },
    ],
  },
  loyalty: {
    base: 0.4,
    span: 0.8,
    speed: 0.25,
    min: 0.4,
    max: 1.3,
    programBonus: 0.08,
  },
  shrinkage: { withoutRegister: 0.03, withRegister: 0.005 },
  bankruptAfterNegativeDays: 3,
} as const;
