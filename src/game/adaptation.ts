// Адаптация: правила, по которым игра меняет веса факторов и правила игры
// в ответ на действия игрока и накопленные данные.
// Каждая функция меняет AdaptationState и возвращает список изменений
// с человеческим описанием сигнала: что именно в данных вызвало сдвиг.

import { FACTOR_LABEL, FACTORS, INITIAL_WEIGHTS, RULES } from './data.ts';
import { COMPONENT_KEYS, COMPONENT_LABEL, wape, type ForecastComponents } from './forecast.ts';
import { ADAPT_LOG_LIMIT, clamp, createAdaptation, fmtMoney, fmtNum, fmtPct, productDef, round3 } from './state.ts';
import type { AdaptationChange, AdaptationState, Factor, ForecastWeights } from './types.ts';

export function recordChanges(adapt: AdaptationState, changes: AdaptationChange[]): void {
  if (!changes.length) return;
  adapt.log.unshift(...changes.slice().reverse());
  if (adapt.log.length > ADAPT_LOG_LIMIT) adapt.log.length = ADAPT_LOG_LIMIT;
  adapt.changes += changes.length;
}

/**
 * Приводит веса к сумме 1, не выпуская ни один за [min, max].
 * Избыток или недостаток раздаётся пропорционально тем весам, которые ещё не упёрлись в границу.
 */
export function normalizeBounded<K extends string>(w: Record<K, number>, min: number, max: number): Record<K, number> {
  const keys = Object.keys(w) as K[];
  const out = { ...w };
  for (let iter = 0; iter < 30; iter++) {
    for (const k of keys) out[k] = clamp(out[k], min, max);
    const sum = keys.reduce((s, k) => s + out[k], 0);
    const diff = 1 - sum;
    if (Math.abs(diff) < 1e-9) break;
    const free = keys.filter((k) => (diff > 0 ? out[k] < max - 1e-12 : out[k] > min + 1e-12));
    if (!free.length) break;
    const freeSum = free.reduce((s, k) => s + out[k], 0);
    for (const k of free) out[k] += diff * (freeSum > 0 ? out[k] / freeSum : 1 / free.length);
  }
  return out;
}

// ---------- 1. Веса факторов покупателей ----------

export interface FactorEvidence {
  /** Удовлетворённость по фактору за день, 0..1. */
  sat: Record<Factor, number>;
  /** Сырые данные для подписи, например «продано 74 из 120 шт.». */
  details: Record<Factor, string>;
}

/**
 * Покупатели запоминают разочарования: вес фактора, по которому магазин подвёл
 * сильнее, чем по остальным, растёт. Когда всё в порядке, веса возвращаются к начальным.
 *   w ← w + η·(провал_f − средний провал) + ρ·(w₀ − w), затем нормировка в [0,05; 0,6].
 */
export function adaptWeights(adapt: AdaptationState, day: number, ev: FactorEvidence): AdaptationChange[] {
  const { learningRate, reversion, min, max, logThreshold } = RULES.weights;
  const gaps = Object.fromEntries(FACTORS.map((f) => [f, 1 - ev.sat[f]])) as Record<Factor, number>;
  const meanGap = FACTORS.reduce((s, f) => s + gaps[f], 0) / FACTORS.length;
  const raw = {} as Record<Factor, number>;
  for (const f of FACTORS) {
    raw[f] = adapt.weights[f] + learningRate * (gaps[f] - meanGap) + reversion * (INITIAL_WEIGHTS[f] - adapt.weights[f]);
  }
  const next = normalizeBounded(raw, min, max);
  const changes: AdaptationChange[] = [];
  const avgSat = 1 - meanGap;
  for (const f of FACTORS) {
    const from = adapt.weights[f];
    const to = round3(next[f]);
    adapt.weights[f] = to;
    if (Math.abs(to - from) < logThreshold) continue;
    let signal: string;
    if (gaps[f] - meanGap > 0.01) {
      signal = `${FACTOR_LABEL[f]} ${fmtPct(ev.sat[f])} — хуже среднего по факторам (${fmtPct(avgSat)}): ${ev.details[f]}`;
    } else if (meanGap - gaps[f] > 0.01) {
      signal = `${FACTOR_LABEL[f]} ${fmtPct(ev.sat[f])} — лучше среднего (${fmtPct(avgSat)}), внимание покупателей смещается к проблемам: ${ev.details[f]}`;
    } else {
      signal = `${FACTOR_LABEL[f]} ${fmtPct(ev.sat[f])} — как у остальных факторов, вес возвращается к начальному ${fmtNum(INITIAL_WEIGHTS[f])}`;
    }
    changes.push({
      day,
      group: 'customers',
      key: `weights.${f}`,
      label: `Вес фактора «${FACTOR_LABEL[f]}»`,
      from,
      to,
      signal,
      rule: 'w ← w + 0,12·(провал фактора − средний провал) + 0,08·(w₀ − w)',
    });
  }
  return changes;
}

// ---------- 2. Память покупателей о ценах ----------

export interface PriceObservation {
  id: string;
  price: number;
  prevPrice: number;
  /** Был ли товар на полке: только тогда покупатели видели цену. */
  onShelf: boolean;
}

/**
 * Резкое повышение (больше 10% за день) повышает чувствительность к цене этого товара;
 * без повышений она за день теряет 10% «лишнего». Ожидаемая цена тянется к вашей
 * на 15% разницы в день, но не дальше ±15% от рыночной.
 */
export function adaptPriceMemory(adapt: AdaptationState, day: number, items: PriceObservation[]): AdaptationChange[] {
  const R = RULES.prices;
  const changes: AdaptationChange[] = [];
  for (const it of items) {
    const def = productDef(it.id);
    const mem = adapt.priceMemory[it.id];
    const hike = it.prevPrice > 0 ? it.price / it.prevPrice - 1 : 0;
    const sensFrom = mem.sensitivity;
    // Допуск 1e-9: 55/50 − 1 в float чуть больше 0,1, а ровно +10% резким не считается.
    if (hike > R.hikeThreshold + 1e-9 && it.onShelf) {
      mem.sensitivity = round3(Math.min(R.sensitivityMax, mem.sensitivity + R.hikeImpact * (hike - 0.05)));
      if (mem.sensitivity !== sensFrom) {
        changes.push({
          day,
          group: 'prices',
          key: `priceMemory.${it.id}.sensitivity`,
          label: `Чувствительность к цене: ${def.icon} ${def.name}`,
          from: sensFrom,
          to: mem.sensitivity,
          signal: `Цену подняли за день ${it.prevPrice} → ${it.price} ₽ (+${fmtPct(hike)}), порог резкого повышения 10%`,
          rule: 'чувствительность += 1,5·(повышение − 5%), не выше 2,0',
        });
      }
    } else if (mem.sensitivity > 1) {
      const decayed = 1 + (mem.sensitivity - 1) * (1 - R.sensitivityDecay);
      mem.sensitivity = decayed < 1.01 ? 1 : round3(decayed);
      if (sensFrom - mem.sensitivity >= 0.05 || (mem.sensitivity === 1 && sensFrom !== 1)) {
        changes.push({
          day,
          group: 'prices',
          key: `priceMemory.${it.id}.sensitivity`,
          label: `Чувствительность к цене: ${def.icon} ${def.name}`,
          from: sensFrom,
          to: mem.sensitivity,
          signal: `Цена ${it.price} ₽ без резких повышений — покупатели успокаиваются`,
          rule: 'без повышений чувствительность теряет 10% превышения над 1,0 в день',
        });
      }
    }
    if (it.onShelf) {
      const refFrom = mem.ref;
      const lo = def.marketPrice * (1 - R.refBand);
      const hi = def.marketPrice * (1 + R.refBand);
      mem.ref = Math.round(clamp(mem.ref + R.refSpeed * (it.price - mem.ref), lo, hi) * 10) / 10;
      if (Math.abs(mem.ref - refFrom) / def.marketPrice >= 0.01) {
        changes.push({
          day,
          group: 'prices',
          key: `priceMemory.${it.id}.ref`,
          label: `Ожидаемая цена: ${def.icon} ${def.name}`,
          from: refFrom,
          to: mem.ref,
          signal: `Покупатели видели цену ${it.price} ₽ при ожидании ${fmtNum(refFrom, 1)} ₽ (рынок ${def.marketPrice} ₽)`,
          rule: 'ожидание += 15% разницы с вашей ценой, в пределах ±15% от рынка',
        });
      }
    }
  }
  return changes;
}

// ---------- 3. Веса прогноза автозаказа ----------

export interface ForecastSample {
  id: string;
  components: ForecastComponents;
  actual: number;
}

/**
 * Экспоненциальные веса (Hedge): у прогноза, который ошибся сильнее, вес уменьшается.
 *   w_i ← w_i · e^(−1,5 · WAPE_i), нормировка, минимум 0,05.
 */
export function adaptForecast(adapt: AdaptationState, day: number, samples: ForecastSample[]): AdaptationChange[] {
  if (!samples.length) return [];
  const R = RULES.forecast;
  const errors = {} as ForecastWeights;
  for (const k of COMPONENT_KEYS) {
    errors[k] = wape(samples.map((s) => ({ predicted: s.components[k], actual: s.actual })));
  }
  adapt.forecastErrors = { lastDay: round3(errors.lastDay), avg7: round3(errors.avg7), sameWeekday: round3(errors.sameWeekday) };
  const raw = {} as ForecastWeights;
  for (const k of COMPONENT_KEYS) raw[k] = adapt.forecast[k] * Math.exp(-R.learningRate * errors[k]);
  const sum = COMPONENT_KEYS.reduce((s, k) => s + raw[k], 0);
  for (const k of COMPONENT_KEYS) raw[k] = raw[k] / sum;
  const next = normalizeBounded(raw, R.min, 1);
  const best = COMPONENT_KEYS.reduce((a, b) => (errors[a] <= errors[b] ? a : b));
  const errText = COMPONENT_KEYS.map((k) => `${COMPONENT_LABEL[k].toLowerCase()} ${fmtPct(errors[k])}`).join(', ');
  const changes: AdaptationChange[] = [];
  for (const k of COMPONENT_KEYS) {
    const from = adapt.forecast[k];
    const to = round3(next[k]);
    adapt.forecast[k] = to;
    if (Math.abs(to - from) < R.logThreshold) continue;
    changes.push({
      day,
      group: 'forecast',
      key: `forecast.${k}`,
      label: `Вес прогноза «${COMPONENT_LABEL[k]}»`,
      from,
      to,
      signal: `Ошибка прогнозов за день по ${samples.length} тов.: ${errText}. Точнее всех — «${COMPONENT_LABEL[best].toLowerCase()}»`,
      rule: 'w ← w·e^(−1,5·ошибка), затем нормировка, минимум 0,05',
    });
  }
  return changes;
}

// ---------- 4. Страховой запас автозаказа ----------

export interface SafetyEvidence {
  demand: number;
  sold: number;
  lost: number;
  expired: number;
  endStock: number;
  autoBought: number;
}

/**
 * Работает только по товарам, которые сегодня закупил автозаказ.
 * Дефицит больше 5% спроса → запас +5 п.п.; иначе списания скоропортящегося больше 6% → −5 п.п.;
 * иначе, если дефицита почти не было (меньше 1%), → −2 п.п.: лишний запас — замороженные деньги.
 */
export function adaptSafety(
  adapt: AdaptationState,
  day: number,
  groups: { perishable: SafetyEvidence; durable: SafetyEvidence },
): AdaptationChange[] {
  const R = RULES.safety;
  const changes: AdaptationChange[] = [];
  for (const g of ['perishable', 'durable'] as const) {
    const e = groups[g];
    if (e.autoBought <= 0 || e.demand <= 0) continue;
    const stockout = e.lost / e.demand;
    const writeoff = e.sold + e.expired > 0 ? e.expired / (e.sold + e.expired) : 0;
    const from = adapt.safety[g];
    let to = from;
    let signal = '';
    if (stockout > R.stockoutLimit) {
      to = from + R.step;
      signal = `Не хватило ${fmtPct(stockout)} спроса (${e.lost} из ${e.demand} ед.) при закупке автозаказом`;
    } else if (g === 'perishable' && writeoff > R.writeoffLimit) {
      to = from - R.step;
      signal = `Списано ${fmtPct(writeoff)} скоропортящегося товара (${e.expired} ед.) — запас слишком большой`;
    } else if (stockout < R.calmLimit) {
      to = from - R.calmStep;
      signal = `Дефицита почти не было (${e.lost} из ${e.demand} ед.), остаток ${e.endStock} ед. — запас можно уменьшить`;
    }
    to = round3(clamp(to, R.min, R.max));
    if (to === from) continue;
    adapt.safety[g] = to;
    changes.push({
      day,
      group: 'safety',
      key: `safety.${g}`,
      label: g === 'perishable' ? 'Страховой запас: скоропортящиеся' : 'Страховой запас: долгого хранения',
      from,
      to,
      signal,
      rule: 'дефицит > 5% → +5 п.п.; списания > 6% → −5 п.п.; дефицит < 1% → −2 п.п.; границы 0–60%',
    });
  }
  return changes;
}

// ---------- 5. Правило «Дискаунтер рядом» ----------

/**
 * Если средние цены выше рынка на 12% и больше три дня подряд, рядом открывается дискаунтер:
 * покупателей −15%, ожидаемые цены −5%. Если четыре дня подряд цены не выше рынка, он закрывается.
 */
export function adaptCompetitor(adapt: AdaptationState, day: number, priceIndex: number | null): AdaptationChange[] {
  const R = RULES.competitor;
  const c = adapt.competitor;
  if (priceIndex === null) return [];
  const idxText = `${fmtNum(priceIndex, 2)} (${priceIndex >= 1 ? '+' : '−'}${fmtPct(Math.abs(priceIndex - 1))} к рынку)`;
  if (!c.active) {
    c.highStreak = priceIndex >= R.highIndex ? c.highStreak + 1 : 0;
    if (c.highStreak >= R.highDays) {
      c.active = true;
      c.since = day;
      c.highStreak = 0;
      c.lowStreak = 0;
      return [
        {
          day,
          group: 'rules',
          key: 'competitor.active',
          label: 'Правило «Дискаунтер рядом»',
          from: 'выключено',
          to: 'включено',
          signal: `Индекс ваших цен ${idxText} — ${R.highDays} дня подряд не ниже ${fmtNum(R.highIndex, 2)}`,
          rule: 'с завтрашнего дня: покупателей −15%, ожидаемые цены −5%',
        },
      ];
    }
    return [];
  }
  c.lowStreak = priceIndex <= R.lowIndex ? c.lowStreak + 1 : 0;
  if (c.lowStreak >= R.lowDays) {
    c.active = false;
    c.since = null;
    c.lowStreak = 0;
    c.highStreak = 0;
    return [
      {
        day,
        group: 'rules',
        key: 'competitor.active',
        label: 'Правило «Дискаунтер рядом»',
        from: 'включено',
        to: 'выключено',
        signal: `Индекс цен ${idxText} — ${R.lowDays} дня подряд не выше рынка, дискаунтер не выдержал`,
        rule: 'покупатели и ожидаемые цены возвращаются к обычным',
      },
    ];
  }
  return [];
}

// ---------- 6. Правило «Скидка поставщика» ----------

export function supplierDiscount(adapt: AdaptationState): number {
  return RULES.supplier.tiers[adapt.supplier.tier].discount;
}

export function tierForVolume(volume: number): number {
  let tier = 0;
  RULES.supplier.tiers.forEach((t, i) => {
    if (volume >= t.volume) tier = i;
  });
  return tier;
}

/** Скидка поставщика зависит от объёма ваших закупок за последние 7 дней. */
export function adaptSupplier(adapt: AdaptationState, day: number, volume7: number): AdaptationChange[] {
  adapt.supplier.volume7 = volume7;
  const tier = tierForVolume(volume7);
  const from = adapt.supplier.tier;
  if (tier === from) return [];
  adapt.supplier.tier = tier;
  const tiers = RULES.supplier.tiers;
  const threshold = tier > from ? tiers[tier].volume : tiers[from].volume;
  return [
    {
      day,
      group: 'rules',
      key: 'supplier.tier',
      label: 'Правило «Скидка поставщика»',
      from: fmtPct(tiers[from].discount),
      to: fmtPct(tiers[tier].discount),
      signal: `Закупки за 7 дней ${fmtMoney(volume7)} — ${tier > from ? 'достигли порога' : 'ниже порога'} ${fmtMoney(threshold)}`,
      rule: 'скидка по объёму закупок за 7 дней: 40 тыс. → 3%, 120 тыс. → 6%, 300 тыс. → 10%',
    },
  ];
}

// ---------- Сброс ----------

export function resetAdaptation(day: number): AdaptationState {
  const fresh = createAdaptation();
  fresh.resetOnDay = day;
  return fresh;
}
