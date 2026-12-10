// Действия игрока. Каждое действие возвращает результат с понятным сообщением
// и пишет запись в ленту «Что произошло».

import { resetAdaptation, supplierDiscount } from './adaptation.ts';
import { AUTOMATION_BY_ID, PRODUCT_BY_ID, RULES, STAGES } from './data.ts';
import { effectiveElasticity, effectiveRef, expectedDemand } from './demand.ts';
import { recommendOrder } from './forecast.ts';
import {
  addLedger,
  clamp,
  fmtMoney,
  fmtPct,
  has,
  productDef,
  pushFeed,
  stockOf,
  unlockedProducts,
} from './state.ts';
import type { AdaptationState, AutomationId, GameState, ProductId } from './types.ts';

export interface ActionResult {
  ok: boolean;
  message: string;
  detail?: string;
}

const fail = (message: string, detail?: string): ActionResult => ({ ok: false, message, detail });

function ensurePlaying(game: GameState): ActionResult | null {
  if (game.status === 'bankrupt') return fail('Игра окончена', 'Начните новую игру.');
  return null;
}

export function unitCost(adapt: AdaptationState, id: ProductId): number {
  return Math.round(productDef(id).cost * (1 - supplierDiscount(adapt)));
}

export function priceBounds(id: ProductId): { min: number; max: number; step: number } {
  const def = productDef(id);
  return {
    min: Math.max(1, Math.round(def.cost * 0.5)),
    max: def.marketPrice * 2,
    step: Math.max(1, Math.round(def.marketPrice * 0.02)),
  };
}

interface BuyOptions {
  auto?: boolean;
  silent?: boolean;
}

export function buyProduct(
  game: GameState,
  adapt: AdaptationState,
  id: ProductId,
  qty: number,
  opts: BuyOptions = {},
): ActionResult {
  const blocked = ensurePlaying(game);
  if (blocked) return blocked;
  const def = PRODUCT_BY_ID[id];
  if (!def) return fail('Нет такого товара');
  if (def.stage > game.stage) return fail(`${def.name} пока недоступен`, `Откроется на стадии «${STAGES[def.stage].name}».`);
  if (!Number.isInteger(qty) || qty <= 0) return fail('Укажите целое количество больше нуля');
  if (qty > 5000) return fail('Слишком большая партия', 'Не больше 5000 единиц за раз.');
  const cost = unitCost(adapt, id);
  const total = cost * qty;
  if (total > game.cash) {
    return fail(
      `Не хватает денег на ${def.name.toLowerCase()}`,
      `Нужно ${fmtMoney(total)}, в кассе ${fmtMoney(game.cash)}. Можно купить до ${Math.floor(game.cash / cost)} ${def.unit}`,
    );
  }
  const expiresOn = def.shelfLife === null ? null : game.day + def.shelfLife - 1;
  const st = game.products[id];
  const same = st.batches.find((b) => b.expiresOn === expiresOn && b.unitCost === cost && b.boughtOn === game.day);
  if (same) same.qty += qty;
  else st.batches.push({ qty, expiresOn, unitCost: cost, boughtOn: game.day });
  addLedger(game, {
    kind: 'purchase',
    text: `${opts.auto ? 'Автозаказ' : 'Закупка'}: ${def.name} × ${qty} по ${cost} ₽`,
    amount: -total,
  });
  const bucket = opts.auto ? game.today.autoBought : game.today.bought;
  bucket[id] = (bucket[id] ?? 0) + qty;
  game.today.spent += total;
  const discount = supplierDiscount(adapt);
  const shelf =
    def.shelfLife === null
      ? 'Не портится.'
      : def.shelfLife === 1
        ? 'Годен только сегодня — непроданное спишется вечером.'
        : `Годен до дня ${expiresOn} включительно.`;
  const detail = `${shelf} На складе ${stockOf(game, id)} ${def.unit}${def.unit.endsWith('.') ? '' : '.'} В кассе ${fmtMoney(game.cash)}.${discount ? ` Скидка поставщика ${fmtPct(discount)}.` : ''}`;
  const message = `Закуплено: ${def.icon} ${def.name} × ${qty} = ${fmtMoney(total)}`;
  if (!opts.silent) pushFeed(game, { kind: 'action', title: message, detail });
  return { ok: true, message, detail };
}

export function setPrice(game: GameState, adapt: AdaptationState, id: ProductId, price: number): ActionResult {
  const blocked = ensurePlaying(game);
  if (blocked) return blocked;
  const def = productDef(id);
  const { min, max } = priceBounds(id);
  if (!Number.isFinite(price)) return fail('Цена должна быть числом');
  const p = clamp(Math.round(price), min, max);
  const st = game.products[id];
  const before = st.prevPrice;
  const demandBefore = expectedDemand(game, adapt, id, before);
  st.price = p;
  const demandAfter = expectedDemand(game, adapt, id, p);
  const ref = effectiveRef(adapt, id);
  const change = p / before - 1;
  const warn =
    change > RULES.prices.hikeThreshold + 1e-9
      ? ' Подъём больше 10% за день: вечером вырастет чувствительность покупателей к цене этого товара.'
      : p > ref * 1.1
        ? ' Цена заметно выше ожидаемой — пострадает удовлетворённость ценой.'
        : '';
  const message = `Цена ${def.icon} ${def.name}: ${before} → ${p} ₽ (${change >= 0 ? '+' : '−'}${fmtPct(Math.abs(change))})`;
  const detail =
    `Покупатели ждут ≈ ${Math.round(ref)} ₽. Ожидаемый спрос ${Math.round(demandBefore)} → ${Math.round(demandAfter)} ${def.unit}, ` +
    `маржа с единицы ${before - def.cost} → ${p - def.cost} ₽.${p !== Math.round(price) ? ` Цена ограничена диапазоном ${min}–${max} ₽.` : ''}${warn}`;
  pushFeed(game, { kind: 'action', title: message, detail, key: `price:${id}` });
  return { ok: true, message, detail };
}

export function missingRequirements(game: GameState, req: AutomationId[]): AutomationId[] {
  return req.filter((r) => !has(game, r));
}

export function buyAutomation(game: GameState, id: AutomationId): ActionResult {
  const blocked = ensurePlaying(game);
  if (blocked) return blocked;
  const def = AUTOMATION_BY_ID[id];
  if (!def) return fail('Нет такой автоматизации');
  if (has(game, id)) return fail(`${def.name} уже работает`);
  const missing = missingRequirements(game, def.requires);
  if (missing.length) {
    return fail(`Сначала нужно: ${missing.map((m) => AUTOMATION_BY_ID[m].name).join(', ')}`);
  }
  if (def.cost > game.cash) return fail(`Не хватает денег на «${def.name}»`, `Нужно ${fmtMoney(def.cost)}, в кассе ${fmtMoney(game.cash)}.`);
  addLedger(game, { kind: 'automation', text: `Покупка: ${def.name}`, amount: -def.cost });
  game.automation.push(id);
  const message = `${def.icon} Подключено: ${def.name}`;
  const detail = `${def.effects.join('. ')}. Абонплата ${fmtMoney(def.daily)} в день.`;
  pushFeed(game, { kind: 'good', title: message, detail });
  return { ok: true, message, detail };
}

export function nextStage(game: GameState) {
  return STAGES[game.stage + 1] ?? null;
}

export function upgradeStage(game: GameState): ActionResult {
  const blocked = ensurePlaying(game);
  if (blocked) return blocked;
  const next = nextStage(game);
  if (!next) return fail('Вы уже на последней стадии');
  const missing = missingRequirements(game, next.requires);
  if (missing.length) {
    return fail(
      `Для «${next.name}» не хватает автоматизации`,
      `Нужно: ${missing.map((m) => AUTOMATION_BY_ID[m].name).join(', ')}.`,
    );
  }
  if (next.cost > game.cash) return fail(`Не хватает денег на «${next.name}»`, `Нужно ${fmtMoney(next.cost)}, в кассе ${fmtMoney(game.cash)}.`);
  addLedger(game, { kind: 'upgrade', text: `Развитие: ${next.name}`, amount: -next.cost });
  game.stage += 1;
  const newProducts = unlockedProducts(game).filter((p) => p.stage === game.stage);
  const message = `${next.icon} Новая стадия: ${next.name}`;
  const detail =
    `Поток покупателей ×${next.traffic}, аренда ${fmtMoney(next.rent)} и зарплаты ${fmtMoney(next.salary)} в день.` +
    (newProducts.length ? ` Новые товары: ${newProducts.map((p) => `${p.icon} ${p.name}`).join(', ')} — закупите их, иначе пострадают наличие и ассортимент.` : '');
  pushFeed(game, { kind: 'good', title: message, detail });
  if (game.stage === STAGES.length - 1 && game.status === 'playing') {
    game.status = 'won';
    game.wonOnDay = game.day;
    pushFeed(game, {
      kind: 'win',
      title: `🏆 Победа на ${game.day}-й день: у вас торговая сеть!`,
      detail: 'Можно продолжать играть и смотреть, как адаптация подстраивается под большой оборот.',
    });
  }
  return { ok: true, message, detail };
}

export function setAutoBuy(game: GameState, on: boolean): ActionResult {
  game.autoBuy = on;
  const message = on ? 'Автозакупка по утрам включена' : 'Автозакупка по утрам выключена';
  const detail = on
    ? 'Со следующего утра автозаказ сам докупит товар до прогноза со страховым запасом.'
    : 'Закупайте вручную или кнопкой «Закупить по рекомендации».';
  pushFeed(game, { kind: 'action', title: message, detail, key: 'autobuy' });
  return { ok: true, message, detail };
}

export function setSmartPricing(game: GameState, on: boolean): ActionResult {
  game.smartPricing = on;
  const message = on ? 'Умные цены включены' : 'Умные цены выключены';
  const detail = on ? 'Со следующего утра цены будет ставить программа.' : 'Цены остаются такими, как вы их поставите.';
  pushFeed(game, { kind: 'action', title: message, detail, key: 'smartpricing' });
  return { ok: true, message, detail };
}

/** Докупает всё по рекомендациям автозаказа, пока хватает денег. */
export function buyRecommended(game: GameState, adapt: AdaptationState, opts: { auto?: boolean } = {}): ActionResult {
  const blocked = ensurePlaying(game);
  if (blocked) return blocked;
  if (!has(game, 'autoorder')) return fail('Нужен автозаказ');
  const bought: string[] = [];
  let spent = 0;
  let short = false;
  for (const def of unlockedProducts(game)) {
    const rec = recommendOrder(game, adapt, def.id);
    if (rec.qty <= 0) continue;
    const cost = unitCost(adapt, def.id);
    const qty = Math.min(rec.qty, Math.floor(game.cash / cost));
    if (qty < rec.qty) short = true;
    if (qty <= 0) continue;
    const r = buyProduct(game, adapt, def.id, qty, { auto: true, silent: true });
    if (r.ok) {
      bought.push(`${def.icon} ${qty}`);
      spent += qty * cost;
    }
  }
  const who = opts.auto ? 'Автозаказ утром' : 'По рекомендации';
  if (!bought.length) {
    const message = short ? `${who}: не хватило денег на закупку` : `${who}: докупать нечего`;
    pushFeed(game, { kind: short ? 'warn' : 'action', title: message });
    return { ok: !short, message };
  }
  const message = `${who}: закуплено на ${fmtMoney(spent)}`;
  const detail =
    `${bought.join(', ')}. Страховой запас: скоропортящиеся ${fmtPct(adapt.safety.perishable)}, остальное ${fmtPct(adapt.safety.durable)}.` +
    (short ? ' Денег хватило не на всё.' : '');
  pushFeed(game, { kind: short ? 'warn' : 'action', title: message, detail });
  return { ok: true, message, detail };
}

export function autoBuyMorning(game: GameState, adapt: AdaptationState): ActionResult {
  return buyRecommended(game, adapt, { auto: true });
}

/**
 * «Умные цены»: оптимум прибыли для спроса exp(−k·(p/r − 1)) — это p* = c + r/k.
 * Ограничения: не выше ожидаемой цены +5% и рынка +10%, за день не больше +8% и −15%.
 */
export function smartPrice(game: GameState, adapt: AdaptationState, id: ProductId): number {
  const def = productDef(id);
  const ref = effectiveRef(adapt, id);
  const k = effectiveElasticity(adapt, id);
  const c = unitCost(adapt, id);
  const optimum = c + ref / k;
  const current = game.products[id].price;
  const hi = Math.min(ref * 1.05, def.marketPrice * 1.1, current * 1.08);
  const lo = Math.max(c * 1.05, current * 0.85);
  return Math.round(clamp(optimum, lo, Math.max(lo, hi)));
}

export function smartPricingMorning(game: GameState, adapt: AdaptationState): ActionResult {
  const changed: string[] = [];
  for (const def of unlockedProducts(game)) {
    const st = game.products[def.id];
    const p = smartPrice(game, adapt, def.id);
    if (p !== st.price) {
      changed.push(`${def.icon} ${st.price}→${p}`);
      st.price = p;
    }
  }
  const message = changed.length ? `Умные цены: изменено ${changed.length}` : 'Умные цены: всё оптимально';
  const detail = changed.length ? `${changed.join(', ')} ₽. Учтены ожидаемые цены и чувствительность покупателей.` : undefined;
  if (changed.length) pushFeed(game, { kind: 'action', title: message, detail });
  return { ok: true, message, detail };
}

export function resetAdaptationAction(game: GameState, adapt: AdaptationState): { adapt: AdaptationState; result: ActionResult } {
  const fresh = resetAdaptation(game.day);
  const message = 'Адаптация сброшена';
  const detail = `Отменено ${adapt.changes} изменений: веса покупателей, память о ценах, веса прогноза, страховой запас и правила вернулись к начальным. Прогресс магазина сохранён.`;
  pushFeed(game, { kind: 'system', title: message, detail });
  return { adapt: fresh, result: { ok: true, message, detail } };
}
