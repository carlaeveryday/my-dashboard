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
import { initIphone } from './iphone.js';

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
    const previousView = $('.view.is-active')?.id.replace(/^view-/, '');
    const changedView = previousView !== view;
    $$('#nav .nav-item').forEach((item) => item.classList.toggle('is-active', item.dataset.view === view));
    $$('.view-tab').forEach((item) => item.classList.toggle('is-active', item.dataset.view === view));
    $$('.view').forEach((item) => item.classList.toggle('is-active', item.id === `view-${view}`));
    if (changedView && (previousView === 'iphone' || view === 'iphone')) {
      document.dispatchEvent(new CustomEvent('dashboard:viewchange', { detail: { view, previousView } }));
    }
  },
  init() {
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('#nav .nav-item, .view-tab');
      if (btn) this.activate(btn);
    });
  }
};

/* ---------- Burbujas de cristal interactivas en canvas ---------- */
const BubbleField = {
  canvas: $('#bubbleCanvas'),
  ctx: null,
  width: 0,
  height: 0,
  dpr: 1,
  frame: 0,
  lastTime: 0,
  mouse: { x: 0, y: 0, active: false },
  bubbles: [],
  reduced: window.matchMedia('(prefers-reduced-motion: reduce)'),

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  },

  makeBubble(burst = false, x = Math.random() * this.width, y = Math.random() * this.height) {
    const radius = burst ? 8 + Math.random() * 16 : 8 + Math.random() * 24;
    return {
      x, y, radius,
      vx: (Math.random() - .5) * (burst ? 2.4 : .45),
      vy: burst ? -(1.2 + Math.random() * 2.5) : -(.15 + Math.random() * .45),
      alpha: .08 + Math.random() * .19,
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: .008 + Math.random() * .012
    };
  },

  drawBubble(bubble) {
    const { ctx } = this;
    const { x, y, radius: r, alpha } = bubble;
    const fill = ctx.createRadialGradient(x - r * .35, y - r * .35, r * .1, x, y, r);
    fill.addColorStop(0, `rgba(233,213,255,${alpha * 1.4})`);
    fill.addColorStop(.65, `rgba(168,85,247,${alpha * .45})`);
    fill.addColorStop(1, `rgba(124,58,237,${alpha * .85})`);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = `rgba(255,255,255,${alpha * 1.1})`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x - r * .35, y - r * .35, r * .22, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${alpha * 1.8})`;
    ctx.fill();
  },

  tick(time) {
    if (document.hidden || this.reduced.matches) return;
    const step = this.lastTime ? Math.min((time - this.lastTime) / 16.67, 2) : 1;
    this.lastTime = time;
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.bubbles.forEach((bubble) => {
      bubble.wobble += bubble.wobbleSpeed * step;
      bubble.x += (bubble.vx + Math.sin(bubble.wobble) * .25) * step;
      bubble.y += bubble.vy * step;

      if (this.mouse.active) {
        const dx = bubble.x - this.mouse.x;
        const dy = bubble.y - this.mouse.y;
        const distance = Math.hypot(dx, dy);
        if (distance < 120 && distance > 0) {
          const force = (120 - distance) / 120;
          bubble.x += (dx / distance) * force * 2.2 * step;
          bubble.y += (dy / distance) * force * 2.2 * step;
        }
      }

      if (bubble.y + bubble.radius < -30 || bubble.x < -50 || bubble.x > this.width + 50) {
        Object.assign(bubble, this.makeBubble(false, Math.random() * this.width, this.height + bubble.radius + 10));
      }
      this.drawBubble(bubble);
    });
    this.frame = requestAnimationFrame((next) => this.tick(next));
  },

  start() {
    cancelAnimationFrame(this.frame);
    this.lastTime = 0;
    this.frame = requestAnimationFrame((time) => this.tick(time));
  },

  init() {
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d', { alpha: true });
    if (!this.ctx) return;
    this.resize();
    this.bubbles = Array.from({ length: 24 }, () => this.makeBubble());
    window.addEventListener('resize', () => this.resize(), { passive: true });
    window.addEventListener('pointermove', (ev) => {
      this.mouse.x = ev.clientX;
      this.mouse.y = ev.clientY;
      this.mouse.active = true;
    }, { passive: true });
    window.addEventListener('pointerleave', () => { this.mouse.active = false; });
    $('#burstBubblesBtn')?.addEventListener('click', () => {
      for (let i = 0; i < 10; i += 1) this.bubbles.push(this.makeBubble(true, Math.random() * this.width, this.height + 10));
      if (this.bubbles.length > 42) this.bubbles.splice(0, this.bubbles.length - 42);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancelAnimationFrame(this.frame);
      else if (!this.reduced.matches) this.start();
    });
    this.reduced.addEventListener?.('change', () => {
      if (this.reduced.matches) {
        cancelAnimationFrame(this.frame);
        this.ctx.clearRect(0, 0, this.width, this.height);
      } else if (!document.hidden) this.start();
    });
    if (!this.reduced.matches) this.start();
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
BubbleField.init();
Modals.init();

initCalendar();
initEvents();
initGrades();
initTodos();
initLinks();
initIphone();

// Cuando llegan los ajustes guardados en Supabase, refleja tema y menú fijado.
onChange(() => {
  Theme.apply();
  if (state.pinned) Sidebar.open(); else Sidebar.close();
});

loadAll(); // pide los datos a Supabase; pinta en cuanto responden
