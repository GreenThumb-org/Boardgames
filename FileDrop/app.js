/* ThumbDrop (FileDrop) – Room UI & User Flow Controller
 * Connects window.FDZip, window.FDNet, and window.GTMenu safely with XSS-clean DOM rendering.
 */
(function () {
  'use strict';

  const NAME_KEY = 'gt-name';
  const PEER_ID_KEY = 'fd-peer-id';

  function createPeerId() {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = 'fd-';
    if (window.crypto && window.crypto.getRandomValues) {
      const arr = new Uint8Array(12);
      window.crypto.getRandomValues(arr);
      for (let i = 0; i < arr.length; i++) out += alphabet[arr[i] % alphabet.length];
      return out;
    }
    for (let i = 0; i < 12; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
  }

  function getSessionPeerId() {
    try {
      const existing = sessionStorage.getItem(PEER_ID_KEY);
      if (existing && /^[a-z0-9-]{8,32}$/i.test(existing)) return existing;
      const fresh = createPeerId();
      sessionStorage.setItem(PEER_ID_KEY, fresh);
      return fresh;
    } catch (_e) {
      return createPeerId();
    }
  }

  function loadStoredName() {
    try {
      const fromQuery = new URLSearchParams(window.location.search).get('name');
      if (fromQuery && fromQuery.trim()) return fromQuery.trim().slice(0, 24);
    } catch (_e) {}
    try {
      const s = sessionStorage.getItem(NAME_KEY);
      if (s && s.trim()) return s.trim().slice(0, 24);
    } catch (_e) {}
    try {
      const l = localStorage.getItem(NAME_KEY);
      if (l && l.trim()) return l.trim().slice(0, 24);
    } catch (_e) {}
    return '';
  }

  function persistName(name) {
    const clean = String(name || '').trim().slice(0, 24);
    if (!clean) return;
    try { sessionStorage.setItem(NAME_KEY, clean); } catch (_e) {}
    try { localStorage.setItem(NAME_KEY, clean); } catch (_e) {}
  }

  function extractRoomCode(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    const urlMatch = str.match(/[?&]code=([A-Za-z0-9]{5})(?:[^A-Za-z0-9]|$)/i);
    if (urlMatch) return urlMatch[1].toUpperCase();
    const clean = str.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return clean.length === 5 ? clean : '';
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (window.FDZip && typeof window.FDZip.formatBytes === 'function') {
      return window.FDZip.formatBytes(n);
    }
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const idx = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    const val = n / Math.pow(1024, idx);
    return (idx === 0 ? Math.round(val).toString() : val.toFixed(val >= 10 ? 1 : 2)) + ' ' + units[idx];
  }

  function formatEta(sec) {
    const s = Math.ceil(Number(sec));
    if (!Number.isFinite(s) || s < 0) return '';
    if (s < 1) return '< 1 s';
    if (s < 60) return s + ' s';
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return m + ' min ' + (rem > 0 ? rem + ' s' : '');
    const h = Math.floor(m / 60);
    return h + ' Std ' + (m % 60) + ' min';
  }

  function pickFileIconClass(name, mime, isArchive) {
    if (isArchive) return 'fa-solid fa-folder-tree';
    const ext = String(name || '').split('.').pop().toLowerCase();
    const m = String(mime || '').toLowerCase();
    if (ext === 'zip' || ext === '7z' || ext === 'rar' || ext === 'tar' || ext === 'gz') return 'fa-solid fa-file-zipper';
    if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'].includes(ext)) return 'fa-solid fa-file-image';
    if (m.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) return 'fa-solid fa-file-video';
    if (m.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(ext)) return 'fa-solid fa-file-audio';
    if (m === 'application/pdf' || ext === 'pdf') return 'fa-solid fa-file-pdf';
    if (['js', 'ts', 'jsx', 'tsx', 'json', 'html', 'css', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'sh'].includes(ext)) return 'fa-solid fa-file-code';
    if (m.startsWith('text/') || ['txt', 'md', 'csv', 'log'].includes(ext)) return 'fa-solid fa-file-lines';
    return 'fa-solid fa-file';
  }

  function buildRoomInviteLink(code) {
    const clean = String(code || '').trim().toUpperCase();
    try {
      const u = new URL('index.html', window.location.href);
      u.search = '?code=' + encodeURIComponent(clean);
      u.hash = '';
      return u.href;
    } catch (_e) {
      if (window.GTMenu && typeof window.GTMenu.inviteUrl === 'function') {
        return window.GTMenu.inviteUrl(clean);
      }
      return window.location.origin + window.location.pathname + '?code=' + encodeURIComponent(clean);
    }
  }

  function triggerBlobDownload(objectUrl, fileName) {
    if (!objectUrl) return;
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = String(fileName || 'ThumbDrop-Download').replace(/[\r\n]/g, '');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 200);
  }

  window.addEventListener('DOMContentLoaded', () => {
    const myPeerId = getSessionPeerId();

    // Screens
    const screenLobby = document.getElementById('screen-lobby');
    const screenRoom = document.getElementById('screen-room');

    // Lobby controls
    const inputName = document.getElementById('input-name');
    const btnCreateRoom = document.getElementById('btn-create-room');
    const formJoinRoom = document.getElementById('form-join-room');
    const inputJoinCode = document.getElementById('input-join-code');
    const lobbyError = document.getElementById('lobby-error');

    // Room strip controls
    const roomCodeEl = document.getElementById('room-code');
    const btnCopyCode = document.getElementById('btn-copy-code');
    const copyCodeLabel = document.getElementById('copy-code-label');
    const btnCopyLink = document.getElementById('btn-copy-link');
    const copyLinkLabel = document.getElementById('copy-link-label');
    const roomNetBadge = document.getElementById('room-net-badge');
    const roomNetText = document.getElementById('room-net-text');
    const toggleForceRelay = document.getElementById('toggle-force-relay');
    const btnLeaveRoom = document.getElementById('btn-leave-room');

    // Incoming banner
    const incomingBanner = document.getElementById('incoming-banner');
    const incomingBannerText = document.getElementById('incoming-banner-text');
    const btnBannerAccept = document.getElementById('btn-banner-accept');
    const btnBannerDismiss = document.getElementById('btn-banner-dismiss');

    // Participants panel
    const peersCountEl = document.getElementById('peers-count');
    const selfDisplayRow = document.getElementById('self-display-row');
    const selfNameText = document.getElementById('self-name-text');
    const btnEditName = document.getElementById('btn-edit-name');
    const formRename = document.getElementById('form-rename');
    const inputRoomName = document.getElementById('input-room-name');
    const btnCancelRename = document.getElementById('btn-cancel-rename');
    const peersListEl = document.getElementById('peers-list');

    // Dropzone & share controls
    const selectRecipient = document.getElementById('select-recipient');
    const chkForceZip = document.getElementById('chk-force-zip');
    const dropzone = document.getElementById('dropzone');
    const btnPickFiles = document.getElementById('btn-pick-files');
    const btnPickFolder = document.getElementById('btn-pick-folder');
    const inputFiles = document.getElementById('input-files');
    const inputFolder = document.getElementById('input-folder');
    const packProgressBox = document.getElementById('pack-progress');
    const packStatusText = document.getElementById('pack-status-text');
    const packPercent = document.getElementById('pack-percent');
    const packBarFill = document.getElementById('pack-bar-fill');
    const shareFeedback = document.getElementById('share-feedback');

    // Offers & Transfers
    const offersCountEl = document.getElementById('offers-count');
    const offersEmptyEl = document.getElementById('offers-empty');
    const offersListEl = document.getElementById('offers-list');
    const transfersCountEl = document.getElementById('transfers-count');
    const transfersEmptyEl = document.getElementById('transfers-empty');
    const transfersListEl = document.getElementById('transfers-list');

    // State
    let client = null;
    let currentCode = '';
    let currentName = loadStoredName();
    let currentPeers = [];
    let currentOffers = [];
    let selectedRecipientId = 'all';
    let isPackaging = false;
    let bannerOfferId = null;
    let bannerTimer = null;

    const locallyDeclinedOffers = new Set();
    const transfersById = new Map();
    const transferOrder = [];
    const transferNodes = new Map();
    const autoDownloadedTransfers = new Set();
    const blobUrlsByTransfer = new Map();

    if (currentName) {
      inputName.value = currentName;
    }

    inputName.addEventListener('input', () => {
      const val = inputName.value.trim();
      if (val) {
        currentName = val.slice(0, 24);
        persistName(currentName);
      }
    });

    function showLobbyError(msg) {
      if (!msg) {
        lobbyError.textContent = '';
        lobbyError.classList.add('hidden');
        return;
      }
      lobbyError.textContent = msg;
      lobbyError.classList.remove('hidden');
    }

    function showShareFeedback(msg, isError) {
      if (!msg) {
        shareFeedback.textContent = '';
        shareFeedback.classList.add('hidden');
        shareFeedback.classList.remove('is-error');
        return;
      }
      shareFeedback.textContent = msg;
      shareFeedback.classList.toggle('is-error', Boolean(isError));
      shareFeedback.classList.remove('hidden');
    }

    function resolveDisplayName() {
      const typed = inputName.value.trim();
      if (typed) {
        currentName = typed.slice(0, 24);
        persistName(currentName);
        return currentName;
      }
      if (currentName) return currentName;
      return 'Gast ' + myPeerId.slice(-3).toUpperCase();
    }

    function revokeAllBlobUrls() {
      for (const url of blobUrlsByTransfer.values()) {
        try { URL.revokeObjectURL(url); } catch (_e) {}
      }
      blobUrlsByTransfer.clear();
      autoDownloadedTransfers.clear();
    }

    function hideIncomingBanner() {
      bannerOfferId = null;
      if (bannerTimer) {
        clearTimeout(bannerTimer);
        bannerTimer = null;
      }
      incomingBanner.classList.add('hidden');
    }

    function showIncomingBanner(offer) {
      if (!offer || offer.isMine) return;
      if (offer.targetPeerId && offer.targetPeerId !== 'all' && client && offer.targetPeerId !== client.peerId) {
        return;
      }
      bannerOfferId = offer.offerId;
      const sender = offer.senderName || 'Jemand';
      const targetNote = (client && offer.targetPeerId === client.peerId) ? ' direkt an dich' : ' im Raum';
      incomingBannerText.textContent = sender + ' teilt' + targetNote + ': „' + (offer.name || 'Datei') + '“ (' + formatBytes(offer.size) + ')';
      incomingBanner.classList.remove('hidden');

      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => {
        hideIncomingBanner();
      }, 10000);
    }

    btnBannerDismiss.addEventListener('click', hideIncomingBanner);
    btnBannerAccept.addEventListener('click', () => {
      if (!client || !bannerOfferId) return;
      const id = bannerOfferId;
      hideIncomingBanner();
      locallyDeclinedOffers.delete(id);
      client.acceptOffer(id);
      renderOffers();
    });

    /* ---------- Network Status ---------- */
    function handleStatus(status) {
      if (!status) return;
      roomNetBadge.classList.remove('is-connecting', 'is-online', 'is-error');
      if (status.state === 'online') {
        roomNetBadge.classList.add('is-online');
        const relays = Number(status.connectedRelays) || 0;
        if (status.mode === 'ntfy') {
          roomNetText.textContent = 'Verbunden · HTTPS-Relay';
        } else if (relays > 0) {
          roomNetText.textContent = 'Verbunden · ' + relays + ' ' + (relays === 1 ? 'Relay' : 'Relays');
        } else {
          roomNetText.textContent = status.message || 'Verbunden';
        }
      } else if (status.state === 'error') {
        roomNetBadge.classList.add('is-error');
        roomNetText.textContent = status.message || 'Verbindungsfehler';
      } else {
        roomNetBadge.classList.add('is-connecting');
        roomNetText.textContent = status.message || 'Verbinde mit Raum…';
      }
    }

    /* ---------- Participants & Recipient Selection ---------- */
    function syncRecipientSelect() {
      const otherPeers = currentPeers.filter((p) => !p.isSelf);
      const stillPresent = selectedRecipientId === 'all' || otherPeers.some((p) => p.peerId === selectedRecipientId);
      if (!stillPresent) {
        selectedRecipientId = 'all';
      }

      selectRecipient.replaceChildren();
      const optAll = document.createElement('option');
      optAll.value = 'all';
      optAll.textContent = 'Alle im Raum';
      selectRecipient.appendChild(optAll);

      for (const p of otherPeers) {
        const opt = document.createElement('option');
        opt.value = p.peerId;
        opt.textContent = p.name || 'Teilnehmer';
        selectRecipient.appendChild(opt);
      }
      selectRecipient.value = selectedRecipientId;
    }

    function setRecipient(targetId) {
      selectedRecipientId = targetId || 'all';
      syncRecipientSelect();
      renderPeers();
    }

    selectRecipient.addEventListener('change', () => {
      selectedRecipientId = selectRecipient.value || 'all';
      renderPeers();
    });

    function renderPeers() {
      const list = Array.isArray(currentPeers) && currentPeers.length > 0
        ? currentPeers
        : [{ peerId: client ? client.peerId : myPeerId, name: currentName, isSelf: true }];

      peersCountEl.textContent = String(list.length);

      const selfEntry = list.find((p) => p.isSelf);
      if (selfEntry && selfEntry.name) {
        selfNameText.textContent = selfEntry.name;
      } else {
        selfNameText.textContent = currentName;
      }

      peersListEl.replaceChildren();

      // 1. Broadcast target row ("Alle im Raum")
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'fd-peer-item' + (selectedRecipientId === 'all' ? ' is-selected' : '');
      allBtn.setAttribute('role', 'option');
      allBtn.setAttribute('aria-selected', selectedRecipientId === 'all' ? 'true' : 'false');

      const allLeft = document.createElement('div');
      allLeft.className = 'fd-peer-left';

      const allAvatar = document.createElement('span');
      allAvatar.className = 'fd-avatar';
      const allIcon = document.createElement('i');
      allIcon.className = 'fa-solid fa-users';
      allAvatar.appendChild(allIcon);

      const allInfo = document.createElement('div');
      allInfo.className = 'fd-peer-info';
      const allTitle = document.createElement('span');
      allTitle.className = 'fd-peer-name';
      allTitle.textContent = 'Alle im Raum';
      const allSub = document.createElement('span');
      allSub.className = 'fd-peer-sub';
      const remoteCount = list.filter((p) => !p.isSelf).length;
      allSub.textContent = remoteCount === 0
        ? 'Bereit für neue Teilnehmer'
        : (remoteCount === 1 ? '1 weiterer Teilnehmer' : remoteCount + ' weitere Teilnehmer');
      allInfo.appendChild(allTitle);
      allInfo.appendChild(allSub);

      allLeft.appendChild(allAvatar);
      allLeft.appendChild(allInfo);

      const allBadge = document.createElement('span');
      allBadge.className = 'fd-peer-badge';
      allBadge.textContent = selectedRecipientId === 'all' ? 'Empfänger' : 'Wählen';

      allBtn.appendChild(allLeft);
      allBtn.appendChild(allBadge);
      allBtn.addEventListener('click', () => setRecipient('all'));
      peersListEl.appendChild(allBtn);

      // 2. Individual peers (self first, then others)
      const sorted = list.slice().sort((a, b) => {
        if (Boolean(a.isSelf) !== Boolean(b.isSelf)) return a.isSelf ? -1 : 1;
        return String(a.name || '').localeCompare(String(b.name || ''), 'de');
      });

      for (const peer of sorted) {
        const isSelf = Boolean(peer.isSelf);
        const isSelected = !isSelf && selectedRecipientId === peer.peerId;
        const row = document.createElement(isSelf ? 'div' : 'button');
        if (!isSelf) {
          row.type = 'button';
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
          row.addEventListener('click', () => setRecipient(peer.peerId));
        }
        row.className = 'fd-peer-item' + (isSelf ? ' is-self' : '') + (isSelected ? ' is-selected' : '');

        const left = document.createElement('div');
        left.className = 'fd-peer-left';

        const avatar = document.createElement('span');
        avatar.className = 'fd-avatar';
        const initial = String(peer.name || '?').trim().charAt(0).toUpperCase() || '?';
        avatar.textContent = initial;

        const info = document.createElement('div');
        info.className = 'fd-peer-info';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'fd-peer-name';
        nameSpan.textContent = isSelf ? (peer.name || currentName) + ' (Du)' : (peer.name || 'Teilnehmer');

        const subSpan = document.createElement('span');
        subSpan.className = 'fd-peer-sub';
        subSpan.textContent = isSelf
          ? 'Dieses Gerät'
          : (isSelected ? 'Direkter Empfänger ausgewählt' : 'Klicken für Direktfreigabe');

        info.appendChild(nameSpan);
        info.appendChild(subSpan);
        left.appendChild(avatar);
        left.appendChild(info);

        const badge = document.createElement('span');
        badge.className = 'fd-peer-badge';
        badge.textContent = isSelf ? 'Du' : (isSelected ? 'Empfänger' : 'Direkt');

        row.appendChild(left);
        row.appendChild(badge);
        peersListEl.appendChild(row);
      }
    }

    // Inline name editing inside room
    btnEditName.addEventListener('click', () => {
      inputRoomName.value = currentName;
      selfDisplayRow.classList.add('hidden');
      formRename.classList.remove('hidden');
      inputRoomName.focus();
      inputRoomName.select();
    });

    btnCancelRename.addEventListener('click', () => {
      formRename.classList.add('hidden');
      selfDisplayRow.classList.remove('hidden');
    });

    formRename.addEventListener('submit', (e) => {
      e.preventDefault();
      const next = inputRoomName.value.trim().slice(0, 24);
      if (next) {
        currentName = next;
        inputName.value = next;
        persistName(next);
        selfNameText.textContent = next;
        if (client && typeof client.setName === 'function') {
          client.setName(next);
        }
        renderPeers();
      }
      formRename.classList.add('hidden');
      selfDisplayRow.classList.remove('hidden');
    });

    /* ---------- Room Offers Rendering ---------- */
    function resolveDeclinedNames(declinedBy) {
      if (!declinedBy) return [];
      const arr = Array.isArray(declinedBy)
        ? declinedBy
        : (declinedBy instanceof Set ? Array.from(declinedBy) : []);
      if (arr.length === 0) return [];
      const peerMap = new Map(currentPeers.map((p) => [p.peerId, p.name]));
      const names = [];
      for (const item of arr) {
        if (!item) continue;
        if (typeof item === 'object') {
          const label = item.name || peerMap.get(item.peerId) || 'Teilnehmer';
          names.push(label);
        } else if (typeof item === 'string') {
          names.push(peerMap.get(item) || item);
        }
      }
      return names;
    }

    function renderOffers() {
      const myId = client ? client.peerId : myPeerId;
      const visible = (Array.isArray(currentOffers) ? currentOffers : []).filter((offer) => {
        if (!offer) return false;
        if (offer.isMine || offer.senderId === myId) return true;
        if (!offer.targetPeerId || offer.targetPeerId === 'all') return true;
        return offer.targetPeerId === myId;
      });

      visible.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

      offersCountEl.textContent = String(visible.length);
      offersListEl.replaceChildren();

      if (visible.length === 0) {
        offersEmptyEl.classList.remove('hidden');
        offersListEl.classList.add('hidden');
        return;
      }

      offersEmptyEl.classList.add('hidden');
      offersListEl.classList.remove('hidden');

      for (const offer of visible) {
        const isMine = Boolean(offer.isMine || offer.senderId === myId);
        const isDirectForMe = !isMine && offer.targetPeerId === myId;
        const declinedNames = resolveDeclinedNames(offer.declinedBy);
        const isLocallyDeclined = locallyDeclinedOffers.has(offer.offerId);

        const item = document.createElement('div');
        item.className = 'fd-offer-item'
          + (isDirectForMe ? ' is-direct-for-me' : '')
          + (isLocallyDeclined ? ' is-declined' : '');

        const main = document.createElement('div');
        main.className = 'fd-offer-main';

        const iconBox = document.createElement('div');
        iconBox.className = 'fd-file-icon' + (offer.isArchive ? ' is-archive' : '');
        const iconEl = document.createElement('i');
        iconEl.className = pickFileIconClass(offer.name, offer.mime, offer.isArchive);
        iconEl.setAttribute('aria-hidden', 'true');
        iconBox.appendChild(iconEl);

        const body = document.createElement('div');
        body.className = 'fd-offer-body';

        const title = document.createElement('p');
        title.className = 'fd-offer-title';
        title.textContent = offer.name || 'Unbenannte Datei';
        body.appendChild(title);

        const meta = document.createElement('div');
        meta.className = 'fd-meta-row';

        // Target badge
        const targetTag = document.createElement('span');
        if (isDirectForMe) {
          targetTag.className = 'fd-tag is-direct';
          const ti = document.createElement('i');
          ti.className = 'fa-solid fa-bullseye';
          ti.setAttribute('aria-hidden', 'true');
          targetTag.appendChild(ti);
          targetTag.appendChild(document.createTextNode('Für dich'));
        } else if (isMine && offer.targetPeerId && offer.targetPeerId !== 'all') {
          targetTag.className = 'fd-tag is-mine';
          const ti = document.createElement('i');
          ti.className = 'fa-solid fa-user-check';
          ti.setAttribute('aria-hidden', 'true');
          targetTag.appendChild(ti);
          targetTag.appendChild(document.createTextNode('An ' + (offer.targetName || 'Teilnehmer')));
        } else {
          targetTag.className = 'fd-tag';
          const ti = document.createElement('i');
          ti.className = 'fa-solid fa-users';
          ti.setAttribute('aria-hidden', 'true');
          targetTag.appendChild(ti);
          targetTag.appendChild(document.createTextNode('Für alle'));
        }
        meta.appendChild(targetTag);

        // Summary + size + sender
        const summarySpan = document.createElement('span');
        summarySpan.textContent = offer.summary || (offer.isArchive ? 'ZIP-Archiv' : '1 Datei');
        meta.appendChild(summarySpan);

        const dot1 = document.createElement('span');
        dot1.className = 'fd-dot-sep';
        dot1.textContent = '·';
        meta.appendChild(dot1);

        const sizeSpan = document.createElement('strong');
        sizeSpan.textContent = formatBytes(offer.size);
        meta.appendChild(sizeSpan);

        const dot2 = document.createElement('span');
        dot2.className = 'fd-dot-sep';
        dot2.textContent = '·';
        meta.appendChild(dot2);

        const senderSpan = document.createElement('span');
        senderSpan.textContent = isMine
          ? 'Von dir geteilt'
          : ('Von ' + (offer.senderName || 'Teilnehmer'));
        meta.appendChild(senderSpan);

        // SHA-256 badge
        if (offer.sha256) {
          const hashTag = document.createElement('span');
          hashTag.className = 'fd-tag is-hash';
          hashTag.title = 'SHA-256: ' + offer.sha256;
          const hi = document.createElement('i');
          hi.className = 'fa-solid fa-fingerprint';
          hi.setAttribute('aria-hidden', 'true');
          hashTag.appendChild(hi);
          hashTag.appendChild(document.createTextNode('SHA-256 ' + String(offer.sha256).slice(0, 8)));
          meta.appendChild(hashTag);
        }

        // Declined badge
        if (isMine && declinedNames.length > 0) {
          const decTag = document.createElement('span');
          decTag.className = 'fd-tag is-warn';
          decTag.textContent = 'Abgelehnt (' + declinedNames.join(', ') + ')';
          meta.appendChild(decTag);
        } else if (!isMine && isLocallyDeclined) {
          const decTag = document.createElement('span');
          decTag.className = 'fd-tag is-warn';
          decTag.textContent = 'Abgelehnt';
          meta.appendChild(decTag);
        } else if (isMine) {
          const activeTag = document.createElement('span');
          activeTag.className = 'fd-tag is-mine';
          activeTag.textContent = 'Bereit zum Abruf';
          meta.appendChild(activeTag);
        }

        body.appendChild(meta);
        main.appendChild(iconBox);
        main.appendChild(body);

        const actions = document.createElement('div');
        actions.className = 'fd-offer-actions';

        if (isMine) {
          const btnRevoke = document.createElement('button');
          btnRevoke.type = 'button';
          btnRevoke.className = 'gt-btn danger sm';
          const ri = document.createElement('i');
          ri.className = 'fa-solid fa-trash-can';
          ri.setAttribute('aria-hidden', 'true');
          btnRevoke.appendChild(ri);
          btnRevoke.appendChild(document.createTextNode('Entfernen'));
          btnRevoke.addEventListener('click', () => {
            if (client) client.revokeOffer(offer.offerId);
          });
          actions.appendChild(btnRevoke);
        } else {
          const btnAccept = document.createElement('button');
          btnAccept.type = 'button';
          btnAccept.className = 'gt-btn primary sm';
          const ai = document.createElement('i');
          ai.className = 'fa-solid fa-download';
          ai.setAttribute('aria-hidden', 'true');
          btnAccept.appendChild(ai);
          btnAccept.appendChild(document.createTextNode('Annehmen & Herunterladen'));
          btnAccept.addEventListener('click', () => {
            if (!client) return;
            locallyDeclinedOffers.delete(offer.offerId);
            if (bannerOfferId === offer.offerId) hideIncomingBanner();
            client.acceptOffer(offer.offerId);
            renderOffers();
          });
          actions.appendChild(btnAccept);

          if (!isLocallyDeclined) {
            const btnDecline = document.createElement('button');
            btnDecline.type = 'button';
            btnDecline.className = 'gt-btn ghost sm';
            btnDecline.textContent = 'Ablehnen';
            btnDecline.addEventListener('click', () => {
              if (!client) return;
              locallyDeclinedOffers.add(offer.offerId);
              if (bannerOfferId === offer.offerId) hideIncomingBanner();
              client.declineOffer(offer.offerId);
              renderOffers();
            });
            actions.appendChild(btnDecline);
          }
        }

        item.appendChild(main);
        item.appendChild(actions);
        offersListEl.appendChild(item);
      }
    }

    /* ---------- Keyed Transfers Panel & Auto-Download ---------- */
    function createTransferNode(transferId) {
      const root = document.createElement('div');
      root.className = 'fd-xfer-item';
      root.dataset.transferId = transferId;

      const top = document.createElement('div');
      top.className = 'fd-xfer-top';

      const dirWrap = document.createElement('span');
      dirWrap.className = 'fd-xfer-dir';
      const dirIcon = document.createElement('i');
      dirIcon.setAttribute('aria-hidden', 'true');
      const dirText = document.createElement('span');
      dirWrap.appendChild(dirIcon);
      dirWrap.appendChild(dirText);

      const lanePill = document.createElement('span');
      lanePill.className = 'fd-lane-pill';

      top.appendChild(dirWrap);
      top.appendChild(lanePill);

      const nameEl = document.createElement('p');
      nameEl.className = 'fd-xfer-name';

      const track = document.createElement('div');
      track.className = 'fd-progress-track';
      const fill = document.createElement('div');
      fill.className = 'fd-progress-fill';
      track.appendChild(fill);

      const bottom = document.createElement('div');
      bottom.className = 'fd-xfer-bottom';

      const stats = document.createElement('div');
      stats.className = 'fd-xfer-stats';
      const pctEl = document.createElement('span');
      pctEl.className = 'fd-xfer-pct';
      const bytesEl = document.createElement('span');
      const speedEl = document.createElement('span');
      const etaEl = document.createElement('span');
      const stateEl = document.createElement('span');
      const verifiedEl = document.createElement('span');
      verifiedEl.className = 'fd-verified-badge hidden';
      const vi = document.createElement('i');
      vi.className = 'fa-solid fa-circle-check';
      vi.setAttribute('aria-hidden', 'true');
      verifiedEl.appendChild(vi);
      verifiedEl.appendChild(document.createTextNode('SHA-256 verifiziert'));

      stats.appendChild(pctEl);
      stats.appendChild(bytesEl);
      stats.appendChild(speedEl);
      stats.appendChild(etaEl);
      stats.appendChild(stateEl);
      stats.appendChild(verifiedEl);

      const actions = document.createElement('div');
      actions.className = 'fd-xfer-actions';

      const btnCancel = document.createElement('button');
      btnCancel.type = 'button';
      btnCancel.className = 'gt-btn danger sm';
      btnCancel.textContent = 'Abbrechen';
      btnCancel.addEventListener('click', () => {
        if (client) client.cancelTransfer(transferId);
      });

      const btnSave = document.createElement('button');
      btnSave.type = 'button';
      btnSave.className = 'gt-btn primary sm hidden';
      const si = document.createElement('i');
      si.className = 'fa-solid fa-floppy-disk';
      si.setAttribute('aria-hidden', 'true');
      const saveLabel = document.createElement('span');
      saveLabel.textContent = 'Erneut speichern';
      btnSave.appendChild(si);
      btnSave.appendChild(saveLabel);
      btnSave.addEventListener('click', () => {
        const latest = transfersById.get(transferId);
        let url = blobUrlsByTransfer.get(transferId);
        if (!url && latest && latest.blob) {
          url = URL.createObjectURL(latest.blob);
          blobUrlsByTransfer.set(transferId, url);
        }
        if (url) {
          triggerBlobDownload(url, (latest && latest.fileName) || 'ThumbDrop-Datei');
        }
      });

      actions.appendChild(btnCancel);
      actions.appendChild(btnSave);

      bottom.appendChild(stats);
      bottom.appendChild(actions);

      const errorEl = document.createElement('p');
      errorEl.className = 'fd-xfer-error hidden';

      root.appendChild(top);
      root.appendChild(nameEl);
      root.appendChild(track);
      root.appendChild(bottom);
      root.appendChild(errorEl);

      return {
        root,
        dirIcon,
        dirText,
        lanePill,
        nameEl,
        fill,
        pctEl,
        bytesEl,
        speedEl,
        etaEl,
        stateEl,
        verifiedEl,
        btnCancel,
        btnSave,
        saveLabel,
        errorEl
      };
    }

    function computeProgressPercent(xfer) {
      if (xfer.state === 'completed') return 100;
      const total = Number(xfer.totalBytes ?? xfer.fileSize ?? 0);
      const done = Number(xfer.bytesTransferred ?? 0);
      if (total > 0 && Number.isFinite(done)) {
        return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
      }
      const p = Number(xfer.progress ?? 0);
      if (!Number.isFinite(p) || p <= 0) return 0;
      return Math.max(0, Math.min(100, Math.round(p <= 1 ? p * 100 : p)));
    }

    function handleTransferUpdate(xfer) {
      if (!xfer || !xfer.transferId) return;
      const id = xfer.transferId;
      const isNew = !transfersById.has(id);
      transfersById.set(id, xfer);

      if (isNew) {
        transferOrder.unshift(id);
        transfersEmptyEl.classList.add('hidden');
        transfersListEl.classList.remove('hidden');
        transfersCountEl.textContent = String(transferOrder.length);
      }

      // Trigger browser auto-download ONCE when a receive transfer completes
      if (xfer.direction === 'receive' && xfer.state === 'completed' && xfer.blob) {
        let objUrl = blobUrlsByTransfer.get(id);
        if (!objUrl) {
          objUrl = URL.createObjectURL(xfer.blob);
          blobUrlsByTransfer.set(id, objUrl);
        }
        if (!autoDownloadedTransfers.has(id)) {
          autoDownloadedTransfers.add(id);
          triggerBlobDownload(objUrl, xfer.fileName || 'ThumbDrop-Datei');
        }
      }

      let refs = transferNodes.get(id);
      if (!refs) {
        refs = createTransferNode(id);
        transferNodes.set(id, refs);
        transfersListEl.prepend(refs.root);
      }

      const isSend = xfer.direction === 'send';
      const peerLabel = xfer.peerName || 'Teilnehmer';
      refs.dirIcon.className = isSend ? 'fa-solid fa-arrow-up-from-bracket' : 'fa-solid fa-arrow-down';
      refs.dirText.textContent = (isSend ? 'Senden an ' : 'Empfangen von ') + peerLabel;

      // Lane pill
      refs.lanePill.className = 'fd-lane-pill';
      if (xfer.lane === 'webrtc') {
        refs.lanePill.classList.add('is-webrtc');
        refs.lanePill.textContent = '⚡ Direkt P2P';
      } else if (xfer.lane === 'mqtt-wss') {
        refs.lanePill.classList.add('is-relay');
        refs.lanePill.textContent = '🛡️ WSS-Relay';
      } else {
        refs.lanePill.textContent = 'Verbinde…';
      }

      refs.nameEl.textContent = xfer.fileName || 'Datei';

      const pct = computeProgressPercent(xfer);
      refs.fill.style.width = pct + '%';
      refs.pctEl.textContent = pct + '%';

      const totalBytes = Number(xfer.totalBytes ?? xfer.fileSize ?? 0);
      const doneBytes = xfer.state === 'completed'
        ? totalBytes
        : Math.min(totalBytes || Infinity, Number(xfer.bytesTransferred ?? 0));
      refs.bytesEl.textContent = formatBytes(doneBytes) + ' / ' + formatBytes(totalBytes);

      const isActive = xfer.state === 'connecting' || xfer.state === 'transferring' || xfer.state === 'verifying';
      if (xfer.state === 'transferring' && Number(xfer.speedBps) > 0) {
        refs.speedEl.textContent = '· ' + formatBytes(xfer.speedBps) + '/s';
        refs.speedEl.classList.remove('hidden');
      } else {
        refs.speedEl.textContent = '';
        refs.speedEl.classList.add('hidden');
      }

      const etaStr = (xfer.state === 'transferring' && Number.isFinite(xfer.etaSec) && xfer.etaSec >= 0)
        ? formatEta(xfer.etaSec)
        : '';
      if (etaStr) {
        refs.etaEl.textContent = '· Rest ' + etaStr;
        refs.etaEl.classList.remove('hidden');
      } else {
        refs.etaEl.textContent = '';
        refs.etaEl.classList.add('hidden');
      }

      const stateLabels = {
        connecting: '· Verbinde…',
        transferring: '· Übertrage…',
        verifying: '· Prüfe SHA-256…',
        completed: '· Abgeschlossen',
        cancelled: '· Abgebrochen',
        declined: '· Abgelehnt',
        failed: '· Fehlgeschlagen'
      };
      refs.stateEl.textContent = stateLabels[xfer.state] || '';

      refs.root.classList.toggle('is-completed', xfer.state === 'completed');
      refs.root.classList.toggle('is-failed', xfer.state === 'failed' || xfer.state === 'declined');
      refs.root.classList.toggle('is-cancelled', xfer.state === 'cancelled');

      const showVerified = xfer.state === 'completed' && Boolean(xfer.sha256Verified);
      refs.verifiedEl.classList.toggle('hidden', !showVerified);

      refs.btnCancel.classList.toggle('hidden', !isActive);

      const canSave = xfer.direction === 'receive' && xfer.state === 'completed' && Boolean(xfer.blob || blobUrlsByTransfer.has(id));
      refs.btnSave.classList.toggle('hidden', !canSave);
      refs.saveLabel.textContent = autoDownloadedTransfers.has(id) ? 'Erneut speichern' : 'Speichern';

      if (xfer.error && (xfer.state === 'failed' || xfer.state === 'cancelled' || xfer.state === 'declined')) {
        refs.errorEl.textContent = String(xfer.error);
        refs.errorEl.classList.remove('hidden');
      } else {
        refs.errorEl.textContent = '';
        refs.errorEl.classList.add('hidden');
      }
    }

    /* ---------- File & Folder Selection -> Prepare ZIP/Payload -> Publish Offer ---------- */
    function updatePackProgress(pct, label) {
      packProgressBox.classList.remove('hidden');
      packPercent.textContent = pct + '%';
      packBarFill.style.width = pct + '%';
      packStatusText.textContent = label || 'Verpacke Auswahl…';
    }

    async function processSelection(selectionPromise) {
      if (!client || isPackaging) return;
      if (!window.FDZip) {
        showShareFeedback('Paketmodul (FDZip) ist nicht geladen.', true);
        return;
      }

      isPackaging = true;
      showShareFeedback('', false);
      updatePackProgress(0, 'Lese Dateien & Ordner…');

      try {
        const selection = await selectionPromise;
        if (!selection || !Array.isArray(selection.entries) || selection.entries.length === 0) {
          packProgressBox.classList.add('hidden');
          showShareFeedback('Keine lesbaren Dateien in der Auswahl gefunden.', true);
          return;
        }

        const payload = await window.FDZip.preparePayload(selection, {
          forceZip: Boolean(chkForceZip.checked),
          onProgress(progressVal, statusText) {
            let pct = 0;
            if (typeof progressVal === 'number' && Number.isFinite(progressVal)) {
              pct = progressVal <= 1 ? Math.round(progressVal * 100) : Math.round(progressVal);
            } else if (progressVal && typeof progressVal === 'object') {
              const raw = Number(progressVal.fraction ?? progressVal.progress ?? progressVal.percent ?? 0);
              pct = raw <= 1 ? Math.round(raw * 100) : Math.round(raw);
              if (!statusText && progressVal.statusText) statusText = progressVal.statusText;
            }
            pct = Math.max(0, Math.min(100, pct));
            updatePackProgress(pct, statusText || 'Bereite Paket vor…');
          }
        });

        updatePackProgress(100, 'Veröffentliche im Raum…');

        const targetId = selectedRecipientId || 'all';
        let targetName = 'Alle im Raum';
        if (targetId !== 'all') {
          const found = currentPeers.find((p) => p.peerId === targetId);
          targetName = (found && found.name) ? found.name : 'Teilnehmer';
        }

        client.publishOffer(payload, targetId, targetName);
        packProgressBox.classList.add('hidden');
        showShareFeedback(
          'Bereitgestellt: „' + payload.name + '“ (' + formatBytes(payload.size) + ') für ' + targetName + '.',
          false
        );
      } catch (err) {
        packProgressBox.classList.add('hidden');
        showShareFeedback((err && err.message) ? err.message : 'Fehler beim Vorbereiten der Dateien.', true);
      } finally {
        isPackaging = false;
      }
    }

    // Prevent browser default file open on stray drop outside dropzone
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
    });

    let dragDepth = 0;
    dropzone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth++;
      dropzone.classList.add('is-dragover');
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      dropzone.classList.add('is-dragover');
    });

    dropzone.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropzone.classList.remove('is-dragover');
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      dropzone.classList.remove('is-dragover');
      if (!e.dataTransfer || !window.FDZip) return;
      // Synchronously invoke collectFromDataTransfer BEFORE any await!
      const collectionPromise = window.FDZip.collectFromDataTransfer(e.dataTransfer);
      processSelection(collectionPromise);
    });

    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target === dropzone) {
          e.preventDefault();
          inputFiles.click();
        }
      }
    });

    btnPickFiles.addEventListener('click', () => {
      inputFiles.click();
    });

    btnPickFolder.addEventListener('click', () => {
      inputFolder.click();
    });

    inputFiles.addEventListener('change', () => {
      if (!inputFiles.files || inputFiles.files.length === 0 || !window.FDZip) return;
      const filesSnapshot = Array.from(inputFiles.files);
      inputFiles.value = '';
      processSelection(window.FDZip.collectFromInput(filesSnapshot, false));
    });

    inputFolder.addEventListener('change', () => {
      if (!inputFolder.files || inputFolder.files.length === 0 || !window.FDZip) return;
      const folderSnapshot = Array.from(inputFolder.files);
      inputFolder.value = '';
      processSelection(window.FDZip.collectFromInput(folderSnapshot, true));
    });

    /* ---------- Room Lifecycle: Enter & Leave ---------- */
    function resetRoomUiState() {
      currentPeers = [];
      currentOffers = [];
      selectedRecipientId = 'all';
      locallyDeclinedOffers.clear();
      transfersById.clear();
      transferOrder.length = 0;
      transferNodes.clear();
      revokeAllBlobUrls();
      hideIncomingBanner();
      showShareFeedback('', false);
      packProgressBox.classList.add('hidden');
      formRename.classList.add('hidden');
      selfDisplayRow.classList.remove('hidden');

      offersListEl.replaceChildren();
      offersListEl.classList.add('hidden');
      offersEmptyEl.classList.remove('hidden');
      offersCountEl.textContent = '0';

      transfersListEl.replaceChildren();
      transfersListEl.classList.add('hidden');
      transfersEmptyEl.classList.remove('hidden');
      transfersCountEl.textContent = '0';
    }

    function enterRoom(rawCode) {
      const code = extractRoomCode(rawCode);
      if (code.length !== 5) {
        showLobbyError('Bitte gib einen gültigen 5-stelligen Raumcode oder Einladungslink ein.');
        return;
      }
      if (!window.FDNet || typeof window.FDNet.joinRoom !== 'function') {
        showLobbyError('Netzwerkmodul (FDNet) konnte nicht geladen werden.');
        return;
      }

      if (client) {
        try { client.leave(); } catch (_e) {}
        client = null;
      }

      showLobbyError('');
      resetRoomUiState();

      currentCode = code;
      const displayName = resolveDisplayName();
      selfNameText.textContent = displayName;
      roomCodeEl.textContent = code;

      // Update URL cleanly so refresh or link sharing works immediately
      try {
        window.history.replaceState(null, '', '?code=' + encodeURIComponent(code));
      } catch (_e) {}

      screenLobby.classList.add('hidden');
      screenRoom.classList.remove('hidden');

      handleStatus({ state: 'connecting', message: 'Verbinde mit Raum…' });
      syncRecipientSelect();
      renderPeers();

      client = window.FDNet.joinRoom({
        code,
        name: displayName,
        peerId: myPeerId,
        forceRelay: Boolean(toggleForceRelay.checked),
        onStatus: handleStatus,
        onPeers(peers) {
          currentPeers = Array.isArray(peers) ? peers : [];
          syncRecipientSelect();
          renderPeers();
          renderOffers();
        },
        onOffers(offers) {
          currentOffers = Array.isArray(offers) ? offers : [];
          if (bannerOfferId && !currentOffers.some((o) => o && o.offerId === bannerOfferId)) {
            hideIncomingBanner();
          }
          renderOffers();
        },
        onIncomingOffer(offer) {
          showIncomingBanner(offer);
        },
        onTransferUpdate: handleTransferUpdate
      });
    }

    function leaveRoom() {
      if (client) {
        try { client.leave(); } catch (_e) {}
        client = null;
      }
      currentCode = '';
      roomCodeEl.textContent = '-----';
      if (window.GTMenu && typeof window.GTMenu.clearRoomAnnouncement === 'function') {
        window.GTMenu.clearRoomAnnouncement();
      }
      resetRoomUiState();

      try {
        window.history.replaceState(null, '', window.location.pathname);
      } catch (_e) {}

      screenRoom.classList.add('hidden');
      screenLobby.classList.remove('hidden');
    }

    // Lobby actions
    btnCreateRoom.addEventListener('click', () => {
      if (!window.FDNet || typeof window.FDNet.generateCode !== 'function') {
        showLobbyError('Netzwerkmodul (FDNet) konnte nicht geladen werden.');
        return;
      }
      const code = window.FDNet.generateCode();
      enterRoom(code);
    });

    formJoinRoom.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = extractRoomCode(inputJoinCode.value);
      if (!code) {
        showLobbyError('Bitte gib einen 5-stelligen Code (z. B. ABCDE) oder einen gültigen Einladungslink ein.');
        inputJoinCode.focus();
        return;
      }
      enterRoom(code);
    });

    // Room strip actions
    btnCopyCode.addEventListener('click', () => {
      if (!currentCode) return;
      if (window.GTMenu && typeof window.GTMenu.copyText === 'function') {
        window.GTMenu.copyText(currentCode, copyCodeLabel, 'Code kopiert!');
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(currentCode);
      }
    });

    btnCopyLink.addEventListener('click', () => {
      if (!currentCode) return;
      const url = buildRoomInviteLink(currentCode);
      if (window.GTMenu && typeof window.GTMenu.copyText === 'function') {
        window.GTMenu.copyText(url, copyLinkLabel, 'Link kopiert!');
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url);
      }
    });

    toggleForceRelay.addEventListener('change', () => {
      if (client && typeof client.setForceRelay === 'function') {
        client.setForceRelay(Boolean(toggleForceRelay.checked));
      }
    });

    btnLeaveRoom.addEventListener('click', leaveRoom);

    window.addEventListener('pagehide', () => {
      revokeAllBlobUrls();
    });

    // Auto-join immediately if ?code=ABCDE is present in URL on page load
    const urlCode = extractRoomCode(window.location.search)
      || (window.GTMenu && typeof window.GTMenu.readUrlCode === 'function' ? window.GTMenu.readUrlCode() : '');
    if (urlCode && urlCode.length === 5) {
      inputJoinCode.value = urlCode;
      enterRoom(urlCode);
    }
  });
})();
