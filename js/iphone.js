/* ============================================================
   iphone.js — lectura de iphone_usage y resumen de sesiones.
   Configuración de Supabase: pega la clave pública en SUPABASE_ANON_KEY.
   ============================================================ */
import { supabase } from './store.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js';

const SUPABASE_TABLE = 'iphone_usage';

const CACHE_KEY = 'my-dashboard:iphone_usage:v1';
const REST_URL = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?select=*&order=id.asc`;
let inFlight = null;
let realtimeChannel = null;
let realtimeBuffer = [];
let realtimeSequence = 0;

function rowKey(row) {
  return row?.id !== undefined && row.id !== null ? `id:${String(row.id)}` : `row:${JSON.stringify(row)}`;
}

function mergeRowsById(baseRows, incomingRows) {
  const rows = [];
  const positions = new Map();
  [...(baseRows || []), ...(incomingRows || [])].forEach((row) => {
    const key = rowKey(row);
    if (positions.has(key)) rows[positions.get(key)] = row;
    else {
      positions.set(key, rows.length);
      rows.push(row);
    }
  });
  return rows;
}

function setRealtimeStatus(state, label, title = '') {
  const indicator = document.querySelector('#iphoneRealtimeStatus');
  if (!indicator) return;
  indicator.dataset.state = state;
  indicator.title = title || label;
  indicator.querySelector('span:last-child').textContent = label;
}

function receiveRealtimeInsert(channel, row) {
  if (realtimeChannel !== channel || !row || typeof row !== 'object') return;
  const key = rowKey(row);
  if (lastRows.some((existing) => rowKey(existing) === key)) return;

  if (inFlight) realtimeBuffer = mergeRowsById(realtimeBuffer, [row]);
  lastRows = mergeRowsById(lastRows, [row]);
  writeCache(lastRows);
  syncAppFilter(lastRows);
  renderFiltered();
}

function startRealtime() {
  if (realtimeChannel) return;
  if (!inFlight) realtimeBuffer = [];
  const channel = supabase
    .channel(`iphone-usage-${Date.now()}-${++realtimeSequence}`)
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: SUPABASE_TABLE
    }, (payload) => receiveRealtimeInsert(channel, payload.new));

  realtimeChannel = channel;
  setRealtimeStatus('connecting', 'Conectando…');
  channel.subscribe((status, error) => {
    if (realtimeChannel !== channel) return;
    if (status === 'SUBSCRIBED') {
      setRealtimeStatus('live', 'En vivo');
      const reconcile = () => {
        if (realtimeChannel === channel) loadIphoneUsage();
      };
      if (inFlight) inFlight.then(reconcile);
      else reconcile();
    }
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      setRealtimeStatus('error', 'Sin conexión', error?.message || 'Realtime no está disponible.');
    } else if (status === 'CLOSED') {
      setRealtimeStatus('error', 'Desconectado', 'El canal Realtime se cerró.');
    }
  });
}

async function stopRealtime() {
  const channel = realtimeChannel;
  realtimeChannel = null;
  if (!inFlight) realtimeBuffer = [];
  setRealtimeStatus('paused', 'En espera');
  if (!channel) return;
  try {
    await supabase.removeChannel(channel);
  } catch (error) {
    console.warn('[iPhone] No se pudo cerrar el canal Realtime:', error);
  }
}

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
  const value = row?.app ?? row?.app_name ?? row?.application ?? row?.name ?? row?.bundle_id;
  return typeof value === 'string' && value.trim() ? value.trim() : 'App desconocida';
}

function buildMetrics(rows) {
  const apps = new Map();
  const pending = new Map();
  const sessions = [];
  let totalOpens = 0;
  let looseCloses = 0;

  const events = (Array.isArray(rows) ? rows : []).map((row, index) => ({
    row,
    index,
    event: String(row?.event ?? '').trim().toLowerCase(),
    app: row && typeof row === 'object' ? getAppName(row) : 'App desconocida',
    time: row && typeof row === 'object' ? (parseTimestamp(row.timestamp) ?? parseTimestamp(row.created_at)) : null
  })).filter((item) => item.row && (item.event === 'open' || item.event === 'close'));

  const compareId = (a, b) => {
    const aId = Number(a.row.id);
    const bId = Number(b.row.id);
    if (Number.isFinite(aId) && Number.isFinite(bId)) return aId - bId || a.index - b.index;
    return String(a.row.id ?? '').localeCompare(String(b.row.id ?? ''), 'es', { numeric: true }) || a.index - b.index;
  };

  events.sort((a, b) => {
    if (a.time !== null && b.time !== null) return a.time - b.time || compareId(a, b);
    if (a.time !== null) return -1;
    if (b.time !== null) return 1;
    return compareId(a, b);
  });

  events.forEach(({ event, app, time }, index) => {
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
  if (milliseconds < 1000) return '<1s';
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}

function formatAggregateDuration(milliseconds, sessionCount) {
  return sessionCount ? formatDuration(milliseconds) : '0m';
}

function formatDateTime(milliseconds) {
  if (!Number.isFinite(milliseconds)) return 'Fecha desconocida';
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(milliseconds));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

let lastRows = [];
let selectedRange = 'day';

function normalizedText(value) {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-ES').trim();
}

function syncAppFilter(rows) {
  const select = document.querySelector('#iphoneAppFilter');
  const selected = select.value;
  const names = [...new Set(rows.filter((row) => ['open', 'close'].includes(String(row?.event ?? '').trim().toLowerCase())).map(getAppName))]
    .sort((a, b) => a.localeCompare(b, 'es'));
  select.innerHTML = '<option value="">Todas las apps</option>' + names.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  if (names.includes(selected)) select.value = selected;
}

function filteredRows() {
  const selected = document.querySelector('#iphoneAppFilter').value;
  const query = normalizedText(document.querySelector('#iphoneSearch').value);
  return lastRows.filter((row) => {
    const app = getAppName(row);
    return (!selected || app === selected) && (!query || normalizedText(app).includes(query));
  });
}

function localDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function startOfWeek(date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

function periodBuckets(range) {
  const today = new Date();
  if (range === 'day') {
    return Array.from({ length: 14 }, (_, index) => {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 13 + index);
      return { key: localDayKey(date), label: new Intl.DateTimeFormat('es-ES', { day: 'numeric' }).format(date), detail: new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(date) };
    });
  }
  if (range === 'week') {
    const current = startOfWeek(today);
    return Array.from({ length: 12 }, (_, index) => {
      const date = new Date(current);
      date.setDate(current.getDate() - 7 * (11 - index));
      return { key: localDayKey(date), label: new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }).format(date), detail: `Semana del ${new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long' }).format(date)}` };
    });
  }
  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth() - 11 + index, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    return { key, label: new Intl.DateTimeFormat('es-ES', { month: 'short' }).format(date), detail: new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(date) };
  });
}

function drawUsageChart(sessions) {
  const chart = document.querySelector('#iphoneChart');
  const wrap = document.querySelector('#iphoneChartWrap');
  const tooltip = document.querySelector('#iphoneChartTooltip');
  const buckets = periodBuckets(selectedRange).map((bucket) => ({ ...bucket, total: 0, count: 0 }));
  const bucketByKey = new Map(buckets.map((bucket, index) => [bucket.key, index]));

  sessions.forEach((session) => {
    if (session.durationMs === null || session.openTime === null) return;
    const date = new Date(session.openTime);
    let key;
    if (selectedRange === 'day') key = localDayKey(date);
    else if (selectedRange === 'week') key = localDayKey(startOfWeek(date));
    else key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const bucket = buckets[bucketByKey.get(key)];
    if (!bucket) return;
    bucket.total += session.durationMs;
    bucket.count += 1;
  });

  buckets.forEach((bucket) => { bucket.average = bucket.count ? bucket.total / bucket.count : 0; });
  const width = 760;
  const height = 260;
  const margin = { top: 20, right: 20, bottom: 42, left: 58 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const maxValue = Math.max(60_000, ...buckets.map((bucket) => bucket.average));
  const points = buckets.map((bucket, index) => ({
    ...bucket,
    x: margin.left + (buckets.length === 1 ? plotWidth / 2 : (plotWidth * index) / (buckets.length - 1)),
    y: margin.top + plotHeight - (bucket.average / maxValue) * plotHeight
  }));
  const path = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const gridLines = Array.from({ length: 4 }, (_, index) => {
    const y = margin.top + (plotHeight * index) / 3;
    const value = maxValue * (1 - index / 3);
    const label = value < 1000 ? '0m' : formatDuration(value);
    return `<g class="iphone-chart-grid"><line x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}"/><text x="${margin.left - 10}" y="${y + 4}" text-anchor="end">${label}</text></g>`;
  }).join('');
  const labelStep = selectedRange === 'day' ? 2 : 2;
  const xLabels = points.map((point, index) => index % labelStep === 0 || index === points.length - 1
    ? `<text class="iphone-chart-xlabel" x="${point.x}" y="${height - 12}" text-anchor="middle">${escapeHtml(point.label)}</text>` : '').join('');
  const circles = points.map((point, index) => {
    const averageText = point.count ? formatDuration(point.average) : 'Sin sesiones';
    const totalText = point.count ? formatDuration(point.total) : '0m';
    const description = `${point.detail}: media ${averageText}, total ${totalText}, ${point.count} ${point.count === 1 ? 'sesión' : 'sesiones'}`;
    return `<circle class="iphone-chart-point" data-index="${index}" cx="${point.x}" cy="${point.y}" r="4.5" tabindex="0" role="img" aria-label="${escapeHtml(description)}"><title>${escapeHtml(description)}</title></circle>`;
  }).join('');

  chart.innerHTML = `<svg class="iphone-chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Tiempo medio de uso por ${selectedRange === 'day' ? 'día' : selectedRange === 'week' ? 'semana' : 'mes'}">
    ${gridLines}<path class="iphone-chart-line" d="${path}"/>${circles}${xLabels}
  </svg>`;

  const showTooltip = (point, element) => {
    const averageText = point.count ? formatDuration(point.average) : 'Sin sesiones';
    const totalText = point.count ? formatDuration(point.total) : '0m';
    tooltip.textContent = `${point.detail} · Media ${averageText} · Total ${totalText} · ${point.count} ${point.count === 1 ? 'sesión' : 'sesiones'}`;
    tooltip.hidden = false;
    const rect = wrap.getBoundingClientRect();
    const pointRect = element.getBoundingClientRect();
    const x = pointRect.left - rect.left + pointRect.width / 2;
    const y = pointRect.top - rect.top;
    tooltip.style.left = `${Math.max(8, Math.min(rect.width - tooltip.offsetWidth - 8, x - tooltip.offsetWidth / 2))}px`;
    tooltip.style.top = `${Math.max(2, y - tooltip.offsetHeight - 10)}px`;
  };
  const hideTooltip = () => { tooltip.hidden = true; };
  chart.querySelectorAll('.iphone-chart-point').forEach((pointEl) => {
    const point = points[Number(pointEl.dataset.index)];
    pointEl.addEventListener('pointerenter', () => showTooltip(point, pointEl));
    pointEl.addEventListener('pointermove', () => showTooltip(point, pointEl));
    pointEl.addEventListener('focus', () => showTooltip(point, pointEl));
    pointEl.addEventListener('pointerleave', hideTooltip);
    pointEl.addEventListener('blur', hideTooltip);
  });
}

function render(rows) {
  const metrics = buildMetrics(rows);
  const appsList = document.querySelector('#iphoneApps');
  const sessionsList = document.querySelector('#iphoneSessions');

  document.querySelector('#iphoneTotalOpens').textContent = String(metrics.totalOpens);
  document.querySelector('#iphoneTotalTime').textContent = formatAggregateDuration(metrics.totalDurationMs, metrics.completedSessions);
  document.querySelector('#iphoneAverageTime').textContent = metrics.averageDurationMs === null ? '—' : formatDuration(metrics.averageDurationMs);
  document.querySelector('#iphoneAppCount').textContent = `${metrics.apps.length} ${metrics.apps.length === 1 ? 'aplicación' : 'aplicaciones'}`;
  document.querySelector('#iphoneSessionCount').textContent = `${metrics.completedSessions} ${metrics.completedSessions === 1 ? 'sesión completada' : 'sesiones completadas'}`;

  appsList.innerHTML = metrics.apps.length ? metrics.apps.map((app) => `
    <article class="iphone-app">
      <div class="iphone-app__top"><h4 class="iphone-app__name" title="Tiempo de uso ${escapeHtml(app.name)}">Tiempo de uso ${escapeHtml(app.name)}</h4><span class="iphone-app__opens">${app.opens} ${app.opens === 1 ? 'apertura' : 'aperturas'}</span></div>
      <div class="iphone-app__details"><span>Acumulado: ${formatAggregateDuration(app.durationMs, app.completed)}</span><span>Media: ${app.completed ? formatDuration(app.durationMs / app.completed) : '—'}</span>${app.openNow ? `<span>${app.openNow} ${app.openNow === 1 ? 'sesión en curso' : 'sesiones en curso'}</span>` : ''}</div>
    </article>`).join('') : '<div class="iphone-empty">No hay aplicaciones que coincidan con el filtro.</div>';

  sessionsList.innerHTML = metrics.sessions.length ? metrics.sessions.slice(0, 20).map((session) => `
    <article class="iphone-session">
      <strong class="iphone-session__app" title="${escapeHtml(session.app)}">${escapeHtml(session.app)}</strong>
      <span class="iphone-session__cell"><small>Apertura</small>${formatDateTime(session.openTime)}</span>
      <span class="iphone-session__cell"><small>Cierre</small>${session.open ? 'En curso' : formatDateTime(session.closeTime)}</span>
      <span class="iphone-session__duration">${session.open ? 'En curso' : formatDuration(session.durationMs)}</span>
    </article>`).join('') : '<div class="iphone-empty">No hay sesiones en el filtro seleccionado.</div>';
  drawUsageChart(metrics.sessions);
}

function renderFiltered() {
  render(filteredRows());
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
  realtimeBuffer = [];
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
      lastRows = mergeRowsById(rows, realtimeBuffer);
      syncAppFilter(lastRows);
      renderFiltered();
      writeCache(lastRows);
      const stamp = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(new Date());
      setStatus(`Datos actualizados a las ${stamp}.`, 'success');
    } catch (error) {
      const cached = readCache();
      if (cached) {
        lastRows = mergeRowsById(cached.rows, realtimeBuffer);
        syncAppFilter(lastRows);
        renderFiltered();
        writeCache(lastRows);
        setStatus(`No se pudo actualizar Supabase. Mostrando la copia local.${cacheTimestamp(cached.savedAt)}`, 'cache');
      } else {
        lastRows = mergeRowsById([], realtimeBuffer);
        syncAppFilter(lastRows);
        renderFiltered();
        setStatus('No se pudieron cargar los datos y todavía no hay una copia guardada. Comprueba la conexión y los permisos de lectura RLS.', 'error');
        console.warn('[iPhone] No se pudieron leer los eventos de Supabase:', error);
      }
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      realtimeBuffer = [];
      inFlight = null;
    }
  })();
  return inFlight;
}

export function initIphone() {
  document.querySelector('#iphoneRefresh')?.addEventListener('click', loadIphoneUsage);
  document.querySelector('#iphoneSearch')?.addEventListener('input', renderFiltered);
  document.querySelector('#iphoneAppFilter')?.addEventListener('change', renderFiltered);
  document.querySelectorAll('[data-chart-range]').forEach((button) => {
    button.addEventListener('click', () => {
      selectedRange = button.dataset.chartRange;
      document.querySelectorAll('[data-chart-range]').forEach((tab) => {
        const active = tab === button;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });
      renderFiltered();
    });
  });
  document.addEventListener('dashboard:viewchange', (event) => {
    if (event.detail?.view === 'iphone') {
      startRealtime();
      loadIphoneUsage();
    } else if (event.detail?.previousView === 'iphone') {
      stopRealtime();
    }
  });
  if (document.querySelector('#view-iphone')?.classList.contains('is-active')) {
    startRealtime();
    loadIphoneUsage();
  }
}
