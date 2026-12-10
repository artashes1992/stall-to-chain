import './styles.css';
import { App } from './ui/app.ts';

const $ = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Нет элемента #${id}`);
  return el;
};

// ?seed=123 — детерминированная новая игра (удобно для проверки и скриншотов).
const seedRaw = new URLSearchParams(location.search).get('seed');
const seed = seedRaw !== null && /^\d+$/.test(seedRaw) ? Number(seedRaw) : null;

const app = new App(
  {
    topbar: $('topbar'),
    banners: $('banners'),
    tabs: $('tabs'),
    view: $('view'),
    feed: $('feed'),
    footer: $('footer'),
    modal: $('modal'),
    toasts: $('toasts'),
  },
  { seed },
);

declare global {
  interface Window {
    stall2chain?: App;
  }
}
window.stall2chain = app;
