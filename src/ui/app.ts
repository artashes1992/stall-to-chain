// Связка интерфейса с игровой логикой: состояние, отрисовка, обработка действий.
// Интерфейс перерисовывается целиком после каждого действия (данных мало, так проще и надёжнее),
// а изменившиеся числа подсвечиваются, чтобы было видно, что произошло.

import {
  buyAutomation,
  buyProduct,
  buyRecommended,
  priceBounds,
  resetAdaptationAction,
  setAutoBuy,
  setPrice,
  setSmartPricing,
  unitCost,
  upgradeStage,
  type ActionResult,
} from '../game/actions.ts';
import { randomSeed } from '../game/rng.ts';
import { runDay, runDays } from '../game/simulate.ts';
import { createAdaptation, createGame, fmtMoney, pushFeed } from '../game/state.ts';
import {
  browserStore,
  KEYS,
  load,
  saveAdaptation,
  saveGame,
  type KeyValueStore,
} from '../game/storage.ts';
import type { AdaptationState, AdaptGroup, AutomationId, GameMode, GameState } from '../game/types.ts';
import { esc, type Modal, type Tab, type UiState, type ViewCtx } from './html.ts';
import { accountingView } from './views/accounting.ts';
import { adaptationView } from './views/adaptation.ts';
import { growthView } from './views/growth.ts';
import { bannersView, footerView, headerView } from './views/header.ts';
import { feedView, modalView } from './views/modals.ts';
import { defaultQty, shopView } from './views/shop.ts';

const TABS: { id: Tab; icon: string; label: string }[] = [
  { id: 'shop', icon: '🧺', label: 'Торговый зал' },
  { id: 'books', icon: '📒', label: 'Учёт' },
  { id: 'growth', icon: '🚀', label: 'Развитие' },
  { id: 'adapt', icon: '🧠', label: 'Адаптация' },
];

const TAB_IDS = TABS.map((t) => t.id);
const QTY_STEP = 5;

interface Regions {
  topbar: HTMLElement;
  banners: HTMLElement;
  tabs: HTMLElement;
  view: HTMLElement;
  feed: HTMLElement;
  footer: HTMLElement;
  modal: HTMLElement;
  toasts: HTMLElement;
}

interface SavedUi {
  tab: Tab;
  logFilter: UiState['logFilter'];
  adaptSeenDay: number;
}

export class App {
  private store: KeyValueStore | null;
  private game: GameState;
  private adapt: AdaptationState;
  private ui: UiState;
  private adaptSeenDay = 0;
  private lastFeedId: number;
  private seedParam: number | null;
  private toastTimers = new Map<HTMLElement, ReturnType<typeof setTimeout>[]>();

  private r: Regions;

  constructor(regions: Regions, opts: { seed?: number | null } = {}) {
    this.r = regions;
    this.store = browserStore();
    this.seedParam = opts.seed ?? null;
    const loaded = load(this.store);
    this.game = loaded.game;
    this.adapt = loaded.adapt;
    const saved = this.loadUi();
    this.adaptSeenDay = saved.adaptSeenDay;
    this.ui = {
      tab: saved.tab,
      qty: {},
      logFilter: saved.logFilter,
      modal: loaded.fresh ? { kind: 'welcome' } : null,
      storageOk: this.store !== null,
    };
    this.lastFeedId = this.game.feedSeq;
    if (loaded.repaired.length) {
      pushFeed(this.game, {
        kind: 'warn',
        title: 'Сохранение было повреждено',
        detail: `Восстановлено с начальных значений: ${loaded.repaired.join(', ')}.`,
      });
    }
    if (loaded.fresh && this.seedParam !== null) {
      this.game = createGame('normal', this.seedParam);
    }
    this.persist();
    this.bind();
    this.render();
  }

  // ---------- Состояние ----------

  private ctx(): ViewCtx {
    return { game: this.game, adapt: this.adapt, ui: this.ui };
  }

  private loadUi(): SavedUi {
    const fallback: SavedUi = { tab: 'shop', logFilter: 'all', adaptSeenDay: 0 };
    try {
      const raw = this.store?.getItem(KEYS.ui);
      if (!raw) return fallback;
      const v = JSON.parse(raw) as Partial<SavedUi>;
      return {
        tab: TAB_IDS.includes(v.tab as Tab) ? (v.tab as Tab) : 'shop',
        logFilter: typeof v.logFilter === 'string' ? (v.logFilter as SavedUi['logFilter']) : 'all',
        adaptSeenDay: typeof v.adaptSeenDay === 'number' ? v.adaptSeenDay : 0,
      };
    } catch {
      return fallback;
    }
  }

  private persist(): void {
    const ok = saveGame(this.store, this.game) && saveAdaptation(this.store, this.adapt);
    try {
      const ui: SavedUi = { tab: this.ui.tab, logFilter: this.ui.logFilter, adaptSeenDay: this.adaptSeenDay };
      this.store?.setItem(KEYS.ui, JSON.stringify(ui));
    } catch {
      /* интерфейсные настройки не критичны */
    }
    this.ui.storageOk = ok;
  }

  // ---------- Отрисовка ----------

  private render(): void {
    const ctx = this.ctx();
    const before = new Map<string, string>();
    for (const el of document.querySelectorAll<HTMLElement>('[data-watch]')) before.set(el.dataset.watch!, el.textContent ?? '');
    const active = document.activeElement as HTMLElement | null;
    const focusKey = active?.dataset.focus;
    const caret = active instanceof HTMLInputElement ? active.selectionStart : null;

    if (this.ui.tab === 'adapt') this.adaptSeenDay = this.game.day;
    this.r.topbar.innerHTML = headerView(ctx);
    this.r.banners.innerHTML = bannersView(ctx);
    this.r.tabs.innerHTML = this.tabsView();
    this.r.view.innerHTML = this.viewFor(this.ui.tab, ctx);
    this.r.view.setAttribute('aria-labelledby', `tab-${this.ui.tab}`);
    this.r.feed.innerHTML = feedView(ctx);
    this.r.footer.innerHTML = footerView(ctx);
    this.renderModal();

    for (const el of document.querySelectorAll<HTMLElement>('[data-watch]')) {
      const prev = before.get(el.dataset.watch!);
      if (prev !== undefined && prev !== el.textContent) this.flash(el);
    }
    for (const el of this.r.feed.querySelectorAll<HTMLElement>('[data-feed]')) {
      if (Number(el.dataset.feed) > this.lastFeedId) el.classList.add('is-new');
    }
    this.lastFeedId = this.game.feedSeq;

    if (focusKey && !this.ui.modal) {
      const el = document.querySelector<HTMLElement>(`[data-focus="${focusKey}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        if (el instanceof HTMLInputElement && caret !== null) {
          try {
            el.setSelectionRange(caret, caret);
          } catch {
            /* у number-полей нет каретки */
          }
        }
      }
    }
  }

  private tabsView(): string {
    const last = this.game.history.at(-1);
    const unseen = last && last.day >= this.adaptSeenDay && this.ui.tab !== 'adapt' ? last.adaptation.length : 0;
    return TABS.map(
      (t) => `<button class="tab ${this.ui.tab === t.id ? 'is-active' : ''}" role="tab" id="tab-${t.id}"
        aria-selected="${this.ui.tab === t.id}" data-action="tab" data-id="${t.id}"><span class="tab__icon" aria-hidden="true">${t.icon}</span> ${t.label}${
          t.id === 'adapt' && unseen ? ` <span class="badge" title="Изменений за последний день">${unseen}</span>` : ''
        }</button>`,
    ).join('');
  }

  private viewFor(tab: Tab, ctx: ViewCtx): string {
    switch (tab) {
      case 'shop':
        return shopView(ctx);
      case 'books':
        return accountingView(ctx);
      case 'growth':
        return growthView(ctx);
      case 'adapt':
        return adaptationView(ctx);
    }
  }

  private renderModal(): void {
    const m = this.ui.modal;
    const wasOpen = !this.r.modal.hidden;
    if (!m) {
      this.r.modal.hidden = true;
      this.r.modal.innerHTML = '';
      document.body.classList.remove('has-modal');
      return;
    }
    const key = `${m.kind}:${m.kind === 'report' ? m.reports.at(-1)?.day : ''}`;
    if (wasOpen && this.r.modal.dataset.key === key) return;
    this.r.modal.dataset.key = key;
    this.r.modal.innerHTML = modalView(this.ctx(), m);
    this.r.modal.hidden = false;
    document.body.classList.add('has-modal');
    this.r.modal.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    this.r.modal.querySelector('.modal__body')?.scrollTo(0, 0);
  }

  private flash(el: HTMLElement): void {
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  /** Всплывающее сообщение об итоге действия. Сообщения с одинаковым ключом заменяют друг друга. */
  toast(result: ActionResult, key?: string): void {
    const existing = key ? this.r.toasts.querySelector<HTMLElement>(`[data-key="${key}"]`) : null;
    const t = existing ?? document.createElement('div');
    t.className = `toast ${result.ok ? 'toast--ok' : 'toast--err'}`;
    t.setAttribute('role', result.ok ? 'status' : 'alert');
    if (key) t.dataset.key = key;
    t.innerHTML = `<b>${esc(result.message)}</b>${result.detail ? `<div>${esc(result.detail)}</div>` : ''}`;
    if (!existing) this.r.toasts.append(t);
    while (this.r.toasts.children.length > 3) this.r.toasts.firstElementChild?.remove();
    const timers = this.toastTimers.get(t);
    if (timers) timers.forEach(clearTimeout);
    const life = result.ok ? 4000 : 6500;
    this.toastTimers.set(t, [
      setTimeout(() => t.classList.add('is-leaving'), life),
      setTimeout(() => {
        t.remove();
        this.toastTimers.delete(t);
      }, life + 400),
    ]);
  }

  // ---------- События ----------

  private bind(): void {
    document.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!el || el instanceof HTMLInputElement) return;
      if (el.hasAttribute('disabled')) return;
      this.handle(el.dataset.action!, el.dataset.id ?? '', el);
    });
    document.addEventListener('change', (e) => {
      const el = e.target as HTMLInputElement;
      const action = el.dataset?.action;
      if (!action) return;
      if (action === 'price-input') this.commit(setPrice(this.game, this.adapt, el.dataset.id!, Number(el.value)), `price:${el.dataset.id}`);
      else if (action === 'qty-input') this.setQty(el.dataset.id!, Number(el.value), true);
      else if (action === 'toggle-autobuy') this.commit(setAutoBuy(this.game, el.checked));
      else if (action === 'toggle-pricing') this.commit(setSmartPricing(this.game, el.checked));
    });
    document.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.dataset?.action === 'qty-input') this.setQty(el.dataset.id!, Number(el.value), false);
    });
    document.addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (e.key === 'Escape' && this.ui.modal) {
        this.closeModal();
        return;
      }
      if (e.key === 'Enter' && el instanceof HTMLInputElement) {
        if (el.dataset.action === 'qty-input') {
          e.preventDefault();
          this.setQty(el.dataset.id!, Number(el.value), false);
          this.handle('buy', el.dataset.id!, el);
        } else if (el.dataset.action === 'price-input') {
          e.preventDefault();
          el.blur();
        }
      }
    });
  }

  private handle(action: string, id: string, el: HTMLElement): void {
    const g = this.game;
    const a = this.adapt;
    switch (action) {
      case 'tab':
        this.ui.tab = id as Tab;
        this.persist();
        this.render();
        window.scrollTo({ top: 0 });
        return;
      case 'goto-tab':
        this.ui.modal = null;
        this.handle('tab', id, el);
        return;
      case 'price-dec':
      case 'price-inc': {
        const { step } = priceBounds(id);
        const p = g.products[id].price + (action === 'price-inc' ? step : -step);
        this.commit(setPrice(g, a, id, p), `price:${id}`);
        return;
      }
      case 'qty-dec':
      case 'qty-inc': {
        const cur = defaultQty(this.ctx(), id);
        const next = action === 'qty-inc' ? Math.floor(cur / QTY_STEP) * QTY_STEP + QTY_STEP : Math.ceil(cur / QTY_STEP) * QTY_STEP - QTY_STEP;
        this.setQty(id, Math.max(0, next), true);
        return;
      }
      case 'buy': {
        const qty = defaultQty(this.ctx(), id);
        const res = buyProduct(g, a, id, qty);
        if (res.ok) delete this.ui.qty[id];
        this.commit(res);
        return;
      }
      case 'buy-recommended':
        this.commit(buyRecommended(g, a));
        return;
      case 'buy-automation':
        this.commit(buyAutomation(g, id as AutomationId));
        return;
      case 'upgrade':
        this.commit(upgradeStage(g));
        return;
      case 'run-day': {
        const report = runDay(g, a);
        this.ui.qty = {};
        this.clearToasts();
        this.ui.modal = { kind: 'report', reports: [report] };
        this.persist();
        this.render();
        return;
      }
      case 'run-week': {
        const reports = runDays(g, a, 7);
        if (!reports.length) return;
        this.ui.qty = {};
        this.clearToasts();
        this.ui.modal = { kind: 'report', reports };
        this.persist();
        this.render();
        return;
      }
      case 'log-filter':
        this.ui.logFilter = id as AdaptGroup | 'all';
        this.persist();
        this.render();
        return;
      case 'help':
        this.openModal({ kind: 'help' });
        return;
      case 'ask-reset-adaptation':
        this.openModal({ kind: 'reset-adaptation' });
        return;
      case 'ask-new-game':
        this.openModal({ kind: 'new-game' });
        return;
      case 'reset-adaptation': {
        const { adapt, result } = resetAdaptationAction(g, a);
        this.adapt = adapt;
        this.ui.modal = null;
        this.commit(result);
        return;
      }
      case 'start':
      case 'new-game': {
        const keep = action === 'new-game' && (document.getElementById('keep-adaptation') as HTMLInputElement | null)?.checked;
        this.game = createGame(id as GameMode, this.seedParam ?? randomSeed());
        if (!keep) this.adapt = createAdaptation();
        this.ui.qty = {};
        this.ui.tab = 'shop';
        this.ui.modal = null;
        this.adaptSeenDay = 0;
        this.lastFeedId = 0;
        this.commit({
          ok: true,
          message: id === 'review' ? `Режим проверки: ${fmtMoney(this.game.cash)} на старте` : 'Новая игра началась',
          detail: keep ? 'Адаптация сохранена из прошлой игры.' : 'Закупите товар и откройте смену.',
        });
        return;
      }
      case 'close-modal':
        this.closeModal();
        return;
    }
  }

  private setQty(id: string, value: number, rerender: boolean): void {
    const qty = Number.isFinite(value) ? Math.max(0, Math.min(5000, Math.floor(value))) : 0;
    this.ui.qty[id] = qty;
    if (rerender) {
      this.render();
      return;
    }
    // Во время набора не перерисовываем карточку, только сумму и кнопку.
    const cost = document.querySelector<HTMLElement>(`[data-cost="${id}"]`);
    if (cost) cost.textContent = fmtMoney(qty * unitCost(this.adapt, id));
    const btn = cost?.closest('button');
    if (btn) btn.disabled = qty <= 0 || this.game.status === 'bankrupt';
  }

  private clearToasts(): void {
    for (const timers of this.toastTimers.values()) timers.forEach(clearTimeout);
    this.toastTimers.clear();
    this.r.toasts.innerHTML = '';
  }

  private openModal(m: Modal): void {
    this.ui.modal = m;
    this.render();
  }

  private closeModal(): void {
    this.ui.modal = null;
    this.render();
  }

  /** Сохраняет состояние, перерисовывает и показывает итог действия. */
  private commit(result: ActionResult, toastKey?: string): void {
    this.persist();
    this.render();
    this.toast(result, toastKey);
  }

  /** Для отладки и скриншотов: доступ к состоянию из консоли. */
  debug() {
    return { game: this.game, adapt: this.adapt };
  }
}
