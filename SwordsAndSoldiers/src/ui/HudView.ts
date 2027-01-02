import {
  BASE_MANA_REGEN,
  LANE_WIDTH,
  MAX_WORKERS_PER_TEAM,
  PASSIVE_GOLD_PER_SEC,
  WORKER_BASE_CARRY,
  WORKER_MINE_TIME,
} from '../core/constants';
import { FACTION_THEMES, PALETTE } from '../core/palette';
import type { SimState, SpellDefinition, UnitDefinition } from '../core/types';
import {
  FACTIONS,
  getFactionSpells,
  getFactionTechTree,
  getFactionUnits,
  getTechDef,
} from '../data/factions';
import { getFactionCrestIcon, getSpellIcon, getUnitRoleIcon, renderIcon } from './icons';

export interface HudCallbacks {
  onTrainUnit: (unitId: string) => void;
  onSelectSpell: (spellId: string) => void;
  onToggleTech: () => void;
  onSnapCamera: (target: 'own' | 'frontline' | 'enemy') => void;
  onPause: () => void;
  onToggleMute: () => void;
  onToggleDebug: () => void;
  onCancelSpell: () => void;
  onMiniMapPan?: (worldX: number) => void;
}

interface UnitBtnRefs {
  def: UnitDefinition;
  button: HTMLButtonElement;
  cdWipe: HTMLElement;
  cdText: HTMLElement;
  lockOverlay: HTMLElement;
  workerBadge: HTMLElement | null;
  tooltipReq: HTMLElement | null;
}

interface SpellBtnRefs {
  def: SpellDefinition;
  button: HTMLButtonElement;
  cdWipe: HTMLElement;
  cdText: HTMLElement;
  lockOverlay: HTMLElement;
  tooltipReq: HTMLElement | null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const SHORT_DOCK_LABELS: Record<string, string> = {
  viking_worker: 'Miner',
  viking_berserker: 'Berserker',
  viking_axe_thrower: 'Axeman',
  viking_shieldbearer: 'Shield',
  viking_valkyrie: 'Valkyrie',
  viking_catapult: 'Catapult',
  aztec_worker: 'Gatherer',
  aztec_jaguar: 'Jaguar',
  aztec_blowgunner: 'Blowgun',
  aztec_necromancer: 'Necro',
  aztec_sun_giant: 'Sun Giant',
  aztec_totem_ram: 'Totem Ram',
  chinese_worker: 'Miner',
  chinese_monk: 'Monk',
  chinese_rocketeer: 'Rocketeer',
  chinese_ninja: 'Ninja',
  chinese_sage: 'Sage',
  chinese_cannon: 'Cannon',
  vik_heal: 'Mead',
  vik_rage: 'Rage',
  vik_frost: 'Frost',
  vik_lightning: 'Thor Bolt',
  vik_boulder: 'Avalanche',
  azt_heal: 'Sun Heal',
  azt_poison: 'Venom',
  azt_sacrifice: 'Offering',
  azt_skeletons: 'Grave Call',
  azt_boulder: 'Sunstone',
  chi_heal: 'Lotus',
  chi_slow: 'Rice Trap',
  chi_clone: 'Mirror',
  chi_fireworks: 'Barrage',
  chi_dragon: 'Dragon',
};

function shortDockLabel(id: string, fallbackName: string): string {
  if (SHORT_DOCK_LABELS[id]) return SHORT_DOCK_LABELS[id];
  if (fallbackName.length <= 10) return fallbackName;
  return `${fallbackName.slice(0, 9)}.`;
}

export class HudView {
  private readonly container: HTMLElement;
  private readonly callbacks: HudCallbacks;

  private mounted = false;
  private mountedPlayerFaction: string | null = null;
  private mountedEnemyFaction: string | null = null;
  private lastMuted: boolean | null = null;
  private lastArmedSpellId: string | null = null;

  // Cached dynamic DOM elements (never recreated per frame)
  private playerHpFill: HTMLElement | null = null;
  private playerHpText: HTMLElement | null = null;
  private playerTurretBadge: HTMLElement | null = null;
  private enemyHpFill: HTMLElement | null = null;
  private enemyHpText: HTMLElement | null = null;
  private enemyTurretBadge: HTMLElement | null = null;

  private goldValueEl: HTMLElement | null = null;
  private goldRegenEl: HTMLElement | null = null;
  private manaValueEl: HTMLElement | null = null;
  private manaRegenEl: HTMLElement | null = null;
  private manaFillEl: HTMLElement | null = null;
  private clockEl: HTMLElement | null = null;

  private radarCanvas: HTMLCanvasElement | null = null;
  private radarCtx: CanvasRenderingContext2D | null = null;
  private radarPointerDown = false;
  private viewportLeftWorld = 0;
  private viewportRightWorld = 1280;
  private hasExternalViewport = false;

  private muteBtn: HTMLButtonElement | null = null;
  private techBtn: HTMLButtonElement | null = null;
  private techBadgeEl: HTMLElement | null = null;

  private spellBannerEl: HTMLElement | null = null;
  private spellBannerIconEl: HTMLElement | null = null;
  private spellBannerNameEl: HTMLElement | null = null;

  private unitBtns: UnitBtnRefs[] = [];
  private spellBtns: SpellBtnRefs[] = [];

  private latestUnlockedTechs = new Set<string>();

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
  }

  public setViewportRange(leftWorldX: number, rightWorldX: number): void {
    this.viewportLeftWorld = Math.max(0, Math.min(LANE_WIDTH, leftWorldX));
    this.viewportRightWorld = Math.max(this.viewportLeftWorld + 80, Math.min(LANE_WIDTH, rightWorldX));
    this.hasExternalViewport = true;
  }

  public mount(state: SimState): void {
    const pTeam = state.teams[0];
    const eTeam = state.teams[1];
    const pFaction = FACTIONS[pTeam.faction];
    const eFaction = FACTIONS[eTeam.faction];
    const pTheme = FACTION_THEMES[pTeam.faction];
    const eTheme = FACTION_THEMES[eTeam.faction];
    const units = getFactionUnits(pTeam.faction);
    const spells = getFactionSpells(pTeam.faction);

    this.unmount();
    this.mounted = true;
    this.mountedPlayerFaction = pTeam.faction;
    this.mountedEnemyFaction = eTeam.faction;
    this.lastMuted = null;
    this.lastArmedSpellId = null;

    const root = document.createElement('div');
    root.className = 'hud-shell';
    root.style.setProperty('--faction-primary', pTheme.primary);
    root.style.setProperty('--faction-accent', pTheme.accent);
    root.style.setProperty('--enemy-primary', eTheme.primary);

    root.innerHTML = `
      <header class="hud-topbar" aria-label="Battlefield status">
        <div class="hud-base-block hud-base-player">
          <div class="hud-crest-ring" style="background:${pTheme.primary};">
            ${renderIcon(getFactionCrestIcon(pTeam.faction), 24)}
          </div>
          <div class="hud-base-meta">
            <div class="hud-base-row">
              <span class="hud-base-label">${escapeHtml(pFaction.name)}</span>
              <span class="hud-turret-pill is-hidden" data-role="player-turret" title="Watchtower Turret active">
                ${renderIcon('turret', 13)}
              </span>
              <span class="hud-hp-num" data-role="player-hp-text">1500 / 1500</span>
            </div>
            <div class="hud-hp-track">
              <div class="hud-hp-fill hud-hp-fill-player" data-role="player-hp-fill" style="background:${pTheme.primary};width:100%;"></div>
            </div>
          </div>
        </div>

        <div class="hud-resources" aria-label="Resources">
          <div class="hud-res-pill hud-res-gold" title="Gold treasury and income rate">
            ${renderIcon('gold', 20)}
            <div class="hud-res-stack">
              <span class="hud-res-val" data-role="gold-val">250</span>
              <span class="hud-res-rate" data-role="gold-rate">+2.5/s</span>
            </div>
          </div>
          <div class="hud-res-pill hud-res-mana" title="Spell mana pool and regeneration">
            ${renderIcon('mana', 20)}
            <div class="hud-res-stack">
              <div class="hud-mana-top">
                <span class="hud-res-val" data-role="mana-val">45/150</span>
                <span class="hud-res-rate" data-role="mana-rate">+4.5/s</span>
              </div>
              <div class="hud-mana-bar">
                <div class="hud-mana-fill" data-role="mana-fill" style="width:30%;"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="hud-center-radar">
          <div class="hud-clock-pill" title="Elapsed match time">
            ${renderIcon('clock', 15)}
            <span class="hud-clock-val" data-role="clock-val">00:00</span>
          </div>
          <div class="hud-radar-frame" title="Mini-Lane Radar — Click to pan camera">
            <canvas class="hud-radar-canvas" data-role="radar-canvas" width="440" height="52"></canvas>
          </div>
        </div>

        <div class="hud-base-block hud-base-enemy">
          <div class="hud-base-meta">
            <div class="hud-base-row">
              <span class="hud-hp-num" data-role="enemy-hp-text">1500 / 1500</span>
              <span class="hud-turret-pill is-hidden" data-role="enemy-turret" title="Enemy Watchtower Turret active">
                ${renderIcon('turret', 13)}
              </span>
              <span class="hud-base-label">${escapeHtml(eFaction.name)}</span>
            </div>
            <div class="hud-hp-track">
              <div class="hud-hp-fill hud-hp-fill-enemy" data-role="enemy-hp-fill" style="background:${eTheme.primary};width:100%;"></div>
            </div>
          </div>
          <div class="hud-crest-ring" style="background:${eTheme.primary};">
            ${renderIcon(getFactionCrestIcon(eTeam.faction), 24)}
          </div>
        </div>

        <div class="hud-util-group" aria-label="Match controls">
          <button type="button" class="hud-util-btn" data-action="mute" title="Toggle Audio" aria-label="Toggle Audio">
            ${renderIcon('volume', 18)}
          </button>
          <button type="button" class="hud-util-btn" data-action="debug" title="Sandbox & Debug Drawer (F9)" aria-label="Toggle Debug Drawer">
            ${renderIcon('gear', 18)}
          </button>
          <button type="button" class="hud-util-btn" data-action="pause" title="Pause Match (P / Esc)" aria-label="Pause Match">
            ${renderIcon('pause', 18)}
          </button>
        </div>
      </header>

      <div class="hud-spell-banner is-hidden" data-role="spell-banner" role="status" aria-live="polite">
        <span class="hud-spell-banner-icon" data-role="spell-banner-icon"></span>
        <span class="hud-spell-banner-copy">
          Click lane to cast <strong data-role="spell-banner-name">Spell</strong> — Right-Click / ESC to cancel
        </span>
        <button type="button" class="ss-btn ss-btn-sm ss-btn-crimson" data-action="cancel-spell">
          Cancel
        </button>
      </div>

      <footer class="hud-dock" aria-label="Command dock">
        <div class="hud-dock-section hud-unit-grid" data-role="unit-grid" role="group" aria-label="Train units"></div>

        <div class="hud-center-cluster">
          <button type="button" class="hud-tech-btn" data-action="tech" title="Open Tech Tree (Tab)">
            <span class="hud-hotkey-chip">Tab</span>
            <span class="hud-tech-badge is-hidden" data-role="tech-badge">0</span>
            <span class="hud-tech-icon">${renderIcon('tech', 24)}</span>
            <span class="hud-tech-label">Tech</span>
          </button>
          <div class="hud-snap-bar" role="group" aria-label="Camera quick snap">
            <button type="button" class="hud-snap-btn" data-snap="own" title="Snap to Own Base (Home)">
              ${renderIcon('baseOwn', 15)}
              <span>Base</span>
            </button>
            <button type="button" class="hud-snap-btn" data-snap="frontline" title="Snap to Frontline (Space)">
              ${renderIcon('frontline', 15)}
              <span>Front</span>
            </button>
            <button type="button" class="hud-snap-btn" data-snap="enemy" title="Snap to Enemy Base (End)">
              ${renderIcon('baseEnemy', 15)}
              <span>Enemy</span>
            </button>
          </div>
        </div>

        <div class="hud-dock-section hud-spell-grid" data-role="spell-grid" role="group" aria-label="Battle spells"></div>
      </footer>
    `;

    this.container.appendChild(root);

    // Cache topbar references
    this.playerHpFill = root.querySelector('[data-role="player-hp-fill"]');
    this.playerHpText = root.querySelector('[data-role="player-hp-text"]');
    this.playerTurretBadge = root.querySelector('[data-role="player-turret"]');
    this.enemyHpFill = root.querySelector('[data-role="enemy-hp-fill"]');
    this.enemyHpText = root.querySelector('[data-role="enemy-hp-text"]');
    this.enemyTurretBadge = root.querySelector('[data-role="enemy-turret"]');

    this.goldValueEl = root.querySelector('[data-role="gold-val"]');
    this.goldRegenEl = root.querySelector('[data-role="gold-rate"]');
    this.manaValueEl = root.querySelector('[data-role="mana-val"]');
    this.manaRegenEl = root.querySelector('[data-role="mana-rate"]');
    this.manaFillEl = root.querySelector('[data-role="mana-fill"]');
    this.clockEl = root.querySelector('[data-role="clock-val"]');

    this.radarCanvas = root.querySelector('[data-role="radar-canvas"]');
    this.radarCtx = this.radarCanvas ? this.radarCanvas.getContext('2d') : null;

    this.muteBtn = root.querySelector('[data-action="mute"]');
    this.techBtn = root.querySelector('[data-action="tech"]');
    this.techBadgeEl = root.querySelector('[data-role="tech-badge"]');

    this.spellBannerEl = root.querySelector('[data-role="spell-banner"]');
    this.spellBannerIconEl = root.querySelector('[data-role="spell-banner-icon"]');
    this.spellBannerNameEl = root.querySelector('[data-role="spell-banner-name"]');

    // Bind topbar utility buttons
    this.muteBtn?.addEventListener('click', () => this.callbacks.onToggleMute());
    root.querySelector('[data-action="debug"]')?.addEventListener('click', () => this.callbacks.onToggleDebug());
    root.querySelector('[data-action="pause"]')?.addEventListener('click', () => this.callbacks.onPause());
    root.querySelector('[data-action="cancel-spell"]')?.addEventListener('click', () => this.callbacks.onCancelSpell());
    this.techBtn?.addEventListener('click', () => this.callbacks.onToggleTech());

    // Bind camera snap bar
    root.querySelector('[data-snap="own"]')?.addEventListener('click', () => this.callbacks.onSnapCamera('own'));
    root.querySelector('[data-snap="frontline"]')?.addEventListener('click', () =>
      this.callbacks.onSnapCamera('frontline')
    );
    root.querySelector('[data-snap="enemy"]')?.addEventListener('click', () => this.callbacks.onSnapCamera('enemy'));

    // Bind mini-lane radar click & drag to pan
    if (this.radarCanvas) {
      const handleRadarPan = (e: PointerEvent): void => {
        if (!this.radarCanvas) return;
        const rect = this.radarCanvas.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        if (this.callbacks.onMiniMapPan) {
          this.callbacks.onMiniMapPan(pct * LANE_WIDTH);
        } else if (pct < 0.33) {
          this.callbacks.onSnapCamera('own');
        } else if (pct > 0.67) {
          this.callbacks.onSnapCamera('enemy');
        } else {
          this.callbacks.onSnapCamera('frontline');
        }
      };

      this.radarCanvas.addEventListener('pointerdown', (e) => {
        this.radarPointerDown = true;
        try {
          this.radarCanvas?.setPointerCapture(e.pointerId);
        } catch {
          // Safe fallback
        }
        handleRadarPan(e);
      });
      this.radarCanvas.addEventListener('pointermove', (e) => {
        if (this.radarPointerDown && this.callbacks.onMiniMapPan) {
          handleRadarPan(e);
        }
      });
      const stopRadarDrag = (): void => {
        this.radarPointerDown = false;
      };
      this.radarCanvas.addEventListener('pointerup', stopRadarDrag);
      this.radarCanvas.addEventListener('pointercancel', stopRadarDrag);
    }

    // Build 6 Unit Production Buttons once
    const unitGrid = root.querySelector('[data-role="unit-grid"]');
    this.unitBtns = [];
    if (unitGrid) {
      for (const unit of units) {
        const ref = this.createUnitButton(unit);
        unitGrid.appendChild(ref.button);
        this.unitBtns.push(ref);
      }
    }

    // Build 5 Spell Buttons once
    const spellGrid = root.querySelector('[data-role="spell-grid"]');
    this.spellBtns = [];
    if (spellGrid) {
      for (const spell of spells) {
        const ref = this.createSpellButton(spell);
        spellGrid.appendChild(ref.button);
        this.spellBtns.push(ref);
      }
    }
  }

  public unmount(): void {
    this.container.innerHTML = '';
    this.mounted = false;
    this.mountedPlayerFaction = null;
    this.mountedEnemyFaction = null;
    this.lastMuted = null;
    this.lastArmedSpellId = null;
    this.unitBtns = [];
    this.spellBtns = [];
    this.radarCanvas = null;
    this.radarCtx = null;
    this.radarPointerDown = false;
  }

  public update(
    state: SimState,
    selectedSpellId: string | null,
    muted: boolean,
    techOpen: boolean
  ): void {
    if (
      !this.mounted ||
      this.mountedPlayerFaction !== state.teams[0].faction ||
      this.mountedEnemyFaction !== state.teams[1].faction
    ) {
      this.mount(state);
    }

    const pTeam = state.teams[0];
    const eTeam = state.teams[1];
    this.latestUnlockedTechs = new Set(pTeam.unlockedTechs);

    // 1. Update Base HP bars & turret badges
    const pHp = Math.max(0, Math.ceil(pTeam.base.hp));
    const pMaxHp = Math.max(1, Math.ceil(pTeam.base.maxHp));
    const pPct = Math.max(0, Math.min(100, (pTeam.base.hp / pMaxHp) * 100));
    if (this.playerHpFill) this.playerHpFill.style.width = `${pPct.toFixed(1)}%`;
    if (this.playerHpText) this.playerHpText.textContent = `${pHp} / ${pMaxHp}`;
    this.playerTurretBadge?.classList.toggle('is-hidden', !pTeam.base.hasTurret);

    const eHp = Math.max(0, Math.ceil(eTeam.base.hp));
    const eMaxHp = Math.max(1, Math.ceil(eTeam.base.maxHp));
    const ePct = Math.max(0, Math.min(100, (eTeam.base.hp / eMaxHp) * 100));
    if (this.enemyHpFill) this.enemyHpFill.style.width = `${ePct.toFixed(1)}%`;
    if (this.enemyHpText) this.enemyHpText.textContent = `${eHp} / ${eMaxHp}`;
    this.enemyTurretBadge?.classList.toggle('is-hidden', !eTeam.base.hasTurret);

    // 2. Count player workers for income rate & worker cap pill
    let playerWorkers = 0;
    for (const u of state.units) {
      if (u.alive && u.team === 0 && u.worker) {
        playerWorkers += 1;
      }
    }

    const tripSeconds = WORKER_MINE_TIME / pTeam.miningSpeedMult + 6.4;
    const workerGoldPerSec =
      (playerWorkers * (WORKER_BASE_CARRY + pTeam.carryCapBonus)) / Math.max(1, tripSeconds);
    const totalGoldRate = PASSIVE_GOLD_PER_SEC + workerGoldPerSec;

    if (this.goldValueEl) this.goldValueEl.textContent = String(Math.floor(pTeam.gold));
    if (this.goldRegenEl) this.goldRegenEl.textContent = `+${totalGoldRate.toFixed(1)}/s`;

    const manaNow = Math.floor(pTeam.mana);
    const manaMax = Math.max(1, Math.floor(pTeam.maxMana));
    const manaRate = BASE_MANA_REGEN * pTeam.manaRegenMult;
    const manaPct = Math.max(0, Math.min(100, (pTeam.mana / manaMax) * 100));

    if (this.manaValueEl) this.manaValueEl.textContent = `${manaNow}/${manaMax}`;
    if (this.manaRegenEl) this.manaRegenEl.textContent = `+${manaRate.toFixed(1)}/s`;
    if (this.manaFillEl) this.manaFillEl.style.width = `${manaPct.toFixed(1)}%`;

    if (this.clockEl) this.clockEl.textContent = formatClock(state.elapsed);

    // 3. Mute button icon swap only when changed
    if (this.muteBtn && this.lastMuted !== muted) {
      this.lastMuted = muted;
      this.muteBtn.innerHTML = renderIcon(muted ? 'volumeMuted' : 'volume', 18);
      this.muteBtn.classList.toggle('is-muted', muted);
      this.muteBtn.setAttribute('aria-pressed', String(muted));
    }

    // 4. Tech button affordable badge & active state
    const techs = getFactionTechTree(pTeam.faction);
    let affordableCount = 0;
    for (const tech of techs) {
      if (this.latestUnlockedTechs.has(tech.id)) continue;
      if (tech.requires && !this.latestUnlockedTechs.has(tech.requires)) continue;
      if (pTeam.gold >= tech.cost) {
        affordableCount += 1;
      }
    }
    this.techBtn?.classList.toggle('is-open', techOpen);
    this.techBtn?.classList.toggle('has-upgrades', affordableCount > 0);
    this.techBtn?.setAttribute('aria-expanded', String(techOpen));
    if (this.techBadgeEl) {
      this.techBadgeEl.classList.toggle('is-hidden', affordableCount === 0);
      this.techBadgeEl.textContent = String(affordableCount);
    }

    // 5. Update 6 Unit Buttons
    for (const ref of this.unitBtns) {
      const def = ref.def;
      const isLocked = Boolean(def.requiresTech && !this.latestUnlockedTechs.has(def.requiresTech));
      const cd = Math.max(0, pTeam.unitCooldowns[def.id] ?? 0);
      const isCooling = cd > 0.04;
      const isWorkerCapped = def.role === 'worker' && playerWorkers >= MAX_WORKERS_PER_TEAM;
      const canAfford = pTeam.gold >= def.cost;

      ref.button.classList.toggle('is-locked', isLocked);
      ref.button.classList.toggle('is-cooling', isCooling);
      ref.button.classList.toggle('is-unaffordable', !isLocked && !isWorkerCapped && !canAfford);
      ref.button.classList.toggle('is-capped', !isLocked && isWorkerCapped);

      ref.lockOverlay.classList.toggle('is-hidden', !isLocked);

      if (isCooling && def.trainTime > 0) {
        const deg = Math.min(360, Math.max(0, (cd / def.trainTime) * 360));
        ref.cdWipe.style.setProperty('--cd-deg', `${deg.toFixed(1)}deg`);
        ref.cdWipe.classList.remove('is-hidden');
        ref.cdText.textContent = `${cd.toFixed(1)}s`;
      } else {
        ref.cdWipe.classList.add('is-hidden');
        ref.cdWipe.style.setProperty('--cd-deg', '0deg');
        ref.cdText.textContent = '';
      }

      if (ref.workerBadge) {
        ref.workerBadge.textContent = `${playerWorkers}/${MAX_WORKERS_PER_TEAM}`;
      }
      if (ref.tooltipReq) {
        ref.tooltipReq.classList.toggle('is-hidden', !isLocked);
      }
    }

    // 6. Update 5 Spell Buttons
    let armedSpell: SpellDefinition | null = null;
    for (const ref of this.spellBtns) {
      const def = ref.def;
      const isLocked = Boolean(def.requiresTech && !this.latestUnlockedTechs.has(def.requiresTech));
      const cd = Math.max(0, pTeam.spellCooldowns[def.id] ?? 0);
      const isCooling = cd > 0.04;
      const canAfford = pTeam.mana >= def.manaCost;
      const isArmed = selectedSpellId === def.id && !isLocked;

      if (isArmed) armedSpell = def;

      ref.button.classList.toggle('is-locked', isLocked);
      ref.button.classList.toggle('is-cooling', isCooling);
      ref.button.classList.toggle('is-unaffordable', !isLocked && !canAfford);
      ref.button.classList.toggle('is-armed', isArmed);
      ref.button.setAttribute('aria-pressed', String(isArmed));

      ref.lockOverlay.classList.toggle('is-hidden', !isLocked);

      if (isCooling && def.cooldown > 0) {
        const deg = Math.min(360, Math.max(0, (cd / def.cooldown) * 360));
        ref.cdWipe.style.setProperty('--cd-deg', `${deg.toFixed(1)}deg`);
        ref.cdWipe.classList.remove('is-hidden');
        ref.cdText.textContent = `${cd.toFixed(1)}s`;
      } else {
        ref.cdWipe.classList.add('is-hidden');
        ref.cdWipe.style.setProperty('--cd-deg', '0deg');
        ref.cdText.textContent = '';
      }

      if (ref.tooltipReq) {
        ref.tooltipReq.classList.toggle('is-hidden', !isLocked);
      }
    }

    // 7. Update Active Spell Targeting Banner
    if (this.spellBannerEl) {
      if (armedSpell) {
        this.spellBannerEl.classList.remove('is-hidden');
        if (this.lastArmedSpellId !== armedSpell.id) {
          this.lastArmedSpellId = armedSpell.id;
          if (this.spellBannerIconEl) {
            this.spellBannerIconEl.innerHTML = renderIcon(getSpellIcon(armedSpell), 20);
          }
          if (this.spellBannerNameEl) {
            this.spellBannerNameEl.textContent = armedSpell.name;
          }
        }
      } else {
        this.spellBannerEl.classList.add('is-hidden');
        this.lastArmedSpellId = null;
      }
    }

    // 8. Draw Mini-Lane Radar Strip
    this.drawRadar(state);
  }

  private createUnitButton(unit: UnitDefinition): UnitBtnRefs {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hud-cmd-btn hud-unit-btn';
    button.dataset.unitId = unit.id;

    const reqTech = unit.requiresTech ? getTechDef(unit.requiresTech) : null;
    const workerBadgeHtml =
      unit.role === 'worker' ? `<span class="hud-worker-cap" data-role="worker-cap">0/${MAX_WORKERS_PER_TEAM}</span>` : '';
    const reqTooltipHtml = reqTech
      ? `<div class="hud-tt-req" data-role="tt-req">${renderIcon('lock', 12)} Requires ${escapeHtml(reqTech.name)} (${reqTech.cost}g) — Click to open Tech</div>`
      : '';

    button.innerHTML = `
      <span class="hud-hotkey-chip">${escapeHtml(unit.hotkey)}</span>
      ${workerBadgeHtml}
      <span class="hud-cmd-icon">${renderIcon(getUnitRoleIcon(unit.role, unit.id), 26)}</span>
      <span class="hud-cmd-name">${escapeHtml(shortDockLabel(unit.id, unit.name))}</span>
      <span class="hud-cost-pill hud-cost-gold">
        ${renderIcon('gold', 13)}
        <span>${unit.cost}</span>
      </span>
      <span class="hud-lock-overlay is-hidden" data-role="lock">${renderIcon('lock', 20)}</span>
      <span class="hud-cd-wipe is-hidden" data-role="cd-wipe">
        <span class="hud-cd-text" data-role="cd-text"></span>
      </span>
      <div class="hud-tooltip" role="tooltip">
        <div class="hud-tt-head">
          <strong>${escapeHtml(unit.name)}</strong>
          <span class="hud-tt-role">${escapeHtml(unit.role.toUpperCase())}</span>
        </div>
        <p class="hud-tt-desc">${escapeHtml(unit.shortDesc)}</p>
        <div class="hud-tt-stats">
          <span>HP ${unit.maxHp}</span>
          <span>DMG ${unit.damage}</span>
          <span>RNG ${unit.attackRange}</span>
          <span>SPD ${unit.moveSpeed}</span>
        </div>
        ${reqTooltipHtml}
      </div>
    `;

    button.addEventListener('click', () => {
      if (unit.requiresTech && !this.latestUnlockedTechs.has(unit.requiresTech)) {
        this.callbacks.onToggleTech();
        return;
      }
      this.callbacks.onTrainUnit(unit.id);
    });

    return {
      def: unit,
      button,
      cdWipe: button.querySelector('[data-role="cd-wipe"]') as HTMLElement,
      cdText: button.querySelector('[data-role="cd-text"]') as HTMLElement,
      lockOverlay: button.querySelector('[data-role="lock"]') as HTMLElement,
      workerBadge: button.querySelector('[data-role="worker-cap"]'),
      tooltipReq: button.querySelector('[data-role="tt-req"]'),
    };
  }

  private createSpellButton(spell: SpellDefinition): SpellBtnRefs {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hud-cmd-btn hud-spell-btn';
    button.dataset.spellId = spell.id;

    const reqTech = spell.requiresTech ? getTechDef(spell.requiresTech) : null;
    const reqTooltipHtml = reqTech
      ? `<div class="hud-tt-req" data-role="tt-req">${renderIcon('lock', 12)} Requires ${escapeHtml(reqTech.name)} (${reqTech.cost}g) — Click to open Tech</div>`
      : '';

    button.innerHTML = `
      <span class="hud-hotkey-chip hud-hotkey-spell">${escapeHtml(spell.hotkey)}</span>
      <span class="hud-cmd-icon">${renderIcon(getSpellIcon(spell), 26)}</span>
      <span class="hud-cmd-name">${escapeHtml(shortDockLabel(spell.id, spell.name))}</span>
      <span class="hud-cost-pill hud-cost-mana">
        ${renderIcon('mana', 13)}
        <span>${spell.manaCost}</span>
      </span>
      <span class="hud-lock-overlay is-hidden" data-role="lock">${renderIcon('lock', 20)}</span>
      <span class="hud-cd-wipe is-hidden" data-role="cd-wipe">
        <span class="hud-cd-text" data-role="cd-text"></span>
      </span>
      <div class="hud-tooltip hud-tooltip-right" role="tooltip">
        <div class="hud-tt-head">
          <strong>${escapeHtml(spell.name)}</strong>
          <span class="hud-tt-role">CD ${spell.cooldown}s</span>
        </div>
        <p class="hud-tt-desc">${escapeHtml(spell.description)}</p>
        <div class="hud-tt-stats">
          <span>MANA ${spell.manaCost}</span>
          <span>RAD ${spell.radius}</span>
          <span>CAST ${spell.telegraphSec.toFixed(2)}s</span>
        </div>
        ${reqTooltipHtml}
      </div>
    `;

    button.addEventListener('click', () => {
      if (spell.requiresTech && !this.latestUnlockedTechs.has(spell.requiresTech)) {
        this.callbacks.onToggleTech();
        return;
      }
      if (this.lastArmedSpellId === spell.id) {
        this.callbacks.onCancelSpell();
        return;
      }
      this.callbacks.onSelectSpell(spell.id);
    });

    return {
      def: spell,
      button,
      cdWipe: button.querySelector('[data-role="cd-wipe"]') as HTMLElement,
      cdText: button.querySelector('[data-role="cd-text"]') as HTMLElement,
      lockOverlay: button.querySelector('[data-role="lock"]') as HTMLElement,
      tooltipReq: button.querySelector('[data-role="tt-req"]'),
    };
  }

  private drawRadar(state: SimState): void {
    const canvas = this.radarCanvas;
    const ctx = this.radarCtx;
    if (!canvas || !ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const laneW = state.laneWidth || LANE_WIDTH;
    const toX = (worldX: number): number => Math.max(6, Math.min(w - 6, (worldX / laneW) * w));

    ctx.clearRect(0, 0, w, h);

    // Sky & road background using locked 16-color palette
    ctx.fillStyle = PALETTE.slateNight;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = PALETTE.earthUmber;
    ctx.fillRect(0, h - 14, w, 14);

    ctx.fillStyle = PALETTE.meadowSage;
    ctx.fillRect(0, h - 17, w, 3);

    // Draw elevated split road branches
    if (state.splits.length > 0) {
      ctx.strokeStyle = PALETTE.meadowSage;
      ctx.lineWidth = 3;
      for (const seg of state.splits) {
        const sx1 = toX(seg.startX);
        const sx2 = toX(seg.endX);
        const midY = h - 30;
        ctx.beginPath();
        ctx.moveTo(sx1, h - 15);
        ctx.quadraticCurveTo(sx1 + 8, midY, sx1 + 16, midY);
        ctx.lineTo(sx2 - 16, midY);
        ctx.quadraticCurveTo(sx2 - 8, midY, sx2, h - 15);
        ctx.stroke();
      }
    }

    // Draw mines
    for (const mine of state.mines) {
      const mx = toX(mine.x);
      const my = mine.branch === 'upper' ? h - 29 : h - 14;
      ctx.fillStyle = PALETTE.sunGold;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mx, my - 10);
      ctx.lineTo(mx + 5, my);
      ctx.lineTo(mx - 5, my);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Draw tower pads (hollow parchment for empty, colored square for built)
    for (const pad of state.towerPads) {
      const px = toX(pad.x);
      const py = pad.branch === 'upper' ? h - 33 : h - 19;
      ctx.fillStyle =
        pad.owner === null
          ? PALETTE.slateNight
          : pad.owner === 0
            ? PALETTE.vikingCobalt
            : PALETTE.crimsonBanner;
      ctx.strokeStyle = pad.owner === null ? PALETTE.parchment : PALETTE.ink;
      ctx.lineWidth = 1.6;
      ctx.fillRect(px - 3.5, py - 8, 7, 10);
      ctx.strokeRect(px - 3.5, py - 8, 7, 10);
    }

    // Draw active spell zones
    for (const zone of state.zones) {
      const zx = toX(zone.x);
      const zr = Math.max(6, (zone.radius / laneW) * w);
      ctx.fillStyle =
        zone.kind === 'heal'
          ? 'rgba(73, 168, 107, 0.38)'
          : zone.kind === 'buff_aura'
            ? 'rgba(230, 168, 46, 0.38)'
            : 'rgba(125, 70, 150, 0.42)';
      ctx.fillRect(zx - zr, 8, zr * 2, h - 22);
    }

    // Draw bases
    const pColor = FACTION_THEMES[state.teams[0].faction].primary;
    const eColor = FACTION_THEMES[state.teams[1].faction].primary;

    const pBaseX = toX(state.teams[0].base.x);
    ctx.fillStyle = pColor;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.5;
    ctx.fillRect(pBaseX - 8, h - 35, 16, 22);
    ctx.strokeRect(pBaseX - 8, h - 35, 16, 22);

    const eBaseX = toX(state.teams[1].base.x);
    ctx.fillStyle = eColor;
    ctx.fillRect(eBaseX - 8, h - 35, 16, 22);
    ctx.strokeRect(eBaseX - 8, h - 35, 16, 22);

    // Draw alive units
    let rightmostPlayerX = state.teams[0].base.x + 240;
    for (const u of state.units) {
      if (!u.alive) continue;
      const ux = toX(u.x);
      const isPlayer = u.team === 0;
      if (isPlayer && !u.worker && u.x > rightmostPlayerX) {
        rightmostPlayerX = u.x;
      }

      const radius = u.worker ? 3.2 : 4.5;
      const baseUy = isPlayer ? h - 21 : h - 26;
      const uy = u.branch === 'upper' ? baseUy - 9 : baseUy;
      ctx.fillStyle = isPlayer ? PALETTE.frostIce : PALETTE.amberForge;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ux, uy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw rolling boulders
    for (const b of state.boulders) {
      if (!b.alive) continue;
      const bx = toX(b.x);
      const by = b.branch === 'upper' ? h - 32 : h - 23;
      ctx.fillStyle = PALETTE.parchment;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw camera viewport box
    let vxLeft = this.viewportLeftWorld;
    let vxRight = this.viewportRightWorld;
    if (!this.hasExternalViewport) {
      const center = Math.max(460, Math.min(laneW - 460, rightmostPlayerX));
      vxLeft = center - 560;
      vxRight = center + 560;
    }
    const rx1 = Math.max(2, (vxLeft / laneW) * w);
    const rx2 = Math.min(w - 2, (vxRight / laneW) * w);
    ctx.fillStyle = 'rgba(240, 226, 196, 0.14)';
    ctx.fillRect(rx1, 3, Math.max(20, rx2 - rx1), h - 6);
    ctx.strokeStyle = PALETTE.parchment;
    ctx.lineWidth = 2;
    ctx.strokeRect(rx1, 3, Math.max(20, rx2 - rx1), h - 6);
  }
}
