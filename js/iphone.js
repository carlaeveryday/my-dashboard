/* ============================================================
   iphone.js — lectura de iphone_usage y resumen de sesiones.
   Configuración de Supabase: pega la clave pública en SUPABASE_ANON_KEY.
   ============================================================ */
const SUPABASE_URL = 'https://obrtdqnvreuwawsobqza.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_78TDSfcLW_PWUYLOfmIVcg_X37bbpcW';
const SUPABASE_TABLE = 'iphone_usage';

const CACHE_KEY = 'my-dashboard:iphone_usage:v1';
const REST_URL = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?select=*&order=id.asc`;
let inFlight = null;

const monthNames = new Map([
  ['ene', 0], ['enero', 0], ['feb', 1], ['febrero', 1], ['mar', 2], ['marzo', 2],
  ['abr', 3], ['abril', 3], ['may', 4], ['mayo', 4], ['jun', 5], ['junio', 5],
  ['jul', 6], ['julio', 6], ['ago', 7], ['agosto', 7], ['sep', 8], ['sept', 8], ['septiembre', 8],
  ['oct', 9], ['octubre', 9], ['nov', 10], ['noviembre', 10], ['dic', 11], ['diciembre', 11]
]);

function parseTimestamp(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) {
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (typeof value !== 'string' || !value.trim()) return null;

  const text = value.trim().toLocaleLowerCase('es-ES').replace(/\./g, '').replace(/\s+/g, ' ');
  const spanish = text.match(/^(\d{1,2})\s+(?:de\s+)?([a-záéíóúñ]+)\s+(?:de\s+)?(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/i);
  if (spanish) {
    const [, dayText, monthText, yearText, hourText = '0', minuteText = '0', secondText = '0'] = spanish;
    const month = monthNames.get(monthText.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    if (month === undefined) return null;
    const date = new Date(Number(yearText), month, Number(dayText), Number(hourText), Number(minuteText), Number(secondText));
    if (date.getFullYear() !== Number(yearText) || date.getMonth() !== month || date.getDate() !== Number(dayText)) return null;
    return date.getTime();
  }

  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function readCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return cached && Array.isArray(cached.rows) ? cached : null;
  } catch {
    return null;
  }
}

function writeCache(rows) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ rows, savedAt: Date.now() }));
  } catch {
    // El panel sigue funcionando aunque el navegador no permita guardar caché.
  }
}

function getAppName(row) {
  const value = row.app ?? row.app_name ?? row.application ?? row.name ?? row.bundle_id;
  return typeof value === 'string' && value.trim() ? value.trim() : 'App desconocida';
}

function buildMetrics(rows) {
  const apps = new Map();
  const pending = new Map();
  const sessions = [];
  let totalOpens = 0;
  let looseCloses = 0;

  (Array.isArray(rows) ? rows : []).forEach((row, index) => {
    if (!row || typeof row !== 'object') return;
    const event = String(row.event ?? '').trim().toLowerCase();
    if (event !== 'open' && event !== 'close') return;

    const app = getAppName(row);
    const time = parseTimestamp(row.timestamp);
    if (!apps.has(app)) apps.set(app, { name: app, opens: 0, durationMs: 0, completed: 0, openNow: 0 });
    const stats = apps.get(app);

    if (event === 'open') {
      totalOpens += 1;
      stats.opens += 1;
      const open = { app, time, order: index };
      if (!pending.has(app)) pending.set(app, []);
      pending.get(app).push(open);
      return;
    }

    const queue = pending.get(app);
    if (!queue?.length) {
      looseCloses += 1;
      return;
    }
    const open = queue.shift();
    const durationMs = open.time !== null && time !== null && time >= open.time ? time - open.time : null;
    const session = { app, openTime: open.time, closeTime: time, durationMs, order: open.order, open: false };
    sessions.push(session);
    if (durationMs !== null) {
      stats.durationMs += durationMs;
      stats.completed += 1;
    }
  });

  pending.forEach((queue, app) => {
    const stats = apps.get(app);
    queue.forEach((open) => {
      stats.openNow += 1;
      sessions.push({ app, openTime: open.time, closeTime: null, durationMs: null, order: open.order, open: true });
    });
  });

  const orderedApps = [...apps.values()].sort((a, b) => b.opens - a.opens || a.name.localeCompare(b.name, 'es'));
  const durations = sessions.filter((session) => session.durationMs !== null).map((session) => session.durationMs);
  sessions.sort((a, b) => (b.openTime ?? -Infinity) - (a.openTime ?? -Infinity) || b.order - a.order);
  return {
    apps: orderedApps,
    sessions,
    totalOpens,
    totalDurationMs: orderedApps.reduce((sum, app) => sum + app.durationMs, 0),
    averageDurationMs: durations.length ? durations.reduce((sum, duration) => sum + duration, 0) / durations.length : null,
    completedSessions: durations.length,
    looseCloses
  };
}

function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours} h ${remaining} min` : `${hours} h`;
}

function formatDateTime(milliseconds) {
  if (!Number.isFinite(milliseconds)) return 'Fecha desconocida';
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(milliseconds));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function render(rows) {
  const metrics = buildMetrics(rows);
  const totalTime = document.querySelector('#iphoneTotalTime');
  const totalOpens = document.querySelector('#iphoneTotalOpens');
  const average = document.querySelector('#iphoneAverageTime');
  const appCount = document.querySelector('#iphoneAppCount');
  const sessionCount = document.querySelector('#iphoneSessionCount');
  const appsList = document.querySelector('#iphoneApps');
  const sessionsList = document.querySelector('#iphoneSessions');

  totalOpens.textContent = String(metrics.totalOpens);
  totalTime.textContent = formatDuration(metrics.totalDurationMs);
  average.textContent = metrics.averageDurationMs === null ? '—' : formatDuration(metrics.averageDurationMs);
  appCount.textContent = `${metrics.apps.length} ${metrics.apps.length === 1 ? 'aplicación' : 'aplicaciones'}`;
  sessionCount.textContent = `${metrics.completedSessions} ${metrics.completedSessions === 1 ? 'sesión completa' : 'sesiones completas'}`;

  appsList.innerHTML = metrics.apps.length ? metrics.apps.map((app) => `
    <article class="iphone-app">
      <div class="iphone-app__top"><strong class="iphone-app__name" title="${escapeHtml(app.name)}">${escapeHtml(app.name)}</strong><span class="iphone-app__opens">${app.opens} ${app.opens === 1 ? 'apertura' : 'aperturas'}</span></div>
      <div class="iphone-app__details"><span>Tiempo: ${formatDuration(app.durationMs)}</span><span>Media: ${app.completed ? formatDuration(app.durationMs / app.completed) : '—'}</span>${app.openNow ? `<span>${app.openNow} ${app.openNow === 1 ? 'sesión abierta' : 'sesiones abiertas'}</span>` : ''}</div>
    </article>`).join('') : '<div class="iphone-empty">Todavía no hay eventos de uso registrados.</div>';

  sessionsList.innerHTML = metrics.sessions.length ? metrics.sessions.slice(0, 20).map((session) => `
    <article class="iphone-session">
      <strong class="iphone-session__app" title="${escapeHtml(session.app)}">${escapeHtml(session.app)}</strong>
      <span class="iphone-session__cell"><small>Apertura</small>${formatDateTime(session.openTime)}</span>
      <span class="iphone-session__cell"><small>Cierre</small>${session.open ? 'En curso' : formatDateTime(session.closeTime)}</span>
      <span class="iphone-session__duration">${session.open ? 'En curso' : formatDuration(session.durationMs)}</span>
    </article>`).join('') : '<div class="iphone-empty">El historial aparecerá cuando lleguen eventos de apertura y cierre.</div>';
}

function setStatus(message, state = '') {
  const status = document.querySelector('#iphoneStatus');
  status.textContent = message;
  status.dataset.state = state;
}

function cacheTimestamp(savedAt) {
  return Number.isFinite(savedAt) ? ` Última copia: ${formatDateTime(savedAt)}.` : '';
}

async function loadIphoneUsage() {
  if (inFlight) return inFlight;
  const button = document.querySelector('#iphoneRefresh');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  setStatus('Actualizando datos de Supabase…');

  inFlight = (async () => {
    try {
      const response = await fetch(REST_URL, {
        method: 'GET',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          Accept: 'application/json'
        },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`Supabase respondió ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('La respuesta de Supabase no es una lista.');
      writeCache(rows);
      render(rows);
      const stamp = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(new Date());
      setStatus(`Datos actualizados a las ${stamp}.`, 'success');
    } catch (error) {
      const cached = readCache();
      if (cached) {
        render(cached.rows);
        setStatus(`Sin conexión con Supabase. Mostrando datos guardados.${cacheTimestamp(cached.savedAt)}`, 'cache');
      } else {
        render([]);
        setStatus('No se pudieron cargar los datos y todavía no hay una copia guardada. Comprueba la conexión y los permisos de lectura RLS.', 'error');
        console.warn('[iPhone] No se pudieron leer los eventos de Supabase:', error);
      }
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      inFlight = null;
    }
  })();
  return inFlight;
}

export function initIphone() {
  document.querySelector('#iphoneRefresh')?.addEventListener('click', loadIphoneUsage);
  document.addEventListener('dashboard:viewchange', (event) => {
    if (event.detail?.view === 'iphone') loadIphoneUsage();
  });
  if (document.querySelector('#view-iphone')?.classList.contains('is-active')) loadIphoneUsage();
}
