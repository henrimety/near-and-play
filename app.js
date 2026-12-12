'use strict';

const DEFAULT_CENTER = { lat: 33.7747, lon: -84.2963, label: 'Decatur, Georgia' };

const QUICK_PLACES = [
  { label: 'Decatur', lat: 33.7747, lon: -84.2963 },
  { label: 'Stone Mountain', lat: 33.7945, lon: -84.2165 },
  { label: 'Lithonia', lat: 33.7147, lon: -84.2995 },
  { label: 'Brookhaven', lat: 33.8362, lon: -84.256 }
];

const RADII_MI = [2, 5, 10, 25];

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'playground', label: 'Playgrounds' },
  { id: 'soccer', label: 'Soccer' },
  { id: 'football', label: 'Football' },
  { id: 'sports', label: 'Sports' },
  { id: 'nature', label: 'Nature & trails' },
  { id: 'camping', label: 'Camping' }
];

const ACTIVITY_TYPES = CATEGORIES.filter((c) => c.id !== 'all');

const TYPE_META = {
  playground: { label: 'Playground', color: '#c08a3e', query: 'playground children' },
  soccer: { label: 'Soccer', color: '#3d6f72', query: 'soccer field kids' },
  football: { label: 'Football', color: '#8a4b5a', query: 'football field' },
  sports: { label: 'Sports', color: '#5b6b60', query: 'basketball court' },
  nature: { label: 'Nature & trails', color: '#5c7a45', query: 'hiking trail forest' },
  camping: { label: 'Camping', color: '#9a6b3f', query: 'camping tent forest' }
};

const FALLBACK_NAMES = {
  playground: 'Playground',
  soccer: 'Soccer field',
  football: 'Football field',
  sports: 'Sports area',
  nature: 'Nature spot',
  camping: 'Campground'
};

const ART_PATHS = {
  playground: '<circle cx="12" cy="14" r="5"/><path d="M12 9V4M8.5 6l3.5-3 3.5 3M4 20h16"/>',
  soccer: '<circle cx="12" cy="12" r="8"/><path d="M12 8.2l4 2.4-1.6 4.9h-4.8L8 10.6 12 8.2z"/>',
  football: '<path d="M12 3l7 3.6v6.8L12 16.4l-7-3.6V6.6L12 3z"/><path d="M12 3v13.4M5 6.6l14 6.8M19 6.6L5 13.4"/>',
  sports: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 10.5h8"/>',
  nature: '<path d="M12 21v-8"/><path d="M12 13c0-4 3-7 7-7 0 4-3 7-7 7z"/><path d="M12 15c0-3-2.5-5.5-5.5-5.5C6.5 9.5 9 12 12 15z"/>',
  camping: '<path d="M3 18L12 6l9 12"/><path d="M8 18h8M12 11v7"/>'
};

const WMO = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  56: 'Freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Slight rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Heavy freezing rain',
  71: 'Slight snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Rain showers',
  81: 'Rain showers',
  82: 'Violent rain showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Thunderstorm with heavy hail'
};

const WET_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]);

const PREFS_KEY = 'nearandplay.prefs.v1';
const ACTIVITIES_KEY = 'nearandplay.activities.v1';
const IMAGES_KEY = 'nearandplay.images.v1';
const CACHE_KEY = 'nearandplay.cache.v1';

const state = {
  lat: DEFAULT_CENTER.lat,
  lon: DEFAULT_CENTER.lon,
  label: DEFAULT_CENTER.label,
  radiusMi: 5,
  category: 'all',
  places: [],
  weather: null,
  status: ''
};

const imageCache = new Map();

const $ = (id) => document.getElementById(id);

const areaHeadingEl = $('area-heading');
const distanceSummaryEl = $('distance-summary');
const quickPlacesEl = $('quick-places');
const radiusGroupEl = $('radius-group');
const latInput = $('lat-input');
const lonInput = $('lon-input');
const weatherBody = $('weather-body');
const chipsEl = $('category-chips');
const statusEl = $('status');
const errorEl = $('error');
const errorTextEl = $('error-text');
const resultsEl = $('results');
const emptyEl = $('empty');
const emptyTextEl = $('empty-text');
const resultCountEl = $('result-count');
const activitiesEl = $('activities');
const activityForm = $('activity-form');
const activityCategoryEl = $('activity-category');
const refreshBtn = $('refresh-btn');
const geoBtn = $('geo-btn');
const retryBtn = $('retry-btn');
const coordsForm = $('coords-form');

const chipButtons = new Map();

/* ---------- Small utilities ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function haversineMiles(lat1, lon1, lat2, lon2) {
  const radius = 3958.8;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

function formatDistance(miles) {
  if (!Number.isFinite(miles)) return '';
  if (miles < 0.1) return '<0.1 mi';
  return `${miles.toFixed(1)} mi`;
}

function formatTime(value) {
  if (!value) return '';
  const [h, m] = value.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  const date = new Date();
  date.setHours(h, m, 0, 0);
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function formatWhen(dateStr, timeStr) {
  if (!dateStr) return timeStr ? formatTime(timeStr) : 'Date not set';
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return timeStr ? formatTime(timeStr) : 'Date not set';
  const label = date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return timeStr ? `${label} at ${formatTime(timeStr)}` : label;
}

function shortTime(ts) {
  return new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function googleMapsUrl(place) {
  return `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}`;
}

function osmUrl(place) {
  return `https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lon}#map=17/${place.lat}/${place.lon}`;
}

/* ---------- Places ---------- */

async function fetchPlaces(lat, lon, radiusMeters) {
  const url = `/api/places?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&radius=${Math.round(radiusMeters)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.json()).error || '';
    } catch {
      /* Non-JSON error body. */
    }
    throw new Error(detail || `Places request failed (${response.status})`);
  }
  const data = await response.json();
  if (!Array.isArray(data.places)) throw new Error('Unexpected places response');
  return data;
}

/* ---------- Cached results ---------- */

function cacheKey() {
  return `${state.lat.toFixed(4)},${state.lon.toFixed(4)},${state.radiusMi}`;
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.key !== cacheKey() || !Array.isArray(parsed.places)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function loadPlaces(force = false) {
  const cached = readCache();

  if (cached && !force) {
    state.places = cached.places;
    renderResults();
    statusEl.textContent = `Showing saved results from ${shortTime(cached.ts)} · refreshing…`;
  } else {
    state.places = [];
    renderResults();
    statusEl.textContent = 'Loading places…';
  }

  try {
    const result = await fetchPlaces(state.lat, state.lon, Math.round(state.radiusMi * 1609.344));
    const places = result.places;
    state.places = places;
    errorEl.hidden = true;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ key: cacheKey(), places, ts: Date.now() }));
    } catch {
      /* Storage may be full or unavailable; results still work for this session. */
    }
    renderResults();
    if (result.source === 'snapshot') {
      const when = new Date(result.generated_at || 0).toLocaleString(undefined, {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
      });
      statusEl.textContent = `Saved places from ${when} · live update unavailable, press Refresh to retry`;
    } else if (result.cached) {
      statusEl.textContent = `${places.length} places loaded from cache · ${shortTime(Date.now())}`;
    } else {
      statusEl.textContent = `${places.length} places loaded · ${shortTime(Date.now())}`;
    }
  } catch (error) {
    errorTextEl.textContent = 'We could not load places. Check your connection and try again.';
    errorEl.hidden = false;
    if (state.places.length === 0) statusEl.textContent = '';
  }
}

/* ---------- Weather ---------- */

async function loadWeather() {
  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(state.lat));
    url.searchParams.set('longitude', String(state.lon));
    url.searchParams.set('current', 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m');
    url.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max');
    url.searchParams.set('timezone', 'auto');
    url.searchParams.set('forecast_days', '2');

    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Weather responded ${response.status}`);
    state.weather = await response.json();
    renderWeather();
  } catch {
    weatherBody.replaceChildren(el('p', 'muted small', 'Weather is unavailable right now.'));
  }
}

function isWet(code, rainChance) {
  if (WET_CODES.has(code)) return true;
  return Number.isFinite(rainChance) && rainChance >= 50;
}

function renderWeather() {
  if (!state.weather) return;
  const current = state.weather.current || {};
  const daily = state.weather.daily || {};
  const code = Number(current.weather_code);
  const rain = daily.precipitation_probability_max?.[0];
  const high = daily.temperature_2m_max?.[0];
  const low = daily.temperature_2m_min?.[0];
  const wind = current.wind_speed_10m;

  const top = el('div', 'weather-top');
  const left = document.createElement('div');
  left.append(
    el('p', 'temp', `${Math.round(current.temperature_2m ?? 0)}°F`),
    el('p', 'condition', WMO[code] || 'Unknown conditions')
  );
  const feels = el('p', 'weather-feels', `Feels like ${Math.round(current.apparent_temperature ?? current.temperature_2m ?? 0)}°F`);
  top.append(left, feels);

  const metaParts = [];
  if (typeof high === 'number') metaParts.push(`High ${Math.round(high)}°`);
  if (typeof low === 'number') metaParts.push(`Low ${Math.round(low)}°`);
  if (typeof rain === 'number') metaParts.push(`Rain ${rain}%`);
  if (typeof wind === 'number') metaParts.push(`Wind ${Math.round(wind)} mph`);
  const meta = el('p', 'weather-meta', metaParts.join(' · '));

  const wet = isWet(code, rain);
  const verdict = el('p', `verdict ${wet ? 'warn' : 'good'}`,
    wet ? 'Wet weather expected — favor indoor or covered plans' : 'Reasonable for outdoor plans');

  weatherBody.replaceChildren(top, meta, verdict);
}

/* ---------- Images ---------- */

function loadImageCache() {
  try {
    const raw = localStorage.getItem(IMAGES_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [type, url] of Object.entries(parsed)) {
      if (typeof url === 'string' && url.startsWith('http')) imageCache.set(type, url);
    }
  } catch {
    /* Ignore malformed cache. */
  }
}

function saveImageCache() {
  try {
    localStorage.setItem(IMAGES_KEY, JSON.stringify(Object.fromEntries(imageCache)));
  } catch {
    /* Ignore quota errors. */
  }
}

async function commonsImage(query) {
  const response = await fetch(`/api/image?query=${encodeURIComponent(query)}`, {
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Image service responded ${response.status}`);
  const data = await response.json();
  if (!data.url) throw new Error('No image found');
  return data.url;
}

function fallbackArt(type) {
  const color = TYPE_META[type]?.color || '#5b6b60';
  const wrap = el('div', 'art');
  wrap.style.setProperty('--art', color);
  wrap.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (ART_PATHS[type] || '') +
    '</svg>';
  return wrap;
}

function setThumbImage(thumb, url, type) {
  thumb.classList.remove('is-fallback');
  thumb.replaceChildren();
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.src = url;
  img.addEventListener('error', () => {
    thumb.classList.add('is-fallback');
    thumb.replaceChildren(fallbackArt(type));
  }, { once: true });
  thumb.append(img);
}

async function preloadImages() {
  for (const [type, meta] of Object.entries(TYPE_META)) {
    if (imageCache.has(type)) continue;
    try {
      const url = await commonsImage(meta.query);
      imageCache.set(type, url);
      saveImageCache();
      document.querySelectorAll(`.thumb[data-type="${type}"]`).forEach((thumb) => {
        setThumbImage(thumb, url, type);
      });
    } catch {
      /* Illustrated fallback stays in place. */
    }
  }
}

/* ---------- Results ---------- */

function countCategories() {
  const counts = {};
  for (const place of state.places) counts[place.type] = (counts[place.type] || 0) + 1;
  return counts;
}

function buildChips() {
  for (const category of CATEGORIES) {
    const button = el('button', 'chip-chip');
    button.type = 'button';
    button.dataset.category = category.id;

    if (category.id !== 'all') {
      const dot = el('span', 'dot', null);
      dot.style.background = TYPE_META[category.id].color;
      button.append(dot);
    }

    button.append(document.createTextNode(category.label));
    const count = el('span', 'count', '0');
    button.append(count);
    button.addEventListener('click', () => {
      state.category = category.id;
      renderResults();
    });

    chipsEl.append(button);
    chipButtons.set(category.id, button);
  }
}

function updateChips() {
  const counts = countCategories();
  for (const category of CATEGORIES) {
    const button = chipButtons.get(category.id);
    if (!button) continue;
    const count = button.querySelector('.count');
    count.textContent = String(
      category.id === 'all' ? state.places.length : counts[category.id] || 0
    );
    button.setAttribute('aria-pressed', String(state.category === category.id));
  }
}

function buildCard(place) {
  const item = el('li', 'card-item');

  const thumb = el('div', 'thumb');
  thumb.dataset.type = place.type;
  const image = imageCache.get(place.type);
  if (image) setThumbImage(thumb, image, place.type);
  else {
    thumb.classList.add('is-fallback');
    thumb.append(fallbackArt(place.type));
  }
  item.append(thumb);

  const body = el('div', 'card-body');

  const meta = el('div', 'card-meta');
  const dot = el('span', 'dot', null);
  dot.style.background = TYPE_META[place.type].color;
  meta.append(dot, document.createTextNode(TYPE_META[place.type].label));
  if (place.unnamed) meta.append(el('span', 'pill', 'Unnamed'));
  meta.append(el('span', 'dist', formatDistance(place.distance)));
  body.append(meta);

  body.append(el('h3', 'card-title', place.name));

  const subBits = [place.subtitle];
  if (place.openingHours) subBits.push(place.openingHours);
  body.append(el('p', 'card-sub', subBits.join(' · ')));

  const actions = el('div', 'card-actions');
  const directions = document.createElement('a');
  directions.className = 'btn btn-primary btn-sm';
  directions.href = googleMapsUrl(place);
  directions.target = '_blank';
  directions.rel = 'noopener noreferrer';
  directions.textContent = 'Directions';
  const map = document.createElement('a');
  map.className = 'btn btn-ghost btn-sm';
  map.href = osmUrl(place);
  map.target = '_blank';
  map.rel = 'noopener noreferrer';
  map.textContent = 'Map';
  actions.append(directions, map);
  body.append(actions);

  item.append(body);
  return item;
}

function renderResults() {
  updateChips();

  const filtered = state.places
    .filter((place) => state.category === 'all' || place.type === state.category)
    .sort((a, b) => a.distance - b.distance);

  const shown = filtered.slice(0, 150);
  resultsEl.replaceChildren(...shown.map(buildCard));

  emptyEl.hidden = filtered.length > 0;
  if (filtered.length === 0) {
    emptyTextEl.textContent =
      state.category === 'all'
        ? `No places were found within ${state.radiusMi} miles. Try a wider radius.`
        : `No ${TYPE_META[state.category].label.toLowerCase()} were found within ${state.radiusMi} miles. Try a wider radius or another activity.`;
  }

  const label = filtered.length === shown.length ? `${filtered.length} places` : `${shown.length} of ${filtered.length} places`;
  resultCountEl.textContent = `${label} within ${state.radiusMi} miles`;
  statusEl.textContent = state.status || '';
}

/* ---------- Your activities ---------- */

function loadActivities() {
  try {
    const raw = localStorage.getItem(ACTIVITIES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveActivities(list) {
  try {
    localStorage.setItem(ACTIVITIES_KEY, JSON.stringify(list));
  } catch {
    /* Ignore storage failures. */
  }
}

function buildActivityOptions() {
  for (const category of ACTIVITY_TYPES) {
    const option = document.createElement('option');
    option.value = category.id;
    option.textContent = category.label;
    activityCategoryEl.append(option);
  }
}

function activityItem(activity) {
  const item = el('li', 'activity-item');

  const main = el('div', 'activity-main');
  main.append(el('p', 'activity-title', activity.name));

  const category = CATEGORIES.find((c) => c.id === activity.category);
  const when = formatWhen(activity.date, activity.time);
  main.append(el('p', 'activity-meta', [category ? category.label : 'Activity', when].filter(Boolean).join(' · ')));

  if (activity.note) main.append(el('p', 'activity-note', activity.note));

  const remove = el('button', 'activity-delete', 'Remove');
  remove.type = 'button';
  remove.dataset.id = activity.id;
  remove.setAttribute('aria-label', `Remove ${activity.name}`);

  item.append(main, remove);
  return item;
}

function renderActivities() {
  const items = loadActivities().sort((a, b) => {
    const left = `${a.date || '9999'} ${a.time || ''}`;
    const right = `${b.date || '9999'} ${b.time || ''}`;
    return left.localeCompare(right);
  });

  if (items.length === 0) {
    const empty = el('li', 'muted small', 'Nothing planned yet. Add a class, team or meetup you know about.');
    activitiesEl.replaceChildren(empty);
    return;
  }

  activitiesEl.replaceChildren(...items.map(activityItem));
}

/* ---------- Location controls ---------- */

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      lat: state.lat,
      lon: state.lon,
      label: state.label,
      radiusMi: state.radiusMi
    }));
  } catch {
    /* Ignore. */
  }
}

function restorePrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    if (!prefs) return;
    if (Number.isFinite(prefs.lat) && Number.isFinite(prefs.lon) &&
        Math.abs(prefs.lat) <= 90 && Math.abs(prefs.lon) <= 180) {
      state.lat = prefs.lat;
      state.lon = prefs.lon;
      state.label = prefs.label || 'Your area';
      state.radiusMi = RADII_MI.includes(prefs.radiusMi) ? prefs.radiusMi : 5;
    }
  } catch {
    /* Ignore malformed preferences. */
  }
}

function buildQuickPlaces() {
  for (const place of QUICK_PLACES) {
    const button = el('button', null, place.label);
    button.type = 'button';
    button.addEventListener('click', () => setArea(place.lat, place.lon, place.label));
    quickPlacesEl.append(button);
  }
}

function buildRadius() {
  for (const miles of RADII_MI) {
    const button = el('button', 'seg-btn', `${miles}`);
    button.type = 'button';
    button.textContent = `${miles} mi`;
    button.setAttribute('aria-pressed', String(state.radiusMi === miles));
    button.addEventListener('click', () => {
      state.radiusMi = miles;
      for (const child of radiusGroupEl.children) {
        child.setAttribute('aria-pressed', String(child === button));
      }
      savePrefs();
      loadPlaces();
    });
    radiusGroupEl.append(button);
  }
}

function setArea(lat, lon, label) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  state.lat = lat;
  state.lon = lon;
  state.label = label;
  areaHeadingEl.textContent = label;
  latInput.value = lat.toFixed(6);
  lonInput.value = lon.toFixed(6);
  savePrefs();
  loadWeather();
  loadPlaces(false);
}

/* ---------- Events ---------- */

function bindEvents() {
  refreshBtn.addEventListener('click', () => loadPlaces(true));

  retryBtn.addEventListener('click', () => loadPlaces(true));

  geoBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      statusEl.textContent = 'Location is not available in this browser, Sir.';
      return;
    }
    geoBtn.disabled = true;
    geoBtn.querySelector('span').textContent = 'Locating…';

    navigator.geolocation.getCurrentPosition(
      (position) => {
        geoBtn.disabled = false;
        geoBtn.querySelector('span').textContent = 'Use my location';
        setArea(position.coords.latitude, position.coords.longitude, 'My location');
      },
      () => {
        geoBtn.disabled = false;
        geoBtn.querySelector('span').textContent = 'Use my location';
        statusEl.textContent = 'Location unavailable — staying on Decatur, Georgia.';
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  });

  coordsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const lat = Number(latInput.value);
    const lon = Number(lonInput.value);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      statusEl.textContent = 'Enter a valid latitude and longitude.';
      return;
    }
    setArea(lat, lon, 'Custom coordinates');
  });

  activityForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(activityForm);
    const name = String(data.get('name') || '').trim();
    const date = String(data.get('date') || '');
    if (!name || !date) return;

    const list = loadActivities();
    list.push({
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      name: name.slice(0, 120),
      category: String(data.get('category') || 'sports'),
      date,
      time: String(data.get('time') || ''),
      note: String(data.get('note') || '').slice(0, 200),
      createdAt: Date.now()
    });
    saveActivities(list);
    activityForm.reset();
    renderActivities();

    const existing = activityForm.parentElement.querySelector('.status');
    if (existing) existing.remove();
    const note = el('p', 'status small', 'Added to your list.');
    activityForm.insertAdjacentElement('afterend', note);
    setTimeout(() => note.remove(), 4000);
  });

  activitiesEl.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-id]');
    if (!button) return;
    const id = button.dataset.id;
    saveActivities(loadActivities().filter((activity) => activity.id !== id));
    renderActivities();
  });
}

/* ---------- Start ---------- */

function init() {
  restorePrefs();
  latInput.value = state.lat.toFixed(6);
  lonInput.value = state.lon.toFixed(6);
  areaHeadingEl.textContent = state.label;
  distanceSummaryEl.textContent = `Within ${state.radiusMi} miles`;

  buildChips();
  buildQuickPlaces();
  buildRadius();
  buildActivityOptions();
  bindEvents();
  renderActivities();

  loadImageCache();
  preloadImages();
  loadWeather();
  loadPlaces(false);
}

init();