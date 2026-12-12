# Near & Play

A single-page app for finding kids' activities near a home base — playgrounds, sports fields, nature preserves, trails and campgrounds — with a local weather check, a family chat, and an assistant for planning the day.

Default area: Decatur, Georgia. Everything runs from one Node server; the page itself is static HTML, CSS and JavaScript.

## Run it

Requires Node.js 18 or newer (tested on Node 26).

```bash
npm install
npm start
```

Open http://localhost:8787.

To use another port:

```bash
PORT=8791 npm start
```

On Windows PowerShell: `$env:PORT=8791; npm start`. In cmd: `set PORT=8791 && npm start`.

The family chat and the assistant both use the same server. Opening `index.html` directly from disk will not work, because chat and assistant need server routes.

## What works

- **Places.** One Overpass query per search, proxied through the server so the browser never talks to Overpass directly. Results are sorted by distance and cached on the server for ten minutes. Category filters: playgrounds, soccer, football, other sports, nature and trails, camping.
- **Weather.** Current conditions, feels-like, today's high/low, rain chance and wind from Open-Meteo, with a plain read on whether the day suits outdoor plans.
- **Images.** A photo per activity type from Wikimedia Commons, fetched through the server and cached. If no image is available, an illustrated inline graphic takes its place.
- **Saved places.** A snapshot of 667 places within five miles of Decatur was generated on 2026-12-12 and stored in `data/places.json`. If the Overpass endpoints are rate-limited or busy, that snapshot is returned for the default area and the interface says so, with a prompt to refresh. For any other centre, a failed lookup returns an error rather than stale data.
- **Your activities.** Add classes, teams and meetups that OpenStreetMap does not list. They live in this browser's local storage on this device.
- **Family chat.** A real-time room per area, using WebSockets. Pick a name and an area, join, and send. Messages are delivered to everyone in that area and are capped in length and rate. History is held in memory and resets when the server restarts.
- **Assistant.** A planning chat that talks to any OpenAI-compatible chat-completions endpoint. It receives a fixed system prompt and is instructed not to invent places, prices or hours.

## Assistant setup

Copy `.env.example` to `.env` and fill in the values:

```bash
ASSISTANT_API_URL=https://api.openai.com/v1/chat/completions
ASSISTANT_API_KEY=your-key-here
ASSISTANT_MODEL=gpt-4o-mini
```

The endpoint must accept POST with a JSON body of `{ model, messages, temperature, max_tokens }` and return `{ choices: [{ message: { content } }] }`. OpenAI, Azure (via a compatible proxy), Nebius and most other providers in the OpenAI shape work without changes. Restart the server after editing `.env`.

Without those two values the assistant panel stays usable and tells you it is not configured; it never fabricates an answer.

## Family chat notes

- There are no accounts and no invitations. Anyone who can reach the server can join a room and post. Do not expose the server directly to the public internet without adding authentication or putting it behind a trusted reverse proxy and network control.
- Room names are free-form and normalised to lowercase letters, numbers, spaces and dashes.
- Messages are stored as text and rendered as text, never HTML. Per-connection limit: 12 messages per minute, 2,000 characters each.
- History is in memory only. Restart the server and the room history goes with it.

## Data sources and limits

- Places: © OpenStreetMap contributors, ODbL. Retrieved through the Overpass API.
- Weather: Open-Meteo.
- Photographs: Wikimedia Commons contributors, under their respective licences. The app shows one generic image per activity type, not a photo of each specific place, so a picture is illustrative rather than a guarantee about that park.
- OpenStreetMap is crowd-sourced. Some entries are unnamed, imprecise or out of date. Confirm hours and access before you go.

The app lists places, not scheduled programmes. There is no single public feed for local kids' classes, teams and meetups, so those are added by you in "Your activities".

## Files

```
index.html          structure, including the chat panel
styles.css          layout, visual design, responsive rules
app.js              search, weather, cards, saved activities
chat.js             chat panel, WebSocket client, assistant client
server.js           static files, /api/places, /api/image, /api/assistant, /ws
data/places.json    offline snapshot for the Decatur default area
manifest.json, icon.svg  installable web app metadata
```

## Docker

The app runs as a single container. The image installs only the production dependency, runs as the unprivileged `node` user, and includes the Decatur snapshot.

    docker build -t near-and-play .
    docker run --rm -p 8787:8787 near-and-play

With the assistant configured at runtime, and nothing copied into the image:

    docker run --rm -p 8787:8787 --env-file .env near-and-play

Or with Compose:

    cp .env.example .env    # optional; only needed for the assistant
    docker compose up --build

The container listens on 8787 and serves the page, /api/places, /api/image, /api/assistant and /ws. `.env` is passed at runtime and is never copied into the image. Chat history lives in memory and is lost when the container restarts; the place snapshot is baked in.

Do not run the container and the Node server on the same port at once. If the Node server is still running on 8787, change the mapping to "8788:8787" or stop that process.

On Windows, Docker Desktop normally uses WSL2; if the engine will not start, that is the usual missing piece. For exposure beyond this machine, put the container behind a reverse proxy with TLS and add chat authentication, because the chat has no accounts.

## Deployment

The page and its APIs need the Node server; a static host alone cannot serve the WebSocket or the assistant proxy. To deploy, run the server on a host you control (a small VPS, or a container platform with a persistent disk is not required — memory-only chat is fine), put it behind HTTPS so the browser can use a secure context, and keep `data/places.json` with the code. For a public deployment, add authentication to the chat before opening it to anyone but you.