import './styles/main.css';

import { AtlasManager } from './atlas/SpriteAtlas';
import { AudioEngine } from './audio/AudioEngine';
import { GROUND_Y, LEFT_BASE_X, MAX_ACCUM_SEC, SIM_DT } from './core/constants';
import type {
  AppScreen,
  DebugOptions,
  MatchConfig,
  StageDefinition,
  TeamId,
} from './core/types';
import { getFactionSpells, getFactionTowers, getFactionUnits, getSpellDef } from './data/factions';
import { getBranchOffsetY } from './data/maps';
import { getStageById } from './data/stages';
import { Camera } from './render/Camera';
import { WorldRenderer } from './render/WorldRenderer';
import { Simulation } from './sim/Simulation';
import { DebugDrawer } from './ui/DebugDrawer';
import { HudView } from './ui/HudView';
import { InputController } from './ui/InputController';
import { MenuScreens } from './ui/MenuScreens';
import { TechTreeModal } from './ui/TechTreeModal';

const PROGRESS_STORAGE_KEY = 'ss_completed_stages_v1';

function loadCompletedStages(): Set<string> {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
  } catch {
    // Ignore storage read failures in private browsing modes
  }
  return new Set();
}

function saveCompletedStages(stages: Set<string>): void {
  try {
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify([...stages]));
  } catch {
    // Ignore storage write failures
  }
}

function createStageMatchConfig(stage: StageDefinition): MatchConfig {
  return {
    mode: 'campaign',
    stageId: stage.id,
    playerFaction: stage.playerFaction,
    enemyFaction: stage.enemyFaction,
    biome: stage.biome,
    mapLayout: stage.mapLayout,
    mapSize: stage.mapSize,
    difficulty: stage.difficulty,
    seed: (Date.now() ^ (stage.number * 0x9e3779b1)) >>> 0,
    hasCenterMine: stage.hasCenterMine,
    enemyGoldBonus: stage.enemyGoldBonus,
    enemyBaseHpBonus: stage.enemyBaseHpBonus,
    enemyManaMult: stage.enemyManaMult,
    enemyPreUnlockedTechs: [...stage.enemyPreUnlockedTechs],
  };
}

class GameApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly atlasManager = new AtlasManager();
  private readonly camera = new Camera();
  private readonly renderer: WorldRenderer;
  private readonly audio = new AudioEngine();
  private readonly hud: HudView;
  private readonly techModal: TechTreeModal;
  private readonly menus: MenuScreens;
  private readonly debugDrawer: DebugDrawer;
  private readonly input: InputController;

  private screen: AppScreen = 'title';
  private sim: Simulation | null = null;
  private backdropSim: Simulation;
  private activeConfig: MatchConfig | null = null;
  private selectedSpellId: string | null = null;
  private selectedPadId: number | null = null;
  private towerPopoverEl: HTMLDivElement | null = null;
  private completedStages: Set<string> = loadCompletedStages();

  private readonly debugOptions: DebugOptions = {
    open: false,
    showHitboxes: false,
    showAtlasBounds: false,
    showGroundPlane: false,
    simSpeed: 1,
    aiDisabled: false,
  };

  private accumulator = 0;
  private lastTimestamp = 0;
  private backdropPanPhase = 0;
  private hudSyncCounter = 0;

  constructor() {
    const canvas = document.getElementById('game-canvas');
    const hudRoot = document.getElementById('hud-root');
    const modalRoot = document.getElementById('modal-root');
    const debugRoot = document.getElementById('debug-root');

    if (!(canvas instanceof HTMLCanvasElement) || !hudRoot || !modalRoot || !debugRoot) {
      throw new Error('Missing required Swords & Soldiers mount containers.');
    }

    this.canvas = canvas;
    this.renderer = new WorldRenderer(this.canvas, this.atlasManager, this.camera);

    // Live atmospheric demo battlefield behind Title / Skirmish / Campaign menus
    this.backdropSim = new Simulation({
      mode: 'skirmish',
      playerFaction: 'vikings',
      enemyFaction: 'aztecs',
      biome: 'fjord',
      difficulty: 'normal',
      seed: 20270101,
      hasCenterMine: true,
      playerIsAI: true,
    });
    // Pre-warm demo battle by 12 seconds so units are already marching across the lane
    for (let i = 0; i < 60 * 12; i++) {
      this.backdropSim.step(SIM_DT);
      this.backdropSim.drainEvents();
    }

    this.hud = new HudView(hudRoot, {
      onTrainUnit: (unitId) => this.handleTrainUnit(unitId),
      onSelectSpell: (spellId) => this.handleSelectSpell(spellId),
      onToggleTech: () => this.toggleTechModal(),
      onSnapCamera: (target) => this.snapCamera(target),
      onPause: () => this.togglePause(),
      onToggleMute: () => this.toggleMute(),
      onToggleDebug: () => this.toggleDebugDrawer(),
      onCancelSpell: () => this.clearSpellSelection(),
      onMiniMapPan: (worldX) => this.camera.snapTo(worldX),
    });

    this.techModal = new TechTreeModal(
      modalRoot,
      (techId) => this.handleUnlockTech(techId),
      () => this.closeTechModal()
    );

    this.menus = new MenuScreens(modalRoot, {
      onStartSkirmish: (config) => this.startMatch(config),
      onStartCampaignStage: (stage) => this.startMatch(createStageMatchConfig(stage)),
      onResume: () => this.resumeMatch(),
      onRestart: () => this.restartMatch(),
      onQuitToTitle: () => this.quitToTitle(),
      onNextCampaignStage: (stageId) => {
        const nextStage = getStageById(stageId);
        if (nextStage) {
          this.startMatch(createStageMatchConfig(nextStage));
        } else {
          this.quitToTitle();
        }
      },
    });

    this.debugDrawer = new DebugDrawer(debugRoot, this.debugOptions, {
      onSpawnUnit: (team, unitId) => this.handleDebugSpawn(team, unitId),
      onAddResources: (team, gold, mana) => this.handleDebugResources(team, gold, mana),
      onUnlockAll: (team) => this.handleDebugUnlockAll(team),
      onStepOneTick: () => this.stepSingleDebugTick(),
      onOptionsChange: (opts) => {
        Object.assign(this.debugOptions, opts);
        this.debugDrawer.render(this.sim?.state ?? null, this.atlasManager.getInfos());
      },
    });

    this.input = new InputController(this.canvas, this.camera, {
      onTrainHotkey: (index) => this.handleTrainByIndex(index),
      onSpellHotkey: (index) => this.handleSpellByIndex(index),
      onCastSpellAt: (worldX) => this.handleCastSelectedSpell(worldX),
      onCancelSpell: () => this.clearSpellSelection(),
      onToggleTech: () => this.toggleTechModal(),
      onTogglePause: () => this.handleEscapeOrPause(),
      onToggleDebug: () => this.toggleDebugDrawer(),
      onSnapOwnBase: () => this.snapCamera('own'),
      onSnapFrontline: () => this.snapCamera('frontline'),
      onSnapEnemyBase: () => this.snapCamera('enemy'),
      onUserGesture: () => this.audio.unlock(),
      onCanvasClickWorld: (worldX, worldY) => this.handleCanvasWorldClick(worldX, worldY),
    });

    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());

    this.camera.setLaneWidth(this.backdropSim.state.laneWidth);
    this.camera.jumpTo(this.backdropSim.state.laneWidth * 0.5);
    this.menus.renderScreen('title', null, this.completedStages);
    this.debugDrawer.render(null, this.atlasManager.getInfos());

    void this.atlasManager.loadAll('./assets').then(() => {
      this.debugDrawer.render(this.sim?.state ?? null, this.atlasManager.getInfos());
    });

    requestAnimationFrame((ts) => this.frame(ts));
  }

  private handleResize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, window.innerWidth);
    const height = Math.max(320, window.innerHeight);
    this.camera.setViewport(width, height);
    this.renderer.resize(width, height, dpr);
  }

  private startMatch(config: MatchConfig): void {
    this.audio.unlock();
    this.audio.playSfx('horn');

    this.activeConfig = { ...config, seed: config.seed || (Date.now() >>> 0) };
    this.sim = new Simulation(this.activeConfig);
    this.accumulator = 0;
    this.clearSpellSelection();
    this.closeTowerPopover();
    this.techModal.setOpen(false);
    this.renderer.reset();

    this.camera.setLaneWidth(this.sim.state.laneWidth);
    this.input.setLaneWidth(this.sim.state.laneWidth);

    this.screen = 'playing';
    this.camera.jumpTo(LEFT_BASE_X + 360);
    this.menus.renderScreen('playing', this.sim.state, this.completedStages);
    this.hud.mount(this.sim.state);
    this.hud.update(this.sim.state, this.selectedSpellId, this.audio.isMuted(), false);
    this.debugDrawer.render(this.sim.state, this.atlasManager.getInfos());
    this.audio.startMusic(config.playerFaction);
  }

  private resumeMatch(): void {
    if (!this.sim || this.screen !== 'paused') return;
    this.audio.unlock();
    this.audio.playSfx('click');
    this.screen = 'playing';
    this.menus.renderScreen('playing', this.sim.state, this.completedStages);
  }

  private restartMatch(): void {
    if (!this.activeConfig) {
      this.quitToTitle();
      return;
    }
    this.startMatch({
      ...this.activeConfig,
      seed: ((Date.now() ^ 0x5f3759df) >>> 0),
    });
  }

  private quitToTitle(): void {
    this.audio.playSfx('click');
    this.audio.stopMusic();
    this.clearSpellSelection();
    this.closeTowerPopover();
    this.techModal.setOpen(false);
    this.hud.unmount();
    this.sim = null;
    this.camera.setLaneWidth(this.backdropSim.state.laneWidth);
    this.screen = 'title';
    this.menus.renderScreen('title', null, this.completedStages);
    this.debugDrawer.render(null, this.atlasManager.getInfos());
  }

  private handleTrainUnit(unitId: string): void {
    if (!this.sim || this.screen !== 'playing') return;
    this.audio.unlock();

    const check = this.sim.canTrainUnit(0, unitId);
    if (!check.ok) {
      // If locked by tech, conveniently open Tech Tree so player can unlock it immediately
      if (check.reason && check.reason.toLowerCase().includes('tech')) {
        this.techModal.setOpen(true, this.sim.state);
        this.audio.playSfx('click');
      }
      return;
    }

    this.sim.enqueueCommand({ type: 'train_unit', team: 0, unitId });
    this.audio.playSfx('click');
  }

  private handleTrainByIndex(index: number): void {
    if (!this.sim || this.screen !== 'playing') return;
    const units = getFactionUnits(this.sim.state.teams[0].faction);
    const unit = units[index];
    if (unit) {
      this.handleTrainUnit(unit.id);
    }
  }

  private handleSelectSpell(spellId: string): void {
    if (!this.sim || this.screen !== 'playing') return;
    this.audio.unlock();

    if (this.selectedSpellId === spellId) {
      this.clearSpellSelection();
      this.audio.playSfx('click');
      return;
    }

    const check = this.sim.canCastSpell(0, spellId);
    if (!check.ok) {
      if (check.reason && check.reason.toLowerCase().includes('tech')) {
        this.techModal.setOpen(true, this.sim.state);
        this.audio.playSfx('click');
      }
      return;
    }

    const def = getSpellDef(spellId);
    this.closeTowerPopover();
    this.selectedSpellId = spellId;
    this.input.setSpellTargeting(spellId, def.radius);
    this.techModal.setOpen(false);
    this.audio.playSfx('click');
  }

  private handleSpellByIndex(index: number): void {
    if (!this.sim || this.screen !== 'playing') return;
    const spells = getFactionSpells(this.sim.state.teams[0].faction);
    const spell = spells[index];
    if (spell) {
      this.handleSelectSpell(spell.id);
    }
  }

  private handleCastSelectedSpell(worldX: number): void {
    if (!this.sim || this.screen !== 'playing' || !this.selectedSpellId) return;
    const spellId = this.selectedSpellId;
    const check = this.sim.canCastSpell(0, spellId);
    if (check.ok) {
      const laneWidth = this.sim.state.laneWidth;
      this.sim.enqueueCommand({
        type: 'cast_spell',
        team: 0,
        spellId,
        targetX: Math.max(80, Math.min(laneWidth - 80, worldX)),
      });
      this.audio.playSfx('spell');
    }
    this.clearSpellSelection();
  }

  private handleCanvasWorldClick(worldX: number, worldY: number): void {
    if (!this.sim || this.screen !== 'playing' || this.techModal.isOpen()) return;
    const state = this.sim.state;

    // 1. Check Player shield-arrow junction signposts (toggle upper/lower split route)
    for (const seg of state.splits) {
      const signX = seg.startX;
      const signY = GROUND_Y - 76;
      if (Math.abs(worldX - signX) <= 44 && Math.abs(worldY - signY) <= 58) {
        this.sim.enqueueCommand({ type: 'toggle_fork', team: 0, splitId: seg.id });
        this.audio.playSfx('click');
        this.closeTowerPopover();
        return;
      }
    }

    // 2. Check empty Tower Pads (open 2-tower faction build popover)
    for (const pad of state.towerPads) {
      if (pad.owner !== null) continue;
      const padY = GROUND_Y + getBranchOffsetY(pad.x, pad.branch, state.splits) - 34;
      if (Math.abs(worldX - pad.x) <= 46 && Math.abs(worldY - padY) <= 52) {
        this.openTowerPopover(pad.id);
        this.audio.playSfx('click');
        return;
      }
    }

    this.closeTowerPopover();
  }

  private openTowerPopover(padId: number): void {
    if (!this.sim) return;
    this.selectedPadId = padId;
    if (!this.towerPopoverEl) {
      const el = document.createElement('div');
      el.className = 'tower-build-popover';
      const hudRoot = document.getElementById('hud-root');
      (hudRoot ?? document.body).appendChild(el);
      this.towerPopoverEl = el;
    }

    const towers = getFactionTowers(this.sim.state.teams[0].faction);
    this.towerPopoverEl.innerHTML = `
      <div class="tower-pop-head">
        <strong>Build Tower</strong>
        <button type="button" class="tower-pop-close" data-action="close" aria-label="Close">×</button>
      </div>
      <div class="tower-pop-list">
        ${towers
          .map((t) => {
            const check = this.sim!.canBuildTower(0, padId, t.id);
            return `
              <button
                type="button"
                class="tower-pop-btn ${check.ok ? '' : 'is-disabled'}"
                data-build-tower="${t.id}"
                title="${check.reason ?? t.shortDesc}"
              >
                <div class="tower-pop-btn-row">
                  <strong>${t.name}</strong>
                  <span class="tower-pop-cost">${t.cost}g</span>
                </div>
                <span class="tower-pop-desc">${t.shortDesc}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;

    this.towerPopoverEl.querySelector('[data-action="close"]')?.addEventListener('click', () => {
      this.closeTowerPopover();
    });
    this.towerPopoverEl.querySelectorAll<HTMLButtonElement>('[data-build-tower]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const towerDefId = btn.dataset.buildTower;
        if (!towerDefId || !this.sim || this.selectedPadId === null) return;
        if (this.sim.canBuildTower(0, this.selectedPadId, towerDefId).ok) {
          this.sim.enqueueCommand({
            type: 'build_tower',
            team: 0,
            padId: this.selectedPadId,
            towerDefId,
          });
          this.audio.playSfx('unlock');
          this.closeTowerPopover();
        }
      });
    });

    this.towerPopoverEl.classList.remove('is-hidden');
    this.positionTowerPopover();
  }

  private positionTowerPopover(): void {
    if (!this.towerPopoverEl || this.selectedPadId === null || !this.sim) return;
    const pad = this.sim.state.towerPads.find((p) => p.id === this.selectedPadId);
    if (!pad || pad.owner !== null) {
      this.closeTowerPopover();
      return;
    }
    const padY = GROUND_Y + getBranchOffsetY(pad.x, pad.branch, this.sim.state.splits) - 68;
    const screen = this.camera.worldToScreen(pad.x, padY);
    const popW = 248;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, screen.x - popW * 0.5));
    const top = Math.max(84, Math.min(window.innerHeight - 250, screen.y - 165));
    this.towerPopoverEl.style.left = `${left}px`;
    this.towerPopoverEl.style.top = `${top}px`;
  }

  private closeTowerPopover(): void {
    this.selectedPadId = null;
    if (this.towerPopoverEl) {
      this.towerPopoverEl.classList.add('is-hidden');
    }
  }

  private clearSpellSelection(): void {
    this.selectedSpellId = null;
    this.input.setSpellTargeting(null, 0);
  }

  private handleUnlockTech(techId: string): void {
    if (!this.sim || this.screen !== 'playing') return;
    this.audio.unlock();
    const check = this.sim.canUnlockTech(0, techId);
    if (!check.ok) return;
    this.sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId });
    this.audio.playSfx('unlock');
  }

  private toggleTechModal(): void {
    if (!this.sim || this.screen !== 'playing') return;
    this.audio.unlock();
    const nextOpen = !this.techModal.isOpen();
    if (nextOpen) {
      this.clearSpellSelection();
    }
    this.techModal.setOpen(nextOpen, this.sim.state);
    this.audio.playSfx('click');
  }

  private closeTechModal(): void {
    if (!this.techModal.isOpen()) return;
    this.techModal.setOpen(false);
    this.audio.playSfx('click');
  }

  private handleEscapeOrPause(): void {
    if (this.selectedPadId !== null) {
      this.closeTowerPopover();
      return;
    }
    if (this.selectedSpellId) {
      this.clearSpellSelection();
      return;
    }
    if (this.techModal.isOpen()) {
      this.closeTechModal();
      return;
    }
    this.togglePause();
  }

  private togglePause(): void {
    if (!this.sim) return;
    this.audio.unlock();
    if (this.screen === 'playing') {
      this.screen = 'paused';
      this.clearSpellSelection();
      this.techModal.setOpen(false);
      this.menus.renderScreen('paused', this.sim.state, this.completedStages);
      this.audio.playSfx('click');
    } else if (this.screen === 'paused') {
      this.resumeMatch();
    }
  }

  private toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted());
  }

  private toggleDebugDrawer(): void {
    this.debugOptions.open = !this.debugOptions.open;
    this.debugDrawer.render(this.sim?.state ?? null, this.atlasManager.getInfos());
  }

  private snapCamera(target: 'own' | 'frontline' | 'enemy'): void {
    if (!this.sim) return;
    if (target === 'own') {
      this.camera.snapTo(LEFT_BASE_X + 320);
    } else if (target === 'enemy') {
      this.camera.snapTo(this.sim.state.teams[1].base.x - 320);
    } else {
      this.camera.snapTo(this.sim.getFrontlineX());
    }
  }

  private handleDebugSpawn(team: TeamId, unitId: string): void {
    if (!this.sim) return;
    this.sim.enqueueCommand({ type: 'debug_spawn', team, unitId });
  }

  private handleDebugResources(team: TeamId, gold: number, mana: number): void {
    if (!this.sim) return;
    this.sim.enqueueCommand({ type: 'debug_resources', team, gold, mana });
  }

  private handleDebugUnlockAll(team: TeamId): void {
    if (!this.sim) return;
    this.sim.enqueueCommand({ type: 'debug_unlock_all', team });
  }

  private stepSingleDebugTick(): void {
    if (!this.sim) return;
    this.sim.step(SIM_DT, this.debugOptions.aiDisabled);
    const events = this.sim.drainEvents();
    this.renderer.consumeEvents(events);
    this.audio.consumeEvents(events, this.camera.x);
    this.checkMatchConclusion();
    this.hud.update(this.sim.state, this.selectedSpellId, this.audio.isMuted(), this.techModal.isOpen());
    this.debugDrawer.render(this.sim.state, this.atlasManager.getInfos());
  }

  private checkMatchConclusion(): void {
    if (!this.sim || this.screen !== 'playing') return;
    const winner = this.sim.state.winner;
    if (winner === null) return;

    this.clearSpellSelection();
    this.techModal.setOpen(false);
    this.audio.stopMusic();

    if (winner === 0) {
      this.screen = 'victory';
      this.audio.playSfx('victory');
      if (this.sim.state.config.mode === 'campaign' && this.sim.state.config.stageId) {
        this.completedStages.add(this.sim.state.config.stageId);
        saveCompletedStages(this.completedStages);
      }
    } else {
      this.screen = 'defeat';
      this.audio.playSfx('defeat');
    }

    this.menus.renderScreen(this.screen, this.sim.state, this.completedStages);
  }

  private computeCombatIntensity(sim: Simulation): number {
    let attackingCount = 0;
    for (const u of sim.state.units) {
      if (u.alive && !u.worker && (u.state === 'attack' || u.state === 'knockback')) {
        attackingCount += 1;
      }
    }
    return Math.min(1, attackingCount / 8);
  }

  private frame(timestamp: number): void {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = timestamp;
    }
    const rawDt = Math.min(MAX_ACCUM_SEC, Math.max(0, (timestamp - this.lastTimestamp) / 1000));
    this.lastTimestamp = timestamp;

    if (this.sim && (this.screen === 'playing' || this.screen === 'paused' || this.screen === 'victory' || this.screen === 'defeat')) {
      if (this.screen === 'playing') {
        const hitstopped = this.renderer.isHitstopped();
        if (!hitstopped) {
          this.accumulator += rawDt * this.debugOptions.simSpeed;
          let steps = 0;
          const maxStepsPerFrame = Math.ceil(6 * Math.max(1, this.debugOptions.simSpeed));
          while (this.accumulator >= SIM_DT && steps < maxStepsPerFrame && this.sim.state.winner === null) {
            this.sim.step(SIM_DT, this.debugOptions.aiDisabled);
            const events = this.sim.drainEvents();
            this.renderer.consumeEvents(events);
            this.audio.consumeEvents(events, this.camera.x);
            this.accumulator -= SIM_DT;
            steps += 1;
            if (events.some((ev) => ev.type === 'hitstop')) {
              break;
            }
          }
          if (this.accumulator > SIM_DT * 4) {
            this.accumulator = 0;
          }
        }

        this.checkMatchConclusion();
        this.audio.setCombatIntensity(this.computeCombatIntensity(this.sim));

        const panAxis = this.techModal.isOpen() ? 0 : this.input.getPanAxis();
        this.camera.update(rawDt, panAxis);
        this.renderer.tickPresentation(rawDt, this.sim.state.config.biome);

        const bounds = this.camera.getVisibleBounds();
        this.hud.setViewportRange(bounds.left, bounds.right);
        this.hud.update(this.sim.state, this.selectedSpellId, this.audio.isMuted(), this.techModal.isOpen());

        if (this.techModal.isOpen()) {
          this.techModal.update(this.sim.state);
        }
        this.hudSyncCounter += 1;
        if (this.debugOptions.open && this.hudSyncCounter % 10 === 0) {
          this.debugDrawer.render(this.sim.state, this.atlasManager.getInfos());
        }
        if (this.selectedPadId !== null) {
          this.positionTowerPopover();
        }
      } else {
        // Paused / Victory / Defeat: keep camera gentle & presentation alive without advancing simulation
        this.camera.update(rawDt, 0);
        this.renderer.tickPresentation(rawDt * 0.2, this.sim.state.config.biome);
      }

      this.renderer.render(
        this.sim.state,
        this.debugOptions,
        this.input.getSpellReticle(),
        this.selectedPadId
      );
    } else {
      // Title / Skirmish / Campaign animated background diorama
      this.backdropPanPhase += rawDt * 0.14;
      this.accumulator += rawDt;
      while (this.accumulator >= SIM_DT) {
        if (this.backdropSim.state.winner !== null) {
          this.backdropSim = new Simulation({
            mode: 'skirmish',
            playerFaction: 'vikings',
            enemyFaction: 'aztecs',
            biome: 'fjord',
            difficulty: 'normal',
            seed: (this.backdropSim.state.seed + 7919) >>> 0,
            hasCenterMine: true,
            playerIsAI: true,
          });
        }
        this.backdropSim.step(SIM_DT);
        const events = this.backdropSim.drainEvents();
        this.renderer.consumeEvents(events);
        this.accumulator -= SIM_DT;
      }

      const targetX = this.backdropSim.state.laneWidth * 0.5 + Math.sin(this.backdropPanPhase) * 680;
      this.camera.snapTo(targetX);
      this.camera.update(rawDt, 0);
      this.renderer.tickPresentation(rawDt, this.backdropSim.state.config.biome);
      this.renderer.render(this.backdropSim.state, this.debugOptions, null);
    }

    requestAnimationFrame((ts) => this.frame(ts));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameApp();
});
