/* ============================================================
   main.js — lo común de la página: tema claro/oscuro, sidebar
   deslizante, navegación entre vistas, reloj y saludo, cierre
   de modales. Al final arranca cada herramienta.
   ============================================================ */

import { $, $$ } from './utils.js';
import { state, onChange, loadAll, setTheme, setPinned } from './store.js';

import { initCalendar } from './calendar.js';
import { initEvents } from './events.js';
import { initGrades } from './grades.js';
import { initTodos } from './todos.js';
import { initLinks } from './links.js';

/* ---------- Tema ---------- */
const Theme = {
  apply() {
    document.documentElement.dataset.theme = state.theme;
    $('#themeToggle').setAttribute('aria-checked', String(state.theme === 'dark'));
  },
  toggle() {
    setTheme(state.theme === 'dark' ? 'light' : 'dark');
    this.apply();
  },
  init() {
    this.apply();
    $('#themeToggle').addEventListener('click', () => this.toggle());
  }
};

/* ---------- Sidebar: se abre al pasar el ratón ---------- */
const Sidebar = {
  el: $('#sidebar'),
  closeTimer: null,

  open() {
    clearTimeout(this.closeTimer);
    this.el.classList.add('is-open');
  },

  close() {
    if (state.pinned) return;
    this.closeTimer = setTimeout(() => this.el.classList.remove('is-open'), 160);
  },

  setPinned(pinned) {
    const btn = $('#pinBtn');
    btn.classList.toggle('is-active', pinned);
    $('.sidebar__label', btn).textContent = pinned ? 'Soltar menú' : 'Fijar menú';
    if (pinned) this.open(); else this.close();
    setPinned(pinned);
  },

  init() {
    this.el.addEventListener('mouseenter', () => this.open());
    this.el.addEventListener('mouseleave', () => this.close());

    // Mismo comportamiento con teclado y en táctil.
    this.el.addEventListener('focusin', () => this.open());
    this.el.addEventListener('focusout', (ev) => {
      if (!this.el.contains(ev.relatedTarget)) this.close();
    });
    this.el.addEventListener('click', (ev) => {
      if (!this.el.classList.contains('is-open')) { this.open(); return; }
      if (ev.target.closest('#nav .nav-item') && !state.pinned && window.innerWidth < 760) {
        this.el.classList.remove('is-open');
      }
    });

    $('#pinBtn').addEventListener('click', () => this.setPinned(!state.pinned));
    if (state.pinned) this.setPinned(true);
  }
};

/* ---------- Navegación entre vistas ---------- */
const Nav = {
  activate(btn) {
    const view = btn.dataset.view;
    $$('#nav .nav-item').forEach((item) => item.classList.toggle('is-active', item.dataset.view === view));
    $$('.view-tab').forEach((item) => item.classList.toggle('is-active', item === btn));
    $$('.view').forEach((item) => item.classList.toggle('is-active', item.id === `view-${view}`));
  },
  init() {
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('#nav .nav-item, .view-tab');
      if (btn) this.activate(btn);
    });
  }
};

/* ---------- Movimiento ambiental de burbujas ---------- */
const BubbleMotion = {
  frame: 0,
  items: [],
  reduced: window.matchMedia('(prefers-reduced-motion: reduce)'),
  init() {
    this.items = $$('.ambient__bubble, .ambient__orb').map((el, index) => ({
      el,
      phase: index * 1.71,
      speed: 0.00012 + (index % 4) * 0.000025,
      driftX: 10 + (index % 3) * 5,
      driftY: 12 + (index % 4) * 5
    }));
    if (!this.items.length || this.reduced.matches) return;
    const start = () => { this.frame = requestAnimationFrame((time) => this.tick(time)); };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancelAnimationFrame(this.frame);
      else start();
    });
    this.reduced.addEventListener?.('change', () => {
      if (this.reduced.matches) {
        cancelAnimationFrame(this.frame);
        this.items.forEach(({ el }) => { el.style.transform = ''; });
      }
      else start();
    });
    start();
  },
  tick(time) {
    if (document.hidden || this.reduced.matches) return;
    this.items.forEach(({ el, phase, speed, driftX, driftY }) => {
      const x = Math.sin(time * speed + phase) * driftX;
      const y = Math.cos(time * speed * 0.83 + phase) * driftY;
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
    });
    this.frame = requestAnimationFrame((next) => this.tick(next));
  }
};

/* ---------- Reloj y saludo ---------- */
const Clock = {
  tick() {
    const now = new Date();
    $('#clockTime').textContent = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    $('#clockDate').textContent = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

    const h = now.getHours();
    const hello = h < 6 ? 'Buenas noches' : h < 13 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches';
    $('#greetText').textContent = `${hello}, Carla`;
  },
  init() {
    this.tick();
    setInterval(() => this.tick(), 20000);
  }
};

/* ---------- Modales (cerrar con fondo, botón o Escape) ---------- */
const Modals = {
  init() {
    $$('.modal').forEach((modal) => {
      modal.addEventListener('click', (ev) => {
        if (ev.target === modal || ev.target.hasAttribute('data-close')) {
          modal.classList.remove('is-open');
        }
      });
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') $$('.modal.is-open').forEach((m) => m.classList.remove('is-open'));
    });
  }
};

/* ---------- Arranque ---------- */
Theme.init();
Sidebar.init();
Nav.init();
Clock.init();
BubbleMotion.init();
Modals.init();

initCalendar();
initEvents();
initGrades();
initTodos();
initLinks();

// Cuando llegan los ajustes guardados en Supabase, refleja tema y menú fijado.
onChange(() => {
  Theme.apply();
  if (state.pinned) Sidebar.open(); else Sidebar.close();
});

loadAll(); // pide los datos a Supabase; pinta en cuanto responden
