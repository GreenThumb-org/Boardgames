/* GreenThumbGames – Universal Free Join Directory, Host Broadcaster & In-Lobby Browser
 * Works identically to Blackjack Salon's Free Join across all GreenThumbGames!
 *  - MQTT Wildcard Directory: `greenthumb-open-rooms-v2/<FOLDER>/<CODE>` with { qos: 0, retain: true }
 *  - Heartbeat every 8s + 32s TTL + instant retained clear on start / leave / privat / pagehide
 *  - BroadcastChannel (`gt_open_rooms_v2`) for <5ms same-device tab sync
 *  - Auto-injects "Offen (Free Join) / Privat" toggle + live "Offene Räume" panel into every game lobby
 *  - Reliable 1-click Auto-Join via `?code=XXXXX&join=1`
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.GTFreeJoin = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (global) {
  'use strict';

  const OPEN_ROOMS_PREFIX = 'greenthumb-open-rooms-v2/';
  const BJ_TABLES_PREFIX = 'greenthumb-blackjack-tables-v1/';
  const BC_ALL_NAME = 'gt_open_rooms_v2';
  const BC_BJ_NAME = 'gt_blackjack_tables_v1';
  const OPEN_TTL_MS = 32000;
  const HEARTBEAT_MS = 8000;

  const MQTT_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081'
  ];

  const CODE_IDS = [
    'host-code',
    'room-code',
    'room-code-text',
    'room-code-display',
    'lobby-code-display',
    'code-display',
    'share-code'
  ];

  const CODE_INPUT_IDS = ['input-code', 'join-code', 'join-code-input', 'input-room-code', 'code-input', 'room-code-input'];
  const JOIN_BTN_IDS = ['btn-join-room', 'btn-join', 'join-go', 'btn-join-lobby', 'join-btn', 'btn-join-code'];
  const NAME_INPUT_IDS = ['input-name', 'player-name', 'player-name-input', 'input-player-name', 'name-input'];
  const START_BTN_IDS = ['btn-start-match', 'btn-start', 'btn-start-online', 'btn-start-mp', 'btn-start-game', 'start-btn'];

  function uid(n = 10) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function cleanCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/^CODE:\s*/i, '').replace(/[^A-Z0-9]/g, '');
  }

  function detectGameFolder() {
    if (typeof location === 'undefined') return '';
    const parts = (location.pathname || '').split('/').filter(Boolean);
    if (parts.length < 2) return '';
    const last = parts[parts.length - 1];
    const folder = /\.html?$/i.test(last) ? parts[parts.length - 2] : last;
    return folder === 'Boardgames' ? '' : folder;
  }

  function defaultCreateTransport(url, opts) {
    const m = global.mqtt || (typeof window !== 'undefined' ? window.mqtt : null);
    return m && typeof m.connect === 'function' ? m.connect(url, opts) : null;
  }

  function decodePayload(raw) {
    if (typeof raw === 'string') return raw;
    if (raw && typeof raw.toString === 'function') return raw.toString();
    return '';
  }

  /**
   * Live Open Rooms Directory Watcher (for index.html AND individual game lobbies)
   */
  class OpenRoomsDirectory {
    constructor(opts = {}) {
      this.folder = opts.folder || null; // null = all games, string = single game folder
      this.includeBlackjack = Boolean(opts.includeBlackjack);
      this.onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : (() => {});
      this.createTransport = typeof opts.createTransport === 'function'
        ? opts.createTransport
        : defaultCreateTransport;
      this.ttlMs = Number(opts.ttlMs) || OPEN_TTL_MS;
      this.nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : (() => Date.now());

      this.rooms = new Map(); // key ("folder:CODE") -> listing
      this.clients = [];
      this.bcAll = null;
      this.bcBj = null;
      this.closed = false;

      this._pruneTimer = setInterval(() => this._pruneStale(), 4000);
      if (this._pruneTimer && typeof this._pruneTimer.unref === 'function') {
        this._pruneTimer.unref();
      }
      this._start();
    }

    _start() {
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          this.bcAll = new BroadcastChannel(BC_ALL_NAME);
          this.bcAll.onmessage = (ev) => {
            if (this.closed || !ev.data) return;
            this.ingestUniversal(ev.data.folder, ev.data.code, ev.data.listing);
          };
        } catch (_) {}

        if (this.includeBlackjack) {
          try {
            this.bcBj = new BroadcastChannel(BC_BJ_NAME);
            this.bcBj.onmessage = (ev) => {
              if (this.closed || !ev.data) return;
              this.ingestBlackjack(ev.data.code, ev.data.listing);
            };
          } catch (_) {}
        }
      }

      const subAll = this.folder
        ? (OPEN_ROOMS_PREFIX + this.folder + '/+')
        : (OPEN_ROOMS_PREFIX + '+/+');

      for (const url of MQTT_URLS) {
        let client = null;
        try {
          client = this.createTransport(url, {
            clientId: 'gtfjdir_' + uid(10),
            clean: true,
            keepalive: 25,
            reconnectPeriod: 4500,
            connectTimeout: 5500
          });
        } catch (_) {}
        if (!client) continue;

        client.on('message', (topic, rawPayload) => {
          if (this.closed) return;
          const t = String(topic || '');
          const str = decodePayload(rawPayload);

          if (t.startsWith(OPEN_ROOMS_PREFIX)) {
            const rest = t.slice(OPEN_ROOMS_PREFIX.length);
            const parts = rest.split('/');
            if (parts.length < 2) return;
            const folder = parts[0];
            const code = cleanCode(parts[1]);
            if (!str) {
              this.ingestUniversal(folder, code, null);
              return;
            }
            try {
              this.ingestUniversal(folder, code, JSON.parse(str));
            } catch (_) {}
          } else if (this.includeBlackjack && t.startsWith(BJ_TABLES_PREFIX)) {
            const code = cleanCode(t.slice(BJ_TABLES_PREFIX.length));
            if (!str) {
              this.ingestBlackjack(code, null);
              return;
            }
            try {
              this.ingestBlackjack(code, JSON.parse(str));
            } catch (_) {}
          }
        });

        client.on('connect', () => {
          if (this.closed) return;
          try { client.subscribe(subAll, { qos: 0 }); } catch (_) {}
          if (this.includeBlackjack) {
            try { client.subscribe(BJ_TABLES_PREFIX + '+', { qos: 0 }); } catch (_) {}
          }
        });

        client.on('error', () => {});
        this.clients.push(client);
      }
    }

    ingestUniversal(folder, code, listing) {
      const c = cleanCode(code);
      if (!folder || c.length !== 5) return;
      if (this.folder && folder !== this.folder) return;
      if (folder === 'Blackjack' && this.includeBlackjack) return;

      const key = folder + ':' + c;
      const now = this.nowFn();
      const maxP = Number(listing?.maxPlayers) || 0;
      const curP = Math.max(1, Number(listing?.playerCount) || 1);

      if (
        !listing ||
        !listing.isOpen ||
        (maxP > 0 && curP >= maxP) ||
        (listing.ts && now - listing.ts > this.ttlMs)
      ) {
        if (this.rooms.delete(key)) this._emit();
        return;
      }

      const prev = this.rooms.get(key);
      if (prev && prev.ts && listing.ts && listing.ts < prev.ts) return;

      this.rooms.set(key, {
        key,
        code: c,
        folder,
        title: String(listing.title || folder).slice(0, 28),
        href: listing.href || (folder + '/index.html'),
        hostName: String(listing.hostName || '').slice(0, 18),
        playerCount: curP,
        maxPlayers: maxP,
        isOpen: true,
        ts: listing.ts || now
      });
      this._emit();
    }

    ingestBlackjack(code, listing) {
      const c = cleanCode(code);
      if (c.length !== 5) return;
      const key = 'Blackjack:' + c;
      const now = this.nowFn();
      const maxP = Math.max(1, Number(listing?.maxPlayers) || 6);
      const curP = Math.max(1, Number(listing?.playerCount) || 1);

      if (
        !listing ||
        !listing.isOpen ||
        curP >= maxP ||
        (listing.ts && now - listing.ts > this.ttlMs)
      ) {
        if (this.rooms.delete(key)) this._emit();
        return;
      }

      const prev = this.rooms.get(key);
      if (prev && prev.ts && listing.ts && listing.ts < prev.ts) return;

      this.rooms.set(key, {
        key,
        code: c,
        folder: 'Blackjack',
        title: String(listing.tableName || 'Blackjack Salon').slice(0, 28),
        href: 'Blackjack/index.html',
        hostName: String(listing.hostName || '').slice(0, 18),
        playerCount: curP,
        maxPlayers: maxP,
        isOpen: true,
        ts: listing.ts || now
      });
      this._emit();
    }

    _pruneStale() {
      const now = this.nowFn();
      let changed = false;
      for (const [k, item] of this.rooms.entries()) {
        if (now - item.ts > this.ttlMs) {
          this.rooms.delete(k);
          changed = true;
        }
      }
      if (changed) this._emit();
    }

    getOpenRooms() {
      return Array.from(this.rooms.values()).sort(
        (a, b) => (b.playerCount - a.playerCount) || (b.ts - a.ts)
      );
    }

    _emit() {
      this.onUpdate(this.getOpenRooms());
    }

    destroy() {
      if (this.closed) return;
      this.closed = true;
      clearInterval(this._pruneTimer);
      if (this.bcAll) { try { this.bcAll.close(); } catch (_) {} this.bcAll = null; }
      if (this.bcBj) { try { this.bcBj.close(); } catch (_) {} this.bcBj = null; }
      for (const c of this.clients) {
        try { c.end(true); } catch (_) {}
      }
      this.clients = [];
    }
  }

  /**
   * Host Open-Room Publisher (retained MQTT + BroadcastChannel + 8s heartbeat)
   */
  class OpenRoomPublisher {
    constructor(opts = {}) {
      this.createTransport = typeof opts.createTransport === 'function'
        ? opts.createTransport
        : defaultCreateTransport;
      this.nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : (() => Date.now());
      this.heartbeatMs = Number(opts.heartbeatMs) || HEARTBEAT_MS;

      this.isPublic = opts.isPublic !== false; // Default: Offen (Free Join)
      this.activeRoom = null; // { code, folder, title, hostName, playerCount, maxPlayers }
      this.clients = [];
      this.connected = new Set();
      this.bc = null;
      this.heartbeatTimer = null;
      this.started = false;
      this.closed = false;

      if (typeof BroadcastChannel !== 'undefined') {
        try { this.bc = new BroadcastChannel(BC_ALL_NAME); } catch (_) {}
      }
    }

    _ensureConnected() {
      if (this.started || this.closed) return;
      this.started = true;
      MQTT_URLS.forEach((url, idx) => {
        let c = null;
        try {
          c = this.createTransport(url, {
            clientId: 'gtfjpub_' + uid(10),
            clean: true,
            keepalive: 25,
            reconnectPeriod: 4000,
            connectTimeout: 5500
          });
        } catch (_) {}
        if (!c) return;
        const id = 'b' + idx;
        c.on('connect', () => {
          if (this.closed) return;
          this.connected.add(id);
          if (this.activeRoom && this.isPublic) {
            this._publishSingle(c, this.activeRoom, true);
          }
        });
        c.on('close', () => { this.connected.delete(id); });
        c.on('error', () => {});
        this.clients.push({ id, client: c });
      });
    }

    _topicFor(room) {
      return OPEN_ROOMS_PREFIX + room.folder + '/' + room.code;
    }

    _buildListing(room) {
      return {
        code: room.code,
        folder: room.folder,
        title: String(room.title || room.folder).slice(0, 28),
        href: room.folder + '/index.html',
        hostName: String(room.hostName || '').slice(0, 18),
        playerCount: Math.max(1, Number(room.playerCount) || 1),
        maxPlayers: Math.max(0, Number(room.maxPlayers) || 0),
        isOpen: true,
        ts: this.nowFn()
      };
    }

    _publishSingle(client, room, isOpen) {
      if (!client || !client.connected) return;
      const topic = this._topicFor(room);
      const raw = isOpen ? JSON.stringify(this._buildListing(room)) : '';
      try {
        client.publish(topic, raw, { qos: 0, retain: true });
      } catch (_) {}
    }

    _broadcastState(room, isOpen) {
      if (!room || room.folder === 'Blackjack') return;
      const listing = isOpen ? this._buildListing(room) : null;
      if (this.bc) {
        try {
          this.bc.postMessage({ folder: room.folder, code: room.code, listing });
        } catch (_) {}
      }
      for (const entry of this.clients) {
        this._publishSingle(entry.client, room, isOpen);
      }
    }

    publish(roomOpts) {
      const code = cleanCode(roomOpts?.code);
      const folder = String(roomOpts?.folder || '').trim();
      if (code.length !== 5 || !folder || folder === 'Blackjack') return false;

      // If switching to a different room, clear the old retained topic first
      if (this.activeRoom && (this.activeRoom.code !== code || this.activeRoom.folder !== folder)) {
        this._broadcastState(this.activeRoom, false);
      }

      this.activeRoom = {
        code,
        folder,
        title: roomOpts.title || folder,
        hostName: roomOpts.hostName || '',
        playerCount: Math.max(1, Number(roomOpts.playerCount) || 1),
        maxPlayers: Math.max(0, Number(roomOpts.maxPlayers) || 0)
      };

      this._ensureConnected();
      if (this.isPublic) {
        this._broadcastState(this.activeRoom, true);
      }

      if (!this.heartbeatTimer) {
        this.heartbeatTimer = setInterval(() => {
          if (this.activeRoom && this.isPublic && !this.closed) {
            this._broadcastState(this.activeRoom, true);
          }
        }, this.heartbeatMs);
        if (this.heartbeatTimer && typeof this.heartbeatTimer.unref === 'function') {
          this.heartbeatTimer.unref();
        }
      }
      return true;
    }

    update(patch) {
      if (!this.activeRoom) return;
      Object.assign(this.activeRoom, patch || {});
      if (this.isPublic) {
        this._broadcastState(this.activeRoom, true);
      }
    }

    setPublic(flag) {
      const next = Boolean(flag);
      if (this.isPublic === next) return;
      this.isPublic = next;
      if (this.activeRoom) {
        this._broadcastState(this.activeRoom, this.isPublic);
      }
    }

    clear() {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.activeRoom) {
        const old = this.activeRoom;
        this.activeRoom = null;
        this._broadcastState(old, false);
      }
    }

    destroy() {
      if (this.closed) return;
      this.clear();
      this.closed = true;
      if (this.bc) { try { this.bc.close(); } catch (_) {} this.bc = null; }
      for (const entry of this.clients) {
        try { entry.client.end(false); } catch (_) {}
      }
      this.clients = [];
      this.connected.clear();
    }
  }

  // ---------- Browser Auto-Integration for Every Game Lobby ----------
  let sharedPublisher = null;
  let gameDirWatcher = null;

  function getPublisher() {
    if (!sharedPublisher) sharedPublisher = new OpenRoomPublisher();
    return sharedPublisher;
  }

  function isVisible(el) {
    return Boolean(el && el.offsetParent !== null);
  }

  function readHostName() {
    for (const id of NAME_INPUT_IDS) {
      const el = document.getElementById(id);
      if (el && el.value && el.value.trim()) return el.value.trim().slice(0, 18);
    }
    try {
      const saved = localStorage.getItem('gt-name') || localStorage.getItem('gt_pa_name') || localStorage.getItem('gt_trickytowers_name');
      if (saved && saved.trim()) return saved.trim().slice(0, 18);
    } catch (_) {}
    return '';
  }

  function readRosterCounts() {
    const countEl = document.getElementById('roster-count') || document.getElementById('lobby-player-count');
    let playerCount = 1;
    let maxPlayers = 0;

    if (countEl) {
      const n = parseInt(countEl.textContent, 10);
      if (Number.isFinite(n) && n > 0) playerCount = n;
      const parentTxt = (countEl.parentElement && countEl.parentElement.textContent) || '';
      const m = parentTxt.match(/\/\s*(\d{1,2})/);
      if (m) maxPlayers = parseInt(m[1], 10) || 0;
    } else {
      const rows = document.querySelectorAll('.roster-row, .lobby-player-row');
      if (rows.length > 0) playerCount = rows.length;
    }
    return { playerCount, maxPlayers };
  }

  function readGameTitle(folder) {
    const h1 = document.querySelector('.gt-title, h1');
    if (h1 && h1.textContent && h1.textContent.trim().length <= 28) {
      return h1.textContent.trim();
    }
    const raw = (document.title || folder).split(/[–—|-]/)[0].trim();
    return raw || folder;
  }

  function detectVisibleHostLobbyCode() {
    // If the user explicitly joined via URL (?code=...) as guest, never re-announce as host
    // unless a Start button is visible & active (meaning they became/are host)
    const startBtns = START_BTN_IDS.map((id) => document.getElementById(id)).filter(Boolean);
    const anyStartBtnExists = startBtns.length > 0;
    const anyStartBtnVisible = startBtns.some((b) => !b.classList.contains('hidden') && isVisible(b));

    // Check hint text for guest waiting message
    const hintEl = document.getElementById('room-hint') || document.getElementById('lobby-status');
    const hintTxt = (hintEl && hintEl.textContent || '').toLowerCase();
    const looksLikeGuest = hintTxt.includes('warte darauf, dass der host') || hintTxt.includes('warte auf host');

    for (const id of CODE_IDS) {
      const el = document.getElementById(id);
      if (!el || !isVisible(el)) continue;
      const code = cleanCode(el.textContent);
      if (code.length !== 5) continue;
      if (looksLikeGuest) return null;
      if (anyStartBtnExists && !anyStartBtnVisible) {
        // In lobbies that have a Start button hidden for guests, only host sees it
        // (Exception: 2P games that auto-start when guest joins have no Start button at all)
        const roomStep = document.getElementById('room-step');
        if (roomStep && isVisible(roomStep)) return null;
      }
      return code;
    }
    return null;
  }

  function triggerInGameJoin(code) {
    const c = cleanCode(code);
    if (c.length !== 5) return false;

    // Ensure player has a name if name input is visible & empty
    for (const id of NAME_INPUT_IDS) {
      const el = document.getElementById(id);
      if (el && !el.value.trim()) {
        const saved = readHostName();
        if (saved) {
          el.value = saved;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        break;
      }
    }

    let filled = false;
    for (const id of CODE_INPUT_IDS) {
      const el = document.getElementById(id);
      if (el) {
        el.value = c;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        filled = true;
        break;
      }
    }

    for (const id of JOIN_BTN_IDS) {
      const btn = document.getElementById(id);
      if (btn && !btn.disabled && isVisible(btn)) {
        btn.click();
        return true;
      }
    }
    return filled;
  }

  function runAutoJoinFromUrl() {
    if (typeof location === 'undefined') return;
    const qs = new URLSearchParams(location.search);
    if (qs.get('party') === '1') return;
    if (qs.get('join') !== '1') return;
    const code = cleanCode(qs.get('code'));
    if (code.length !== 5) return;

    let attempts = 0;
    const tryJoin = () => {
      attempts++;
      const clicked = triggerInGameJoin(code);
      if (clicked || attempts >= 28) {
        clearInterval(timer);
      }
    };
    const timer = setInterval(tryJoin, 160);
    setTimeout(tryJoin, 120);
  }

  function buildVisibilityBar(pub) {
    const wrap = document.createElement('div');
    wrap.className = 'gt-fj-vis-bar';
    wrap.innerHTML =
      '<span class="gt-fj-vis-label">Raum-Sichtbarkeit</span>' +
      '<div class="gt-fj-seg" role="group" aria-label="Raum-Sichtbarkeit">' +
      '  <button type="button" class="gt-fj-seg-btn active" data-vis="public">Offen (Free Join)</button>' +
      '  <button type="button" class="gt-fj-seg-btn" data-vis="private">Privat (nur Code)</button>' +
      '</div>';

    const syncButtons = () => {
      document.querySelectorAll('.gt-fj-seg-btn').forEach((b) => {
        const isPubBtn = b.dataset.vis === 'public';
        b.classList.toggle('active', isPubBtn === pub.isPublic);
      });
    };

    wrap.addEventListener('click', (e) => {
      const btn = e.target.closest('.gt-fj-seg-btn');
      if (!btn) return;
      pub.setPublic(btn.dataset.vis === 'public');
      syncButtons();
    });

    syncButtons();
    return wrap;
  }

  function injectLobbyUi(folder, pub) {
    if (typeof document === 'undefined' || !document.body) return;
    if (document.getElementById('gt-fj-open-panel')) return;

    // 1. Inject Öffentlich / Privat toggle into connect-step / first panel AND room-step code hero
    const createBtn = document.getElementById('btn-create-room') ||
      document.getElementById('btn-host') ||
      document.getElementById('btn-create') ||
      document.getElementById('btn-create-lobby');

    if (createBtn && createBtn.parentElement) {
      const hostPanel = createBtn.closest('.gt-panel') || createBtn.parentElement;
      if (hostPanel && !hostPanel.querySelector('.gt-fj-vis-bar')) {
        const bar = buildVisibilityBar(pub);
        const btnRow = createBtn.closest('.gt-btn-row') || createBtn;
        if (btnRow.parentElement) {
          btnRow.parentElement.insertBefore(bar, btnRow);
        }
      }
    }

    const codeHero = document.querySelector('.gt-code-hero');
    if (codeHero && !codeHero.parentElement.querySelector('.gt-fj-vis-bar')) {
      codeHero.insertAdjacentElement('afterend', buildVisibilityBar(pub));
    }

    // 2. Inject Live "Offene Räume" browser panel into the lobby
    const anchor = document.getElementById('connect-step') ||
      document.querySelector('.gt-menu-grid') ||
      document.querySelector('.gt-shell');

    if (!anchor) return;

    const panel = document.createElement('section');
    panel.id = 'gt-fj-open-panel';
    panel.className = 'gt-panel gt-fj-panel';
    panel.innerHTML =
      '<div class="gt-fj-head">' +
      '  <h2 style="margin:0">Offene Räume (Free Join)</h2>' +
      '  <span class="gt-fj-live-pill"><span class="gt-fj-live-dot"></span><span id="gt-fj-count">Live</span></span>' +
      '</div>' +
      '<p class="gt-sub" style="margin:6px 0 12px">Alle öffentlichen Räume dieses Spiels erscheinen hier automatisch in Echtzeit – ein Klick genügt zum Beitreten.</p>' +
      '<div id="gt-fj-list" class="gt-fj-list">' +
      '  <div class="gt-fj-empty">Aktuell kein offener Raum aktiv – erstelle einfach oben deinen eigenen!</div>' +
      '</div>';

    // Place cleanly right below #connect-step / .gt-menu-grid so we never break 2-column grid balance
    if (anchor.classList.contains('gt-menu-grid')) {
      anchor.insertAdjacentElement('afterend', panel);
    } else {
      anchor.appendChild(panel);
    }

    const listEl = panel.querySelector('#gt-fj-list');
    const countEl = panel.querySelector('#gt-fj-count');

    const renderRooms = (rooms) => {
      // Hide our own hosted room from the join list so we don't join ourselves
      const myCode = pub.activeRoom ? pub.activeRoom.code : '';
      const visible = rooms.filter((r) => r.code !== myCode);

      if (countEl) {
        countEl.textContent = visible.length === 0
          ? 'Live'
          : (visible.length === 1 ? '1 offen' : (visible.length + ' offen'));
      }

      if (visible.length === 0) {
        listEl.innerHTML = '<div class="gt-fj-empty">Aktuell kein offener Raum aktiv – erstelle einfach oben deinen eigenen!</div>';
        return;
      }

      listEl.replaceChildren();
      for (const r of visible) {
        const row = document.createElement('div');
        row.className = 'gt-fj-row';

        const info = document.createElement('div');
        info.className = 'gt-fj-info';

        const title = document.createElement('strong');
        title.textContent = r.hostName ? ('Raum von ' + r.hostName) : ('Raum ' + r.code);

        const meta = document.createElement('span');
        meta.className = 'gt-fj-meta';
        meta.textContent = r.maxPlayers
          ? (r.playerCount + '/' + r.maxPlayers + ' Spieler · Code ' + r.code)
          : (r.playerCount + ' Spieler · Code ' + r.code);

        info.append(title, meta);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gt-btn sm primary';
        btn.textContent = 'Beitreten';
        btn.addEventListener('click', () => {
          triggerInGameJoin(r.code);
        });

        row.append(info, btn);
        listEl.appendChild(row);
      }
    };

    gameDirWatcher = new OpenRoomsDirectory({
      folder,
      includeBlackjack: false,
      onUpdate: renderRooms
    });
  }

  function initGameFreeJoin() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const qs = new URLSearchParams(location.search);
    if (qs.get('party') === '1') return;

    const folder = detectGameFolder();
    if (!folder || folder === 'Blackjack') return;

    const pub = getPublisher();
    injectLobbyUi(folder, pub);
    runAutoJoinFromUrl();

    const syncDomLobby = () => {
      const code = detectVisibleHostLobbyCode();
      if (code) {
        const { playerCount, maxPlayers } = readRosterCounts();
        const title = readGameTitle(folder);
        const hostName = readHostName();
        if (!pub.activeRoom || pub.activeRoom.code !== code) {
          pub.publish({ code, folder, title, hostName, playerCount, maxPlayers });
        } else if (
          pub.activeRoom.playerCount !== playerCount ||
          pub.activeRoom.maxPlayers !== maxPlayers ||
          pub.activeRoom.hostName !== hostName
        ) {
          pub.update({ playerCount, maxPlayers, hostName });
        }
      } else if (pub.activeRoom && !pub._manualLocked) {
        pub.clear();
      }
    };

    const obs = new MutationObserver(syncDomLobby);
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    syncDomLobby();

    window.addEventListener('pagehide', () => {
      pub.clear();
      if (gameDirWatcher) gameDirWatcher.destroy();
    });
    window.addEventListener('beforeunload', () => {
      pub.clear();
    });
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', initGameFreeJoin);
    } else {
      initGameFreeJoin();
    }
  }

  return {
    OPEN_ROOMS_PREFIX,
    BJ_TABLES_PREFIX,
    OPEN_TTL_MS,
    HEARTBEAT_MS,
    OpenRoomsDirectory,
    OpenRoomPublisher,
    getPublisher,
    detectGameFolder,
    cleanCode,
    registerOpenRoom(opts) {
      const pub = getPublisher();
      pub._manualLocked = true;
      return pub.publish({
        ...opts,
        folder: opts?.folder || detectGameFolder()
      });
    },
    updateOpenRoom(patch) {
      getPublisher().update(patch);
    },
    setOpenRoomPublic(flag) {
      getPublisher().setPublic(flag);
    },
    clearOpenRoom() {
      const pub = getPublisher();
      pub._manualLocked = false;
      pub.clear();
    }
  };
});
