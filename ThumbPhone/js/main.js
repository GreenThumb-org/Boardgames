// ThumbPhone – Main UI & Multiplayer Controller
// Wires Unlimited Lobby, Host/Guest Sync, Studio Canvas, Prompt/Guess Screens & Showtime Presentation.

import { sound } from './audio.js';
import { randomPrompt } from './prompts.js';
import {
  ThumbPhoneNet,
  generateRoomCode,
  getOrCreateTabPlayerId
} from './net.js';
import {
  ThumbPhoneHostEngine,
  REACTION_TYPES,
  resolveTotalSteps
} from './engine.js';
import {
  STUDIO_PALETTE,
  BRUSH_SIZES,
  StudioCanvasEditor,
  renderDrawingEntry,
  playDrawingTimelapse,
  downloadAlbumAsPng
} from './canvas.js';

const MODE_DESCRIPTIONS = {
  classic: 'Satz schreiben, zeichnen und raten im Wechsel – das Original-Prinzip.',
  blind: 'Unsichtbare Tinte: Deine gezeichneten Striche verblassen nach 1,6 Sekunden auf deinem Blatt!',
  copycat: 'Kopierwerk: Ein Start-Satz, ein erstes Bild – danach zeichnen alle das vorherige Bild unter immer knapperer Zeit ab!',
  express: 'Blitzrunde: Knackige 35 Sekunden fürs Zeichnen und 22 Sekunden fürs Tippen.'
};

const $ = (id) => document.getElementById(id);

// Persistent nickname helper
function loadSavedName() {
  try { return sessionStorage.getItem('gt-name') || localStorage.getItem('gt_tp_name') || ''; } catch { return ''; }
}
function saveName(v) {
  try {
    sessionStorage.setItem('gt-name', v);
    localStorage.setItem('gt_tp_name', v);
  } catch {}
}

class ThumbPhoneApp {
  constructor() {
    this.net = null;
    this.hostEngine = null;   // Only non-null on Host
    this.isHost = false;
    this.myId = '';
    this.myName = loadSavedName();
    this.roomCode = '';

    // Client-side mirrored state
    this.roomState = null;
    this.currentTask = null;
    this.myReady = false;
    this.autoFlushedStep = -1;

    // Showtime client state
    this.revealCache = new Map(); // bookIndex -> slice
    this.viewingBookIdx = 0;
    this.latestRevealMeta = null;
    this.autoPlayTimer = null;
    this.lastRenderedBookIdx = -1;
    this.lastRenderedCount = 0;

    // Timers
    this.uiTickTimer = null;
    this.lastUrgentSec = -1;

    // Studio canvas editor
    this.editor = new StudioCanvasEditor($('draw-canvas'), {
      onHistoryChange: ({ canUndo, canRedo }) => {
        $('btn-undo').disabled = !canUndo;
        $('btn-redo').disabled = !canRedo;
      }
    });

    this._initDom();
    this._checkUrlAutoFlow();
  }

  _initDom() {
    // Mute button
    this._syncMuteIcon();
    $('btn-mute').addEventListener('click', () => {
      sound.toggleMute();
      this._syncMuteIcon();
    });

    // Name input
    const nameInput = $('input-name');
    nameInput.value = this.myName;
    nameInput.addEventListener('input', () => {
      this.myName = nameInput.value.trim().slice(0, 18);
      saveName(this.myName);
    });

    // Connect / Create / Solo buttons
    $('btn-create-room').addEventListener('click', () => this.createRoom(false));
    $('btn-solo-bots').addEventListener('click', () => this.createRoom(true));
    $('btn-join-room').addEventListener('click', () => this.joinRoom($('input-code').value));
    $('input-code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.joinRoom($('input-code').value);
    });

    // Copy room code buttons
    $('btn-copy-code').addEventListener('click', (e) => {
      if (window.GTMenu) GTMenu.copyText(this.roomCode, e.currentTarget, 'Code kopiert!');
    });
    $('btn-top-code').addEventListener('click', (e) => {
      if (window.GTMenu) GTMenu.copyText(this.roomCode, e.currentTarget, 'Kopiert!');
    });

    // Topbar leave / lobby buttons
    $('btn-top-leave').addEventListener('click', () => this.leaveRoom());
    $('btn-leave-room').addEventListener('click', () => this.leaveRoom());
    $('btn-top-lobby').addEventListener('click', () => {
      if (this.isHost && this.hostEngine) this._hostReturnToLobby();
    });

    // Host Lobby settings
    document.querySelectorAll('#opt-mode-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.isHost || !this.hostEngine) return;
        this.hostEngine.updateSettings({ mode: btn.dataset.mode });
        this._hostBroadcastRoomState();
      });
    });

    $('opt-chain').addEventListener('change', (e) => {
      if (!this.isHost || !this.hostEngine) return;
      this.hostEngine.updateSettings({ chainLength: e.target.value });
      this._hostBroadcastRoomState();
    });

    $('opt-time').addEventListener('change', (e) => {
      if (!this.isHost || !this.hostEngine) return;
      this.hostEngine.updateSettings({ drawSeconds: Number(e.target.value) });
      this._hostBroadcastRoomState();
    });

    // Bot controls
    $('btn-add-bot').addEventListener('click', () => {
      if (!this.isHost || !this.hostEngine) return;
      if (this.hostEngine.addBot()) {
        sound.pop();
        this._hostBroadcastRoomState();
      }
    });
    $('btn-remove-bot').addEventListener('click', () => {
      if (!this.isHost || !this.hostEngine) return;
      if (this.hostEngine.removeBot()) {
        sound.pop();
        this._hostBroadcastRoomState();
      }
    });

    // Start match
    $('btn-start-match').addEventListener('click', () => {
      if (this.isHost && this.hostEngine) this._hostStartMatch();
    });

    // Host skip current step
    $('btn-host-skip-step').addEventListener('click', () => {
      if (!this.isHost || !this.hostEngine || this.hostEngine.phase !== 'playing') return;
      this.net.broadcast({
        type: 'flush_step',
        matchId: this.hostEngine.matchId,
        step: this.hostEngine.step
      });
      this._flushLocalDraft(true);
      setTimeout(() => {
        if (this.isHost && this.hostEngine && this.hostEngine.phase === 'playing') {
          this.hostEngine.finalizeCurrentStep(Date.now());
          this._hostAfterStepCompleted();
        }
      }, 450);
    });

    // Prompt task actions
    $('btn-random-prompt').addEventListener('click', () => {
      if (this.myReady) this._togglePromptSubmit(false);
      $('input-prompt').value = randomPrompt();
      $('input-prompt').focus();
      sound.pop();
    });
    $('btn-submit-prompt').addEventListener('click', () => this._togglePromptSubmit(!this.myReady));
    $('input-prompt').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !this.myReady) this._togglePromptSubmit(true);
    });

    // Guess task actions
    $('btn-submit-guess').addEventListener('click', () => this._toggleGuessSubmit(!this.myReady));
    $('input-guess').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !this.myReady) this._toggleGuessSubmit(true);
    });

    // Draw task submit & reference drawer
    $('btn-submit-draw').addEventListener('click', () => this._toggleDrawSubmit(!this.myReady));
    $('btn-toggle-ref').addEventListener('click', () => {
      $('copy-ref-drawer').classList.toggle('hidden');
    });
    $('btn-close-ref').addEventListener('click', () => {
      $('copy-ref-drawer').classList.add('hidden');
    });

    // Build Studio Palette & Brush Sizes
    this._buildStudioControls();

    // Showtime Controls
    $('btn-reveal-next').addEventListener('click', () => {
      if (this.isHost && this.hostEngine) this._hostAdvanceReveal();
    });
    $('btn-reveal-autoplay').addEventListener('click', () => this._toggleAutoPlay());
    $('btn-download-album').addEventListener('click', () => this._downloadCurrentAlbum());
    $('btn-finale-lobby').addEventListener('click', () => {
      if (this.isHost && this.hostEngine) this._hostReturnToLobby();
      else this.leaveRoom();
    });
    $('btn-finale-rematch').addEventListener('click', () => {
      if (this.isHost && this.hostEngine) this._hostStartMatch();
    });

    // Keyboard shortcuts for Drawing Studio & Showtime
    window.addEventListener('keydown', (e) => this._handleGlobalKey(e));

    // Clean leave on tab close
    window.addEventListener('pagehide', () => {
      if (this.net) this.net.close();
    });
  }

  _buildStudioControls() {
    // 18-color palette swatches
    const colorGrid = $('color-grid');
    STUDIO_PALETTE.forEach((hex, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tp-swatch' + (i === 0 ? ' active' : '');
      btn.style.backgroundColor = hex;
      btn.dataset.color = hex;
      btn.title = hex;
      btn.addEventListener('click', () => this._selectColor(hex));
      colorGrid.appendChild(btn);
    });

    $('input-custom-color').addEventListener('input', (e) => {
      this._selectColor(e.target.value, true);
    });

    $('btn-paper-bg').addEventListener('click', () => {
      this.editor.setPaperBackground(this.editor.color);
      sound.pop();
    });

    // Tool buttons
    document.querySelectorAll('#tool-buttons .tp-tool-btn').forEach((btn) => {
      btn.addEventListener('click', () => this._selectTool(btn.dataset.tool));
    });

    // Shape fill toggle
    $('btn-shape-fill-toggle').addEventListener('click', () => {
      const next = !this.editor.shapeFilled;
      this.editor.setShapeFilled(next);
      const btn = $('btn-shape-fill-toggle');
      btn.classList.toggle('active', next);
      btn.querySelector('span').textContent = next ? 'Form gefüllt: An' : 'Form gefüllt: Aus';
    });

    // Brush size presets
    const sizeRow = $('size-buttons');
    BRUSH_SIZES.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tp-size-btn' + (b.size === 8 ? ' active' : '');
      btn.dataset.size = String(b.size);
      btn.title = `${b.label} (${b.size}px)`;
      const dot = document.createElement('span');
      dot.className = 'tp-size-dot';
      const visualPx = Math.max(4, Math.min(20, Math.round(b.size * 0.72)));
      dot.style.width = `${visualPx}px`;
      dot.style.height = `${visualPx}px`;
      btn.appendChild(dot);
      btn.addEventListener('click', () => {
        this.editor.setBrushSize(b.size);
        document.querySelectorAll('#size-buttons .tp-size-btn').forEach(el => {
          el.classList.toggle('active', el === btn);
        });
      });
      sizeRow.appendChild(btn);
    });

    // Undo / Redo / Clear
    $('btn-undo').addEventListener('click', () => this.editor.undo());
    $('btn-redo').addEventListener('click', () => this.editor.redo());
    $('btn-clear-canvas').addEventListener('click', () => {
      this.editor.clearCanvas();
      sound.pop();
    });
  }

  _selectColor(hex, fromCustom = false) {
    this.editor.setColor(hex);
    if (!fromCustom) $('input-custom-color').value = hex;
    document.querySelectorAll('#color-grid .tp-swatch').forEach((sw) => {
      sw.classList.toggle('active', sw.dataset.color.toLowerCase() === hex.toLowerCase());
    });
    if (this.editor.tool === 'erase') {
      this._selectTool('brush');
    }
  }

  _selectTool(tool) {
    this.editor.setTool(tool);
    document.querySelectorAll('#tool-buttons .tp-tool-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    const showShapeFill = tool === 'rect' || tool === 'ellipse';
    $('btn-shape-fill-toggle').classList.toggle('hidden', !showShapeFill);
  }

  _handleGlobalKey(e) {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    // Showtime: Host can press Space or Right Arrow to reveal next entry
    if (this.roomState && this.roomState.phase === 'reveal' && this.isHost) {
      if (e.code === 'Space' || e.key === 'ArrowRight') {
        if (!this.hostEngine.revealFinished) {
          e.preventDefault();
          this._hostAdvanceReveal();
        }
      }
      return;
    }

    // Drawing studio shortcuts
    if (this.currentTask && this.currentTask.taskType === 'draw' && !this.myReady) {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.editor.redo();
        else this.editor.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault();
        this.editor.redo();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (k === 'b') this._selectTool('brush');
        else if (k === 'f') this._selectTool('fill');
        else if (k === 'e') this._selectTool('erase');
        else if (k === 'l') this._selectTool('line');
        else if (k === 'r') this._selectTool('rect');
        else if (k === 'c') this._selectTool('ellipse');
        else if (k === 'z') this.editor.undo();
        else if (k === 'y') this.editor.redo();
      }
    }
  }

  _syncMuteIcon() {
    const icon = $('icon-mute');
    icon.className = sound.muted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
  }

  _checkUrlAutoFlow() {
    const qs = new URLSearchParams(window.location.search);
    const code = (qs.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (code.length === 5) {
      $('input-code').value = code;
      if (!this.myName) $('input-name').focus();
    }
  }

  _showError(msg) {
    const el = $('lobby-error');
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  /* ==========================================================================
   * ROOM CREATION, JOINING & NETWORK LIFECYCLE
   * ========================================================================== */
  createRoom(withStarterBots = false) {
    this._cleanupSession();
    this._showError('');

    this.isHost = true;
    this.roomCode = generateRoomCode();
    this.myId = 'H_' + getOrCreateTabPlayerId(this.roomCode);
    this.myName = ($('input-name').value || '').trim().slice(0, 18) || 'Host';
    saveName(this.myName);

    this.hostEngine = new ThumbPhoneHostEngine({
      id: this.myId,
      name: this.myName
    });

    if (withStarterBots) {
      this.hostEngine.addBot();
      this.hostEngine.addBot();
      this.hostEngine.addBot();
    }

    this.net = new ThumbPhoneNet({
      code: this.roomCode,
      isHost: true,
      playerId: this.myId,
      name: this.myName,
      onStatus: (txt) => { $('net-status').textContent = txt; },
      onError: (err) => this._showError(err),
      onConnected: () => {
        if (window.GTMenu) GTMenu.announceRoom(this.roomCode, 'ThumbPhone');
      },
      onMessage: (msg, brokerId) => this._onHostReceive(msg, brokerId),
      onPeerOffline: (pid) => {
        if (this.hostEngine && this.hostEngine.markOffline(pid)) {
          if (this.hostEngine.phase === 'playing' && this.hostEngine.areAllOnlinePlayersReady()) {
            this.hostEngine.finalizeCurrentStep(Date.now());
            this._hostAfterStepCompleted();
          } else {
            this._hostBroadcastRoomState();
          }
        }
      }
    });

    this.roomState = this.hostEngine.getPublicRoomState();
    this._startLoopTimer();
    this._renderActiveView();
    sound.join();
  }

  joinRoom(rawCode) {
    const clean = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== 5) {
      this._showError('Bitte gib einen 5-stelligen Raumcode ein (z. B. ABCDE).');
      return;
    }

    this._cleanupSession();
    this._showError('');
    this.isHost = false;
    this.roomCode = clean;
    this.myId = getOrCreateTabPlayerId(this.roomCode);
    this.myName = ($('input-name').value || '').trim().slice(0, 18) || 'Gast';
    saveName(this.myName);

    $('btn-join-room').disabled = true;
    $('btn-join-room').textContent = 'Suche…';

    this.net = new ThumbPhoneNet({
      code: this.roomCode,
      isHost: false,
      playerId: this.myId,
      name: this.myName,
      onStatus: (txt) => { $('net-status').textContent = txt; },
      onError: (err) => {
        this._cleanupSession();
        $('btn-join-room').disabled = false;
        $('btn-join-room').textContent = 'Beitreten';
        this._renderConnectMenu();
        this._showError(err);
      },
      onMessage: (msg) => this._onGuestReceive(msg)
    });

    this._startLoopTimer();
  }

  leaveRoom() {
    if (this.isHost && window.GTMenu) {
      GTMenu.clearRoomAnnouncement();
    }
    this._cleanupSession();
    $('btn-join-room').disabled = false;
    $('btn-join-room').textContent = 'Beitreten';
    this._renderConnectMenu();
  }

  _cleanupSession() {
    this._stopAutoPlay();
    clearInterval(this.uiTickTimer);
    this.uiTickTimer = null;
    if (this.net) {
      this.net.close();
      this.net = null;
    }
    this.hostEngine = null;
    this.roomState = null;
    this.currentTask = null;
    this.myReady = false;
    this.revealCache.clear();
    this.latestRevealMeta = null;
    this.lastRenderedBookIdx = -1;
    this.lastRenderedCount = 0;
  }

  _startLoopTimer() {
    clearInterval(this.uiTickTimer);
    this.uiTickTimer = setInterval(() => this._onTimerTick(), 250);
  }

  _onTimerTick() {
    const now = Date.now();

    // Host checks step timeout
    if (this.isHost && this.hostEngine && this.hostEngine.phase === 'playing') {
      if (this.hostEngine.tick(now)) {
        this._hostAfterStepCompleted();
        return;
      }
    }

    // Update countdown UI & auto-flush draft 1.1s before timer hits 0
    if (this.roomState && this.roomState.phase === 'playing' && this.roomState.playingMeta) {
      const deadline = this.roomState.playingMeta.deadline;
      const timerBox = $('hud-timer-box');
      const timerTxt = $('hud-timer-text');

      if (!deadline || deadline <= 0) {
        timerTxt.textContent = '∞';
        timerBox.classList.remove('urgent');
      } else {
        const remMs = Math.max(0, deadline - now);
        const remSec = Math.ceil(remMs / 1000);
        const mins = Math.floor(remSec / 60);
        const secs = remSec % 60;
        timerTxt.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        const isUrgent = remSec <= 10;
        timerBox.classList.toggle('urgent', isUrgent);

        if (isUrgent && remSec > 0 && remSec !== this.lastUrgentSec) {
          this.lastUrgentSec = remSec;
          if (remSec <= 5) sound.tick(true);
        }

        // Auto-flush player's unsubmitted drawing/text right before deadline!
        if (
          remMs <= 1100 &&
          this.currentTask &&
          !this.myReady &&
          this.autoFlushedStep !== this.currentTask.step
        ) {
          this.autoFlushedStep = this.currentTask.step;
          this._flushLocalDraft(true);
        }
      }
    }
  }

  /* ==========================================================================
   * HOST MESSAGE & GAME ORCHESTRATION
   * ========================================================================== */
  _onHostReceive(msg, brokerId) {
    if (!this.isHost || !this.hostEngine) return;

    switch (msg.type) {
      case 'join': {
        const res = this.hostEngine.addOrReconnectPlayer({
          id: msg.from,
          name: msg.name
        });
        const roomState = this.hostEngine.getPublicRoomState();
        const task = res.role === 'player' ? this.hostEngine.getTaskForPlayer(msg.from) : null;
        const revealState = this.hostEngine.phase === 'reveal' ? this.hostEngine.getRevealSlice() : null;

        this.net.sendToPlayer(msg.from, {
          type: 'welcome',
          youId: msg.from,
          role: res.role,
          roomState,
          task,
          revealState
        }, brokerId);

        if (!res.reconnected) sound.join();
        this._hostBroadcastRoomState();
        break;
      }

      case 'leave': {
        if (this.hostEngine.removePlayer(msg.from)) {
          this.net.forgetPeer(msg.from);
          if (this.hostEngine.phase === 'playing' && this.hostEngine.areAllOnlinePlayersReady()) {
            this.hostEngine.finalizeCurrentStep(Date.now());
            this._hostAfterStepCompleted();
          } else {
            this._hostBroadcastRoomState();
          }
        }
        break;
      }

      case 'submit': {
        const res = this.hostEngine.submitForPlayer(msg.from, msg, Date.now());
        if (!res.changed) return;
        if (res.stepCompleted) {
          this._hostAfterStepCompleted();
        } else {
          this._hostBroadcastProgress();
        }
        break;
      }

      case 'react': {
        const r = this.hostEngine.toggleReaction(msg.from, msg.bookIdx, msg.entryIdx, msg.key);
        if (r) {
          const ev = { type: 'reaction_update', ...r };
          this.net.broadcast(ev);
          this._applyReactionUpdate(ev);
        }
        break;
      }

      case 'req_book': {
        if (this.hostEngine.phase === 'reveal') {
          const slice = this.hostEngine.getRevealSlice(Number(msg.bookIdx));
          if (slice) {
            this.net.sendToPlayer(msg.from, { type: 'book_slice', slice }, brokerId);
          }
        }
        break;
      }
    }
  }

  _hostBroadcastRoomState() {
    this.roomState = this.hostEngine.getPublicRoomState();
    this.net.broadcast({ type: 'room_state', roomState: this.roomState });
    this._renderActiveView();
  }

  _hostBroadcastProgress() {
    const summary = this.hostEngine.getProgressSummary();
    if (this.roomState && this.roomState.playingMeta) {
      Object.assign(this.roomState.playingMeta, summary);
    }
    this.net.broadcast({
      type: 'progress',
      matchId: this.hostEngine.matchId,
      step: this.hostEngine.step,
      ...summary
    });
    this._updateHudProgress();
  }

  _hostStartMatch() {
    if (!this.isHost || !this.hostEngine) return;
    this._stopAutoPlay();
    this.revealCache.clear();
    this.lastRenderedBookIdx = -1;
    this.lastRenderedCount = 0;

    this.hostEngine.startMatch(Date.now());
    this.roomState = this.hostEngine.getPublicRoomState();
    this.net.broadcast({ type: 'room_state', roomState: this.roomState });

    this._hostDispatchStepTasks();
  }

  _hostDispatchStepTasks() {
    this.hostEngine.players.forEach((p, seat) => {
      if (p.isBot) return;
      const task = this.hostEngine.getTaskForSeat(seat);
      if (p.id === this.myId) {
        this._enterTask(task);
      } else if (p.online) {
        this.net.sendToPlayer(p.id, { type: 'task', task });
      }
    });
    this._renderActiveView();
  }

  _hostAfterStepCompleted() {
    this.roomState = this.hostEngine.getPublicRoomState();
    this.net.broadcast({ type: 'room_state', roomState: this.roomState });

    if (this.hostEngine.phase === 'playing') {
      this._hostDispatchStepTasks();
    } else if (this.hostEngine.phase === 'reveal') {
      const slice = this.hostEngine.getRevealSlice();
      this.net.broadcast({ type: 'reveal_state', slice });
      this._applyRevealSlice(slice, true);
    }
  }

  _hostAdvanceReveal() {
    if (!this.isHost || !this.hostEngine || this.hostEngine.phase !== 'reveal') return;
    const slice = this.hostEngine.advanceReveal();
    if (!slice) return;
    this.net.broadcast({ type: 'reveal_state', slice });
    this._applyRevealSlice(slice, true);
    if (slice.revealFinished) {
      this._stopAutoPlay();
      sound.fanfare();
    }
  }

  _hostSelectRevealBook(bookIdx) {
    if (!this.isHost || !this.hostEngine || this.hostEngine.phase !== 'reveal') return;
    const slice = this.hostEngine.selectRevealBook(bookIdx);
    if (!slice) return;
    this.net.broadcast({ type: 'reveal_state', slice });
    this._applyRevealSlice(slice, true);
  }

  _hostReturnToLobby() {
    if (!this.isHost || !this.hostEngine) return;
    this._stopAutoPlay();
    this.currentTask = null;
    this.revealCache.clear();
    this.hostEngine.returnToLobby();
    this._hostBroadcastRoomState();
  }

  _hostKickPlayer(pid) {
    if (!this.isHost || !this.hostEngine) return;
    this.net.sendToPlayer(pid, { type: 'kicked' });
    this.net.forgetPeer(pid);
    if (this.hostEngine.removePlayer(pid)) {
      this._hostBroadcastRoomState();
    }
  }

  /* ==========================================================================
   * GUEST MESSAGE HANDLING
   * ========================================================================== */
  _onGuestReceive(msg) {
    switch (msg.type) {
      case 'welcome': {
        $('btn-join-room').disabled = false;
        $('btn-join-room').textContent = 'Beitreten';
        this.roomState = msg.roomState;
        sound.join();
        if (msg.task && this.roomState.phase === 'playing') {
          this._enterTask(msg.task);
        } else if (msg.revealState && this.roomState.phase === 'reveal') {
          this._applyRevealSlice(msg.revealState, true);
        }
        this._renderActiveView();
        break;
      }

      case 'room_state': {
        const prevPhase = this.roomState ? this.roomState.phase : '';
        this.roomState = msg.roomState;
        if (this.roomState.phase === 'lobby' && prevPhase !== 'lobby') {
          this.currentTask = null;
          this.revealCache.clear();
        }
        this._renderActiveView();
        break;
      }

      case 'task': {
        if (msg.task) {
          this._enterTask(msg.task);
          this._renderActiveView();
        }
        break;
      }

      case 'progress': {
        if (this.roomState && this.roomState.playingMeta && msg.step === this.roomState.playingMeta.step) {
          this.roomState.playingMeta.readyCount = msg.readyCount;
          this.roomState.playingMeta.totalPlayers = msg.totalPlayers;
          this.roomState.playingMeta.readyIds = msg.readyIds;
          this._updateHudProgress();
        }
        break;
      }

      case 'flush_step': {
        if (this.currentTask && msg.matchId === this.currentTask.matchId && msg.step === this.currentTask.step && !this.myReady) {
          this._flushLocalDraft(true);
        }
        break;
      }

      case 'reveal_state': {
        if (msg.slice) this._applyRevealSlice(msg.slice, true);
        break;
      }

      case 'book_slice': {
        if (msg.slice) {
          this.revealCache.set(msg.slice.bookIndex, msg.slice);
          if (this.viewingBookIdx === msg.slice.bookIndex) {
            this._renderRevealView();
          }
        }
        break;
      }

      case 'reaction_update': {
        this._applyReactionUpdate(msg);
        break;
      }

      case 'kicked': {
        this._cleanupSession();
        this._renderConnectMenu();
        this._showError('Du wurdest vom Host aus der Lobby entfernt.');
        break;
      }

      case 'room_closed': {
        this._cleanupSession();
        this._renderConnectMenu();
        this._showError('Der Host hat die Lobby geschlossen.');
        break;
      }
    }
  }

  /* ==========================================================================
   * TASK EXECUTION & SUBMISSIONS (PROMPT / DRAW / GUESS)
   * ========================================================================== */
  _enterTask(task) {
    const isSameStep = this.currentTask &&
      this.currentTask.matchId === task.matchId &&
      this.currentTask.step === task.step;

    this.currentTask = task;
    if (isSameStep) return;

    this.myReady = !!task.myReady;
    this.autoFlushedStep = -1;
    this.lastUrgentSec = -1;
    sound.roundStart();

    if (task.taskType === 'prompt') {
      $('input-prompt').value = '';
      $('input-prompt').disabled = this.myReady;
      this._updatePromptButton();
    } else if (task.taskType === 'draw') {
      this.editor.reset({ blindInk: !!task.blindInk });
      this.editor.setLocked(this.myReady);
      $('draw-instruction-label').textContent = task.copyDraw ? 'Kopiere:' : 'Zeichne:';
      $('draw-prompt-text').textContent = task.promptText || '';
      $('blind-mode-badge').classList.toggle('hidden', !task.blindInk);

      const hasRef = !!(task.copyDraw && task.prevDrawing);
      $('btn-toggle-ref').classList.toggle('hidden', !hasRef);
      $('copy-ref-drawer').classList.toggle('hidden', !hasRef);
      if (hasRef) {
        renderDrawingEntry($('copy-ref-canvas'), task.prevDrawing);
      }
      this._updateDrawButton();
    } else if (task.taskType === 'guess') {
      renderDrawingEntry($('guess-canvas'), task.prevDrawing);
      $('input-guess').value = '';
      $('input-guess').disabled = this.myReady;
      this._updateGuessButton();
    }
  }

  _sendSubmission(payload) {
    if (!this.currentTask) return;
    const full = {
      type: 'submit',
      matchId: this.currentTask.matchId,
      step: this.currentTask.step,
      ...payload
    };

    if (this.isHost && this.hostEngine) {
      const res = this.hostEngine.submitForPlayer(this.myId, full, Date.now());
      if (res.stepCompleted) {
        this._hostAfterStepCompleted();
      } else {
        this._hostBroadcastProgress();
      }
    } else if (this.net) {
      this.net.sendToHost(full);
    }
  }

  _togglePromptSubmit(ready) {
    const val = $('input-prompt').value.trim();
    if (ready && !val) {
      $('input-prompt').value = randomPrompt();
    }
    this.myReady = ready;
    $('input-prompt').disabled = ready;
    this._updatePromptButton();
    if (ready) sound.submit();
    this._sendSubmission({ ready, text: $('input-prompt').value.trim() });
  }

  _updatePromptButton() {
    const btn = $('btn-submit-prompt');
    if (this.myReady) {
      btn.className = 'gt-btn';
      btn.innerHTML = '<i class="fa-solid fa-pen" aria-hidden="true"></i><span>Noch bearbeiten</span>';
      $('prompt-status-hint').textContent = 'Eingereicht! Warte auf die anderen Mitspieler…';
    } else {
      btn.className = 'gt-btn primary';
      btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i><span>Fertig!</span>';
      $('prompt-status-hint').textContent = 'Bis zu 100 Zeichen';
    }
  }

  _toggleDrawSubmit(ready) {
    this.myReady = ready;
    this.editor.setLocked(ready);
    $('canvas-locked-overlay').classList.toggle('hidden', !ready);
    this._updateDrawButton();
    if (ready) {
      sound.submit();
      const exported = this.editor.exportPayload();
      this._sendSubmission({ ready: true, ...exported });
    } else {
      this._sendSubmission({ ready: false });
    }
  }

  _updateDrawButton() {
    const btn = $('btn-submit-draw');
    $('canvas-locked-overlay').classList.toggle('hidden', !this.myReady);
    if (this.myReady) {
      btn.className = 'gt-btn';
      btn.innerHTML = '<i class="fa-solid fa-pen" aria-hidden="true"></i><span>Bearbeiten</span>';
    } else {
      btn.className = 'gt-btn primary';
      btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i><span>Fertig!</span>';
    }
  }

  _toggleGuessSubmit(ready) {
    const val = $('input-guess').value.trim();
    if (ready && !val) {
      $('input-guess').focus();
      $('guess-status-hint').textContent = 'Bitte beschreibe kurz, was du auf dem Bild siehst!';
      return;
    }
    this.myReady = ready;
    $('input-guess').disabled = ready;
    this._updateGuessButton();
    if (ready) sound.submit();
    this._sendSubmission({ ready, text: val });
  }

  _updateGuessButton() {
    const btn = $('btn-submit-guess');
    if (this.myReady) {
      btn.className = 'gt-btn';
      btn.innerHTML = '<i class="fa-solid fa-pen" aria-hidden="true"></i><span>Ändern</span>';
      $('guess-status-hint').textContent = 'Tipp gespeichert – warte auf den Rest der Lobby…';
    } else {
      btn.className = 'gt-btn primary';
      btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i><span>Absenden</span>';
      $('guess-status-hint').textContent = 'Tipp: Sei konkret und kreativ – keine Buchstaben verraten!';
    }
  }

  _flushLocalDraft(markReady = false) {
    if (!this.currentTask) return;
    if (this.currentTask.taskType === 'prompt') {
      const txt = $('input-prompt').value.trim() || randomPrompt();
      this._sendSubmission({ ready: markReady, text: txt });
    } else if (this.currentTask.taskType === 'draw') {
      const exported = this.editor.exportPayload();
      this._sendSubmission({ ready: markReady, ...exported });
    } else if (this.currentTask.taskType === 'guess') {
      const txt = $('input-guess').value.trim();
      if (txt || markReady) this._sendSubmission({ ready: markReady, text: txt });
    }
  }

  /* ==========================================================================
   * VIEW RENDERING (LOBBY / GAMEPLAY / SHOWTIME)
   * ========================================================================== */
  _renderConnectMenu() {
    $('view-lobby').classList.remove('hidden');
    $('connect-step').classList.remove('hidden');
    $('room-step').classList.add('hidden');
    $('view-play').classList.add('hidden');
    $('view-reveal').classList.add('hidden');
    $('btn-top-code').classList.add('hidden');
    $('btn-top-lobby').classList.add('hidden');
    $('btn-top-leave').classList.add('hidden');
  }

  _renderActiveView() {
    if (!this.roomState) {
      this._renderConnectMenu();
      return;
    }

    // Topbar controls
    $('top-code-label').textContent = this.roomCode;
    $('btn-top-code').classList.remove('hidden');
    $('btn-top-leave').classList.toggle('hidden', this.roomState.phase === 'lobby');
    $('btn-top-lobby').classList.toggle('hidden', !(this.isHost && this.roomState.phase !== 'lobby'));

    const phase = this.roomState.phase;
    $('view-lobby').classList.toggle('hidden', phase !== 'lobby');
    $('view-play').classList.toggle('hidden', phase !== 'playing');
    $('view-reveal').classList.toggle('hidden', phase !== 'reveal');

    if (phase === 'lobby') {
      this._renderLobbyRoom();
    } else if (phase === 'playing') {
      this._renderPlayStage();
    } else if (phase === 'reveal') {
      this._renderRevealView();
    }
  }

  _renderLobbyRoom() {
    $('connect-step').classList.add('hidden');
    $('room-step').classList.remove('hidden');
    $('room-code-display').textContent = this.roomCode;

    const s = this.roomState.settings;
    document.querySelectorAll('#opt-mode-group .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === s.mode);
      btn.disabled = !this.isHost;
    });
    $('mode-desc').textContent = MODE_DESCRIPTIONS[s.mode] || '';

    $('opt-chain').value = s.chainLength;
    $('opt-chain').disabled = !this.isHost;
    $('opt-time').value = String(s.drawSeconds);
    $('opt-time').disabled = !this.isHost || s.mode === 'express';

    const players = this.roomState.players || [];
    $('roster-count').textContent = String(players.length);

    const stepsPreview = resolveTotalSteps(Math.max(2, players.length), s);
    $('chain-preview-text').textContent =
      `Kein Spielerlimit · ${stepsPreview} Schritte pro Album`;

    // Bot buttons only for Host
    $('bot-controls').classList.toggle('hidden', !this.isHost);
    $('btn-remove-bot').disabled = !players.some(p => p.isBot);

    // Build compact responsive player grid
    const grid = $('roster-grid');
    grid.replaceChildren();
    players.forEach((p) => {
      const chip = document.createElement('div');
      chip.className = 'tp-player-chip' + (p.id === this.myId ? ' me' : '') + (!p.online ? ' offline' : '');

      const dot = document.createElement('span');
      dot.className = 'tp-avatar-dot';
      dot.style.backgroundColor = p.color;

      const nameEl = document.createElement('span');
      nameEl.className = 'tp-player-name';
      nameEl.textContent = p.name + (p.id === this.myId ? ' (du)' : '');

      chip.append(dot, nameEl);

      if (p.isHost || p.isBot || !p.online) {
        const tag = document.createElement('span');
        tag.className = 'tp-player-tag';
        tag.textContent = p.isHost ? 'Host' : (p.isBot ? 'Bot' : 'Offline');
        chip.appendChild(tag);
      }

      if (this.isHost && !p.isHost && !p.isBot) {
        const kick = document.createElement('button');
        kick.type = 'button';
        kick.className = 'tp-kick-btn';
        kick.title = `${p.name} entfernen`;
        kick.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
        kick.addEventListener('click', () => this._hostKickPlayer(p.id));
        chip.appendChild(kick);
      }

      grid.appendChild(chip);
    });

    const startBtn = $('btn-start-match');
    startBtn.classList.toggle('hidden', !this.isHost);
    if (this.isHost) {
      $('room-hint').textContent = players.length < 2
        ? 'Teile den Code für beliebig viele Mitspieler – oder starte direkt (Bots füllen auf 4 auf).'
        : `Bereit für ${players.length} Alben parallel!`;
    } else {
      $('room-hint').textContent = 'Mit der Lobby verbunden – warte, bis der Host startet.';
    }
  }

  _renderPlayStage() {
    const meta = this.roomState.playingMeta;
    if (!meta) return;

    $('hud-step-pill').textContent = `Schritt ${meta.step + 1} / ${meta.totalSteps}`;
    $('btn-host-skip-step').classList.toggle('hidden', !this.isHost);
    this._updateHudProgress();

    const isActivePlayer = (this.roomState.players || []).some(p => p.id === this.myId);
    const tType = isActivePlayer && this.currentTask ? this.currentTask.taskType : 'spectator';

    $('task-prompt').classList.toggle('hidden', tType !== 'prompt');
    $('task-draw').classList.toggle('hidden', tType !== 'draw');
    $('task-guess').classList.toggle('hidden', tType !== 'guess');
    $('task-spectator').classList.toggle('hidden', tType !== 'spectator');
  }

  _updateHudProgress() {
    if (!this.roomState || !this.roomState.playingMeta) return;
    const meta = this.roomState.playingMeta;
    const pct = meta.totalPlayers > 0 ? Math.round((meta.readyCount / meta.totalPlayers) * 100) : 0;
    $('hud-ready-text').textContent = `${meta.readyCount} / ${meta.totalPlayers} fertig`;
    $('hud-ready-fill').style.width = `${pct}%`;

    const readySet = new Set(meta.readyIds || []);
    const strip = $('hud-avatar-strip');
    strip.replaceChildren();
    (this.roomState.players || []).forEach((p) => {
      const done = readySet.has(p.id);
      const pill = document.createElement('div');
      pill.className = 'tp-status-avatar' + (done ? ' done' : '');

      const dot = document.createElement('span');
      dot.className = 'tp-avatar-dot';
      dot.style.backgroundColor = p.color;

      const label = document.createElement('span');
      label.textContent = p.name;

      pill.append(dot, label);
      if (done) {
        const check = document.createElement('i');
        check.className = 'fa-solid fa-check';
        check.setAttribute('aria-hidden', 'true');
        pill.appendChild(check);
      }
      strip.appendChild(pill);
    });
  }

  /* ==========================================================================
   * SHOWTIME / ALBUM PRESENTATION
   * ========================================================================== */
  _applyRevealSlice(slice, followActive = false) {
    this.latestRevealMeta = slice;
    this.revealCache.set(slice.bookIndex, slice);
    if (followActive || !slice.revealFinished) {
      this.viewingBookIdx = slice.bookIndex;
    }
    if (this.roomState) this.roomState.phase = 'reveal';
    this._renderActiveView();
  }

  _renderRevealView() {
    const meta = this.latestRevealMeta;
    if (!meta) return;

    const slice = this.revealCache.get(this.viewingBookIdx) || meta;
    const bookList = meta.bookMeta || [];
    const curBookMeta = bookList[slice.bookIndex] || { ownerName: 'Spieler' };

    $('reveal-heading').innerHTML = '';
    $('reveal-heading').append('Album von ');
    const ownerSpan = document.createElement('span');
    ownerSpan.textContent = curBookMeta.ownerName;
    $('reveal-heading').appendChild(ownerSpan);

    $('reveal-subtitle').textContent = meta.revealFinished
      ? `Alle ${bookList.length} Alben sind freigeschaltet – klicke dich frei durch alle Ketten!`
      : `Album ${meta.activeBookIdx + 1} von ${bookList.length} · Eintrag ${slice.entries.length} von ${slice.totalEntriesInBook}`;

    // Host presentation controls
    const showHostNext = this.isHost && !meta.revealFinished;
    $('btn-reveal-next').classList.toggle('hidden', !showHostNext);
    $('btn-reveal-autoplay').classList.toggle('hidden', !showHostNext);
    if (showHostNext) {
      const isLastEntryInBook = slice.entries.length >= slice.totalEntriesInBook;
      const isLastBook = meta.activeBookIdx >= bookList.length - 1;
      const nextLabel = isLastEntryInBook
        ? (isLastBook ? 'Finale abschließen' : 'Nächstes Album')
        : 'Nächster Eintrag';
      $('btn-reveal-next').querySelector('span').textContent = nextLabel;
    }

    // Book selector tabs (handles unlimited books cleanly via horizontal scroll)
    const tabs = $('reveal-book-tabs');
    tabs.replaceChildren();
    bookList.forEach((b) => {
      const unlocked = meta.revealFinished || b.bookIndex <= meta.activeBookIdx || this.isHost;
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'tp-book-tab' + (b.bookIndex === slice.bookIndex ? ' active' : '');
      tab.disabled = !unlocked;

      const dot = document.createElement('span');
      dot.className = 'tp-avatar-dot';
      dot.style.backgroundColor = b.ownerColor;

      const name = document.createElement('span');
      name.textContent = b.ownerName;

      tab.append(dot, name);
      tab.addEventListener('click', () => this._selectAlbumTab(b.bookIndex));
      tabs.appendChild(tab);
    });

    // Render Timeline Entries (incrementally append new entry for smooth animation + audio!)
    const timeline = $('reveal-timeline');
    const switchedBook = this.lastRenderedBookIdx !== slice.bookIndex;
    if (switchedBook || slice.entries.length < this.lastRenderedCount) {
      timeline.replaceChildren();
      this.lastRenderedBookIdx = slice.bookIndex;
      this.lastRenderedCount = 0;
    }

    for (let i = this.lastRenderedCount; i < slice.entries.length; i++) {
      const entry = slice.entries[i];
      const isNewest = !switchedBook && i === slice.entries.length - 1;
      const el = this._buildRevealEntryDom(slice.bookIndex, i, entry, isNewest);
      timeline.appendChild(el);
      if (isNewest || (switchedBook && i === slice.entries.length - 1 && !meta.revealFinished)) {
        sound.revealStep(entry.type === 'draw');
        setTimeout(() => {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 40);
      }
    }
    this.lastRenderedCount = slice.entries.length;

    // Finale Hall of Fame panel
    const finalePanel = $('reveal-finale-panel');
    finalePanel.classList.toggle('hidden', !meta.revealFinished);
    $('btn-finale-rematch').classList.toggle('hidden', !this.isHost);
    if (meta.revealFinished) {
      this._renderHallOfFame(meta.hallOfFame || []);
    }
  }

  _buildRevealEntryDom(bookIdx, entryIdx, entry, animateTimelapse = false) {
    const wrap = document.createElement('article');
    wrap.className = `tp-entry is-${entry.type}`;
    wrap.dataset.bookIdx = String(bookIdx);
    wrap.dataset.entryIdx = String(entryIdx);

    const metaRow = document.createElement('div');
    metaRow.className = 'tp-entry-meta';

    const dot = document.createElement('span');
    dot.className = 'tp-avatar-dot';
    dot.style.backgroundColor = entry.authorColor || '#cde291';

    const authorLabel = document.createElement('span');
    const verb = entry.type === 'prompt'
      ? 'schrieb das Start-Thema'
      : (entry.type === 'draw' ? 'zeichnete' : 'riet');
    authorLabel.textContent = `${entry.authorName} ${verb}`;
    metaRow.append(dot, authorLabel);

    if (entry.type !== 'draw') {
      const bubble = document.createElement('div');
      bubble.className = 'tp-text-bubble';
      bubble.textContent = `„${entry.text}“`;
      wrap.append(metaRow, bubble, this._buildReactionsBar(bookIdx, entryIdx, entry.reactions || {}));
    } else {
      const card = document.createElement('div');
      card.className = 'tp-draw-card';

      const head = document.createElement('div');
      head.className = 'tp-draw-card-head';
      head.appendChild(metaRow);

      const canvasWrap = document.createElement('div');
      canvasWrap.className = 'tp-reveal-canvas-wrap';
      const cv = document.createElement('canvas');
      canvasWrap.appendChild(cv);

      if (Array.isArray(entry.ops) && entry.ops.length > 1) {
        const replayBtn = document.createElement('button');
        replayBtn.type = 'button';
        replayBtn.className = 'mini-btn tp-mini-btn';
        replayBtn.title = 'Zeichen-Zeitraffer abspielen';
        replayBtn.innerHTML = '<i class="fa-solid fa-play" aria-hidden="true"></i> Zeitraffer';
        replayBtn.addEventListener('click', () => playDrawingTimelapse(cv, entry));
        head.appendChild(replayBtn);
      }

      if (animateTimelapse && Array.isArray(entry.ops) && entry.ops.length > 1) {
        playDrawingTimelapse(cv, entry);
      } else {
        renderDrawingEntry(cv, entry);
      }

      card.append(head, canvasWrap, this._buildReactionsBar(bookIdx, entryIdx, entry.reactions || {}));
      wrap.appendChild(card);
    }

    return wrap;
  }

  _buildReactionsBar(bookIdx, entryIdx, counts) {
    const row = document.createElement('div');
    row.className = 'tp-reactions-row';
    row.dataset.reactKey = `${bookIdx}:${entryIdx}`;

    REACTION_TYPES.forEach((rt) => {
      const num = counts[rt.key] || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tp-react-btn' + (num > 0 ? ' has-votes' : '');
      btn.dataset.rtype = rt.key;
      btn.title = rt.label;

      const icon = document.createElement('i');
      icon.className = rt.icon;
      icon.setAttribute('aria-hidden', 'true');

      const countSpan = document.createElement('span');
      countSpan.className = 'tp-react-count';
      countSpan.textContent = num > 0 ? String(num) : '';

      btn.append(icon, countSpan);
      btn.addEventListener('click', () => this._sendReaction(bookIdx, entryIdx, rt.key));
      row.appendChild(btn);
    });

    return row;
  }

  _sendReaction(bookIdx, entryIdx, key) {
    if (this.isHost && this.hostEngine) {
      const r = this.hostEngine.toggleReaction(this.myId, bookIdx, entryIdx, key);
      if (r) {
        const ev = { type: 'reaction_update', ...r };
        this.net.broadcast(ev);
        this._applyReactionUpdate(ev);
      }
    } else if (this.net) {
      this.net.sendToHost({ type: 'react', bookIdx, entryIdx, key });
    }
  }

  _applyReactionUpdate(ev) {
    const cached = this.revealCache.get(ev.bookIdx);
    if (cached && cached.entries[ev.entryIdx]) {
      cached.entries[ev.entryIdx].reactions = ev.counts;
    }
    if (ev.added) sound.react();

    const row = document.querySelector(`.tp-reactions-row[data-react-key="${ev.bookIdx}:${ev.entryIdx}"]`);
    if (row) {
      REACTION_TYPES.forEach((rt) => {
        const btn = row.querySelector(`[data-rtype="${rt.key}"]`);
        if (!btn) return;
        const c = (ev.counts && ev.counts[rt.key]) || 0;
        btn.classList.toggle('has-votes', c > 0);
        const span = btn.querySelector('.tp-react-count');
        if (span) span.textContent = c > 0 ? String(c) : '';
      });
    }
  }

  _selectAlbumTab(bookIdx) {
    if (!this.latestRevealMeta) return;
    if (this.isHost && !this.latestRevealMeta.revealFinished) {
      this._hostSelectRevealBook(bookIdx);
      return;
    }
    this.viewingBookIdx = bookIdx;
    if (this.revealCache.has(bookIdx)) {
      this._renderRevealView();
    } else if (this.isHost && this.hostEngine) {
      const slice = this.hostEngine.getRevealSlice(bookIdx);
      if (slice) {
        this.revealCache.set(bookIdx, slice);
        this._renderRevealView();
      }
    } else if (this.net) {
      this.net.sendToHost({ type: 'req_book', bookIdx });
    }
  }

  _toggleAutoPlay() {
    if (this.autoPlayTimer) {
      this._stopAutoPlay();
      return;
    }
    const btn = $('btn-reveal-autoplay');
    btn.classList.remove('ghost');
    btn.innerHTML = '<i class="fa-solid fa-pause" aria-hidden="true"></i><span>Pause</span>';
    this.autoPlayTimer = setInterval(() => {
      if (!this.isHost || !this.hostEngine || this.hostEngine.revealFinished) {
        this._stopAutoPlay();
        return;
      }
      this._hostAdvanceReveal();
    }, 3400);
  }

  _stopAutoPlay() {
    if (this.autoPlayTimer) {
      clearInterval(this.autoPlayTimer);
      this.autoPlayTimer = null;
    }
    const btn = $('btn-reveal-autoplay');
    if (btn) {
      btn.classList.add('ghost');
      btn.innerHTML = '<i class="fa-solid fa-play" aria-hidden="true"></i><span>Auto-Show</span>';
    }
  }

  _renderHallOfFame(list) {
    const box = $('hall-of-fame');
    box.replaceChildren();
    if (!list || list.length === 0) return;

    list.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'tp-hof-item';

      const left = document.createElement('div');
      left.className = 'tp-hof-left';

      const dot = document.createElement('span');
      dot.className = 'tp-avatar-dot';
      dot.style.backgroundColor = item.color;

      const name = document.createElement('span');
      name.className = 'tp-player-name';
      name.textContent = `${idx + 1}. ${item.name}`;
      left.append(dot, name);

      const score = document.createElement('span');
      score.className = 'tp-hof-score';
      score.innerHTML = `<i class="fa-solid fa-star" aria-hidden="true"></i> ${item.total}`;

      card.append(left, score);
      box.appendChild(card);
    });
  }

  async _downloadCurrentAlbum() {
    const meta = this.latestRevealMeta;
    if (!meta) return;
    const slice = this.revealCache.get(this.viewingBookIdx) || meta;
    const bookMeta = (meta.bookMeta || [])[slice.bookIndex] || { ownerName: 'Spieler' };
    await downloadAlbumAsPng(bookMeta, slice.entries || [], this.roomCode);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__thumbPhoneApp = new ThumbPhoneApp();
});
