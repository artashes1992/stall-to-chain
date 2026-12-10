// Небольшие помощники для HTML-шаблонов.

import type { AdaptationState, AdaptGroup, DayReport, GameState } from '../game/types.ts';

export type Tab = 'shop' | 'books' | 'growth' | 'adapt';

export type Modal =
  | { kind: 'report'; reports: DayReport[] }
  | { kind: 'welcome' }
  | { kind: 'reset-adaptation' }
  | { kind: 'new-game' }
  | { kind: 'help' };

export interface UiState {
  tab: Tab;
  qty: Record<string, number>;
  logFilter: AdaptGroup | 'all';
  modal: Modal | null;
  storageOk: boolean;
}

export interface ViewCtx {
  game: GameState;
  adapt: AdaptationState;
  ui: UiState;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Шкала 0..1 с отметкой начального значения. */
export function bar(value: number, initial: number | null, max = 1, tone = 'adapt'): string {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const mark =
    initial === null
      ? ''
      : `<span class="bar__mark" style="left:${Math.max(0, Math.min(100, (initial / max) * 100))}%" title="Начальное значение"></span>`;
  return `<span class="bar bar--${tone}"><span class="bar__fill" style="width:${pct}%"></span>${mark}</span>`;
}

export function delta(value: number, initial: number, digits = 2): string {
  const d = value - initial;
  if (Math.abs(d) < 0.5 * 10 ** -digits) return '<span class="delta delta--zero">как в начале</span>';
  const sign = d > 0 ? '+' : '−';
  return `<span class="delta ${d > 0 ? 'delta--up' : 'delta--down'}">${sign}${Math.abs(d).toFixed(digits).replace('.', ',')}</span>`;
}

/** Столбцы выручки и линия прибыли за последние дни. */
export function revenueChart(reports: DayReport[]): string {
  if (reports.length < 1) return '<p class="muted">График появится после первого дня.</p>';
  const w = 640;
  const h = 200;
  const pad = { l: 56, r: 12, t: 12, b: 28 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  const maxV = Math.max(1, ...reports.map((r) => r.revenue), ...reports.map((r) => r.netProfit));
  const minV = Math.min(0, ...reports.map((r) => r.netProfit));
  const y = (v: number) => pad.t + ih - ((v - minV) / (maxV - minV)) * ih;
  const bw = iw / reports.length;
  const bars = reports
    .map((r, i) => {
      const x = pad.l + i * bw + bw * 0.15;
      const top = y(r.revenue);
      return `<rect class="chart__bar" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${(y(0) - top).toFixed(1)}"><title>День ${r.day}: выручка ${r.revenue.toLocaleString('ru-RU')} ₽</title></rect>`;
    })
    .join('');
  const pts = reports.map((r, i) => `${(pad.l + i * bw + bw / 2).toFixed(1)},${y(r.netProfit).toFixed(1)}`).join(' ');
  const dots = reports
    .map(
      (r, i) =>
        `<circle class="chart__dot ${r.netProfit < 0 ? 'chart__dot--neg' : ''}" cx="${(pad.l + i * bw + bw / 2).toFixed(1)}" cy="${y(r.netProfit).toFixed(1)}" r="3.5"><title>День ${r.day}: прибыль ${r.netProfit.toLocaleString('ru-RU')} ₽</title></circle>`,
    )
    .join('');
  const ticks = [minV, (minV + maxV) / 2, maxV]
    .map(
      (v) =>
        `<line class="chart__grid" x1="${pad.l}" x2="${w - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="chart__label" x="${pad.l - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${shortMoney(v)}</text>`,
    )
    .join('');
  const step = Math.ceil(reports.length / 10);
  const xLabels = reports
    .map((r, i) =>
      i % step === 0
        ? `<text class="chart__label" x="${(pad.l + i * bw + bw / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle">${r.day}</text>`
        : '',
    )
    .join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Выручка и прибыль по дням">
    ${ticks}
    <line class="chart__zero" x1="${pad.l}" x2="${w - pad.r}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>
    ${bars}
    <polyline class="chart__line" points="${pts}"/>
    ${dots}
    ${xLabels}
  </svg>`;
}

function shortMoney(v: number): string {
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(1)} млн` : a >= 1e3 ? `${Math.round(a / 1e3)} тыс` : String(Math.round(a));
  return `${v < 0 ? '−' : ''}${s}`;
}
