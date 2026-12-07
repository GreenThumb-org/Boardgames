import { SEAT_COLORS, DIR_NAMES, isMachineUnlockedForState, getVisibleBuildMachines } from "./renderer.js";
import { MILESTONES, FINAL_GOAL, DEFAULT_FAVORITE_MACHINES, getEndlessWaveGoal } from "./catalog.js";
import {
  WORKBENCH_RANGE,
  HUB_INTERACT_RANGE,
  MAX_MACHINE_BUFFER_PER_OUTPUT,
  isPlayerNearHub,
  isPlayerNearWorkbench,
  isPlayerNearRocketPad,
  scanNearestResource
} from "./engine.js";

const FAVORITES_STORAGE_KEY = "pf_favorite_machines_v1";

const MAP_SIZE_LABELS = {
  small: "Small \u2014 200\u00d7200",
  medium: "Medium \u2014 500\u00d7500",
  large: "Large \u2014 2000\u00d72000"
};

const TAB_IDS = ["factory", "build", "workbench", "guide"];

function clearChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  return node;
}

function formatCostMap(costMap, catalog) {
  if (!costMap) {
    return "Free";
  }
  const entries = Object.entries(costMap);
  if (entries.length === 0) {
    return "Free";
  }
  return entries
    .map(([itemId, qty]) => {
      const def = catalog && catalog.itemsById ? catalog.itemsById[itemId] : null;
      const name = def ? def.name : itemId;
      return qty + " " + name;
    })
    .join(", ");
}

function canAfford(costMap, inventory) {
  if (!costMap) {
    return true;
  }
  for (const [itemId, qty] of Object.entries(costMap)) {
    const have = (inventory && inventory[itemId]) || 0;
    if (have < qty) {
      return false;
    }
  }
  return true;
}

function getLocalPlayer(state, localPlayerId) {
  if (!state || !Array.isArray(state.players) || !localPlayerId) {
    return null;
  }
  return state.players.find((p) => p.playerId === localPlayerId) || null;
}

function getLocalInventory(state, localPlayerId) {
  const player = getLocalPlayer(state, localPlayerId);
  return player && player.inventory && typeof player.inventory === "object" ? player.inventory : {};
}

function getMachineBufferCapacity(machine, mDef) {
  if (mDef && typeof mDef.storageCapacity === "number" && mDef.storageCapacity > 0) {
    return mDef.storageCapacity;
  }
  if (machine.machineId === "hub" || (mDef && mDef.category === "Hub")) {
    return 200;
  }
  if (machine.machineId === "storage_mk1") return 40;
  if (machine.machineId === "storage_mk2") return 160;
  if (machine.machineId === "storage_mk3") return 500;
  if (mDef && mDef.category === "Transport") {
    return 1;
  }
  if (mDef && mDef.category === "Workbench") {
    return 0;
  }
  return MAX_MACHINE_BUFFER_PER_OUTPUT || 10;
}

function formatPurityLabel(purity, purityMul) {
  const mul = typeof purityMul === "number"
    ? purityMul
    : (purity === "pure" ? 2.0 : (purity === "impure" ? 0.5 : 1.0));
  if (mul >= 1.5) {
    return { text: "Pure (2x)", color: "#22c55e" };
  }
  if (mul <= 0.75) {
    return { text: "Impure (0.5x)", color: "#f97316" };
  }
  return { text: "Normal (1x)", color: "#38bdf8" };
}

function formatTimestamp(ts) {
  if (!ts) {
    return "Unknown time";
  }
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) {
      return String(ts);
    }
    return d.toLocaleString();
  } catch {
    return String(ts);
  }
}

function computeExploredPctFromSnapshot(snapshot) {
  if (!snapshot) {
    return 0;
  }
  if (typeof snapshot.exploredPct === "number") {
    return Math.round(snapshot.exploredPct);
  }
  const explored = snapshot.explored;
  if (Array.isArray(explored) && explored.length > 0) {
    let count = 0;
    for (let i = 0; i < explored.length; i += 1) {
      if (explored[i] === 1) {
        count += 1;
      }
    }
    return Math.round((count / explored.length) * 100);
  }
  const b64 = snapshot.exploredB64 || snapshot.exploredBase64;
  if (typeof b64 === "string" && snapshot.mapWidth && snapshot.mapHeight) {
    try {
      const bin = atob(b64);
      let count = 0;
      for (let i = 0; i < bin.length; i += 1) {
        if (bin.charCodeAt(i) === 1) {
          count += 1;
        }
      }
      return bin.length > 0 ? Math.round((count / bin.length) * 100) : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

function computeGoalPctFromSnapshot(snapshot) {
  if (!snapshot) {
    return 0;
  }
  if (typeof snapshot.goalPct === "number") {
    return Math.round(snapshot.goalPct);
  }
  const req = snapshot.goalRequired || {};
  const prog = snapshot.goalProgress || {};
  let totalReq = 0;
  let totalDone = 0;
  for (const [k, v] of Object.entries(req)) {
    const r = Number(v) || 0;
    totalReq += r;
    totalDone += Math.min(r, Number(prog[k]) || 0);
  }
  if (totalReq <= 0) {
    return 0;
  }
  return Math.round((totalDone / totalReq) * 100);
}

export function formatSaveSummaryText(snapshot) {
  if (!snapshot) {
    return "";
  }
  const tier = snapshot.currentTier || snapshot.drillTier || 1;
  const exploredPct = computeExploredPctFromSnapshot(snapshot);
  const mapLabel = snapshot.mapWidth && snapshot.mapHeight ? snapshot.mapWidth + "\u00d7" + snapshot.mapHeight : "";
  const wave = snapshot.endlessWave > 0 ? " \u00b7 Endless Wave " + snapshot.endlessWave : "";
  return "Resumed Save: Tier " + tier + " / 3 \u00b7 " + mapLabel + wave + " \u00b7 " + exploredPct + "% Explored";
}

export class HudController {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.toastTimer = null;
    this.lastInspectorKey = null;
    this.lastInspectorDynamicKey = null;
    this.lastInspectorRecipeKey = null;
    this.inspectorRefs = null;
    this.lastBuildBarKey = null;
    this.lastGoalKeysSig = null;
    this.goalBannerEl = null;
    this.goalRowRefs = new Map();
    this.activeTab = "factory";
    this.lastExploredRev = null;
    this.lastExploredPct = 0;
    this.lastWorkbenchKey = null;
    this.guideBuilt = false;
    this.lobbyGuideBuilt = false;
    this.lastStageSig = null;
    this.stageRefs = null;
    this.hubGoalWarningEl = null;
    this.lastHubPromptSig = null;
    this.lastScannerSelectCatalog = null;
    this.lastScannerReadoutSig = null;
    this.lastBuildCatalogSig = null;
    this.lastPlanetsModalSig = null;
    this.favoriteMachines = this._loadFavoriteMachines();

    this.dom = {
      selectMapSize: document.getElementById("select-map-size"),
      btnLobbyGuide: document.getElementById("btn-lobby-guide"),
      modalGuide: document.getElementById("modal-guide"),
      modalGuideBody: document.getElementById("modal-guide-body"),
      btnCloseGuideModal: document.getElementById("btn-close-guide-modal"),
      modalPlanets: document.getElementById("modal-planets"),
      modalPlanetsBody: document.getElementById("modal-planets-body"),
      btnClosePlanetsModal: document.getElementById("btn-close-planets-modal"),
      planetFadeOverlay: document.getElementById("planet-fade-overlay"),
      lobbyMapSize: document.getElementById("lobby-map-size"),
      tabBtnFactory: document.getElementById("tab-btn-factory"),
      tabBtnBuild: document.getElementById("tab-btn-build"),
      tabBtnWorkbench: document.getElementById("tab-btn-workbench"),
      tabBtnGuide: document.getElementById("tab-btn-guide"),
      tabPanelFactory: document.getElementById("tab-panel-factory"),
      tabPanelBuild: document.getElementById("tab-panel-build"),
      tabPanelWorkbench: document.getElementById("tab-panel-workbench"),
      tabPanelGuide: document.getElementById("tab-panel-guide"),
      buildCatalogList: document.getElementById("build-catalog-list"),
      workbenchBanner: document.getElementById("workbench-proximity-banner"),
      workbenchRecipeList: document.getElementById("workbench-recipe-list"),
      guideContentBody: document.getElementById("guide-content-body"),
      screenLobby: document.getElementById("screen-lobby"),
      screenGame: document.getElementById("screen-game"),
      inputPlayerName: document.getElementById("input-player-name"),
      btnCreateLobby: document.getElementById("btn-create-lobby"),
      cardJoinExpedition: document.getElementById("card-join-expedition"),
      inputRoomCode: document.getElementById("input-room-code"),
      btnJoinLobby: document.getElementById("btn-join-lobby"),
      lobbyRoomPanel: document.getElementById("lobby-room-panel"),
      lobbyCodeDisplay: document.getElementById("lobby-code-display"),
      btnCopyCode: document.getElementById("btn-copy-code"),
      btnCopyLink: document.getElementById("btn-copy-link"),
      netStatusBadge: document.getElementById("net-status-badge"),
      lobbyResumeBadge: document.getElementById("lobby-resume-badge"),
      lobbyPlayerList: document.getElementById("lobby-player-list"),
      lobbyPlayerCount: document.getElementById("lobby-player-count"),
      btnStartGame: document.getElementById("btn-start-game"),
      lobbyError: document.getElementById("lobby-error"),
      panelSavedGames: document.getElementById("panel-saved-games"),
      savedGamesList: document.getElementById("saved-games-list"),
      btnImportSave: document.getElementById("btn-import-save"),
      inputImportSave: document.getElementById("input-import-save"),
      hudRoomCode: document.getElementById("hud-room-code"),
      hudPlanetName: document.getElementById("hud-planet-name"),
      hudPlayerCount: document.getElementById("hud-player-count"),
      hudDrillTier: document.getElementById("hud-drill-tier"),
      hudMachineTier: document.getElementById("hud-machine-tier"),
      hudExploredPct: document.getElementById("hud-explored-pct"),
      hudStatusToast: document.getElementById("hud-status-toast"),
      hubPromptBanner: document.getElementById("hub-prompt-banner"),
      panelScanner: document.getElementById("panel-scanner"),
      scannerResourceSelect: document.getElementById("scanner-resource-select"),
      scannerReadout: document.getElementById("scanner-readout"),
      panelInventory: document.getElementById("panel-inventory"),
      inventoryList: document.getElementById("inventory-list"),
      panelBuildBar: document.getElementById("panel-build-bar"),
      panelInspector: document.getElementById("panel-inspector"),
      inspectorBody: document.getElementById("inspector-body"),
      panelUpgrades: document.getElementById("panel-upgrades"),
      drillUpgradeInfo: document.getElementById("drill-upgrade-info"),
      machineUpgradeInfo: document.getElementById("machine-upgrade-info"),
      btnUpgradeDrill: document.getElementById("btn-upgrade-drill"),
      btnUpgradeMachine: document.getElementById("btn-upgrade-machine"),
      panelGoal: document.getElementById("panel-goal"),
      goalList: document.getElementById("goal-list"),
      panelPlayers: document.getElementById("panel-players"),
      playersList: document.getElementById("players-list"),
      btnSaveGame: document.getElementById("btn-save-game"),
      btnExportSave: document.getElementById("btn-export-save"),
      btnLeaveGame: document.getElementById("btn-leave-game")
    };

    if (this.dom.scannerResourceSelect) {
      this.dom.scannerResourceSelect.addEventListener("change", () => {
        const oreId = this.dom.scannerResourceSelect.value || null;
        if (this.callbacks.onSetScanner) {
          this.callbacks.onSetScanner(oreId);
        }
        this.dom.scannerResourceSelect.blur();
      });
    }
  }

  showLobbyScreen() {
    this.dom.screenLobby.classList.remove("hidden");
    this.dom.screenLobby.classList.add("active");
    this.dom.screenGame.classList.add("hidden");
    this.dom.screenGame.classList.remove("active");
  }

  showGameScreen() {
    this.dom.screenLobby.classList.add("hidden");
    this.dom.screenLobby.classList.remove("active");
    this.dom.screenGame.classList.remove("hidden");
    this.dom.screenGame.classList.add("active");
  }

  setLobbyError(message) {
    if (!message) {
      this.dom.lobbyError.textContent = "";
      this.dom.lobbyError.classList.add("hidden");
    } else {
      this.dom.lobbyError.textContent = message;
      this.dom.lobbyError.classList.remove("hidden");
    }
  }

  setNetStatus(text, mode = "ok") {
    if (!this.dom.netStatusBadge) {
      return;
    }
    this.dom.netStatusBadge.textContent = text || "Cross-Network Relay Ready";
    this.dom.netStatusBadge.classList.remove("fallback", "offline");
    if (mode === "fallback") {
      this.dom.netStatusBadge.classList.add("fallback");
    } else if (mode === "offline") {
      this.dom.netStatusBadge.classList.add("offline");
    }
  }

  setResumeBanner(text) {
    if (!this.dom.lobbyResumeBadge) {
      return;
    }
    if (!text) {
      this.dom.lobbyResumeBadge.textContent = "";
      this.dom.lobbyResumeBadge.classList.add("hidden");
    } else {
      this.dom.lobbyResumeBadge.textContent = text;
      this.dom.lobbyResumeBadge.classList.remove("hidden");
    }
  }

  highlightJoinCard() {
    if (this.dom.cardJoinExpedition) {
      this.dom.cardJoinExpedition.classList.add("highlight-join");
      if (typeof this.dom.cardJoinExpedition.scrollIntoView === "function") {
        this.dom.cardJoinExpedition.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    if (this.dom.inputRoomCode) {
      this.dom.inputRoomCode.focus();
    }
  }

  resetLobbyRoomPanel() {
    this.dom.lobbyRoomPanel.classList.add("hidden");
    this.dom.lobbyCodeDisplay.textContent = "-----";
    this.dom.lobbyPlayerCount.textContent = "0 / 6";
    clearChildren(this.dom.lobbyPlayerList);
    this.setResumeBanner("");
    this.lastInspectorKey = null;
    this.lastInspectorDynamicKey = null;
    this.lastInspectorRecipeKey = null;
    this.inspectorRefs = null;
    this.lastBuildBarKey = null;
    this.lastGoalKeysSig = null;
    this.goalBannerEl = null;
    this.goalRowRefs.clear();
    this.lastStageSig = null;
    this.stageRefs = null;
    this.hubGoalWarningEl = null;
    this.lastHubPromptSig = null;
    this.lastScannerSelectCatalog = null;
    this.lastScannerReadoutSig = null;
    this.lastWorkbenchKey = null;
    this.lastInventorySig = null;
    this.lastPlayersSig = null;
    this.lastExploredRev = null;
    if (this.dom.hubPromptBanner) {
      this.dom.hubPromptBanner.classList.add("hidden");
      clearChildren(this.dom.hubPromptBanner);
    }
    if (this.dom.lobbyMapSize) {
      this.dom.lobbyMapSize.textContent = "Map: " + this.getSelectedMapLabel();
    }
  }

  getSelectedMapSizeId() {
    const sel = this.dom.selectMapSize;
    return sel && sel.value ? sel.value : "medium";
  }

  getSelectedMapLabel() {
    const id = this.getSelectedMapSizeId();
    return MAP_SIZE_LABELS[id] || MAP_SIZE_LABELS.medium;
  }

  setLobbyGuideOpen(open) {
    const modal = this.dom.modalGuide;
    if (!modal) {
      return;
    }
    if (open && !this.lobbyGuideBuilt && this.dom.modalGuideBody) {
      this.lobbyGuideBuilt = true;
      buildGuideContent(this.dom.modalGuideBody, this.catalogRef || null);
    }
    modal.classList.toggle("hidden", !open);
  }

  isLobbyGuideOpen() {
    return Boolean(this.dom.modalGuide && !this.dom.modalGuide.classList.contains("hidden"));
  }

  setCatalog(catalog) {
    this.catalogRef = catalog || null;
    this.guideBuilt = false;
    this.lobbyGuideBuilt = false;
  }

  setActiveTab(tabId) {
    const id = TAB_IDS.indexOf(tabId) === -1 ? "factory" : tabId;
    this.activeTab = id;
    const map = {
      factory: [this.dom.tabBtnFactory, this.dom.tabPanelFactory],
      build: [this.dom.tabBtnBuild, this.dom.tabPanelBuild],
      workbench: [this.dom.tabBtnWorkbench, this.dom.tabPanelWorkbench],
      guide: [this.dom.tabBtnGuide, this.dom.tabPanelGuide]
    };
    for (const key of TAB_IDS) {
      const pair = map[key];
      const on = key === id;
      if (pair[0]) {
        pair[0].classList.toggle("active", on);
        pair[0].setAttribute("aria-selected", on ? "true" : "false");
      }
      if (pair[1]) {
        pair[1].classList.toggle("hidden", !on);
        pair[1].classList.toggle("active", on);
      }
    }
    if (id === "guide" && !this.guideBuilt && this.dom.guideContentBody && this.catalogRef) {
      this.guideBuilt = true;
      buildGuideContent(this.dom.guideContentBody, this.catalogRef);
    }
  }

  toggleGuideTab() {
    this.setActiveTab(this.activeTab === "guide" ? "factory" : "guide");
  }

  showToast(message, isError = false) {
    if (!message) {
      return;
    }
    const toast = this.dom.hudStatusToast;
    toast.textContent = message;
    toast.classList.remove("hidden");
    if (isError) {
      toast.classList.add("error");
    } else {
      toast.classList.remove("error");
    }
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      toast.classList.add("hidden");
      this.toastTimer = null;
    }, 3200);
  }

  renderSavedGames(slots) {
    const container = this.dom.savedGamesList;
    if (!container) {
      return;
    }
    clearChildren(container);

    const list = Array.isArray(slots) ? slots : [];
    if (list.length === 0) {
      container.appendChild(
        el(
          "div",
          "save-empty-state",
          "No saved expeditions yet. Start playing to auto-save every 10 seconds, or import a .json save file."
        )
      );
      return;
    }

    for (const slot of list) {
      const row = el("div", "save-slot-row");
      const info = el("div", "save-slot-info");
      const titleRow = el("div", "save-slot-title-row");

      const isAuto = Boolean(slot.slotId === "autosave" || slot.isAuto || slot.kind === "auto" || slot.id === "auto");
      if (isAuto) {
        titleRow.appendChild(el("span", "badge badge-auto", "AUTO-SAVE"));
      }
      const titleText = slot.title || (slot.summary && slot.summary.title) || ("Expedition " + (slot.roomCode || ""));
      titleRow.appendChild(el("span", "save-slot-title", titleText));
      info.appendChild(titleRow);

      const summary = slot.summary || slot;
      const snap = slot.snapshot || null;
      const tierNum = summary.currentTier || (snap && snap.currentTier) || summary.drillTier || (snap && snap.drillTier) || 1;
      const exploredPct = typeof summary.exploredPct === "number"
        ? Math.round(summary.exploredPct)
        : computeExploredPctFromSnapshot(snap);
      const goalPct = typeof summary.goalPct === "number"
        ? Math.round(summary.goalPct)
        : computeGoalPctFromSnapshot(snap);
      const savedAt = formatTimestamp(slot.savedAt || slot.updatedAt || (snap && snap.savedAt));

      const metaText =
        savedAt +
        " \u00b7 Tier " + tierNum + " / 3" +
        " \u00b7 " + exploredPct + "% Explored" +
        " \u00b7 Goal " + goalPct + "%";
      info.appendChild(el("div", "save-slot-meta", metaText));
      row.appendChild(info);

      const actions = el("div", "save-slot-actions");

      const btnContinue = el("button", "btn btn-primary btn-xs", "Continue in Lobby");
      btnContinue.type = "button";
      btnContinue.addEventListener("click", () => {
        if (this.callbacks.onContinueSave) {
          this.callbacks.onContinueSave(slot);
        }
      });

      const btnExport = el("button", "btn btn-secondary btn-xs", "Export .json");
      btnExport.type = "button";
      btnExport.addEventListener("click", () => {
        if (this.callbacks.onExportSaveSlot) {
          this.callbacks.onExportSaveSlot(slot);
        }
      });

      const btnDelete = el("button", "btn btn-danger btn-xs", "Delete");
      btnDelete.type = "button";
      btnDelete.addEventListener("click", () => {
        if (this.callbacks.onDeleteSaveSlot) {
          this.callbacks.onDeleteSaveSlot(slot);
        }
      });

      actions.appendChild(btnContinue);
      actions.appendChild(btnExport);
      actions.appendChild(btnDelete);
      row.appendChild(actions);

      container.appendChild(row);
    }
  }


  renderLobbyState(lobby, localPlayerId) {
    if (!lobby) {
      this.resetLobbyRoomPanel();
      return;
    }
    this.dom.lobbyRoomPanel.classList.remove("hidden");
    this.dom.lobbyCodeDisplay.textContent = lobby.roomCode || "-----";
    const players = Array.isArray(lobby.players) ? lobby.players : [];
    const maxP = lobby.maxPlayers || 6;
    this.dom.lobbyPlayerCount.textContent = players.length + " / " + maxP;

    if (this.dom.lobbyMapSize) {
      const lobbyMapId = lobby.mapSizeId || this.getSelectedMapSizeId();
      let label = MAP_SIZE_LABELS[lobbyMapId];
      if (!label && lobby.mapWidth && lobby.mapHeight) {
        label = lobby.mapWidth + "\u00d7" + lobby.mapHeight;
      }
      this.dom.lobbyMapSize.textContent = "Map: " + (label || this.getSelectedMapLabel());
    }

    clearChildren(this.dom.lobbyPlayerList);
    let localSeat = -1;
    for (const p of players) {
      if (p.playerId === localPlayerId) {
        localSeat = p.seat;
      }
      const li = el("li", "");
      const dot = el("span", "seat-dot");
      dot.style.backgroundColor = SEAT_COLORS[p.seat % SEAT_COLORS.length];
      li.appendChild(dot);
      li.appendChild(el("span", "", p.name || ("Player " + (p.seat + 1))));
      if (p.seat === lobby.hostSeat) {
        li.appendChild(el("span", "badge badge-host", "HOST"));
      }
      if (p.playerId === localPlayerId) {
        li.appendChild(el("span", "badge badge-you", "YOU"));
      }
      if (!p.connected) {
        li.appendChild(el("span", "badge", "OFFLINE"));
      }
      this.dom.lobbyPlayerList.appendChild(li);
    }

    const isHost = localSeat !== -1 && localSeat === lobby.hostSeat;
    this.dom.btnStartGame.disabled = !isHost;
    this.dom.btnStartGame.textContent = isHost ? "Launch Expedition" : "Waiting for Host...";
  }

  _computeExploredPct(state) {
    const rev = state.exploredRev;
    if (typeof rev === "number" && rev === this.lastExploredRev) {
      return this.lastExploredPct;
    }
    const mapW = state.mapWidth || 200;
    const mapH = state.mapHeight || 200;
    const total = mapW * mapH;
    let count = 0;
    if (typeof state.exploredCount === "number") {
      count = state.exploredCount;
    } else {
      const bits = state.exploredBitset || (state.world && state.world.exploredBitset) || null;
      if (bits && bits.length > 0) {
        for (let i = 0; i < bits.length; i += 1) {
          let b = bits[i];
          while (b) {
            count += b & 1;
            b >>= 1;
          }
        }
      }
    }
    const pct = total > 0 ? Math.min(100, Math.round((count / total) * 1000) / 10) : 0;
    this.lastExploredRev = typeof rev === "number" ? rev : null;
    this.lastExploredPct = pct;
    return pct;
  }

  renderGameHud(state, catalog, uiState) {
    if (!state || !catalog) {
      return;
    }
    if (this.catalogRef !== catalog) {
      this.setCatalog(catalog);
      if (this.activeTab === "guide") {
        this.setActiveTab("guide");
      }
    }

    const players = Array.isArray(state.players) ? state.players : [];
    const tier = state.currentTier || state.machineTier || 1;
    this.dom.hudRoomCode.textContent = state.roomCode || "-----";
    if (this.dom.hudPlanetName) {
      this.dom.hudPlanetName.textContent = state.planetName || "Terra Prime";
    }
    this.dom.hudPlayerCount.textContent = players.length + "/6";
    this.dom.hudDrillTier.textContent = "Tier " + tier + " / 3";
    this.dom.hudMachineTier.textContent = getStageShortLabel(state);
    this.dom.hudExploredPct.textContent = this._computeExploredPct(state) + "%";

    this._renderHubPromptBanner(state, uiState);
    this._renderStagePanel(state, catalog, uiState);
    this._renderScannerPanel(state, catalog, uiState);
    this._renderInventoryPanel(state, catalog, uiState);
    this._renderPlayersPanel(state, uiState.localPlayerId);
    this._renderBuildBar(state, catalog, uiState);
    this._renderInspector(state, catalog, uiState);
    if (this.activeTab === "build") {
      this._renderBuildCatalog(state, catalog, uiState);
    } else if (this.activeTab === "workbench") {
      this._renderWorkbench(state, catalog, uiState);
    }
    if (this.isPlanetsModalOpen()) {
      this._renderPlanetsModal(state);
    }
  }

  _loadFavoriteMachines() {
    try {
      const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.filter((id) => typeof id === "string").slice(0, 5);
        }
      }
    } catch (_err) {}
    return DEFAULT_FAVORITE_MACHINES.slice(0, 5);
  }

  _saveFavoriteMachines() {
    try {
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(this.favoriteMachines));
    } catch (_err) {}
  }

  getFavoriteMachines() {
    return this.favoriteMachines.slice(0, 5);
  }

  toggleFavoriteMachine(machineId) {
    const idx = this.favoriteMachines.indexOf(machineId);
    if (idx !== -1) {
      this.favoriteMachines.splice(idx, 1);
      this.showToast("Removed from favorites.", false);
    } else if (this.favoriteMachines.length < 5) {
      this.favoriteMachines.push(machineId);
      this.showToast("Pinned to favorites slot " + this.favoriteMachines.length + ".", false);
    } else {
      this.favoriteMachines[4] = machineId;
      this.showToast("Replaced favorite slot 5.", false);
    }
    this._saveFavoriteMachines();
    this.lastBuildBarKey = null;
    this.lastBuildCatalogSig = null;
  }

  isPlanetsModalOpen() {
    return Boolean(this.dom.modalPlanets && !this.dom.modalPlanets.classList.contains("hidden"));
  }

  setPlanetsModalOpen(isOpen, state = null) {
    if (!this.dom.modalPlanets) return;
    if (isOpen) {
      this.lastPlanetsModalSig = null;
      if (state) {
        this._renderPlanetsModal(state);
      }
      this.dom.modalPlanets.classList.remove("hidden");
    } else {
      this.dom.modalPlanets.classList.add("hidden");
    }
  }

  _renderPlanetsModal(state) {
    const body = this.dom.modalPlanetsBody;
    if (!body || !state) return;
    const planets = Array.isArray(state.planets) ? state.planets : [];
    const currentId = state.planetId || "home";
    const sig = currentId + "|" + planets.map((p) => p.id + ":" + p.width + "x" + p.height + ":" + (p.visited ? 1 : 0) + ":" + (p.playerCount || 0)).join(",");
    if (this.lastPlanetsModalSig === sig) return;
    this.lastPlanetsModalSig = sig;

    clearChildren(body);
    if (planets.length === 0) {
      body.appendChild(el("p", "muted", "No destination planets detected."));
      return;
    }

    for (const pl of planets) {
      const isCurrent = pl.id === currentId;
      const card = el("div", isCurrent ? "planet-card current" : "planet-card");
      const info = el("div", "planet-card-info");
      const titleText = pl.name + (pl.isHome ? " (Homeworld)" : "");
      info.appendChild(el("div", "planet-card-title", titleText));
      const metaText = "Size: " + pl.width + "\u00d7" + pl.height +
        " \u00b7 " + (pl.visited ? "Explored" : "Uncharted") +
        " \u00b7 Crew: " + (pl.playerCount || 0);
      info.appendChild(el("div", "planet-card-meta", metaText));
      card.appendChild(info);

      const btn = el("button", isCurrent ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm", isCurrent ? "Current Planet" : "Launch / Travel");
      btn.type = "button";
      btn.disabled = isCurrent;
      btn.addEventListener("click", () => {
        if (this.callbacks.onTravelPlanet) {
          this.callbacks.onTravelPlanet(pl.id);
        }
        this.setPlanetsModalOpen(false);
      });
      card.appendChild(btn);
      body.appendChild(card);
    }
  }

  triggerPlanetFade() {
    const overlay = this.dom.planetFadeOverlay;
    if (!overlay) return;
    overlay.classList.remove("hidden");
    requestAnimationFrame(() => {
      overlay.classList.add("active");
      window.setTimeout(() => {
        overlay.classList.remove("active");
        window.setTimeout(() => {
          overlay.classList.add("hidden");
        }, 450);
      }, 320);
    });
  }

  _renderHubPromptBanner(state, uiState) {
    const banner = this.dom.hubPromptBanner;
    if (!banner) {
      return;
    }
    const hubPlaced = Boolean(state && state.hubPlaced);
    const sig = hubPlaced ? "placed" : (uiState && uiState.buildTool === "hub" ? "selecting" : "prompt");
    if (this.lastHubPromptSig === sig) {
      return;
    }
    this.lastHubPromptSig = sig;
    clearChildren(banner);

    if (hubPlaced) {
      banner.classList.add("hidden");
      return;
    }

    banner.classList.remove("hidden");
    if (sig === "selecting") {
      banner.appendChild(el("span", "", "Click any clear 3\u00d73 ground area to deploy your Expedition Hub!"));
      const cancelBtn = el("button", "btn btn-secondary btn-xs", "Cancel");
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", () => {
        if (this.callbacks.onSelectBuildTool) {
          this.callbacks.onSelectBuildTool(null);
        }
      });
      banner.appendChild(cancelBtn);
    } else {
      banner.appendChild(el("span", "", "Deploy your 3\u00d73 Expedition Hub to unlock Workbench crafting & Goal delivery."));
      const deployBtn = el("button", "btn btn-primary btn-xs", "Select Hub (1)");
      deployBtn.type = "button";
      deployBtn.addEventListener("click", () => {
        if (this.callbacks.onSelectBuildTool) {
          this.callbacks.onSelectBuildTool("hub");
        }
      });
      banner.appendChild(deployBtn);
    }
  }

  _renderScannerPanel(state, catalog, uiState) {
    const select = this.dom.scannerResourceSelect;
    const readout = this.dom.scannerReadout;
    if (!select || !readout) {
      return;
    }

    const ores = catalog && catalog.raw && Array.isArray(catalog.raw.ores) ? catalog.raw.ores : [];
    if (this.lastScannerSelectCatalog !== catalog) {
      this.lastScannerSelectCatalog = catalog;
      clearChildren(select);
      const noneOpt = document.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "-- Select Ore to Scan --";
      select.appendChild(noneOpt);
      for (const ore of ores) {
        const opt = document.createElement("option");
        opt.value = ore.id;
        const tierNum = ore.requiredDrillTier || ore.tier || 1;
        opt.textContent = ore.name + " (Tier " + tierNum + ")";
        select.appendChild(opt);
      }
    }

    const localPlayer = getLocalPlayer(state, uiState ? uiState.localPlayerId : null);
    const selectedOreId = uiState && uiState.scannerOreId !== undefined
      ? (uiState.scannerOreId || "")
      : ((localPlayer && localPlayer.scannerOreId) || "");

    if (document.activeElement !== select && select.value !== selectedOreId) {
      select.value = selectedOreId;
    }

    if (!selectedOreId) {
      if (this.lastScannerReadoutSig !== "none") {
        this.lastScannerReadoutSig = "none";
        clearChildren(readout);
        readout.className = "scanner-readout muted";
        readout.textContent = "Select an ore deposit to scan direction and distance.";
      }
      return;
    }

    if (!localPlayer) {
      if (this.lastScannerReadoutSig !== "noplayer") {
        this.lastScannerReadoutSig = "noplayer";
        clearChildren(readout);
        readout.className = "scanner-readout muted";
        readout.textContent = "Waiting for pilot telemetry...";
      }
      return;
    }

    const scan = scanNearestResource(state, localPlayer, selectedOreId);
    const oreDef = catalog.oresById ? catalog.oresById[selectedOreId] : null;
    const oreName = oreDef ? oreDef.name : selectedOreId;

    if (!scan || !scan.found) {
      const sig = "empty|" + selectedOreId;
      if (this.lastScannerReadoutSig === sig) {
        return;
      }
      this.lastScannerReadoutSig = sig;
      clearChildren(readout);
      readout.className = "scanner-readout muted";
      readout.textContent = "No deposits of " + oreName + " found on this planet.";
      return;
    }

    const deg = Math.round(scan.bearingDeg);
    const distText = scan.distance.toFixed(1) + " tiles";
    const purityInfo = formatPurityLabel(scan.purity, scan.purityMul);
    const sig = [selectedOreId, scan.cardinal, deg, distText, purityInfo.text].join("|");
    if (this.lastScannerReadoutSig === sig) {
      return;
    }
    this.lastScannerReadoutSig = sig;

    clearChildren(readout);
    readout.className = "scanner-readout";

    const grid = el("div", "scanner-readout-grid");
    grid.appendChild(el("span", "scanner-bearing", (scan.cardinal || "N") + " (" + deg + "\u00b0)"));
    grid.appendChild(el("span", "scanner-distance", distText));
    const purityEl = el("span", "scanner-purity", purityInfo.text);
    purityEl.style.color = purityInfo.color;
    grid.appendChild(purityEl);
    readout.appendChild(grid);
  }

  _renderStagePanel(state, catalog, uiState) {
    const container = this.dom.goalList;
    const required = state.goalRequired || {};
    const progress = state.goalProgress || {};
    const localPlayerId = uiState ? uiState.localPlayerId : null;
    const inv = getLocalInventory(state, localPlayerId);
    const localPlayer = getLocalPlayer(state, localPlayerId);
    const hubPlaced = Boolean(state.hubPlaced);
    const nearHub = isPlayerNearHub(state, localPlayer);
    const entries = Object.entries(required);
    const stageSig = (state.currentStageId || "") + "|" + (state.endlessWave || 0) + "|" + entries.map(([k]) => k).join(",");

    if (this.lastStageSig !== stageSig) {
      this.lastStageSig = stageSig;
      this.goalRowRefs.clear();
      clearChildren(container);

      const header = el("div", "stage-header");
      const titleRow = el("div", "stage-title-row");
      const stageTitle = el("span", "", "");
      const tierPill = el("span", "stage-tier-pill", "");
      titleRow.appendChild(stageTitle);
      titleRow.appendChild(tierPill);
      header.appendChild(titleRow);
      const descEl = el("div", "muted", "");
      header.appendChild(descEl);
      const unlockEl = el("div", "stage-unlocks", "");
      header.appendChild(unlockEl);
      container.appendChild(header);

      this.hubGoalWarningEl = el("div", "hub-goal-warning hidden");
      container.appendChild(this.hubGoalWarningEl);

      this.goalBannerEl = el(
        "div",
        "goal-banner hidden",
        "VICTORY! Orbital Project Core launched \u2014 PlanetForge Grid Operational. Endless Waves continue below!"
      );
      container.appendChild(this.goalBannerEl);
      this.stageRefs = { stageTitle, tierPill, descEl, unlockEl };

      for (const [itemId] of entries) {
        const row = el("div", "goal-row");
        const top = el("div", "goal-row-top");
        const labelSpan = el("span", "", "");
        top.appendChild(labelSpan);

        const actions = el("div", "goal-actions");
        const rowRef = { itemId, labelSpan, btnOne: null, btnAll: null, doneBadge: null, fillEl: null, deliverMax: 0 };

        const btnOne = el("button", "btn btn-secondary btn-xs", "+1");
        btnOne.type = "button";
        btnOne.addEventListener("click", () => {
          if (this.callbacks.onDeliverGoal) {
            this.callbacks.onDeliverGoal(itemId, 1);
          }
        });

        const btnAll = el("button", "btn btn-primary btn-xs", "Deliver");
        btnAll.type = "button";
        btnAll.addEventListener("click", () => {
          if (this.callbacks.onDeliverGoal && rowRef.deliverMax > 0) {
            this.callbacks.onDeliverGoal(itemId, rowRef.deliverMax);
          }
        });

        const doneBadge = el("span", "badge badge-you hidden", "DONE");
        actions.appendChild(btnOne);
        actions.appendChild(btnAll);
        actions.appendChild(doneBadge);
        top.appendChild(actions);
        row.appendChild(top);

        const track = el("div", "progress-track");
        const fillEl = el("div", "progress-fill");
        track.appendChild(fillEl);
        row.appendChild(track);

        rowRef.btnOne = btnOne;
        rowRef.btnAll = btnAll;
        rowRef.doneBadge = doneBadge;
        rowRef.fillEl = fillEl;
        this.goalRowRefs.set(itemId, rowRef);
        container.appendChild(row);
      }
    }

    if (this.stageRefs) {
      const info = describeStage(state, catalog);
      this.stageRefs.stageTitle.textContent = info.title;
      this.stageRefs.tierPill.textContent = "Tier " + (state.currentTier || 1) + " / 3";
      this.stageRefs.descEl.textContent = info.description;
      this.stageRefs.unlockEl.textContent = info.unlocksText;
    }

    if (this.hubGoalWarningEl) {
      const warnMode = !hubPlaced ? "nohub" : (!nearHub ? "far" : "ok");
      if (this.hubGoalWarningEl.dataset.mode !== warnMode) {
        this.hubGoalWarningEl.dataset.mode = warnMode;
        clearChildren(this.hubGoalWarningEl);
        if (warnMode === "nohub") {
          this.hubGoalWarningEl.classList.remove("hidden");
          this.hubGoalWarningEl.appendChild(
            el("span", "", "Place your 3\u00d73 Expedition Hub first to unlock Goal delivery.")
          );
          const pickHubBtn = el("button", "btn btn-primary btn-xs", "Place Expedition Hub");
          pickHubBtn.type = "button";
          pickHubBtn.addEventListener("click", () => {
            if (this.callbacks.onSelectBuildTool) {
              this.callbacks.onSelectBuildTool("hub");
            }
          });
          this.hubGoalWarningEl.appendChild(pickHubBtn);
        } else if (warnMode === "far") {
          this.hubGoalWarningEl.classList.remove("hidden");
          this.hubGoalWarningEl.appendChild(
            el("span", "", "Move within 4.5 tiles of the Expedition Hub to deliver goal items.")
          );
        } else {
          this.hubGoalWarningEl.classList.add("hidden");
        }
      }
    }

    if (this.goalBannerEl) {
      this.goalBannerEl.classList.toggle("hidden", !state.goalCompleted);
    }

    for (const [itemId, reqQty] of entries) {
      const rowRef = this.goalRowRefs.get(itemId);
      if (!rowRef) {
        continue;
      }
      const doneQty = progress[itemId] || 0;
      const avail = inv[itemId] || 0;
      const itemDef = catalog.itemsById[itemId];
      const itemName = itemDef ? itemDef.name : itemId;
      const pct = reqQty > 0 ? Math.min(100, Math.round((doneQty / reqQty) * 100)) : 100;
      const remaining = Math.max(0, reqQty - doneQty);
      const deliverMax = Math.min(avail, remaining);

      rowRef.labelSpan.textContent = itemName + " (" + doneQty + " / " + reqQty + ")";
      rowRef.deliverMax = deliverMax;

      if (remaining > 0) {
        rowRef.btnOne.classList.remove("hidden");
        rowRef.btnOne.disabled = !hubPlaced || !nearHub || avail <= 0;
        rowRef.btnAll.classList.remove("hidden");
        rowRef.btnAll.disabled = !hubPlaced || !nearHub || deliverMax <= 0;
        rowRef.doneBadge.classList.add("hidden");
      } else {
        rowRef.btnOne.classList.add("hidden");
        rowRef.btnAll.classList.add("hidden");
        rowRef.doneBadge.classList.remove("hidden");
      }

      rowRef.fillEl.style.width = pct + "%";
      rowRef.fillEl.className = remaining === 0 ? "progress-fill done" : "progress-fill";
    }
  }

  _renderInventoryPanel(state, catalog, uiState) {
    const localPlayerId = uiState ? uiState.localPlayerId : null;
    const inv = getLocalInventory(state, localPlayerId);
    const items = Array.isArray(catalog.raw.items) ? catalog.raw.items : [];
    const charges = Array.isArray(state.tntCharges) ? state.tntCharges : [];
    const myTntCount = localPlayerId
      ? charges.filter((c) => c.ownerPlayerId === localPlayerId).length
      : 0;
    const sig = myTntCount + "|" + (uiState && uiState.buildTool === "tnt_charge" ? 1 : 0) + "|" + items.map((it) => (inv[it.id] || 0)).join(",");
    if (this.lastInventorySig === sig) {
      return;
    }
    this.lastInventorySig = sig;

    const container = this.dom.inventoryList;
    clearChildren(container);

    if (myTntCount > 0) {
      const tntBar = el("div", "tnt-detonate-bar");
      tntBar.appendChild(el("span", "", "Placed TNT: " + myTntCount));
      const detBtn = el("button", "btn btn-danger btn-xs", "Z\u00fcnden (" + myTntCount + ")");
      detBtn.type = "button";
      detBtn.addEventListener("click", () => {
        if (this.callbacks.onDetonateTnt) {
          this.callbacks.onDetonateTnt();
        }
      });
      tntBar.appendChild(detBtn);
      container.appendChild(tntBar);
    }

    const grid = el("div", "inventory-grid");
    for (const item of items) {
      const qty = inv[item.id] || 0;
      const box = el("div", "inv-item");
      const left = el("div", "inv-left");
      const sw = el("span", "color-swatch");
      sw.style.backgroundColor = item.colorHex || "#94a3b8";
      left.appendChild(sw);
      left.appendChild(el("span", "inv-name", item.name));
      box.appendChild(left);

      if (item.id === "tnt" && qty > 0) {
        const right = el("div", "goal-actions");
        right.appendChild(el("span", "inv-count", String(qty)));
        const placeBtn = el("button", "btn btn-secondary btn-xs", uiState && uiState.buildTool === "tnt_charge" ? "Active" : "Place");
        placeBtn.type = "button";
        placeBtn.addEventListener("click", () => {
          if (this.callbacks.onSelectBuildTool) {
            this.callbacks.onSelectBuildTool(uiState && uiState.buildTool === "tnt_charge" ? null : "tnt_charge");
          }
        });
        right.appendChild(placeBtn);
        box.appendChild(right);
      } else {
        box.appendChild(el("span", qty > 0 ? "inv-count" : "inv-count zero", String(qty)));
      }
      grid.appendChild(box);
    }
    container.appendChild(grid);
  }

  _renderPlayersPanel(state, localPlayerId) {
    const players = Array.isArray(state.players) ? state.players : [];
    const sig = players.map((p) => p.playerId + ":" + Math.floor(p.x) + "," + Math.floor(p.y) + ":" + (p.connected ? 1 : 0)).join("|");
    if (this.lastPlayersSig === sig) {
      return;
    }
    this.lastPlayersSig = sig;

    const container = this.dom.playersList;
    clearChildren(container);
    for (const p of players) {
      const row = el("div", "roster-row");
      const left = el("div", "roster-left");
      const dot = el("span", "seat-dot");
      dot.style.backgroundColor = SEAT_COLORS[p.seat % SEAT_COLORS.length];
      left.appendChild(dot);
      left.appendChild(el("span", "", p.name || ("Player " + (p.seat + 1))));
      if (p.playerId === localPlayerId) {
        left.appendChild(el("span", "badge badge-you", "YOU"));
      }
      row.appendChild(left);
      row.appendChild(el("span", "roster-coords", Math.floor(p.x) + "," + Math.floor(p.y)));
      container.appendChild(row);
    }
  }

  _renderBuildBar(state, catalog, uiState) {
    const inv = getLocalInventory(state, uiState.localPlayerId);
    const hubPlaced = Boolean(state.hubPlaced);
    const favIds = this.getFavoriteMachines();
    const favMachines = favIds
      .map((id) => catalog.machinesById[id])
      .filter((m) => Boolean(m) && !(m.id === "hub" && hubPlaced));

    const barMachines = [];
    if (!hubPlaced && catalog.machinesById["hub"]) {
      barMachines.push(catalog.machinesById["hub"]);
    }
    for (const m of favMachines) {
      if (barMachines.length >= 5 && hubPlaced) break;
      if (!barMachines.some((x) => x.id === m.id)) {
        barMachines.push(m);
      }
    }

    const keyParts = [
      hubPlaced ? 1 : 0,
      state.currentTier || 1,
      state.goalCompleted ? 1 : 0,
      (Array.isArray(state.unlockedIds) ? state.unlockedIds.length : 0),
      uiState.buildTool || "",
      uiState.buildDir,
      barMachines.map((m) => m.id + ":" + (isMachineUnlockedForState(state, m) ? (canAfford(m.buildCost, inv) ? "2" : "1") : "0")).join(",")
    ];
    const sig = keyParts.join("|");
    if (this.lastBuildBarKey === sig) {
      return;
    }
    this.lastBuildBarKey = sig;

    const bar = this.dom.panelBuildBar;
    clearChildren(bar);

    const handBtn = el("button", uiState.buildTool ? "build-btn" : "build-btn active");
    handBtn.type = "button";
    handBtn.appendChild(el("div", "build-btn-title", "Interact / Mine"));
    handBtn.appendChild(el("div", "build-btn-cost", "Mine or Inspect"));
    handBtn.addEventListener("click", () => {
      if (this.callbacks.onSelectBuildTool) {
        this.callbacks.onSelectBuildTool(null);
      }
    });
    bar.appendChild(handBtn);

    for (let i = 0; i < barMachines.length; i += 1) {
      const m = barMachines[i];
      const unlocked = isMachineUnlockedForState(state, m);
      const affordable = canAfford(m.buildCost, inv);
      const isSelected = uiState.buildTool === m.id;
      const isHubNeeded = m.id === "hub" && !hubPlaced;

      const btnClass = [
        "build-btn",
        isSelected ? "active" : "",
        isHubNeeded ? "build-btn-hub-needed" : ""
      ].filter(Boolean).join(" ");
      const btn = el("button", btnClass);
      btn.type = "button";
      btn.disabled = !unlocked;

      const title = el("div", "build-btn-title");
      const sw = el("span", "color-swatch");
      sw.style.backgroundColor = m.colorHex || "#94a3b8";
      title.appendChild(sw);
      const fw = m.footprintW || 1;
      const fh = m.footprintH || 1;
      const sizeTag = (fw > 1 || fh > 1) ? " [" + fw + "x" + fh + "]" : "";
      const hotkeyPrefix = i < 5 ? (i + 1) + ". " : "";
      title.appendChild(el("span", "", hotkeyPrefix + m.name + sizeTag));
      btn.appendChild(title);

      let costText;
      if (!unlocked) {
        costText = "Locked \u2014 Tier " + (m.requiredMachineTier || 1) + (m.unlockedByMilestone ? " / " + m.unlockedByMilestone.replace("m", "").replace("_", ".") : "");
      } else if (m.id === "hub") {
        costText = "Starter Kit (Free)";
      } else if ((m.storageCapacity || 0) > 0) {
        costText = "Cap " + m.storageCapacity + " \u00b7 " + formatCostMap(m.buildCost, catalog);
      } else {
        costText = formatCostMap(m.buildCost, catalog);
      }
      const costEl = el("div", "build-btn-cost", costText);
      if (unlocked && !affordable) {
        costEl.style.color = "#fca5a5";
      }
      btn.appendChild(costEl);

      btn.addEventListener("click", () => {
        if (this.callbacks.onSelectBuildTool) {
          this.callbacks.onSelectBuildTool(isSelected ? null : m.id);
        }
      });
      bar.appendChild(btn);
    }

    const dirPill = el("div", "dir-pill");
    dirPill.appendChild(el("span", "", "Dir: " + DIR_NAMES[uiState.buildDir % 4]));
    const rotBtn = el("button", "btn btn-secondary btn-xs", "Rotate (R)");
    rotBtn.type = "button";
    rotBtn.addEventListener("click", () => {
      if (this.callbacks.onRotateDir) {
        this.callbacks.onRotateDir();
      }
    });
    dirPill.appendChild(rotBtn);
    bar.appendChild(dirPill);
  }

  _renderBuildCatalog(state, catalog, uiState) {
    const container = this.dom.buildCatalogList;
    if (!container) return;
    const inv = getLocalInventory(state, uiState.localPlayerId);
    const machines = getVisibleBuildMachines(state, catalog);
    const favs = this.favoriteMachines;
    const sig = [
      state.hubPlaced ? 1 : 0,
      state.currentTier || 1,
      state.goalCompleted ? 1 : 0,
      (Array.isArray(state.unlockedIds) ? state.unlockedIds.length : 0),
      uiState.buildTool || "",
      favs.join(","),
      inv.tnt || 0,
      machines.map((m) => m.id + ":" + (isMachineUnlockedForState(state, m) ? (canAfford(m.buildCost, inv) ? 2 : 1) : 0)).join(",")
    ].join("|");
    if (this.lastBuildCatalogSig === sig) return;
    this.lastBuildCatalogSig = sig;

    clearChildren(container);

    const groups = [
      { title: "Hub & Spaceflight", cats: ["Hub", "Rocket"] },
      { title: "Extraction", cats: ["Extractor"] },
      { title: "Logistics", cats: ["Transport"] },
      { title: "Processing & Crafting", cats: ["Processor", "Workbench"] },
      { title: "Storage", cats: ["Storage"] }
    ];

    for (const grp of groups) {
      const items = machines.filter((m) => grp.cats.indexOf(m.category) !== -1);
      if (items.length === 0) continue;
      const groupEl = el("div", "build-cat-group");
      groupEl.appendChild(el("div", "build-cat-title", grp.title));

      for (const m of items) {
        const unlocked = isMachineUnlockedForState(state, m);
        const affordable = canAfford(m.buildCost, inv);
        const isSelected = uiState.buildTool === m.id;
        const isFav = favs.indexOf(m.id) !== -1;

        const row = el("div", isSelected ? "build-cat-row active" : "build-cat-row");
        const main = el("div", "build-cat-main");
        const nameRow = el("div", "build-cat-name");
        const sw = el("span", "color-swatch");
        sw.style.backgroundColor = m.colorHex || "#94a3b8";
        nameRow.appendChild(sw);
        const fw = m.footprintW || 1;
        const fh = m.footprintH || 1;
        const sizeTag = (fw > 1 || fh > 1) ? " [" + fw + "x" + fh + "]" : "";
        nameRow.appendChild(el("span", "", m.name + sizeTag));
        main.appendChild(nameRow);

        let costText = !unlocked
          ? "Locked (Tier " + (m.requiredMachineTier || 1) + ")"
          : (m.id === "hub" ? "Starter Kit (Free)" : formatCostMap(m.buildCost, catalog));
        const costEl = el("div", "build-btn-cost", costText);
        if (unlocked && !affordable) costEl.style.color = "#fca5a5";
        main.appendChild(costEl);

        if (unlocked) {
          main.addEventListener("click", () => {
            if (this.callbacks.onSelectBuildTool) {
              this.callbacks.onSelectBuildTool(isSelected ? null : m.id);
            }
          });
        } else {
          main.style.opacity = "0.5";
          main.style.cursor = "not-allowed";
        }
        row.appendChild(main);

        const starBtn = el("button", isFav ? "btn-fav-star pinned" : "btn-fav-star", isFav ? "\u2605" : "\u2606");
        starBtn.type = "button";
        starBtn.title = isFav ? "Unpin from favorites" : "Pin to favorites (max 5)";
        starBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.toggleFavoriteMachine(m.id);
          if (this.callbacks.onFavoritesChanged) {
            this.callbacks.onFavoritesChanged();
          }
        });
        row.appendChild(starBtn);
        groupEl.appendChild(row);
      }
      container.appendChild(groupEl);
    }

    const demoGroup = el("div", "build-cat-group");
    demoGroup.appendChild(el("div", "build-cat-title", "Demolition"));
    const tntQty = inv.tnt || 0;
    const tntRow = el("div", uiState.buildTool === "tnt_charge" ? "build-cat-row active" : "build-cat-row");
    const tntMain = el("div", "build-cat-main");
    tntMain.appendChild(el("div", "build-cat-name", "Place TNT Charge (5\u00d75 Mountain Blast)"));
    tntMain.appendChild(el("div", "build-btn-cost", "In Inventory: " + tntQty + " TNT"));
    if (tntQty > 0) {
      tntMain.addEventListener("click", () => {
        if (this.callbacks.onSelectBuildTool) {
          this.callbacks.onSelectBuildTool(uiState.buildTool === "tnt_charge" ? null : "tnt_charge");
        }
      });
    } else {
      tntMain.style.opacity = "0.5";
      tntMain.style.cursor = "not-allowed";
    }
    tntRow.appendChild(tntMain);
    demoGroup.appendChild(tntRow);
    container.appendChild(demoGroup);
  }

  _renderWorkbench(state, catalog, uiState) {
    const inv = getLocalInventory(state, uiState.localPlayerId);
    const tier = state.currentTier || 1;
    const me = getLocalPlayer(state, uiState.localPlayerId);
    const near = isPlayerNearWorkbench(state, me);

    const banner = this.dom.workbenchBanner;
    if (banner) {
      if (near) {
        banner.textContent = "In Hub / Workbench Range (\u2264 " + WORKBENCH_RANGE + "m) \u2014 Full Manual Crafting Unlocked";
      } else if (!state.hubPlaced) {
        banner.textContent = "Pocket Crafting Only \u2014 Place the Expedition Hub or a Workbench nearby for more recipes";
      } else {
        banner.textContent = "Pocket Crafting Only \u2014 Move near the Expedition Hub or a Workbench for more recipes";
      }
      banner.className = near ? "proximity-banner in-range" : "proximity-banner out-of-range";
    }

    const recipes = Array.isArray(catalog.raw.manualRecipes) ? catalog.raw.manualRecipes : [];
    const stockSig = recipes.map((r) => {
      let s = 0;
      for (const k of Object.keys(r.inputs || {})) {
        s += (inv[k] || 0) * 7 + 1;
      }
      return s;
    }).join(",");
    const sig = [near ? 1 : 0, state.hubPlaced ? 1 : 0, tier, stockSig].join("|");
    if (this.lastWorkbenchKey === sig) {
      return;
    }
    this.lastWorkbenchKey = sig;

    const list = this.dom.workbenchRecipeList;
    clearChildren(list);
    const sections = [
      { label: "Pocket Recipes (always available)", filter: (r) => !r.requiresWorkbench },
      { label: "Workbench & Hub Recipes", filter: (r) => Boolean(r.requiresWorkbench) }
    ];
    for (const section of sections) {
      list.appendChild(el("div", "inspector-section-label", section.label));
      for (const r of recipes.filter(section.filter)) {
        const lockedTier = (r.requiredTier || 1) > tier;
        const needsBench = Boolean(r.requiresWorkbench) && !near;
        const card = el("div", "workbench-recipe-card");
        const top = el("div", "workbench-recipe-top");
        top.appendChild(el("span", "", r.name || r.id));
        const badges = el("span", "");
        if (lockedTier) {
          badges.appendChild(el("span", "badge badge-lock", "[Locked Tier " + (r.requiredTier || 1) + "]"));
        } else if (needsBench) {
          badges.appendChild(el("span", "badge badge-warn", "[Requires Workbench]"));
        }
        top.appendChild(badges);
        card.appendChild(top);
        card.appendChild(el("div", "workbench-recipe-io", formatCostMap(r.inputs, catalog) + " \u2192 " + formatCostMap(r.outputs, catalog)));

        const stockParts = [];
        for (const k of Object.keys(r.inputs || {})) {
          const def = catalog.itemsById[k];
          stockParts.push((def ? def.name : k) + ": " + (inv[k] || 0));
        }
        const bottom = el("div", "workbench-recipe-bottom");
        bottom.appendChild(el("span", "muted", "Stock \u2014 " + stockParts.join(", ")));
        const btnWrap = el("div", "goal-actions");
        const blocked = lockedTier || needsBench;
        const mkBtn = (amount) => {
          const scaled = {};
          for (const [k, v] of Object.entries(r.inputs || {})) {
            scaled[k] = v * amount;
          }
          const btn = el("button", "btn btn-primary btn-xs", "Craft x" + amount);
          btn.type = "button";
          btn.disabled = blocked || !canAfford(scaled, inv);
          btn.addEventListener("click", () => {
            if (this.callbacks.onCraftManual) {
              this.callbacks.onCraftManual(r.id, amount);
            }
          });
          return btn;
        };
        btnWrap.appendChild(mkBtn(1));
        btnWrap.appendChild(mkBtn(5));
        bottom.appendChild(btnWrap);
        card.appendChild(bottom);
        list.appendChild(card);
      }
    }
  }

  _renderInspector(state, catalog, uiState) {
    const pos = uiState.selectedMachinePos;
    const container = this.dom.inspectorBody;

    if (!pos) {
      if (this.lastInspectorKey !== "none") {
        this.lastInspectorKey = "none";
        this.lastInspectorDynamicKey = null;
        this.lastInspectorRecipeKey = null;
        this.inspectorRefs = null;
        clearChildren(container);
        container.appendChild(el("p", "muted", "Click any placed machine on the map to configure recipes, transfer items, or dismantle."));
      }
      return;
    }

    const machinesList = Array.isArray(state.machines) ? state.machines : [];
    const machine = machinesList.find((m) => m.x === pos.x && m.y === pos.y) || null;
    if (!machine) {
      if (this.lastInspectorKey !== "missing") {
        this.lastInspectorKey = "missing";
        this.lastInspectorDynamicKey = null;
        this.lastInspectorRecipeKey = null;
        this.inspectorRefs = null;
        clearChildren(container);
        container.appendChild(el("p", "muted", "Selected machine no longer exists."));
      }
      return;
    }

    const mDef = catalog.machinesById[machine.machineId];
    const inv = getLocalInventory(state, uiState.localPlayerId);
    const localPlayer = getLocalPlayer(state, uiState.localPlayerId);
    const isHub = machine.machineId === "hub" || (mDef && mDef.category === "Hub");
    const isRocket = machine.machineId === "rocket_pad" || (mDef && mDef.category === "Rocket");
    const isStorage = mDef && mDef.category === "Storage";
    const isProcessor = mDef && mDef.category === "Processor";
    const mw = machine.w || (mDef && mDef.footprintW) || 1;
    const mh = machine.h || (mDef && mDef.footprintH) || 1;
    const baseKey = machine.x + "|" + machine.y + "|" + machine.machineId + "|" + machine.dir;

    if (this.lastInspectorKey !== baseKey || !this.inspectorRefs) {
      this.lastInspectorKey = baseKey;
      this.lastInspectorRecipeKey = null;
      this.lastInspectorDynamicKey = null;
      clearChildren(container);

      const header = el("div", "inspector-header");
      header.appendChild(el("span", "", mDef ? mDef.name : machine.machineId));
      header.appendChild(el("span", "inspector-meta", "(" + machine.x + "," + machine.y + ") " + mw + "\u00d7" + mh + " " + DIR_NAMES[machine.dir % 4]));
      container.appendChild(header);

      if (isProcessor) {
        const n = mDef.inputCount || 1;
        container.appendChild(el("div", "muted", "Inputs: " + n + " rear port" + (n > 1 ? "s" : "") + " \u2192 1 front output"));
      } else if (isStorage) {
        const storageCap = getMachineBufferCapacity(machine, mDef);
        container.appendChild(el("div", "muted", "Tier " + (mDef.tier || 1) + " Storage \u2014 Capacity: " + storageCap + " items"));
      } else if (isHub) {
        container.appendChild(el("div", "muted", "Provides Workbench crafting & Orbital Goal drop-off within 4.5 tiles."));
      }

      const statusEl = el("div", "inspector-status", "");
      container.appendChild(statusEl);

      let recipeSelect = null;
      if (isProcessor) {
        container.appendChild(el("div", "inspector-section-label", "Recipe"));
        recipeSelect = document.createElement("select");
        recipeSelect.id = "inspector-recipe-select";
        recipeSelect.addEventListener("change", () => {
          const currentRecipe = recipeSelect.dataset.currentRecipe || "";
          if (!recipeSelect.value) {
            recipeSelect.value = currentRecipe;
            return;
          }
          if (this.callbacks.onSetRecipe) {
            this.callbacks.onSetRecipe(machine.x, machine.y, recipeSelect.value);
          }
          recipeSelect.blur();
        });
        container.appendChild(recipeSelect);
      }

      const dynamicBody = el("div", "panel-body");
      container.appendChild(dynamicBody);
      this.inspectorRefs = { statusEl, recipeSelect, dynamicBody };
    }

    const { statusEl, recipeSelect, dynamicBody } = this.inspectorRefs;
    const statusText = machine.stalledReason
      ? "Stalled: " + machine.stalledReason
      : machine.activeCraftRemainingMs > 0
        ? "Crafting (" + Math.ceil(machine.activeCraftRemainingMs) + " ms left)"
        : "Operational";
    statusEl.textContent = statusText;
    statusEl.className = machine.stalledReason ? "inspector-status stalled" : "inspector-status";

    const tier = Math.max(state.currentTier || 1, state.machineTier || 1);
    if (recipeSelect) {
      const selectFocused = document.activeElement === recipeSelect;
      const recipeKey = (machine.recipeId || "") + "|" + tier;
      if (!selectFocused && this.lastInspectorRecipeKey !== recipeKey) {
        this.lastInspectorRecipeKey = recipeKey;
        recipeSelect.dataset.currentRecipe = machine.recipeId || "";
        clearChildren(recipeSelect);

        if (!machine.recipeId) {
          const noneOpt = document.createElement("option");
          noneOpt.value = "";
          noneOpt.textContent = "-- Select Recipe --";
          recipeSelect.appendChild(noneOpt);
        }

        const recipes = catalog.recipesByMachineId[machine.machineId] || [];
        for (const r of recipes) {
          const opt = document.createElement("option");
          opt.value = r.id;
          const unlocked = tier >= (r.requiredMachineTier || 1);
          const inCount = Object.keys(r.inputs || {}).length;
          const secs = r.durationMs ? (r.durationMs / 1000).toFixed(1) + "s" : "";
          const label = "[" + inCount + "-in, " + secs + "] " + formatCostMap(r.inputs, catalog) + " -> " + formatCostMap(r.outputs, catalog);
          opt.textContent = unlocked ? label : "[Tier " + r.requiredMachineTier + "] " + label;
          opt.disabled = !unlocked;
          recipeSelect.appendChild(opt);
        }
        recipeSelect.value = machine.recipeId || "";
      }
    }

    const nearHub = isPlayerNearHub(state, localPlayer);
    const nearRocket = isPlayerNearRocketPad(state, localPlayer);
    const dynamicKey = [
      machine.recipeId || "",
      JSON.stringify(machine.inputBuffer || {}),
      JSON.stringify(machine.outputBuffer || {}),
      Object.keys(inv).sort().map((k) => k + ":" + inv[k]).join(","),
      isHub ? (nearHub ? "near" : "far") : "",
      isRocket ? (nearRocket ? "nearR" : "farR") : "",
      isHub ? JSON.stringify(state.goalProgress || {}) + "|" + JSON.stringify(state.goalRequired || {}) : ""
    ].join("|");

    if (this.lastInspectorDynamicKey === dynamicKey) {
      return;
    }
    this.lastInspectorDynamicKey = dynamicKey;
    clearChildren(dynamicBody);

    const cap = getMachineBufferCapacity(machine, mDef);
    const outEntries = machine.outputBuffer ? Object.entries(machine.outputBuffer).filter(([, v]) => v > 0) : [];
    const totalOut = outEntries.reduce((sum, [, qty]) => sum + qty, 0);

    if (isProcessor) {
      const activeRecipe = machine.recipeId ? catalog.recipesById[machine.recipeId] : null;
      if (activeRecipe && activeRecipe.inputs) {
        dynamicBody.appendChild(el("div", "inspector-section-label", "Feed Inputs from Personal Inventory"));
        for (const [itemId, reqQty] of Object.entries(activeRecipe.inputs)) {
          const itemDef = catalog.itemsById[itemId];
          const itemName = itemDef ? itemDef.name : itemId;
          const inBuf = (machine.inputBuffer && machine.inputBuffer[itemId]) || 0;
          const avail = inv[itemId] || 0;

          const row = el("div", "buffer-row");
          row.appendChild(el("span", "", itemName + " (Buf: " + inBuf + ", Inv: " + avail + ")"));
          const btnWrap = el("div", "goal-actions");

          const btnOne = el("button", "btn btn-secondary btn-xs", "+" + reqQty);
          btnOne.type = "button";
          btnOne.disabled = avail <= 0;
          btnOne.addEventListener("click", () => {
            if (this.callbacks.onDepositMachine) {
              this.callbacks.onDepositMachine(machine.x, machine.y, itemId, Math.min(avail, reqQty));
            }
          });

          const batch = Math.min(avail, reqQty * 5);
          const btnBatch = el("button", "btn btn-primary btn-xs", "+" + batch);
          btnBatch.type = "button";
          btnBatch.disabled = batch <= 0;
          btnBatch.addEventListener("click", () => {
            if (this.callbacks.onDepositMachine) {
              this.callbacks.onDepositMachine(machine.x, machine.y, itemId, batch);
            }
          });

          btnWrap.appendChild(btnOne);
          btnWrap.appendChild(btnBatch);
          row.appendChild(btnWrap);
          dynamicBody.appendChild(row);
        }
      }
    }

    if (isStorage) {
      const remainingCap = Math.max(0, cap - totalOut);
      dynamicBody.appendChild(el("div", "inspector-section-label", "Deposit from Personal Inventory"));
      const catalogItems = catalog && catalog.raw && Array.isArray(catalog.raw.items) ? catalog.raw.items : [];
      const depositCandidates = catalogItems.filter((it) => (inv[it.id] || 0) > 0);
      if (depositCandidates.length === 0) {
        dynamicBody.appendChild(el("div", "muted", "Personal inventory is empty."));
      } else {
        for (const item of depositCandidates) {
          const avail = inv[item.id] || 0;
          const row = el("div", "buffer-row");
          const left = el("div", "inv-left");
          const sw = el("span", "color-swatch");
          sw.style.backgroundColor = item.colorHex || "#94a3b8";
          left.appendChild(sw);
          left.appendChild(el("span", "", item.name + " (Inv: " + avail + ")"));
          row.appendChild(left);

          const btnWrap = el("div", "goal-actions");
          const btnOne = el("button", "btn btn-secondary btn-xs", "+1");
          btnOne.type = "button";
          btnOne.disabled = remainingCap <= 0 || avail <= 0;
          btnOne.addEventListener("click", () => {
            if (this.callbacks.onDepositMachine) {
              this.callbacks.onDepositMachine(machine.x, machine.y, item.id, 1);
            }
          });

          const maxDep = Math.min(avail, remainingCap);
          const btnAll = el("button", "btn btn-primary btn-xs", "All");
          btnAll.type = "button";
          btnAll.disabled = maxDep <= 0;
          btnAll.addEventListener("click", () => {
            if (this.callbacks.onDepositMachine && maxDep > 0) {
              this.callbacks.onDepositMachine(machine.x, machine.y, item.id, maxDep);
            }
          });

          btnWrap.appendChild(btnOne);
          btnWrap.appendChild(btnAll);
          row.appendChild(btnWrap);
          dynamicBody.appendChild(row);
        }
      }
    }

    if (cap > 0) {
      const capHeader = el("div", "buffer-cap-header");
      const bufTitle = isStorage ? "Stored Items" : (isHub ? "Hub Buffer" : "Output Buffer");
      capHeader.appendChild(el("div", "inspector-section-label", bufTitle));
      capHeader.appendChild(el("span", "buffer-cap-badge", "Buffer: " + totalOut + " / " + cap));
      dynamicBody.appendChild(capHeader);

      if (outEntries.length === 0) {
        dynamicBody.appendChild(el("div", "muted", isStorage ? "Container is empty." : "Buffer is empty."));
      } else {
        for (const [itemId, qty] of outEntries) {
          const itemDef = catalog.itemsById[itemId];
          const row = el("div", "buffer-row");
          const left = el("div", "inv-left");
          const sw = el("span", "color-swatch");
          sw.style.backgroundColor = (itemDef && itemDef.colorHex) || "#94a3b8";
          left.appendChild(sw);
          left.appendChild(el("span", "", (itemDef ? itemDef.name : itemId) + ": " + qty));
          row.appendChild(left);

          const btnWrap = el("div", "goal-actions");
          const btnTake1 = el("button", "btn btn-secondary btn-xs", "Take 1");
          btnTake1.type = "button";
          btnTake1.addEventListener("click", () => {
            if (this.callbacks.onCollectMachine) {
              this.callbacks.onCollectMachine(machine.x, machine.y, itemId, 1);
            }
          });

          const btnTakeAll = el("button", "btn btn-primary btn-xs", "Take All");
          btnTakeAll.type = "button";
          btnTakeAll.addEventListener("click", () => {
            if (this.callbacks.onCollectMachine) {
              this.callbacks.onCollectMachine(machine.x, machine.y, itemId, qty);
            }
          });

          btnWrap.appendChild(btnTake1);
          btnWrap.appendChild(btnTakeAll);
          row.appendChild(btnWrap);
          dynamicBody.appendChild(row);
        }
      }
    }

    if (isHub) {
      dynamicBody.appendChild(el("div", "inspector-section-label", "Goal Delivery"));
      if (!nearHub) {
        dynamicBody.appendChild(el("div", "hub-goal-warning", "Move within " + HUB_INTERACT_RANGE + " tiles of the Expedition Hub to deliver goal items."));
      }
      const goalReq = state.goalRequired || {};
      const goalProg = state.goalProgress || {};
      for (const [itemId, reqQty] of Object.entries(goalReq)) {
        const doneQty = goalProg[itemId] || 0;
        const avail = inv[itemId] || 0;
        const remaining = Math.max(0, reqQty - doneQty);
        const deliverMax = Math.min(avail, remaining);
        const itemDef = catalog.itemsById[itemId];
        const itemName = itemDef ? itemDef.name : itemId;

        const row = el("div", "buffer-row");
        row.appendChild(el("span", "", itemName + " (" + doneQty + "/" + reqQty + ", Inv: " + avail + ")"));
        const btnWrap = el("div", "goal-actions");

        if (remaining > 0) {
          const btnOne = el("button", "btn btn-secondary btn-xs", "+1");
          btnOne.type = "button";
          btnOne.disabled = !nearHub || avail <= 0;
          btnOne.addEventListener("click", () => {
            if (this.callbacks.onDeliverGoal) {
              this.callbacks.onDeliverGoal(itemId, 1);
            }
          });

          const btnDel = el("button", "btn btn-primary btn-xs", "Deliver");
          btnDel.type = "button";
          btnDel.disabled = !nearHub || deliverMax <= 0;
          btnDel.addEventListener("click", () => {
            if (this.callbacks.onDeliverGoal && deliverMax > 0) {
              this.callbacks.onDeliverGoal(itemId, deliverMax);
            }
          });

          btnWrap.appendChild(btnOne);
          btnWrap.appendChild(btnDel);
        } else {
          btnWrap.appendChild(el("span", "badge badge-you", "DONE"));
        }

        row.appendChild(btnWrap);
        dynamicBody.appendChild(row);
      }
    }

    if (isRocket) {
      dynamicBody.appendChild(el("div", "inspector-section-label", "Planetary Launch Control"));
      if (!nearRocket) {
        dynamicBody.appendChild(el("div", "hub-goal-warning", "Move within 5.5 tiles of the Rocket Launchpad to open the Star Chart."));
      }
      const launchBtn = el("button", "btn btn-primary btn-sm", "Open Star Chart & Travel");
      launchBtn.type = "button";
      launchBtn.disabled = !nearRocket;
      launchBtn.addEventListener("click", () => {
        if (this.callbacks.onOpenPlanetModal) {
          this.callbacks.onOpenPlanetModal();
        }
      });
      dynamicBody.appendChild(launchBtn);
    }

    const actions = el("div", "inspector-actions");
    if (cap > 0) {
      const collectBtn = el("button", "btn btn-primary btn-sm", "Collect All");
      collectBtn.type = "button";
      collectBtn.disabled = outEntries.length === 0;
      collectBtn.addEventListener("click", () => {
        if (this.callbacks.onCollectMachine) {
          this.callbacks.onCollectMachine(machine.x, machine.y);
        }
      });
      actions.appendChild(collectBtn);
    }

    if (!isHub) {
      const removeBtn = el("button", "btn btn-danger btn-sm", "Dismantle");
      removeBtn.type = "button";
      removeBtn.addEventListener("click", () => {
        if (this.callbacks.onRemoveMachine) {
          this.callbacks.onRemoveMachine(machine.x, machine.y);
        }
      });
      actions.appendChild(removeBtn);
    } else {
      actions.appendChild(el("span", "inspector-note", "Expedition Hub is permanent."));
    }
    dynamicBody.appendChild(actions);
  }
}

function prettyId(id) {
  const parts = String(id).split("_");
  return parts.map((p) => (p.length > 0 ? p.charAt(0).toUpperCase() + p.slice(1) : p)).join(" ");
}

function getStageShortLabel(state) {
  if (state.endlessWave && state.endlessWave > 0) {
    return "Endless " + state.endlessWave;
  }
  if (state.currentStageId === "final_goal") {
    return "Final Goal";
  }
  const id = state.currentStageId || "m1_1";
  return id.replace("m", "").replace("_", ".");
}

function describeStage(state, catalog) {
  const wave = state.endlessWave || 0;
  if (wave > 0) {
    const next = getEndlessWaveGoal(wave + 1);
    return {
      title: "Endless Wave " + wave,
      description: "Campaign complete! Keep delivering to scale ever-larger waves.",
      unlocksText: "Next: Wave " + (wave + 1) + " needs " + next.iron_plate + " Iron Plate and escalating parts."
    };
  }
  const stageId = state.currentStageId || "m1_1";
  if (stageId === "final_goal") {
    return {
      title: "Final Project Goal",
      description: FINAL_GOAL.description,
      unlocksText: "Completing this unlocks: Victory + Endless Scaling Waves."
    };
  }
  const ms = MILESTONES.find((m) => m.id === stageId) || null;
  if (!ms) {
    return { title: "Milestone " + stageId, description: "", unlocksText: "" };
  }
  const names = [];
  for (const u of ms.unlocks || []) {
    if (u === "final_goal") {
      names.push("Final Project Goal");
    } else if (u.indexOf("tier_") === 0) {
      names.push("Tier " + u.slice(5));
    } else {
      const def = catalog && catalog.machinesById ? catalog.machinesById[u] : null;
      names.push(def ? def.name : prettyId(u));
    }
  }
  return {
    title: "Milestone " + ms.name,
    description: ms.description,
    unlocksText: "Completing this unlocks: " + (names.length ? names.join(", ") : "next milestone") + "."
  };
}

function guideSection(parent, title) {
  const sec = el("div", "guide-section");
  sec.appendChild(el("h3", "", title));
  parent.appendChild(sec);
  return sec;
}

function guideKv(parent, key, text) {
  const row = el("div", "guide-kv-row");
  row.appendChild(el("span", "guide-kv-key", key));
  row.appendChild(el("span", "", text));
  parent.appendChild(row);
}

function guideTable(parent, headers, rows) {
  const table = el("table", "guide-table");
  const thead = el("thead", "");
  const hr = el("tr", "");
  for (const h of headers) {
    hr.appendChild(el("th", "", h));
  }
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = el("tbody", "");
  for (const row of rows) {
    const tr = el("tr", "");
    for (const cell of row) {
      tr.appendChild(el("td", "", cell));
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  parent.appendChild(table);
}

export function buildGuideContent(root, catalog) {
  clearChildren(root);

  const controls = guideSection(root, "Controls & Keybinds");
  const list = el("div", "guide-kv-list");
  guideKv(list, "WASD / Arrows", "Move your robot and reveal fog-of-war");
  guideKv(list, "Mouse Wheel", "Zoom in/out (14\u201364 px per tile)");
  guideKv(list, "Click Ore", "Mine an infinite vein (within 3.2 tiles)");
  guideKv(list, "Click / Drag", "Place machines; drag with a belt selected to lay lines");
  guideKv(list, "1 \u2013 9", "Select build hotkeys (see build bar)");
  guideKv(list, "R", "Rotate machine / belt output ports (N, E, S, W)");
  guideKv(list, "Click Machine", "Open Machine Inspector (recipe, feed, collect, dismantle)");
  guideKv(list, "C / Minimap", "Center camera on your robot / jump camera via minimap");
  guideKv(list, "H", "Toggle this Controls & Guide tab");
  guideKv(list, "Esc", "Clear build tool / selection / close guide");
  controls.appendChild(list);

  const systems = guideSection(root, "Game Systems & Math");
  const sysList = el("div", "guide-kv-list");
  guideKv(sysList, "Maps", "Small 200\u00b2, Medium 500\u00b2, Large 2000\u00b2 tiles");
  guideKv(sysList, "Mines", "Scarce but infinite \u221e \u2014 they never deplete");
  guideKv(sysList, "Purity", "Impure 0.5x / Normal 1x / Pure 2x extraction speed");
  guideKv(sysList, "Inventory", "Personal inventory per pilot; machines buffer up to 10 outputs until collected or belted");
  guideKv(sysList, "Expedition Hub", "Deploy your 3\u00d73 Hub at start to unlock Workbench crafting, Goal drop-off (\u2264 4.5 tiles), and a 200-item belt buffer");
  guideKv(sysList, "Storage", "Tiered containers: Mk1 (1\u00d71, 40), Mk2 (2\u00d72, 160), Mk3 (3\u00d73, 500) \u2014 deposit/withdraw via Inspector or belts");
  guideKv(sysList, "Scanner", "Resource Scanner in Factory tab shows compass direction & distance to nearest ore from tick 0");
  guideKv(sysList, "Workbench", "Stand within 4.5 tiles of the Expedition Hub or a Workbench for full manual crafting");
  guideKv(sysList, "Multi-tile", "2\u00d72 Smelter/Constructor (1 input), 3\u00d73 Assembler (2 inputs), 4\u00d74 Manufacturer (4 parallel inputs); cyan = rear inputs, amber = front output");
  guideKv(sysList, "Progression", "3 Tiers \u00d7 3 Milestones \u2192 Final Project Goal \u2192 Endless Scaling Waves");
  guideKv(sysList, "Save / Co-op", "Auto-save + .json export; 1\u20136 players across networks, join mid-game");
  systems.appendChild(sysList);
  guideTable(systems, ["Belt \\ Drill", "Drill Mk1", "Drill Mk2", "Drill Mk3"], [
    ["Belt Mk1 (2/s)", "2 items/s", "2 items/s", "2 items/s"],
    ["Belt Mk2 (5/s)", "2 items/s", "5 items/s", "5 items/s"],
    ["Belt Mk3 (10/s)", "2 items/s", "5 items/s", "10 items/s"]
  ]);
  systems.appendChild(el("div", "muted", "Throughput = min(Drill rate x purity, Belt rate). Drill Mk1-3 x Belt Mk1-3 yield 2 / 5 / 10 items/s."));

  const codex = guideSection(root, "Live Machine & Recipe Codex");
  if (!catalog || !catalog.raw) {
    codex.appendChild(el("div", "muted", "Codex loads once the game catalog is available."));
    return;
  }
  const machines = Array.isArray(catalog.raw.machines) ? catalog.raw.machines : [];
  for (const m of machines) {
    const fw = m.footprintW || 1;
    const fh = m.footprintH || 1;
    const speed = m.baseCycleMs ? (1000 / m.baseCycleMs).toFixed(1) + "/s" : "-";
    const item = el("div", "guide-codex-item");
    item.appendChild(el("strong", "", m.name + " (" + fw + "\u00d7" + fh + ", " + (m.category || "") + ", Tier " + (m.requiredMachineTier || 1) + ")"));
    const detailText = (m.storageCapacity || 0) > 0
      ? "Capacity: " + m.storageCapacity + " items \u00b7 Cost: " + formatCostMap(m.buildCost, catalog)
      : "Inputs: " + (m.inputCount || 0) + " \u00b7 Speed: " + speed + " \u00b7 Cost: " + formatCostMap(m.buildCost, catalog);
    item.appendChild(el("div", "muted", detailText));
    codex.appendChild(item);
    const recs = catalog.recipesByMachineId ? (catalog.recipesByMachineId[m.id] || []) : [];
    for (const r of recs) {
      codex.appendChild(el("div", "workbench-recipe-io", "  " + formatCostMap(r.inputs, catalog) + " \u2192 " + formatCostMap(r.outputs, catalog) + " (" + ((r.durationMs || 0) / 1000).toFixed(1) + "s)"));
    }
  }
  const manual = Array.isArray(catalog.raw.manualRecipes) ? catalog.raw.manualRecipes : [];
  if (manual.length > 0) {
    const item = el("div", "guide-codex-item");
    item.appendChild(el("strong", "", "Manual Crafting (Pocket & Workbench)"));
    codex.appendChild(item);
    for (const r of manual) {
      const tag = r.requiresWorkbench ? "[Workbench]" : "[Pocket]";
      codex.appendChild(el("div", "workbench-recipe-io", tag + " " + (r.name || r.id) + ": " + formatCostMap(r.inputs, catalog) + " \u2192 " + formatCostMap(r.outputs, catalog)));
    }
  }
}
