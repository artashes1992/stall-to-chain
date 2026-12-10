// Симуляция торгового дня: продажи, списания, расходы, лояльность и адаптация.

import {
  adaptCompetitor,
  adaptForecast,
  adaptPriceMemory,
  adaptSafety,
  adaptSupplier,
  adaptWeights,
  recordChanges,
  type ForecastSample,
  type PriceObservation,
  type SafetyEvidence,
} from './adaptation.ts';
import { EVENTS, EVENT_BY_ID, EVENT_CHANCE, FACTORS, FACTOR_LABEL, PRODUCT_BY_ID, RULES } from './data.ts';
import { expectedDemand, sampleDemand, trafficParts } from './demand.ts';
import { forecastComponents, forecastDemand } from './forecast.ts';
import { autoBuyMorning, smartPricingMorning } from './actions.ts';
import { createRng, type Rng } from './rng.ts';
import {
  addLedger,
  clamp,
  dailyFixedCosts,
  fmtMoney,
  fmtNum,
  fmtPct,
  has,
  HISTORY_LIMIT,
  pushFeed,
  round3,
  stockOf,
  unlockedProducts,
  weekdayOf,
} from './state.ts';
import type { AdaptationState, Batch, DayProductStat, DayReport, Factor, GameState } from './types.ts';

/** Снимает `qty` единиц с партий. FIFO — сначала старые, LIFO — сначала свежие. */
export function takeFromBatches(batches: Batch[], qty: number, fifo: boolean): { taken: number; cost: number } {
  const order = batches
    .map((b, i) => ({ b, i }))
    .sort((a, b) => {
      const ea = a.b.expiresOn ?? Infinity;
      const eb = b.b.expiresOn ?? Infinity;
      const byExpiry = fifo ? ea - eb : eb - ea;
      if (byExpiry !== 0 && !Number.isNaN(byExpiry)) return byExpiry;
      return fifo ? a.b.boughtOn - b.b.boughtOn : b.b.boughtOn - a.b.boughtOn;
    });
  let left = qty;
  let cost = 0;
  for (const { b } of order) {
    if (left <= 0) break;
    const take = Math.min(b.qty, left);
    b.qty -= take;
    left -= take;
    cost += take * b.unitCost;
  }
  for (let i = batches.length - 1; i >= 0; i--) if (batches[i].qty <= 0) batches.splice(i, 1);
  return { taken: qty - left, cost };
}

/** Удовлетворённость ценой по товару: 1 до ожидаемой цены, дальше −3 за каждый +100%. */
export function priceSatisfaction(priceIndex: number): number {
  return clamp(1 - 3 * Math.max(0, priceIndex - 1), 0, 1);
}

export function loyaltyTarget(total: number, program: boolean): number {
  const L = RULES.loyalty;
  return L.base + L.span * total + (program ? L.programBonus : 0);
}

export function nextLoyalty(current: number, total: number, program: boolean): number {
  const L = RULES.loyalty;
  const target = loyaltyTarget(total, program);
  const speed = program && target < current ? L.speed / 2 : L.speed;
  return round3(clamp(current + speed * (target - current), L.min, L.max));
}

function rollEvent(rng: Rng): GameState['event'] {
  if (rng.next() >= EVENT_CHANCE) return null;
  return EVENTS[Math.floor(rng.next() * EVENTS.length)].id;
}

/** Проводит текущий день и готовит утро следующего. Возвращает отчёт дня. */
export function runDay(game: GameState, adapt: AdaptationState): DayReport {
  if (game.status === 'bankrupt') throw new Error('Игра окончена: банкротство');
  const rng = createRng(game.rng);
  const day = game.day;
  const fifo = has(game, 'accounting');
  const unlocked = unlockedProducts(game);
  const weightsUsed = { ...adapt.weights };
  const parts = trafficParts(game, adapt);
  const cashStart = game.today.cashOpen;

  // --- Продажи ---
  const stats: DayProductStat[] = [];
  for (const def of unlocked) {
    const st = game.products[def.id];
    const startStock = stockOf(game, def.id);
    const forecast = forecastDemand(game, adapt, def.id);
    const mean = expectedDemand(game, adapt, def.id);
    const demand = sampleDemand(mean, rng.next());
    const { taken, cost } = takeFromBatches(st.batches, Math.min(demand, startStock), fifo);
    const ref = adapt.priceMemory[def.id].ref * (adapt.competitor.active ? RULES.competitor.refFactor : 1);
    stats.push({
      id: def.id,
      price: st.price,
      priceIndex: st.price / ref,
      demand,
      sold: taken,
      lost: demand - taken,
      expired: 0,
      expiredCost: 0,
      revenue: taken * st.price,
      cogs: cost,
      startStock,
      endStock: 0,
      bought: (game.today.bought[def.id] ?? 0) + (game.today.autoBought[def.id] ?? 0),
      autoBought: game.today.autoBought[def.id] ?? 0,
      forecast: Math.round(forecast),
    });
  }

  // --- Списание просрочки ---
  for (const s of stats) {
    const st = game.products[s.id];
    for (const b of st.batches) {
      if (b.expiresOn !== null && b.expiresOn <= day) {
        s.expired += b.qty;
        s.expiredCost += b.qty * b.unitCost;
        b.qty = 0;
      }
    }
    st.batches = st.batches.filter((b) => b.qty > 0);
    s.endStock = stockOf(game, s.id);
  }

  // --- Деньги ---
  const revenue = stats.reduce((a, s) => a + s.revenue, 0);
  const cogs = stats.reduce((a, s) => a + s.cogs, 0);
  const writeOff = stats.reduce((a, s) => a + s.expiredCost, 0);
  const shrinkRate = has(game, 'register') ? RULES.shrinkage.withRegister : RULES.shrinkage.withoutRegister;
  const shrinkage = Math.round(revenue * shrinkRate);
  const fixed = dailyFixedCosts(game);
  if (revenue > 0) addLedger(game, { kind: 'sales', text: `Выручка за день ${day}`, amount: revenue });
  if (shrinkage > 0)
    addLedger(game, {
      kind: 'shrinkage',
      text: has(game, 'register') ? 'Недостача (0,5%, касса)' : 'Недостача (3%, без кассы)',
      amount: -shrinkage,
    });
  if (fixed.rent > 0) addLedger(game, { kind: 'rent', text: 'Аренда', amount: -fixed.rent });
  if (fixed.salary > 0) addLedger(game, { kind: 'salary', text: 'Зарплата персонала', amount: -fixed.salary });
  if (fixed.subscriptions > 0)
    addLedger(game, { kind: 'subscription', text: 'Абонплата за автоматизацию', amount: -fixed.subscriptions });
  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - writeOff - shrinkage - fixed.total;

  // --- Удовлетворённость покупателей ---
  const totalDemand = stats.reduce((a, s) => a + s.demand, 0);
  const totalSold = stats.reduce((a, s) => a + s.sold, 0);
  const priceSat = totalDemand
    ? stats.reduce((a, s) => a + s.demand * priceSatisfaction(s.priceIndex), 0) / totalDemand
    : 1;
  const availability = totalDemand ? totalSold / totalDemand : 1;
  const perishOpen = stats
    .filter((s) => unlocked.find((d) => d.id === s.id)?.shelfLife !== null)
    .reduce((a, s) => a + s.startStock, 0);
  const expiredUnits = stats.reduce((a, s) => a + s.expired, 0);
  const freshness = perishOpen > 0 ? clamp(1 - (3 * expiredUnits) / perishOpen, 0, 1) : 1;
  const inStock = stats.filter((s) => s.startStock > 0).length;
  const assortment = unlocked.length ? inStock / unlocked.length : 1;
  const sat: Record<Factor, number> = { price: priceSat, availability, freshness, assortment };
  const total = FACTORS.reduce((a, f) => a + weightsUsed[f] * sat[f], 0);
  const loyaltyBefore = game.loyalty;
  game.loyalty = nextLoyalty(game.loyalty, total, has(game, 'loyalty'));

  // --- Адаптация ---
  const worstPrice = stats.slice().sort((a, b) => b.priceIndex - a.priceIndex)[0];
  const lostList = stats.filter((s) => s.lost > 0).sort((a, b) => b.lost - a.lost);
  const details: Record<Factor, string> = {
    price: worstPrice
      ? `самая высокая цена к ожиданию — ${nameOf(worstPrice.id)} ${worstPrice.price} ₽ (×${fmtNum(worstPrice.priceIndex, 2)})`
      : 'нет продаж',
    availability: `продано ${totalSold} из ${totalDemand} ед. спроса${lostList.length ? `, не хватило: ${lostList.slice(0, 3).map((s) => `${nameOf(s.id)} −${s.lost}`).join(', ')}` : ''}`,
    freshness: `списано ${expiredUnits} ед. из ${perishOpen} скоропортящихся на полке`,
    assortment: `в наличии ${inStock} из ${unlocked.length} товаров`,
  };
  const changes = [...adaptWeights(adapt, day, { sat, details })];

  const observations: PriceObservation[] = stats.map((s) => ({
    id: s.id,
    price: s.price,
    prevPrice: game.products[s.id].prevPrice,
    onShelf: s.startStock > 0,
  }));
  changes.push(...adaptPriceMemory(adapt, day, observations));

  const samples: ForecastSample[] = [];
  for (const s of stats) {
    const known = [1, 2].every((k) => game.history.some((r) => r.day === day - k && r.products.some((p) => p.id === s.id)));
    if (!known) continue;
    samples.push({ id: s.id, components: forecastComponents(game.history, s.id, day, s.demand), actual: s.demand });
  }
  changes.push(...adaptForecast(adapt, day, samples));

  const emptyEvidence = (): SafetyEvidence => ({ demand: 0, sold: 0, lost: 0, expired: 0, endStock: 0, autoBought: 0 });
  const groups = { perishable: emptyEvidence(), durable: emptyEvidence() };
  for (const s of stats) {
    if (s.autoBought <= 0) continue;
    const g = unlocked.find((d) => d.id === s.id)?.shelfLife === null ? groups.durable : groups.perishable;
    g.demand += s.demand;
    g.sold += s.sold;
    g.lost += s.lost;
    g.expired += s.expired;
    g.endStock += s.endStock;
    g.autoBought += s.autoBought;
  }
  changes.push(...adaptSafety(adapt, day, groups));

  const soldMarket = stats.reduce((a, s) => a + s.sold * unlocked.find((d) => d.id === s.id)!.marketPrice, 0);
  const priceIndex = soldMarket > 0 ? revenue / soldMarket : null;
  changes.push(...adaptCompetitor(adapt, day, priceIndex));

  const volume7 =
    game.history.filter((r) => r.day > day - 7).reduce((a, r) => a + r.purchases, 0) + game.today.spent;
  changes.push(...adaptSupplier(adapt, day, volume7));
  recordChanges(adapt, changes);

  // --- Отчёт ---
  const report: DayReport = {
    day,
    weekday: weekdayOf(day),
    stage: game.stage,
    revenue,
    cogs,
    grossProfit,
    rent: fixed.rent,
    salary: fixed.salary,
    subscriptions: fixed.subscriptions,
    writeOff,
    shrinkage,
    netProfit,
    purchases: game.today.spent,
    cashStart,
    cashEnd: game.cash,
    customers: Math.round(totalDemand / 1.6),
    trafficParts: parts.map((p) => ({ label: p.label, value: round3(p.value) })),
    products: stats,
    satisfaction: { ...sat, total },
    weightsUsed,
    loyaltyBefore,
    loyaltyAfter: game.loyalty,
    priceIndex: priceIndex ?? 1,
    event: game.event,
    notes: [],
    adaptation: changes,
  };
  report.notes = buildNotes(game, report, has(game, 'accounting'), has(game, 'register'));

  game.history.push(report);
  if (game.history.length > HISTORY_LIMIT) game.history.splice(0, game.history.length - HISTORY_LIMIT);

  // --- Деньги в минусе ---
  if (game.cash < 0) {
    game.negativeDays += 1;
    if (game.negativeDays >= RULES.bankruptAfterNegativeDays) {
      game.status = 'bankrupt';
      pushFeed(game, {
        kind: 'warn',
        title: 'Банкротство',
        detail: `${game.negativeDays} дня подряд касса в минусе. Начните новую игру — адаптацию можно сохранить или сбросить отдельно.`,
      });
    } else {
      pushFeed(game, {
        kind: 'warn',
        title: `Кассовый разрыв: ${fmtMoney(game.cash)}`,
        detail: `Расходы дня не покрыты. Если касса будет в минусе ${RULES.bankruptAfterNegativeDays} дня подряд — банкротство (сейчас ${game.negativeDays}).`,
      });
    }
  } else {
    game.negativeDays = 0;
  }

  pushFeed(game, {
    kind: netProfit >= 0 ? 'day' : 'warn',
    title: `День ${day} закрыт: прибыль ${fmtMoney(netProfit)}`,
    detail: `Выручка ${fmtMoney(revenue)}, продано ${totalSold} из ${totalDemand} ед. спроса. Лояльность ${fmtNum(loyaltyBefore)} → ${fmtNum(game.loyalty)}.`,
  });
  if (changes.length) {
    pushFeed(game, {
      kind: 'adapt',
      title: `Адаптация: ${changes.length} ${plural(changes.length, 'изменение', 'изменения', 'изменений')}`,
      detail: changes
        .slice(0, 3)
        .map((c) => `${c.label}: ${fmtValue(c.from)} → ${fmtValue(c.to)}`)
        .join('; '),
    });
  }

  // --- Утро следующего дня ---
  for (const def of unlocked) game.products[def.id].prevPrice = game.products[def.id].price;
  game.day += 1;
  game.event = rollEvent(rng);
  game.rng = rng.state();
  game.today = { bought: {}, autoBought: {}, spent: 0, cashOpen: game.cash };
  if (game.status !== 'bankrupt') {
    if (game.event) {
      const ev = EVENT_BY_ID[game.event];
      pushFeed(game, { kind: 'system', title: `${ev.icon} Утро дня ${game.day}: ${ev.title}`, detail: ev.description });
    }
    if (has(game, 'pricing') && game.smartPricing) smartPricingMorning(game, adapt);
    if (has(game, 'autoorder') && game.autoBuy) autoBuyMorning(game, adapt);
  }
  return report;
}

/** Перемотка: несколько дней подряд (нужен автозаказ). */
export function runDays(game: GameState, adapt: AdaptationState, days: number): DayReport[] {
  const reports: DayReport[] = [];
  for (let i = 0; i < days && game.status !== 'bankrupt'; i++) {
    reports.push(runDay(game, adapt));
  }
  return reports;
}

function nameOf(id: string): string {
  const p = PRODUCT_BY_ID[id];
  return p ? `${p.icon} ${p.name}` : id;
}

export function fmtValue(v: number | string): string {
  if (typeof v === 'string') return v;
  if (Number.isInteger(v)) return String(v);
  return fmtNum(v, v >= 10 ? 1 : 2);
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Короткие пояснения «что произошло за день» для отчёта. */
function buildNotes(game: GameState, r: DayReport, accounting: boolean, register: boolean): string[] {
  const notes: string[] = [];
  const traffic = r.trafficParts.map((p) => `${p.label} ×${fmtNum(p.value)}`).join(' · ');
  notes.push(`Пришло около ${r.customers} покупателей. Поток: ${traffic}.`);
  if (r.event) notes.push(`Событие дня: ${EVENT_BY_ID[r.event].title} — ${EVENT_BY_ID[r.event].description}`);
  const lost = r.products.filter((p) => p.lost > 0).sort((a, b) => b.lost - a.lost);
  if (lost.length) {
    const lostMoney = lost.reduce((a, p) => a + p.lost * p.price, 0);
    notes.push(
      `Не хватило товара: ${lost.map((p) => `${nameOf(p.id)} −${p.lost}`).join(', ')}. Упущенная выручка ≈ ${fmtMoney(lostMoney)}.`,
    );
  }
  const expired = r.products.filter((p) => p.expired > 0);
  if (expired.length) {
    notes.push(
      `Списано по сроку: ${expired.map((p) => `${nameOf(p.id)} ${p.expired}`).join(', ')} на ${fmtMoney(r.writeOff)}.` +
        (accounting ? '' : ' Без учётной программы свежие партии продаются раньше старых (LIFO).'),
    );
  }
  if (r.shrinkage > 0 && !register) notes.push(`Недостача в кассе ${fmtMoney(r.shrinkage)} (3% выручки): нет онлайн-кассы.`);
  const worst = FACTORS.reduce((a, b) => (r.satisfaction[a] <= r.satisfaction[b] ? a : b));
  const dir = r.loyaltyAfter > r.loyaltyBefore ? 'выросла' : r.loyaltyAfter < r.loyaltyBefore ? 'снизилась' : 'не изменилась';
  notes.push(
    `Удовлетворённость ${fmtPct(r.satisfaction.total)}, лояльность ${dir}: ${fmtNum(r.loyaltyBefore)} → ${fmtNum(r.loyaltyAfter)}.` +
      (r.satisfaction[worst] < 0.95
        ? ` Слабое место — ${FACTOR_LABEL[worst].toLowerCase()} (${fmtPct(r.satisfaction[worst])}, вес ${fmtNum(r.weightsUsed[worst])}).`
        : ''),
  );
  if (game.cash < 0) notes.push(`Касса в минусе: ${fmtMoney(game.cash)}.`);
  return notes;
}
