import { SEAT_COLORS, DIR_NAMES } from "./renderer.js";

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

function canAfford(costMap, sharedInventory) {
  if (!costMap) {
    return true;
  }
  for (const [itemId, qty] of Object.entries(costMap)) {
    const have = (sharedInventory && sharedInventory[itemId]) || 0;
    if (have < qty) {
      return false;
    }
  }
  return true;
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
  const drillTier = snapshot.drillTier || 1;
  const machineTier = snapshot.machineTier || 1;
  const exploredPct = computeExploredPctFromSnapshot(snapshot);
  return "Resumed Save: Mk" + drillTier + " Drill / Mk" + machineTier + " Grid \u00b7 " + exploredPct + "% Explored";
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

    this.dom = {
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
      hudPlayerCount: document.getElementById("hud-player-count"),
      hudDrillTier: document.getElementById("hud-drill-tier"),
      hudMachineTier: document.getElementById("hud-machine-tier"),
      hudExploredPct: document.getElementById("hud-explored-pct"),
      hudStatusToast: document.getElementById("hud-status-toast"),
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
      const drillTier = summary.drillTier || (snap && snap.drillTier) || 1;
      const machineTier = summary.machineTier || (snap && snap.machineTier) || 1;
      const exploredPct = typeof summary.exploredPct === "number"
        ? Math.round(summary.exploredPct)
        : computeExploredPctFromSnapshot(snap);
      const goalPct = typeof summary.goalPct === "number"
        ? Math.round(summary.goalPct)
        : computeGoalPctFromSnapshot(snap);
      const savedAt = formatTimestamp(slot.savedAt || slot.updatedAt || (snap && snap.savedAt));

      const metaText =
        savedAt +
        " \u00b7 Mk" + drillTier + " Drill / Mk" + machineTier + " Grid" +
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

      const nameSpan = el("span", "", p.name || ("Player " + (p.seat + 1)));
      li.appendChild(nameSpan);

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

  renderGameHud(state, catalog, uiState) {
    if (!state || !catalog) {
      return;
    }

    const players = Array.isArray(state.players) ? state.players : [];
    this.dom.hudRoomCode.textContent = state.roomCode || "-----";
    this.dom.hudPlayerCount.textContent = players.length + "/6";
    this.dom.hudDrillTier.textContent = "Mk" + (state.drillTier || 1);
    this.dom.hudMachineTier.textContent = "Mk" + (state.machineTier || 1);

    let exploredPct = 0;
    if (state.explored && state.explored.length > 0) {
      let count = 0;
      for (let i = 0; i < state.explored.length; i += 1) {
        if (state.explored[i] === 1) {
          count += 1;
        }
      }
      exploredPct = Math.round((count / state.explored.length) * 100);
    }
    this.dom.hudExploredPct.textContent = exploredPct + "%";

    this._renderGoalPanel(state, catalog);
    this._renderUpgradesPanel(state, catalog);
    this._renderInventoryPanel(state, catalog);
    this._renderPlayersPanel(state, uiState.localPlayerId);
    this._renderBuildBar(state, catalog, uiState);
    this._renderInspector(state, catalog, uiState);
  }

  _renderGoalPanel(state, catalog) {
    const container = this.dom.goalList;
    const required = state.goalRequired || {};
    const progress = state.goalProgress || {};
    const inv = state.sharedInventory || {};
    const entries = Object.entries(required);
    const keysSig = entries.map(([k]) => k).join("|");

    if (this.lastGoalKeysSig !== keysSig) {
      this.lastGoalKeysSig = keysSig;
      this.goalRowRefs.clear();
      clearChildren(container);

      this.goalBannerEl = el("div", "goal-banner hidden", "ORBITAL GOAL COMPLETE! PlanetForge Grid Operational.");
      container.appendChild(this.goalBannerEl);

      for (const [itemId] of entries) {
        const row = el("div", "goal-row");
        const top = el("div", "goal-row-top");
        const labelSpan = el("span", "", "");
        top.appendChild(labelSpan);

        const actions = el("div", "goal-actions");
        const rowRef = {
          itemId,
          labelSpan,
          btnOne: null,
          btnAll: null,
          doneBadge: null,
          fillEl: null,
          deliverMax: 0
        };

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
        rowRef.btnOne.disabled = avail <= 0;
        rowRef.btnAll.classList.remove("hidden");
        rowRef.btnAll.disabled = deliverMax <= 0;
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

  _renderUpgradesPanel(state, catalog) {
    const inv = state.sharedInventory || {};

    // Drill Upgrade
    const currDrill = catalog.drillTiersByTier[state.drillTier];
    const nextDrill = catalog.drillTiersByTier[(state.drillTier || 1) + 1];
    clearChildren(this.dom.drillUpgradeInfo);

    const drillTitle = el("div", "", "Drill: " + (currDrill ? currDrill.name : "Mk" + state.drillTier));
    this.dom.drillUpgradeInfo.appendChild(drillTitle);

    if (nextDrill) {
      this.dom.drillUpgradeInfo.appendChild(
        el("div", "muted", "Next: " + nextDrill.name + " (Ore Tier " + nextDrill.maxOreTier + ", Yield " + nextDrill.extractYield + ")")
      );
      this.dom.drillUpgradeInfo.appendChild(
        el("div", "cost-line", "Cost: " + formatCostMap(nextDrill.cost, catalog))
      );
      this.dom.btnUpgradeDrill.disabled = !canAfford(nextDrill.cost, inv);
      this.dom.btnUpgradeDrill.textContent = "Upgrade to Mk" + nextDrill.tier;
    } else {
      this.dom.drillUpgradeInfo.appendChild(el("div", "muted", "Maximum drill tier unlocked."));
      this.dom.btnUpgradeDrill.disabled = true;
      this.dom.btnUpgradeDrill.textContent = "Drill Maxed";
    }

    // Machine Upgrade
    const currMach = catalog.machineTiersByTier[state.machineTier];
    const nextMach = catalog.machineTiersByTier[(state.machineTier || 1) + 1];
    clearChildren(this.dom.machineUpgradeInfo);

    const machTitle = el("div", "", "Grid: " + (currMach ? currMach.name : "Mk" + state.machineTier) + " (" + (currMach ? currMach.speedMultiplier : 1) + "x)");
    this.dom.machineUpgradeInfo.appendChild(machTitle);

    if (nextMach) {
      this.dom.machineUpgradeInfo.appendChild(
        el("div", "muted", "Next: " + nextMach.name + " (" + nextMach.speedMultiplier + "x speed, Ore T" + nextMach.maxExtractorOreTier + ")")
      );
      this.dom.machineUpgradeInfo.appendChild(
        el("div", "cost-line", "Cost: " + formatCostMap(nextMach.cost, catalog))
      );
      this.dom.btnUpgradeMachine.disabled = !canAfford(nextMach.cost, inv);
      this.dom.btnUpgradeMachine.textContent = "Upgrade to Mk" + nextMach.tier;
    } else {
      this.dom.machineUpgradeInfo.appendChild(el("div", "muted", "Maximum machinery tier unlocked."));
      this.dom.btnUpgradeMachine.disabled = true;
      this.dom.btnUpgradeMachine.textContent = "Grid Maxed";
    }
  }

  _renderInventoryPanel(state, catalog) {
    const container = this.dom.inventoryList;
    clearChildren(container);

    const grid = el("div", "inventory-grid");
    const inv = state.sharedInventory || {};
    const items = Array.isArray(catalog.raw.items) ? catalog.raw.items : [];

    for (const item of items) {
      const qty = inv[item.id] || 0;
      const box = el("div", "inv-item");
      const left = el("div", "inv-left");
      const sw = el("span", "color-swatch");
      sw.style.backgroundColor = item.colorHex || "#94a3b8";
      left.appendChild(sw);
      left.appendChild(el("span", "inv-name", item.name));
      box.appendChild(left);
      box.appendChild(el("span", qty > 0 ? "inv-count" : "inv-count zero", String(qty)));
      grid.appendChild(box);
    }
    container.appendChild(grid);
  }

  _renderPlayersPanel(state, localPlayerId) {
    const container = this.dom.playersList;
    clearChildren(container);

    const players = Array.isArray(state.players) ? state.players : [];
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
    const machines = Array.isArray(catalog.raw.machines) ? catalog.raw.machines : [];
    const inv = state.sharedInventory || {};
    const mTier = state.machineTier || 1;
    const keyParts = [
      mTier,
      uiState.buildTool || "",
      uiState.buildDir,
      machines.map((m) => (canAfford(m.buildCost, inv) ? "1" : "0")).join("")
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
    handBtn.appendChild(el("div", "build-btn-title", "Interact / Drill"));
    handBtn.appendChild(el("div", "build-btn-cost", "Mine or Inspect"));
    handBtn.addEventListener("click", () => {
      if (this.callbacks.onSelectBuildTool) {
        this.callbacks.onSelectBuildTool(null);
      }
    });
    bar.appendChild(handBtn);

    for (let i = 0; i < machines.length; i += 1) {
      const m = machines[i];
      const unlocked = mTier >= m.requiredMachineTier;
      const affordable = canAfford(m.buildCost, inv);
      const isSelected = uiState.buildTool === m.id;

      const btn = el("button", isSelected ? "build-btn active" : "build-btn");
      btn.type = "button";
      btn.disabled = !unlocked;

      const title = el("div", "build-btn-title");
      const sw = el("span", "color-swatch");
      sw.style.backgroundColor = m.colorHex || "#94a3b8";
      title.appendChild(sw);
      title.appendChild(el("span", "", (i + 1) + ". " + m.name));
      btn.appendChild(title);

      const costText = unlocked
        ? formatCostMap(m.buildCost, catalog)
        : "Requires Grid Mk" + m.requiredMachineTier;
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

    const machines = Array.isArray(state.machines) ? state.machines : [];
    const machine = machines.find((m) => m.x === pos.x && m.y === pos.y);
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
    const inv = state.sharedInventory || {};
    const baseKey = machine.x + "|" + machine.y + "|" + machine.machineId + "|" + machine.dir;

    if (this.lastInspectorKey !== baseKey || !this.inspectorRefs) {
      this.lastInspectorKey = baseKey;
      this.lastInspectorRecipeKey = null;
      this.lastInspectorDynamicKey = null;
      clearChildren(container);

      const header = el("div", "inspector-header");
      header.appendChild(el("span", "", mDef ? mDef.name : machine.machineId));
      header.appendChild(el("span", "inspector-meta", "(" + machine.x + "," + machine.y + ") " + DIR_NAMES[machine.dir % 4]));
      container.appendChild(header);

      const statusEl = el("div", "inspector-status", "");
      container.appendChild(statusEl);

      let recipeSelect = null;
      if (mDef && mDef.category === "Processor") {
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

    if (recipeSelect) {
      const activeEl = document.activeElement;
      const selectFocused = activeEl === recipeSelect;
      const recipeKey = (machine.recipeId || "") + "|" + (state.machineTier || 1);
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
          const unlocked = (state.machineTier || 1) >= r.requiredMachineTier;
          const label = formatCostMap(r.inputs, catalog) + " -> " + formatCostMap(r.outputs, catalog);
          opt.textContent = unlocked ? label : "[Mk" + r.requiredMachineTier + "] " + label;
          opt.disabled = !unlocked;
          if (machine.recipeId === r.id) {
            opt.selected = true;
          }
          recipeSelect.appendChild(opt);
        }
        recipeSelect.value = machine.recipeId || "";
      }
    }

    const dynamicKey = [
      machine.recipeId || "",
      JSON.stringify(machine.inputBuffer || {}),
      JSON.stringify(machine.outputBuffer || {}),
      Object.keys(inv).map((k) => k + ":" + inv[k]).join(",")
    ].join("|");

    if (this.lastInspectorDynamicKey === dynamicKey) {
      return;
    }
    this.lastInspectorDynamicKey = dynamicKey;
    clearChildren(dynamicBody);

    if (mDef && mDef.category === "Processor") {
      const activeRecipe = machine.recipeId ? catalog.recipesById[machine.recipeId] : null;
      if (activeRecipe && activeRecipe.inputs) {
        dynamicBody.appendChild(el("div", "inspector-section-label", "Feed Inputs from Stockpile"));
        for (const [itemId, reqQty] of Object.entries(activeRecipe.inputs)) {
          const itemDef = catalog.itemsById[itemId];
          const itemName = itemDef ? itemDef.name : itemId;
          const inBuf = (machine.inputBuffer && machine.inputBuffer[itemId]) || 0;
          const avail = inv[itemId] || 0;

          const row = el("div", "buffer-row");
          row.appendChild(el("span", "", itemName + " (Buf: " + inBuf + ", Stock: " + avail + ")"));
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

    const outEntries = machine.outputBuffer ? Object.entries(machine.outputBuffer).filter(([, v]) => v > 0) : [];
    if (outEntries.length > 0) {
      dynamicBody.appendChild(el("div", "inspector-section-label", "Output Buffer"));
      for (const [itemId, qty] of outEntries) {
        const itemDef = catalog.itemsById[itemId];
        const row = el("div", "buffer-row");
        row.appendChild(el("span", "", (itemDef ? itemDef.name : itemId) + ": " + qty));
        dynamicBody.appendChild(row);
      }
    }

    const actions = el("div", "inspector-actions");
    const collectBtn = el("button", "btn btn-primary btn-sm", "Collect Output");
    collectBtn.type = "button";
    collectBtn.disabled = outEntries.length === 0;
    collectBtn.addEventListener("click", () => {
      if (this.callbacks.onCollectMachine) {
        this.callbacks.onCollectMachine(machine.x, machine.y);
      }
    });

    const removeBtn = el("button", "btn btn-danger btn-sm", "Dismantle");
    removeBtn.type = "button";
    removeBtn.addEventListener("click", () => {
      if (this.callbacks.onRemoveMachine) {
        this.callbacks.onRemoveMachine(machine.x, machine.y);
      }
    });

    actions.appendChild(collectBtn);
    actions.appendChild(removeBtn);
    dynamicBody.appendChild(actions);
  }
}
