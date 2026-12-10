// Проверка баланса: бот играет по разумной стратегии на нескольких сидах
// и печатает, на какой день он доходит до каждой стадии.
// Запуск: npm run balance  (Node 24 исполняет TypeScript без сборки)

import { playBot } from '../src/game/bot.ts';
import { STAGES } from '../src/game/data.ts';

const seeds = Array.from({ length: 12 }, (_, i) => 1000 + i * 7919);
const rows = seeds.map((s) => playBot(s));
const pad = (v: unknown, n = 10) => String(v).padStart(n);
console.log(['seed', ...STAGES.map((s) => s.id), 'status', 'cash'].map((h) => pad(h)).join(''));
rows.forEach((r, i) => {
  console.log(
    [seeds[i], ...STAGES.map((s) => r.reached[s.id] ?? '-'), r.game.status, r.game.cash].map((v) => pad(v)).join(''),
  );
});
const first = rows[0];
console.log('\nВеса покупателей:', first.adapt.weights);
console.log('Веса прогноза:', first.adapt.forecast, 'ошибки:', first.adapt.forecastErrors);
console.log('Страховой запас:', first.adapt.safety, 'поставщик:', first.adapt.supplier);
console.log('Лояльность:', first.game.loyalty, 'изменений адаптации:', first.adapt.changes);
const byStage: Record<number, number[]> = {};
first.game.history.forEach((h) => (byStage[h.stage] ??= []).push(h.netProfit));
for (const [st, arr] of Object.entries(byStage)) {
  console.log(`Стадия ${st}: дней ${arr.length}, средняя прибыль ${Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)}`);
}
const last = first.game.history.at(-1)!;
console.log('Последний день:', { revenue: last.revenue, net: last.netProfit, writeOff: last.writeOff, sat: last.satisfaction });
