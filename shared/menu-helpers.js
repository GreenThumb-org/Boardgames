/* GreenThumbGames – Shared Menu, Invite-Link & Universal Room Directory Helpers
 * Used by index.html and all 17 games so:
 *  - [Code kopieren] & [Link kopieren] (?code=XXXXX) work consistently
 *  - Hosts automatically announce active rooms on `greenthumb-dir-v1-<CODE>`
 *  - The Main Menu can look up any 5-char room code and jump straight to the right game!
 */
(function (global) {
  'use strict';

  const DIR_PREFIX = 'greenthumb-dir-v1-';
  const OPEN_ROOMS_PREFIX = 'greenthumb-open-rooms-v1/';
  const DIR_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
  const OPEN_HEARTBEAT_MS = 10000;
  const MQTT_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081'
  ];

  function uid(n) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function detectGameFolder() {
    const parts = (location.pathname || '').split('/').filter(Boolean);
    if (parts.length < 2) return '';
    const last = parts[parts.length - 1];
    return /\.html?$/i.test(last) ? parts[parts.length - 2] : last;
  }

  function copyText(text, btn, doneLabel) {
    if (!text) return;
    const label = doneLabel || 'Kopiert!';
    const flash = () => {
      if (!btn) return;
      const old = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = old;
      btn.textContent = label;
      clearTimeout(btn._gtCopyTimer);
      btn._gtCopyTimer = setTimeout(() => { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(flash, () => window.prompt('Zum Kopieren:', text));
    } else {
      window.prompt('Zum Kopieren:', text);
    }
  }

  function inviteUrl(code) {
    const clean = String(code || '').trim().toUpperCase();
    return location.origin + location.pathname + '?code=' + encodeURIComponent(clean);
  }

  function bindCopyLink(btnOrId, getCode) {
    const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
    if (!btn) return;
    btn.addEventListener('click', () => {
      const code = typeof getCode === 'function' ? getCode() : '';
      const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (!clean || clean === '-----') return;
      copyText(inviteUrl(clean), btn, 'Link kopiert!');
    });
  }

  function readUrlCode() {
    const raw = new URLSearchParams(location.search).get('code');
    if (!raw) return '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }

  function prefillCodeFromUrl(inputOrId, onFound) {
    const code = readUrlCode();
    if (!code) return '';
    const el = typeof inputOrId === 'string' ? document.getElementById(inputOrId) : inputOrId;
    if (el) {
      el.value = code;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (typeof onFound === 'function') onFound(code);
    // 1-click Free Join from main hub (?code=XXXXX&join=1)
    const qs = new URLSearchParams(location.search);
    if (qs.get('join') === '1' && qs.get('party') !== '1') {
      const joinIds = ['join-go', 'btn-join', 'btn-join-room', 'btn-join-lobby'];
      setTimeout(() => {
        for (const id of joinIds) {
          const btn = document.getElementById(id);
          if (btn && !btn.disabled && btn.offsetParent !== null) {
            btn.click();
            return;
          }
        }
      }, 260);
    }
    return code;
  }

  /* ---------- Universal MQTT Room Directory & Live Free-Join Broadcast (Zero-Backend) ---------- */
  let activeAnnounce = null;
  let openRoomBc = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') openRoomBc = new BroadcastChannel('gt_open_rooms_v1');
  } catch (e) {}

  function readVisiblePlayerCount() {
    const el = document.getElementById('roster-count') || document.getElementById('lobby-player-count');
    if (!el) return 1;
    const n = parseInt(el.textContent, 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function isLobbyOpenForFreeJoin() {
    const lobbyIds = ['host-code', 'room-code', 'room-code-text', 'room-code-display', 'lobby-code-display'];
    for (const id of lobbyIds) {
      const el = document.getElementById(id);
      if (el && el.offsetParent !== null) {
        const txt = (el.textContent || '').trim().toUpperCase().replace(/^CODE:\s*/i, '');
        if (/^[A-Z0-9]{5}$/.test(txt)) return true;
      }
    }
    return false;
  }

  function publishOpenRoomState(entry, isOpen) {
    if (!entry || entry.folder === 'Blackjack') return;
    const openTopic = OPEN_ROOMS_PREFIX + entry.code;
    const listing = isOpen
      ? {
          code: entry.code,
          folder: entry.folder,
          title: (document.title || entry.folder).split(/[–—|-]/)[0].trim().slice(0, 28) || entry.folder,
          href: entry.folder + '/index.html',
          playerCount: readVisiblePlayerCount(),
          isOpen: true,
          ts: Date.now()
        }
      : null;

    if (openRoomBc) {
      try { openRoomBc.postMessage({ code: entry.code, listing }); } catch (e) {}
    }

    const raw = listing ? JSON.stringify(listing) : '';
    entry.clients.forEach((c) => {
      try {
        if (c.connected) c.publish(openTopic, raw, { qos: 0, retain: false });
      } catch (e) {}
    });
  }

  function clearRoomAnnouncement() {
    if (!activeAnnounce) return;
    const entry = activeAnnounce;
    activeAnnounce = null;
    if (entry.heartbeat) clearInterval(entry.heartbeat);
    publishOpenRoomState(entry, false);
    entry.clients.forEach((c) => {
      try {
        if (c.connected) c.publish(entry.topic, '', { qos: 0, retain: true });
        setTimeout(() => { try { c.end(true); } catch (e) {} }, 150);
      } catch (e) {}
    });
  }

  function announceRoom(code, folderOverride) {
    const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== 5) return;
    const folder = folderOverride || detectGameFolder();
    if (!folder || folder === 'Boardgames') return;
    if (typeof global.mqtt === 'undefined' || !global.mqtt.connect) return;

    if (activeAnnounce && activeAnnounce.code === clean && activeAnnounce.folder === folder) return;
    clearRoomAnnouncement();

    const topic = DIR_PREFIX + clean;
    const payload = JSON.stringify({ folder, href: folder + '/index.html', ts: Date.now() });
    const clients = [];
    const entry = { code: clean, folder, topic, clients, heartbeat: null, wasOpen: false };
    activeAnnounce = entry;

    const syncOpenState = () => {
      if (activeAnnounce !== entry) return;
      const openNow = isLobbyOpenForFreeJoin();
      if (openNow) {
        entry.wasOpen = true;
        publishOpenRoomState(entry, true);
      } else if (entry.wasOpen) {
        entry.wasOpen = false;
        publishOpenRoomState(entry, false);
      }
    };

    entry.heartbeat = setInterval(syncOpenState, OPEN_HEARTBEAT_MS);

    MQTT_URLS.forEach((url) => {
      try {
        const c = global.mqtt.connect(url, {
          clientId: 'gtdir-h-' + uid(10),
          clean: true,
          keepalive: 30,
          reconnectPeriod: 0,
          connectTimeout: 5000
        });
        c.on('connect', () => {
          try { c.publish(topic, payload, { qos: 0, retain: true }); } catch (e) {}
          syncOpenState();
        });
        c.on('error', () => {});
        clients.push(c);
      } catch (e) {}
    });

    setTimeout(syncOpenState, 250);
  }

  function lookupRoom(code, timeoutMs) {
    const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== 5) return Promise.resolve(null);
    if (typeof global.mqtt === 'undefined' || !global.mqtt.connect) return Promise.resolve(null);

    const topic = DIR_PREFIX + clean;
    const wait = timeoutMs || 3800;

    return new Promise((resolve) => {
      let done = false;
      const clients = [];
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clients.forEach((c) => { try { c.end(true); } catch (e) {} });
        resolve(res);
      };

      const timer = setTimeout(() => finish(null), wait);

      MQTT_URLS.forEach((url) => {
        try {
          const c = global.mqtt.connect(url, {
            clientId: 'gtdir-l-' + uid(10),
            clean: true,
            keepalive: 20,
            reconnectPeriod: 0,
            connectTimeout: 4500
          });
          c.on('connect', () => {
            c.subscribe(topic, { qos: 0 });
          });
          c.on('message', (_t, buf) => {
            try {
              const str = buf.toString();
              if (!str) return;
              const d = JSON.parse(str);
              if (d && d.folder && (!d.ts || Date.now() - d.ts < DIR_TTL_MS)) {
                finish({ folder: d.folder, href: d.href || (d.folder + '/index.html'), code: clean });
              }
            } catch (e) {}
          });
          c.on('error', () => {});
          clients.push(c);
        } catch (e) {}
      });
    });
  }

  // Automatically observe standard room-code elements in any game page and announce to the directory
  const CODE_IDS = ['host-code', 'room-code', 'room-code-text', 'room-code-display', 'lobby-code-display', 'hud-room-code'];
  function startDomCodeObserver() {
    const folder = detectGameFolder();
    if (!folder || !document.body) return;

    const scan = () => {
      for (const id of CODE_IDS) {
        const el = document.getElementById(id);
        if (!el) continue;
        const txt = (el.textContent || '').trim().toUpperCase().replace(/^CODE:\s*/i, '');
        if (/^[A-Z0-9]{5}$/.test(txt)) {
          announceRoom(txt, folder);
          return;
        }
      }
    };

    const obs = new MutationObserver(scan);
    obs.observe(document.body, { subtree: true, childList: true, characterData: true });
    scan();
  }

  /* ---------- Port-443 HTTPS Fallback Client (ntfy.sh, MQTT-compatible API) ---------- */
  function createNtfyClient() {
    if (typeof global.EventSource === 'undefined') return null;
    const listeners = { connect: [], message: [], error: [] };
    let es = null;
    let closed = false;
    let subTopic = '';
    const emit = (ev, ...args) => {
      (listeners[ev] || []).forEach((fn) => { try { fn(...args); } catch (e) {} });
    };

    const client = {
      connected: false,
      on(ev, fn) {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
        return client;
      },
      subscribe(topic, _opts, cb) {
        if (closed) return;
        subTopic = topic;
        const open = () => {
          if (closed) return;
          try { es = new EventSource('https://ntfy.sh/' + encodeURIComponent(subTopic) + '/sse'); } catch (e) { return; }
          es.onopen = () => {
            client.connected = true;
            if (typeof cb === 'function') { const fn = cb; cb = null; fn(null); }
          };
          es.onmessage = (e) => {
            try {
              const d = JSON.parse(e.data);
              if (d && d.event === 'message' && typeof d.message === 'string') {
                emit('message', subTopic, d.message);
              }
            } catch (err) {}
          };
          es.onerror = () => {
            if (closed) return;
            if (es && es.readyState === 2) {
              es.close();
              setTimeout(open, 3000);
            }
          };
        };
        open();
      },
      publish(topic, payload) {
        if (closed) return;
        try {
          fetch('https://ntfy.sh/' + encodeURIComponent(topic), {
            method: 'POST',
            body: typeof payload === 'string' ? payload : String(payload),
            keepalive: true
          }).catch(() => {});
        } catch (e) {}
      },
      end() {
        closed = true;
        client.connected = false;
        try { if (es) es.close(); } catch (e) {}
      }
    };

    setTimeout(() => { if (!closed) emit('connect'); }, 30);
    return client;
  }

  /* ---------- Zero-Settings Party Mode Bridge (?party=1) ---------- */
  function initPartyModeBridge() {
    const qs = new URLSearchParams(location.search);
    if (qs.get('party') !== '1') return;

    const role = qs.get('role') || '';
    const code = (qs.get('code') || '').trim().toUpperCase().slice(0, 5);
    const name = (qs.get('name') || '').trim().slice(0, 14);
    const expectedPlayers = Math.max(1, Number(qs.get('players')) || 2);

    // Hide topbar, settings, role pickers, and leave controls so no settings can be changed in Party Mode
    const st = document.createElement('style');
    st.textContent = [
      '.topbar,.gt-topbar,.ability-config-box,.settings-box,.config-box,.config-grid,.config-row,',
      '#mode-group,#mode-selector,#arena-selector,.mode-switch,.role-grid,.saved-games-panel,',
      '[data-back],[data-leave],#btn-leave,#btn-leave-room,#btn-lobby-guide,.studio-banner',
      '{display:none!important}'
    ].join('');
    document.head.appendChild(st);

    // Pre-fill player name inputs
    if (name) {
      for (const id of ['input-name', 'player-name', 'input-player-name']) {
        const el = document.getElementById(id);
        if (el) {
          el.value = name;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    }

    let postedCode = '';
    let hostStarted = false;
    let guestJoined = false;
    let hostCreated = false;

    const clickFirst = (ids) => {
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && !el.disabled && el.offsetParent !== null) {
          el.click();
          return true;
        }
      }
      return false;
    };

    const tick = () => {
      if (role === 'host') {
        if (!hostCreated) {
          if (clickFirst(['btn-host', 'btn-create', 'btn-create-room', 'btn-create-lobby'])) {
            hostCreated = true;
          }
        }
        // Auto-select random role if a role-selection screen appears (ChessVSCheckers, 3ManChess, PaiSho, UltimateTTT)
        const randRole = document.querySelector('#screen-host.active [data-role="random"]');
        if (randRole) randRole.click();

        // Detect generated room code and relay it to parent ThumbParty window
        if (!postedCode) {
          for (const id of CODE_IDS) {
            const el = document.getElementById(id);
            if (!el) continue;
            const txt = (el.textContent || '').trim().toUpperCase().replace(/^CODE:\s*/i, '');
            if (/^[A-Z0-9]{5}$/.test(txt)) {
              postedCode = txt;
              if (window.parent && window.parent !== window) {
                try { window.parent.postMessage({ type: 'gt-party-code', code: txt }, '*'); } catch (e) {}
              }
              break;
            }
          }
        }

        // Auto-start when expected players have joined and Start button is ready
        if (!hostStarted && postedCode) {
          const countEl = document.getElementById('roster-count') || document.getElementById('lobby-player-count');
          const curCount = countEl ? parseInt(countEl.textContent, 10) : 0;
          if (!countEl || (Number.isFinite(curCount) && curCount >= expectedPlayers)) {
            if (clickFirst(['btn-start', 'btn-start-match', 'btn-start-online', 'btn-start-mp', 'btn-start-game'])) {
              hostStarted = true;
            }
          }
        }
      } else if (role === 'guest' && code.length === 5 && !guestJoined) {
        for (const id of ['join-code', 'input-code', 'input-room-code']) {
          const el = document.getElementById(id);
          if (el) {
            el.value = code;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
        if (clickFirst(['join-go', 'btn-join', 'btn-join-room', 'btn-join-lobby'])) {
          guestJoined = true;
        }
      }
    };

    const interval = setInterval(tick, 350);
    setTimeout(() => clearInterval(interval), 45000);
    setTimeout(tick, 180);
  }

  window.addEventListener('DOMContentLoaded', () => {
    startDomCodeObserver();
    initPartyModeBridge();
  });
  window.addEventListener('pagehide', clearRoomAnnouncement);

  global.GTMenu = {
    copyText,
    inviteUrl,
    bindCopyLink,
    readUrlCode,
    prefillCodeFromUrl,
    announceRoom,
    clearRoomAnnouncement,
    lookupRoom,
    createNtfyClient
  };
})(window);
