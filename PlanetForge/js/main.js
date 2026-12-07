import { PlanetForgeNet } from "./net.js";
import { GameRenderer } from "./renderer.js";
import { HudController, formatSaveSummaryText } from "./hud.js";
import { InputController } from "./input.js";
import { SaveSlotStore } from "./save.js";

const CALLSIGN_STORAGE_KEY = "pf_callsign";
const AUTO_SAVE_INTERVAL_MS = 10000;

class PlanetForgeApp {
  constructor() {
    this.canvas = document.getElementById("game-canvas");
    this.renderer = new GameRenderer(this.canvas);
    this.saveStore = new SaveSlotStore();

    this.uiState = {
      localPlayerId: null,
      inGame: false,
      buildTool: null,
      buildDir: 1,
      selectedMachinePos: null,
      scannerOreId: undefined
    };
    this._lastServerScannerOreId = undefined;
    this._pendingScannerSync = false;

    this.latestLobbyState = null;
    this.latestGameState = null;
    this.catalog = null;
    this.rafId = null;
    this.autoSaveTimerId = null;
    this.lastAutoSavedRevision = -1;
    this.leftRoomGuard = false;
    this.activeResumeSnapshot = null;

    this.hud = new HudController({
      onSelectBuildTool: (machineId) => this._setBuildTool(machineId),
      onRotateDir: () => this._rotateDir(),
      onSetRecipe: (x, y, recipeId) => this.net.sendAction("set_recipe", { x, y, recipeId }),
      onDepositMachine: (x, y, itemId, amount) => this.net.sendAction("deposit_machine", { x, y, itemId, amount }),
      onCollectMachine: (x, y, itemId = null, amount = null) => {
        const payload = { x, y };
        if (itemId) {
          payload.itemId = itemId;
        }
        if (typeof amount === "number" && amount > 0) {
          payload.amount = amount;
        }
        this.net.sendAction("collect_machine", payload);
      },
      onRemoveMachine: (x, y) => {
        this.net.sendAction("remove_machine", { x, y });
        this._setSelectedMachine(null);
      },
      onDeliverGoal: (itemId, amount) => this.net.sendAction("deliver_goal", { itemId, amount }),
      onCraftManual: (recipeId, amount) => this.net.sendAction("craft_manual", { recipeId, amount }),
      onSetScanner: (oreId) => this._setScannerOre(oreId),
      onDetonateTnt: () => this.net.sendAction("detonate_tnt", {}),
      onTravelPlanet: (planetId) => this.net.sendAction("travel_planet", { planetId }),
      onOpenPlanetModal: () => this.hud.setPlanetsModalOpen(true, this.latestGameState),
      onFavoritesChanged: () => {
        if (this.latestGameState && this.catalog) {
          this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
        }
      },
      onContinueSave: (slot) => this._continueSavedSlot(slot),
      onExportSaveSlot: (slot) => this._exportSavedSlot(slot),
      onDeleteSaveSlot: (slot) => this._deleteSavedSlot(slot)
    });

    this.input = new InputController(this.canvas, this.renderer, {
      onMove: (dx, dy) => this.net.sendAction("move", { dx, dy }),
      onMine: (x, y) => this.net.sendAction("mine", { x, y }),
      onPlaceMachine: (machineId, x, y, dirOverride = null) => {
        this.net.sendAction("place_machine", {
          machineId,
          x,
          y,
          dir: dirOverride !== null && dirOverride !== undefined ? dirOverride : this.uiState.buildDir
        });
      },
      onPlaceTnt: (x, y) => this.net.sendAction("place_tnt", { x, y }),
      onSetBuildDir: (dir) => {
        this.uiState.buildDir = ((dir % 4) + 4) % 4;
        this.renderer.setBuildPreview(this.uiState.buildTool, this.uiState.buildDir);
        if (this.latestGameState && this.catalog) {
          this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
        }
      },
      getFavoriteMachines: () => this.hud.getFavoriteMachines(),
      onSelectMachine: (pos) => this._setSelectedMachine(pos),
      onRotateDir: () => this._rotateDir(),
      onSelectBuildTool: (machineId) => this._setBuildTool(machineId),
      onToggleGuide: () => this.hud.toggleGuideTab(),
      onClearSelection: () => {
        if (this.hud.isPlanetsModalOpen()) {
          this.hud.setPlanetsModalOpen(false);
        } else if (this.hud.isLobbyGuideOpen()) {
          this.hud.setLobbyGuideOpen(false);
        } else if (this.hud.activeTab === "guide") {
          this.hud.setActiveTab("factory");
        } else if (this.uiState.buildTool) {
          this._setBuildTool(null);
        } else {
          this._setSelectedMachine(null);
        }
      }
    });

    this.net = new PlanetForgeNet({
      onWelcome: (msg) => {
        if (this.leftRoomGuard) {
          return;
        }
        this.uiState.localPlayerId = msg.playerId;
        this.hud.setLobbyError("");
      },
      onLobbyState: (lobby) => {
        if (this.leftRoomGuard) {
          return;
        }
        this.latestLobbyState = lobby;
        if (!this.uiState.inGame) {
          this.hud.renderLobbyState(lobby, this.uiState.localPlayerId);
          if (this.activeResumeSnapshot) {
            this.hud.setResumeBanner(formatSaveSummaryText(this.activeResumeSnapshot));
          }
        }
      },
      onGameState: (state) => {
        if (this.leftRoomGuard) {
          return;
        }
        const prevPlanetId = this.latestGameState ? (this.latestGameState.planetId || "home") : null;
        const wasHubPlaced = Boolean(this.latestGameState && this.latestGameState.hubPlaced);
        const wasInGame = this.uiState.inGame;
        this.latestGameState = state;
        const nextPlanetId = state.planetId || "home";

        if (!this.uiState.inGame && state.phase === "playing") {
          this.uiState.inGame = true;
          this.lastAutoSavedRevision = -1;
          this.renderer.resetCamera();
          this.hud.showGameScreen();
          this.input.setGameActive(true);
        } else if (wasInGame && prevPlanetId && prevPlanetId !== nextPlanetId) {
          this.hud.triggerPlanetFade();
          this.renderer.resetCamera();
          this._setSelectedMachine(null);
          this._setBuildTool(null);
          this.hud.showToast("Arrived at " + (state.planetName || nextPlanetId) + "!", false);
        }

        if (state.hubPlaced && this.uiState.buildTool === "hub") {
          this.uiState.buildTool = null;
          this.renderer.setBuildPreview(null, this.uiState.buildDir);
        }
        if (wasInGame && !wasHubPlaced && state.hubPlaced) {
          this.hud.showToast("Expedition Hub deployed! Workbench & Goal delivery unlocked.", false);
        }

        const players = Array.isArray(state.players) ? state.players : [];
        const localPlayer = players.find((p) => p.playerId === this.uiState.localPlayerId) || null;
        const serverOreId = localPlayer && typeof localPlayer.scannerOreId === "string" && localPlayer.scannerOreId.length > 0
          ? localPlayer.scannerOreId
          : null;
        if (serverOreId !== this._lastServerScannerOreId) {
          this._lastServerScannerOreId = serverOreId;
          if (this.uiState.scannerOreId === undefined || serverOreId === this.uiState.scannerOreId || !this._pendingScannerSync) {
            this.uiState.scannerOreId = serverOreId;
          }
          if (serverOreId === this.uiState.scannerOreId) {
            this._pendingScannerSync = false;
          }
        } else if (this.uiState.scannerOreId === undefined) {
          this.uiState.scannerOreId = serverOreId;
        }

        this.input.updateContext(state, this.catalog, this.uiState.buildTool);
        this.hud.renderGameHud(state, this.catalog, this.uiState);
      },
      onActionResult: (res) => {
        if (this.leftRoomGuard) {
          return;
        }
        if (!res.ok) {
          const text = res.message || res.errorCode || "Action rejected.";
          this.hud.showToast(text, true);
        } else if (res.kind === "craft_manual") {
          this.hud.showToast("Crafted!", false);
        } else if (res.kind === "deliver_goal") {
          this.hud.showToast("Delivered parts to Hub.", false);
        }
      },
      onError: (err) => {
        if (this.leftRoomGuard) {
          return;
        }
        const text = err.message || err.code || "Relay error.";
        if (this.uiState.inGame) {
          this.hud.showToast(text, true);
        } else {
          this.hud.setLobbyError(text);
        }
      },
      onConnectionChange: (connected, transport) => {
        if (this.leftRoomGuard) {
          return;
        }
        if (connected) {
          const isFallback = transport && String(transport).toLowerCase().indexOf("ntfy") !== -1;
          const label = isFallback ? "HTTPS Fallback" : "Connected (WSS)";
          this.hud.setNetStatus(label, isFallback ? "fallback" : "ok");
        } else {
          this.hud.setNetStatus("Cross-Network Relay Ready", "ok");
          if (this.uiState.inGame) {
            this.hud.showToast("Relay connection interrupted; reconnecting...", true);
          }
        }
      },
      onTransportStatus: (status) => {
        if (this.leftRoomGuard) {
          return;
        }
        const labelText = status && (status.summary || status.transport || status.state || "");
        const lower = String(labelText).toLowerCase();
        if (lower.indexOf("ntfy") !== -1) {
          this.hud.setNetStatus("HTTPS Fallback", "fallback");
        } else if (lower.indexOf("mqtt") !== -1 || lower.indexOf("wss") !== -1 || lower.indexOf("ready") !== -1) {
          this.hud.setNetStatus("Connected (WSS)", "ok");
        } else {
          this.hud.setNetStatus("Cross-Network Relay Ready", "ok");
        }
      },
      onHostMigrated: (info) => {
        if (this.leftRoomGuard) {
          return;
        }
        if (this.uiState.inGame) {
          if (info && info.isLocalHost) {
            this.hud.showToast("You are now the Expedition Host!", false);
          } else {
            const seatLabel = info && typeof info.hostSeat === "number" ? String(info.hostSeat + 1) : "?";
            this.hud.showToast("Host migrated to Seat " + seatLabel + ".", false);
          }
        }
      }
    });
  }

  async init() {
    this._restoreCallsign();
    this._bindDomEvents();
    this._refreshSavedGamesList();
    this._applyQueryRoomCode();
    this.input.attach();
    this._startRenderLoop();
    this._startAutoSaveLoop();

    try {
      this.catalog = await this.net.fetchCatalog();
      this.hud.setCatalog(this.catalog);
    } catch (err) {
      this.hud.setLobbyError(err && err.message ? err.message : "Unable to load game catalog.");
    }
  }

  _restoreCallsign() {
    try {
      const saved = window.localStorage.getItem(CALLSIGN_STORAGE_KEY);
      if (saved && this.hud.dom.inputPlayerName) {
        this.hud.dom.inputPlayerName.value = saved;
      }
    } catch {
      // Ignore storage errors
    }
  }

  _saveCallsign(name) {
    if (!name) {
      return;
    }
    try {
      window.localStorage.setItem(CALLSIGN_STORAGE_KEY, name);
    } catch {
      // Ignore storage errors
    }
  }

  _applyQueryRoomCode() {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawCode = params.get("code");
      if (rawCode && rawCode.trim()) {
        const cleaned = rawCode.trim().toUpperCase().slice(0, 5);
        if (this.hud.dom.inputRoomCode) {
          this.hud.dom.inputRoomCode.value = cleaned;
        }
        this.hud.highlightJoinCard();
      }
    } catch {
      // Ignore URL parsing errors
    }
  }

  _refreshSavedGamesList() {
    try {
      const slots = this.saveStore.listSlots();
      this.hud.renderSavedGames(slots);
    } catch {
      this.hud.renderSavedGames([]);
    }
  }

  _startAutoSaveLoop() {
    if (this.autoSaveTimerId !== null) {
      window.clearInterval(this.autoSaveTimerId);
    }
    this.autoSaveTimerId = window.setInterval(() => {
      this._maybeAutoSave(false);
    }, AUTO_SAVE_INTERVAL_MS);

    window.addEventListener("pagehide", () => {
      this._maybeAutoSave(true);
    });
  }

  _getCurrentRoomCode() {
    if (this.latestGameState && this.latestGameState.roomCode) {
      return this.latestGameState.roomCode;
    }
    if (this.latestLobbyState && this.latestLobbyState.roomCode) {
      return this.latestLobbyState.roomCode;
    }
    return "";
  }

  _captureCurrentSnapshot() {
    if (!this.latestGameState || typeof this.net.createCurrentSaveSnapshot !== "function") {
      return null;
    }
    return this.net.createCurrentSaveSnapshot();
  }

  _maybeAutoSave(force = false) {
    if (!this.uiState.inGame || !this.latestGameState) {
      return;
    }
    const rev = typeof this.latestGameState.rev === "number"
      ? this.latestGameState.rev
      : (typeof this.latestGameState.revision === "number"
        ? this.latestGameState.revision
        : (this.latestGameState.tick || 0));
    if (!force && rev === this.lastAutoSavedRevision) {
      return;
    }
    const snapshot = this._captureCurrentSnapshot();
    if (!snapshot) {
      return;
    }
    try {
      this.saveStore.saveAuto(snapshot);
      this.lastAutoSavedRevision = rev;
    } catch {
      // Ignore quota errors during background autosave
    }
  }

  _handleManualSave() {
    const snapshot = this._captureCurrentSnapshot();
    if (!snapshot) {
      this.hud.showToast("No active expedition state to save.", true);
      return;
    }
    try {
      this.saveStore.saveNewManual(snapshot);
      this.saveStore.saveAuto(snapshot);
      const rev = typeof this.latestGameState.rev === "number"
        ? this.latestGameState.rev
        : (typeof this.latestGameState.revision === "number"
          ? this.latestGameState.revision
          : (this.latestGameState.tick || 0));
      this.lastAutoSavedRevision = rev;
      this.hud.showToast("Expedition saved! Resume anytime from the lobby.", false);
    } catch (err) {
      this.hud.showToast(err && err.message ? err.message : "Failed to save expedition.", true);
    }
  }

  _handleExportActiveSave() {
    const snapshot = this._captureCurrentSnapshot();
    if (!snapshot) {
      this.hud.showToast("No active expedition state to export.", true);
      return;
    }
    const code = (this._getCurrentRoomCode() || "save").toLowerCase();
    const json = typeof this.saveStore.exportToJsonString === "function"
      ? this.saveStore.exportToJsonString(snapshot)
      : JSON.stringify(snapshot, null, 2);
    this._downloadJsonFile("planetforge-" + code + "-save.json", json);
    this.hud.showToast("Exported expedition save (.json).", false);
  }

  async _continueSavedSlot(slot) {
    this.hud.setLobbyError("");
    const playerName = this.hud.dom.inputPlayerName.value.trim();
    this._saveCallsign(playerName);

    const slotId = slot && (slot.slotId || slot.id);
    let loaded = null;
    try {
      loaded = this.saveStore.loadSlot(slotId, this.catalog);
    } catch (err) {
      this.hud.setLobbyError(err && err.message ? err.message : "Failed to load saved slot.");
      return;
    }

    const snapshot = loaded || (slot && slot.snapshot ? slot.snapshot : slot);
    if (!snapshot) {
      this.hud.setLobbyError("Saved expedition data is missing or unreadable.");
      return;
    }

    this.leftRoomGuard = false;
    this.activeResumeSnapshot = snapshot;
    try {
      await this.net.createLobby(playerName, { snapshot, mapSize: this.hud.getSelectedMapSizeId() });
      this.hud.setResumeBanner(formatSaveSummaryText(snapshot));
    } catch (err) {
      this.activeResumeSnapshot = null;
      this.hud.setLobbyError(err && err.message ? err.message : "Failed to host resumed expedition.");
    }
  }

  _exportSavedSlot(slot) {
    try {
      const slotId = slot && (slot.slotId || slot.id);
      const loaded = this.saveStore.loadSlot(slotId, this.catalog);
      const target = loaded || slot;
      const json = typeof this.saveStore.exportToJsonString === "function"
        ? this.saveStore.exportToJsonString(target.snapshot || target)
        : JSON.stringify(target, null, 2);
      const code = ((target.roomCode || (target.snapshot && target.snapshot.roomCode) || "save")).toLowerCase();
      this._downloadJsonFile("planetforge-" + code + "-save.json", json);
    } catch (err) {
      this.hud.setLobbyError(err && err.message ? err.message : "Failed to export save.");
    }
  }

  _deleteSavedSlot(slot) {
    try {
      const slotId = slot && (slot.slotId || slot.id);
      this.saveStore.deleteSlot(slotId);
      this._refreshSavedGamesList();
    } catch (err) {
      this.hud.setLobbyError(err && err.message ? err.message : "Failed to delete save.");
    }
  }

  async _handleImportSaveFile(file) {
    this.hud.setLobbyError("");
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const res = this.saveStore.importFromJsonString(text, this.catalog);
      if (res && res.ok === false) {
        this.hud.setLobbyError(res.error || "Invalid save file (.json).");
        return;
      }
      this._refreshSavedGamesList();
    } catch (err) {
      this.hud.setLobbyError(err && err.message ? err.message : "Invalid save file (.json).");
    }
  }

  _downloadJsonFile(filename, text) {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async _copyToClipboard(text) {
    if (!text) {
      return false;
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  _bindDomEvents() {
    const dom = this.hud.dom;

    dom.inputPlayerName.addEventListener("change", () => {
      this._saveCallsign(dom.inputPlayerName.value.trim());
    });

    dom.btnCreateLobby.addEventListener("click", async () => {
      this.hud.setLobbyError("");
      const playerName = dom.inputPlayerName.value.trim();
      this._saveCallsign(playerName);
      this.leftRoomGuard = false;
      this.activeResumeSnapshot = null;
      this.hud.setResumeBanner("");
      try {
        await this.net.createLobby(playerName, { mapSize: this.hud.getSelectedMapSizeId() });
      } catch (err) {
        this.hud.setLobbyError(err && err.message ? err.message : "Failed to connect to relay.");
      }
    });

    dom.btnJoinLobby.addEventListener("click", async () => {
      this.hud.setLobbyError("");
      const playerName = dom.inputPlayerName.value.trim();
      this._saveCallsign(playerName);
      const roomCode = dom.inputRoomCode.value.trim().toUpperCase();
      if (!roomCode) {
        this.hud.setLobbyError("Please enter a 5-character room code.");
        return;
      }
      this.leftRoomGuard = false;
      this.activeResumeSnapshot = null;
      this.hud.setResumeBanner("");
      try {
        await this.net.joinLobby(roomCode, playerName);
      } catch (err) {
        this.hud.setLobbyError(err && err.message ? err.message : "Failed to connect to relay.");
      }
    });

    dom.inputRoomCode.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        dom.btnJoinLobby.click();
      }
    });

    if (dom.btnCopyCode) {
      dom.btnCopyCode.addEventListener("click", async () => {
        const code = this._getCurrentRoomCode();
        const ok = await this._copyToClipboard(code);
        if (ok) {
          const prev = dom.btnCopyCode.textContent;
          dom.btnCopyCode.textContent = "Copied!";
          window.setTimeout(() => {
            dom.btnCopyCode.textContent = prev;
          }, 1500);
        }
      });
    }

    if (dom.btnCopyLink) {
      dom.btnCopyLink.addEventListener("click", async () => {
        const code = this._getCurrentRoomCode();
        if (!code) {
          return;
        }
        const inviteUrl = window.location.origin + window.location.pathname + "?code=" + encodeURIComponent(code);
        const ok = await this._copyToClipboard(inviteUrl);
        if (ok) {
          const prev = dom.btnCopyLink.textContent;
          dom.btnCopyLink.textContent = "Link Copied!";
          window.setTimeout(() => {
            dom.btnCopyLink.textContent = prev;
          }, 1500);
        }
      });
    }

    if (dom.hudRoomCode && dom.hudRoomCode.parentElement) {
      dom.hudRoomCode.parentElement.addEventListener("click", async () => {
        const code = this._getCurrentRoomCode();
        if (!code) {
          return;
        }
        const ok = await this._copyToClipboard(code);
        if (ok) {
          this.hud.showToast("Room code copied: " + code, false);
        }
      });
    }

    if (dom.btnImportSave && dom.inputImportSave) {
      dom.btnImportSave.addEventListener("click", () => {
        dom.inputImportSave.click();
      });
      dom.inputImportSave.addEventListener("change", async () => {
        const file = dom.inputImportSave.files && dom.inputImportSave.files[0];
        await this._handleImportSaveFile(file);
        dom.inputImportSave.value = "";
      });
    }

    dom.btnStartGame.addEventListener("click", () => {
      this.hud.setLobbyError("");
      this.net.startGame();
    });

    if (dom.selectMapSize && dom.lobbyMapSize) {
      dom.selectMapSize.addEventListener("change", () => {
        dom.lobbyMapSize.textContent = "Map: " + this.hud.getSelectedMapLabel();
      });
    }

    if (dom.btnLobbyGuide) {
      dom.btnLobbyGuide.addEventListener("click", () => this.hud.setLobbyGuideOpen(true));
    }
    if (dom.btnCloseGuideModal) {
      dom.btnCloseGuideModal.addEventListener("click", () => this.hud.setLobbyGuideOpen(false));
    }
    if (dom.modalGuide) {
      dom.modalGuide.addEventListener("click", (e) => {
        if (e.target === dom.modalGuide) {
          this.hud.setLobbyGuideOpen(false);
        }
      });
    }
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.hud.isLobbyGuideOpen()) {
        this.hud.setLobbyGuideOpen(false);
      }
    });

    if (dom.tabBtnFactory) {
      dom.tabBtnFactory.addEventListener("click", () => this.hud.setActiveTab("factory"));
    }
    if (dom.tabBtnBuild) {
      dom.tabBtnBuild.addEventListener("click", () => {
        this.hud.setActiveTab("build");
        this.hud.lastBuildCatalogSig = null;
        if (this.latestGameState && this.catalog) {
          this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
        }
      });
    }
    if (dom.btnClosePlanetsModal) {
      dom.btnClosePlanetsModal.addEventListener("click", () => this.hud.setPlanetsModalOpen(false));
    }
    if (dom.modalPlanets) {
      dom.modalPlanets.addEventListener("click", (e) => {
        if (e.target === dom.modalPlanets) {
          this.hud.setPlanetsModalOpen(false);
        }
      });
    }
    if (dom.tabBtnWorkbench) {
      dom.tabBtnWorkbench.addEventListener("click", () => {
        this.hud.setActiveTab("workbench");
        this.hud.lastWorkbenchKey = null;
        if (this.latestGameState && this.catalog) {
          this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
        }
      });
    }
    if (dom.tabBtnGuide) {
      dom.tabBtnGuide.addEventListener("click", () => this.hud.setActiveTab("guide"));
    }

    if (dom.btnSaveGame) {
      dom.btnSaveGame.addEventListener("click", () => {
        this._handleManualSave();
      });
    }

    if (dom.btnExportSave) {
      dom.btnExportSave.addEventListener("click", () => {
        this._handleExportActiveSave();
      });
    }

    dom.btnLeaveGame.addEventListener("click", () => {
      this._maybeAutoSave(true);
      this.leftRoomGuard = true;
      this.net.leaveLobby();
      this.uiState.inGame = false;
      this.uiState.buildTool = null;
      this.uiState.selectedMachinePos = null;
      this.uiState.scannerOreId = undefined;
      this._lastServerScannerOreId = undefined;
      this._pendingScannerSync = false;
      this.latestGameState = null;
      this.latestLobbyState = null;
      this.activeResumeSnapshot = null;
      this.lastAutoSavedRevision = -1;
      this.input.setGameActive(false);
      this.hud.setActiveTab("factory");
      this.input.updateContext(null, this.catalog, null);
      this.renderer.setBuildPreview(null, this.uiState.buildDir);
      this.renderer.setSelectedMachine(null);
      this.renderer.resetCamera();
      this.hud.resetLobbyRoomPanel();
      this._refreshSavedGamesList();
      this.hud.showLobbyScreen();
    });
  }

  _setBuildTool(machineId) {
    this.uiState.buildTool = machineId || null;
    if (this.uiState.buildTool) {
      this._setSelectedMachine(null);
    }
    this.renderer.setBuildPreview(this.uiState.buildTool, this.uiState.buildDir);
    this.input.updateContext(this.latestGameState, this.catalog, this.uiState.buildTool);
    if (this.latestGameState && this.catalog) {
      this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
    }
  }

  _rotateDir() {
    this.uiState.buildDir = (this.uiState.buildDir + 1) % 4;
    this.renderer.setBuildPreview(this.uiState.buildTool, this.uiState.buildDir);
    if (this.latestGameState && this.catalog) {
      this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
    }
  }

  _setScannerOre(oreId) {
    const normalized = typeof oreId === "string" && oreId.trim().length > 0 ? oreId.trim() : null;
    this.uiState.scannerOreId = normalized;
    this._pendingScannerSync = true;
    this.net.sendAction("set_scanner", { oreId: normalized });
    if (this.latestGameState && this.catalog) {
      this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
    }
  }

  _setSelectedMachine(pos) {
    this.uiState.selectedMachinePos = pos;
    this.renderer.setSelectedMachine(pos);
    if (this.latestGameState && this.catalog) {
      this.hud.renderGameHud(this.latestGameState, this.catalog, this.uiState);
    }
  }

  _startRenderLoop() {
    const frame = () => {
      if (this.uiState.inGame) {
        this.renderer.render(
          this.latestGameState,
          this.catalog,
          this.uiState.localPlayerId,
          this.uiState.scannerOreId
        );
      }
      this.rafId = window.requestAnimationFrame(frame);
    };
    this.rafId = window.requestAnimationFrame(frame);
  }
}

const app = new PlanetForgeApp();
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    app.init();
  });
} else {
  app.init();
}

export { PlanetForgeApp };
