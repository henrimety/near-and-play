'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { randomUUID } = require('crypto');
const { WebSocketServer } = require('ws');

const ROOT = __dirname;

function loadEnvFile() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile();

const PORT = Number(process.env.PORT) || 8787;
const ASSISTANT_URL = process.env.ASSISTANT_API_URL || '';
const ASSISTANT_KEY = process.env.ASSISTANT_API_KEY || '';
const ASSISTANT_MODEL = process.env.ASSISTANT_MODEL || 'gpt-4o-mini';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const DENIED = new Set(['server.js', 'package.json', 'package-lock.json', '.env']);

const SYSTEM_PROMPT =
  'You are the assistant for Near & Play, a local kids activity guide for families around Decatur, Georgia. ' +
  'Help a parent plan what to do with children: playgrounds, sports fields, trails, camping, weather-appropriate plans, and what to bring. ' +
  'Be concise, practical and warm. Do not invent specific places, prices, schedules or opening hours; suggest checking directly. ' +
  'Keep replies under about 120 words.';

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

function readBody(request, limit) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        resolve(null);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', () => resolve(null));
  });
}

function sanitizeMessages(input) {
  if (!Array.isArray(input)) return null;
  const messages = [];
  let total = 0;

  for (const item of input.slice(-12)) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) return null;
    const content = String(item.content || '').trim();
    if (!content) continue;
    total += content.length;
    if (total > 6000) return null;
    messages.push({ role: item.role, content: content.slice(0, 1500) });
  }

  return messages.length ? messages : null;
}

const imageCache = new Map();

async function handleImage(request, response) {
  if (request.method !== 'GET') {
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }

  const url = new URL(request.url, 'http://localhost');
  const query = (url.searchParams.get('query') || '').trim().slice(0, 120);
  if (!query) {
    sendJson(response, 400, { error: 'query is required' });
    return;
  }

  const key = query.toLowerCase();
  if (imageCache.has(key)) {
    sendJson(response, 200, { url: imageCache.get(key) });
    return;
  }

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrsearch: query,
    gsrnamespace: '6',
    gsrlimit: '5',
    prop: 'imageinfo',
    iiprop: 'url|mime|size',
    iiurlwidth: '800'
  });

  try {
    const upstream = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, {
      headers: { 'User-Agent': 'NearAndPlay/1.0 (family activity app)' },
      signal: AbortSignal.timeout(15000)
    });
    if (!upstream.ok) throw new Error(`Commons responded ${upstream.status}`);

    const data = await upstream.json();
    const pages = data.query?.pages || [];
    let found = null;

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      if (!/^image\/(jpeg|png|webp)$/i.test(info.mime || '')) continue;
      if ((info.width || 0) < 640) continue;
      found = info.thumburl || info.url;
      break;
    }

    if (!found) {
      sendJson(response, 404, { url: null });
      return;
    }

    imageCache.set(key, found);
    if (imageCache.size > 200) imageCache.delete(imageCache.keys().next().value);
    sendJson(response, 200, { url: found });
  } catch {
    sendJson(response, 502, { url: null });
  }
}

async function handleAssistant(request, response) {
  if (request.method !== 'POST') {
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }

  if (!ASSISTANT_URL || !ASSISTANT_KEY) {
    sendJson(response, 503, {
      error: 'Assistant is not configured. Set ASSISTANT_API_URL and ASSISTANT_API_KEY, then restart the server.'
    });
    return;
  }

  const raw = await readBody(request, 20000);
  if (raw === null) {
    sendJson(response, 413, { error: 'Request too large' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    sendJson(response, 400, { error: 'Invalid JSON body' });
    return;
  }

  const messages = sanitizeMessages(payload && payload.messages);
  if (!messages) {
    sendJson(response, 400, { error: 'Provide a non-empty messages array with user and assistant turns' });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const upstream = await fetch(ASSISTANT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ASSISTANT_KEY}`
      },
      body: JSON.stringify({
        model: ASSISTANT_MODEL,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
        temperature: 0.7,
        max_tokens: 450
      }),
      signal: controller.signal
    });

    const text = await upstream.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* Non-JSON error body. */
    }

    if (!upstream.ok) {
      const detail = (data && (data.error?.message || data.error)) || text.slice(0, 300) || `HTTP ${upstream.status}`;
      sendJson(response, 502, { error: 'Assistant provider rejected the request', detail: String(detail) });
      return;
    }

    const reply = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      sendJson(response, 502, { error: 'Assistant returned an empty reply' });
      return;
    }

    sendJson(response, 200, { reply: reply.trim() });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      sendJson(response, 504, { error: 'Assistant timed out' });
    } else {
      sendJson(response, 502, { error: 'Assistant unreachable' });
    }
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Places proxy (Overpass) ---------- */

const OVERPASS_ENDPOINTS = [
  'https://overpass.osm.ch/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter'
];

const PLACE_CACHE_TTL = 10 * 60 * 1000;
const placeCache = new Map();

let placeSnapshot = null;
try {
  placeSnapshot = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'places.json'), 'utf8'));
} catch {
  placeSnapshot = null;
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

function firstSport(value) {
  return String(value || '').split(';')[0].trim();
}

function classifyTags(tags) {
  if (tags.leisure === 'playground') return 'playground';
  if (tags.leisure === 'pitch') {
    const sport = firstSport(tags.sport);
    if (sport === 'skateboard') return null;
    if (sport === 'soccer') return 'soccer';
    if (sport === 'football') return 'football';
    return 'sports';
  }
  if (tags.tourism === 'camp_site') return 'camping';
  if (tags.leisure === 'nature_reserve' || tags.route === 'hiking') return 'nature';
  if (tags.natural === 'wood' || tags.highway === 'path' || tags.highway === 'footway' || tags.highway === 'track') {
    return 'nature';
  }
  return null;
}

function describeTags(tags, type) {
  if (type === 'playground') return 'Playground';
  if (type === 'soccer') return 'Soccer field';
  if (type === 'football') return 'Football field';
  if (type === 'sports') {
    const sport = firstSport(tags.sport);
    if (sport === 'tennis') return 'Tennis courts';
    if (sport === 'basketball') return 'Basketball court';
    if (sport === 'baseball' || sport === 'softball') return 'Ball field';
    if (sport === 'running' || sport === 'track') return 'Running track';
    if (sport) return 'Sports field';
    return 'Sports area';
  }
  if (type === 'nature') {
    if (tags.leisure === 'nature_reserve') return 'Nature preserve';
    if (tags.route === 'hiking') return 'Hiking trail';
    if (tags.highway) return 'Trail';
    return 'Nature area';
  }
  if (type === 'camping') return 'Campground';
  return 'Place';
}

function buildPlaceQuery(lat, lon, radiusMeters) {
  const around = `(around:${radiusMeters},${lat},${lon})`;
  return `[out:json][timeout:40];
(
  way["leisure"="playground"]${around};
  way["leisure"="pitch"]["sport"]${around};
  way["leisure"="pitch"]["name"]${around};
  way["leisure"="nature_reserve"]${around};
  way["natural"="wood"]["name"]${around};
  way["highway"~"^(path|footway|track)$"]["name"]${around};
  way["tourism"="camp_site"]${around};
  relation["route"="hiking"]${around};
);
out center tags;`;
}

function parsePlaceElements(centerLat, centerLon, data) {
  const elements = Array.isArray(data.elements) ? data.elements : [];
  const seen = new Set();
  const places = [];

  for (const element of elements) {
    const tags = element.tags || {};
    const lat = typeof element.lat === 'number' ? element.lat : element.center?.lat;
    const lon = typeof element.lon === 'number' ? element.lon : element.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;

    const type = classifyTags(tags);
    if (!type) continue;
    if (type !== 'playground' && !tags.name && !tags.sport) continue;

    const key = `${type}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    places.push({
      type,
      lat,
      lon,
      name: tags.name || ({ playground: 'Playground', soccer: 'Soccer field', football: 'Football field', sports: 'Sports area', nature: 'Nature spot', camping: 'Campground' }[type]),
      unnamed: !tags.name,
      subtitle: describeTags(tags, type),
      openingHours: tags.opening_hours || '',
      distance: haversineMiles(centerLat, centerLon, lat, lon)
    });
  }

  return places.sort((a, b) => a.distance - b.distance);
}

async function queryOverpassPlaces(lat, lon, radiusMeters) {
  const query = buildPlaceQuery(lat, lon, radiusMeters);
  const plan = OVERPASS_ENDPOINTS.map((endpoint, index) => ({
    endpoint,
    timeout: index === 0 ? 25000 : 20000
  }));

  let lastError = null;
  for (const { endpoint, timeout } of plan) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(timeout)
      });
      if (!response.ok) {
        lastError = new Error(`Overpass responded ${response.status}`);
        continue;
      }
      if (!(response.headers.get('content-type') || '').includes('application/json')) {
        lastError = new Error('Overpass returned a non-JSON response');
        continue;
      }
      const data = await response.json();
      const places = parsePlaceElements(lat, lon, data);
      if (places.length > 0) return places;
      lastError = new Error('No places returned');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Overpass unavailable');
}

async function handlePlaces(request, response) {
  if (request.method !== 'GET') {
    sendJson(response, 405, { error: 'Method not allowed' });
    return;
  }

  const url = new URL(request.url, 'http://localhost');
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  const radius = Number(url.searchParams.get('radius'));

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radius) ||
      Math.abs(lat) > 90 || Math.abs(lon) > 180 || radius < 1000 || radius > 50000) {
    sendJson(response, 400, { error: 'Provide lat, lon and a radius between 1000 and 50000 meters' });
    return;
  }

  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${radius}`;
  const cached = placeCache.get(key);
  if (cached && Date.now() - cached.ts < PLACE_CACHE_TTL) {
    sendJson(response, 200, { places: cached.places, count: cached.places.length, cached: true, generated_at: cached.ts });
    return;
  }

  try {
    const places = await queryOverpassPlaces(lat, lon, radius);
    placeCache.set(key, { ts: Date.now(), places });
    if (placeCache.size > 100) {
      const oldest = [...placeCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
      if (oldest) placeCache.delete(oldest[0]);
    }
    sendJson(response, 200, { places, count: places.length, cached: false, generated_at: Date.now() });
  } catch (error) {
    if (placeSnapshot && placeSnapshot.meta &&
        Math.abs(placeSnapshot.meta.center.lat - lat) < 0.01 &&
        Math.abs(placeSnapshot.meta.center.lon - lon) < 0.01 &&
        placeSnapshot.meta.radiusMeters === radius ||
        Math.abs(placeSnapshot.meta.radiusMeters - radius) <= 2) {
      sendJson(response, 200, {
        places: placeSnapshot.places,
        count: placeSnapshot.places.length,
        cached: true,
        source: 'snapshot',
        generated_at: placeSnapshot.meta.generated_at * 1000
      });
      return;
    }
    sendJson(response, 502, { error: 'Places service unavailable', detail: error.message });
  }
}

const server = http.createServer((request, response) => {
  const pathname = (request.url || '/').split('?')[0];

  if (pathname === '/api/places') {
    handlePlaces(request, response);
    return;
  }

  if (pathname === '/api/image') {
    handleImage(request, response);
    return;
  }

  if (pathname === '/api/assistant') {
    handleAssistant(request, response);
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Method not allowed');
    return;
  }

  let relative = pathname;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Bad request');
    return;
  }

  if (relative === '/') relative = '/index.html';

  const filePath = path.resolve(ROOT, `.${relative}`);
  if (!filePath.startsWith(ROOT + path.sep)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Forbidden');
    return;
  }

  if (DENIED.has(path.basename(filePath))) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    if (request.method === 'HEAD') response.end();
    else response.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map();

function cleanRoom(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .slice(0, 40) || 'decatur';
}

function cleanName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'Guest';
}

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
}

wss.on('connection', (socket, request) => {
  socket.isAlive = true;
  socket.on('pong', () => {
    socket.isAlive = true;
  });

  let room;
  try {
    room = new URL(request.url, 'http://localhost');
  } catch {
    socket.close(4000, 'Bad request');
    return;
  }

  const roomName = cleanRoom(room.searchParams.get('room'));
  const name = cleanName(room.searchParams.get('name'));

  if (!rooms.has(roomName)) rooms.set(roomName, { clients: new Set(), messages: [] });
  const roomState = rooms.get(roomName);
  roomState.clients.add(socket);

  socket.send(JSON.stringify({ type: 'history', messages: roomState.messages.slice(-50) }));

  socket.on('message', (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!data || data.type !== 'chat') return;
    const text = cleanText(data.text);
    if (!text) return;

    const now = Date.now();
    socket.rate = Array.isArray(socket.rate) ? socket.rate : [];
    socket.rate = socket.rate.filter((stamp) => now - stamp < 60000);
    if (socket.rate.length >= 12) return;
    socket.rate.push(now);

    const message = {
      type: 'message',
      id: randomUUID(),
      room: roomName,
      name,
      text,
      ts: now
    };

    roomState.messages.push(message);
    if (roomState.messages.length > 100) roomState.messages.shift();

    for (const client of roomState.clients) {
      if (client.readyState !== 1) continue;
      client.send(JSON.stringify({ ...message, own: client === socket }));
    }
  });

  socket.on('close', () => {
    roomState.clients.delete(socket);
    if (roomState.clients.size === 0) {
      setTimeout(() => {
        const current = rooms.get(roomName);
        if (current && current.clients.size === 0 && current.messages.length === 0) {
          rooms.delete(roomName);
        }
      }, 30000);
    }
  });
});

const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    if (socket.isAlive === false) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30000);

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use.`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, () => {
  console.log(`Near & Play running at http://localhost:${PORT}`);
  console.log(
    ASSISTANT_URL && ASSISTANT_KEY
      ? 'Assistant: configured'
      : 'Assistant: not configured (set ASSISTANT_API_URL and ASSISTANT_API_KEY to enable)'
  );
  console.log('Family chat: enabled on /ws');
});

process.on('SIGINT', () => {
  clearInterval(heartbeat);
  wss.close();
  server.close(() => process.exit(0));
});