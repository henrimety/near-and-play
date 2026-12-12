(function () {
  'use strict';

  const NAME_KEY = 'nearandplay.chat.name.v1';
  const ROOM_KEY = 'nearandplay.chat.room.v1';

  const panel = document.getElementById('chat-panel');
  const backdrop = document.getElementById('chat-backdrop');
  const fab = document.getElementById('chat-fab');
  const closeBtn = document.getElementById('chat-close');
  const tabs = Array.from(document.querySelectorAll('.chat-tab'));
  const panes = Array.from(document.querySelectorAll('.chat-pane'));
  const statusEl = document.getElementById('chat-status');
  const logEl = document.getElementById('chat-log');
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendBtn = form.querySelector('button');
  const nameInput = document.getElementById('chat-name');
  const roomInput = document.getElementById('chat-room');
  const joinBtn = document.getElementById('chat-join');

  const assistantLog = document.getElementById('assistant-log');
  const assistantForm = document.getElementById('assistant-form');
  const assistantInput = document.getElementById('assistant-input');

  let socket = null;
  let mode = 'families';
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let closedByUser = false;
  let gaveUp = false;
  let assistantBusy = false;
  let assistantHistory = [];

  function setStatus(text, tone) {
    statusEl.textContent = text;
    statusEl.classList.toggle('is-online', tone === 'online');
    statusEl.classList.toggle('is-connecting', tone === 'connecting');
  }

  function addChatMessage(message) {
    const item = document.createElement('li');
    item.className = 'msg' + (message.own ? ' own' : '');

    const meta = document.createElement('p');
    meta.className = 'msg-meta';
    const time = message.ts ? new Date(message.ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
    meta.textContent = `${message.name || 'Guest'}${time ? ' · ' + time : ''}`;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.textContent = String(message.text || '');

    item.append(meta, bubble);
    logEl.append(item);

    while (logEl.children.length > 100) logEl.firstElementChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
  }

  function addSystem(text) {
    const item = document.createElement('li');
    item.className = 'msg system';
    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.textContent = text;
    item.append(bubble);
    logEl.append(item);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function addAssistant(text, isError) {
    const item = document.createElement('li');
    item.className = 'msg' + (isError ? ' is-error' : '');

    const meta = document.createElement('p');
    meta.className = 'msg-meta';
    meta.textContent = 'Assistant';

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.textContent = text;

    item.append(meta, bubble);
    assistantLog.append(item);
    assistantLog.scrollTop = assistantLog.scrollHeight;
  }

  function connectFamilies() {
    if (mode !== 'families') return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
    if (!location.hostname) {
      setStatus('Family chat needs the app served by its server.');
      return;
    }

    const name = (nameInput.value || '').trim() || 'Guest';
    const room = (roomInput.value || '').trim() || 'Decatur';
    nameInput.value = name;
    roomInput.value = room;

    try {
      localStorage.setItem(NAME_KEY, name);
      localStorage.setItem(ROOM_KEY, room);
    } catch {
      /* Ignore storage restrictions. */
    }

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${location.host}/ws?room=${encodeURIComponent(room)}&name=${encodeURIComponent(name)}`;

    setStatus('Connecting…', 'connecting');
    input.disabled = true;
    sendBtn.disabled = true;
    gaveUp = false;
    reconnectAttempt = 0;

    socket = new WebSocket(url);

    socket.addEventListener('open', () => {
      setStatus(`Connected · ${room}`, 'online');
      input.disabled = false;
      sendBtn.disabled = false;
      input.focus();
    });

    socket.addEventListener('message', (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (data.type === 'history') {
        logEl.replaceChildren();
        (data.messages || []).forEach(addChatMessage);
      } else if (data.type === 'message') {
        addChatMessage(data);
      } else if (data.type === 'system') {
        addSystem(data.text);
      }
    });

    socket.addEventListener('close', () => {
      input.disabled = true;
      sendBtn.disabled = true;

      if (closedByUser || mode !== 'families') {
        setStatus('Not connected');
        return;
      }

      if (gaveUp) {
        setStatus('Family chat is still reconnecting…');
        return;
      }

      if (reconnectAttempt >= 4) {
        gaveUp = true;
        setStatus('Family chat server not reachable. Start it with npm start, then press Join chat.');
        return;
      }

      setStatus('Disconnected — reconnecting…');
      const delay = Math.min(1000 * 2 ** reconnectAttempt, 15000);
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(connectFamilies, delay);
    });

    socket.addEventListener('error', () => {
      /* The close event handles recovery. */
    });
  }

  function joinFamilies() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    gaveUp = false;
    reconnectAttempt = 0;
    if (socket) {
      socket.close();
      socket = null;
    }
    connectFamilies();
  }

  function sendMessage(event) {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'chat', text }));
    input.value = '';
    input.focus();
  }

  function setMode(next) {
    mode = next;
    for (const tab of tabs) {
      const active = tab.dataset.chatTab === next;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    }
    for (const pane of panes) {
      pane.hidden = pane.dataset.pane !== next;
    }
    if (next === 'families') {
      if (!socket || socket.readyState !== WebSocket.OPEN) joinFamilies();
      else input.focus();
    } else {
      assistantInput.focus();
    }
  }

  function openPanel() {
    panel.hidden = false;
    backdrop.hidden = false;
    document.body.classList.add('chat-open');
    if (mode === 'families') {
      if (!socket || socket.readyState !== WebSocket.OPEN) joinFamilies();
      else input.focus();
    } else {
      assistantInput.focus();
    }
  }

  function closePanel() {
    closedByUser = true;
    panel.hidden = true;
    backdrop.hidden = true;
    document.body.classList.remove('chat-open');
    if (socket) {
      socket.close(1000, 'user closed');
      socket = null;
    }
    input.disabled = true;
    sendBtn.disabled = true;
    setStatus('Not connected');
  }

  async function sendAssistant(text) {
    const clean = String(text || '').trim();
    if (!clean || assistantBusy) return;

    addAssistant(clean);
    assistantHistory.push({ role: 'user', content: clean.slice(0, 1000) });
    if (assistantHistory.length > 12) assistantHistory = assistantHistory.slice(-12);

    assistantBusy = true;
    assistantInput.disabled = true;

    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: assistantHistory })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
      if (typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('Empty reply');

      addAssistant(data.reply.trim());
      assistantHistory.push({ role: 'assistant', content: data.reply.trim().slice(0, 1500) });
    } catch (error) {
      assistantHistory = assistantHistory.slice(0, -1);
      addAssistant(`The assistant is unavailable right now. ${error.message}`.trim(), true);
    } finally {
      assistantBusy = false;
      assistantInput.disabled = false;
      assistantInput.focus();
    }
  }

  function bind() {
    fab.addEventListener('click', openPanel);
    closeBtn.addEventListener('click', closePanel);
    backdrop.addEventListener('click', closePanel);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) closePanel();
    });

    for (const tab of tabs) {
      tab.addEventListener('click', () => setMode(tab.dataset.chatTab));
    }

    joinBtn.addEventListener('click', joinFamilies);
    form.addEventListener('submit', sendMessage);

    assistantForm.addEventListener('submit', (event) => {
      event.preventDefault();
      sendAssistant(assistantInput.value);
    });

    document.getElementById('suggest-row').addEventListener('click', (event) => {
      const button = event.target.closest('[data-suggest]');
      if (!button) return;
      assistantInput.value = button.dataset.suggest;
      assistantInput.focus();
    });
  }

  try {
    nameInput.value = localStorage.getItem(NAME_KEY) || '';
    roomInput.value = localStorage.getItem(ROOM_KEY) || 'Decatur';
  } catch {
    /* Ignore storage restrictions. */
  }

  addAssistant('Ask me something to plan today — for example, a rain-free option for a four-year-old within five miles.');

  bind();
})();