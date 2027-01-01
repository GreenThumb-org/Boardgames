import type { LoadedAtlasInfo } from '../atlas/types';
import type { DebugOptions, FactionId, SimState, TeamId } from '../core/types';
import { FACTIONS, UNITS } from '../data/factions';
import { renderIcon } from './icons';

export interface DebugCallbacks {
  onSpawnUnit: (team: TeamId, unitId: string) => void;
  onAddResources: (team: TeamId, gold: number, mana: number) => void;
  onUnlockAll: (team: TeamId) => void;
  onStepOneTick: () => void;
  onOptionsChange: (opts: DebugOptions) => void;
}

const SPEED_PRESETS: readonly number[] = [0.25, 0.5, 1, 2, 4];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class DebugDrawer {
  private readonly options: DebugOptions;
  private readonly callbacks: DebugCallbacks;
  private readonly drawerEl: HTMLElement;

  private selectedTeam: TeamId = 0;
  private lastSpawnFaction: FactionId | null = null;
  private lastAtlasSignature = '';

  // Cached DOM references (built once)
  private speedBtns: { speed: number; el: HTMLButtonElement }[] = [];
  private aiDisableInput: HTMLInputElement;
  private hitboxInput: HTMLInputElement;
  private atlasBoundsInput: HTMLInputElement;
  private groundPlaneInput: HTMLInputElement;
  private teamBtn0: HTMLButtonElement;
  private teamBtn1: HTMLButtonElement;
  private unitSelect: HTMLSelectElement;
  private simTelemetryEl: HTMLElement;
  private atlasListEl: HTMLElement;
  private sandboxControlsWrap: HTMLElement;

  constructor(container: HTMLElement, options: DebugOptions, callbacks: DebugCallbacks) {
    this.options = options;
    this.callbacks = callbacks;

    this.drawerEl = document.createElement('aside');
    this.drawerEl.className = 'debug-drawer is-closed';
    this.drawerEl.setAttribute('aria-label', 'Sandbox and debug drawer');

    const speedButtonsHtml = SPEED_PRESETS.map(
      (spd) => `<button type="button" class="debug-speed-btn" data-speed="${spd}">${spd}x</button>`
    ).join('');

    this.drawerEl.innerHTML = `
      <header class="debug-header">
        <div class="debug-title-group">
          ${renderIcon('gear', 18)}
          <h3>Sandbox &amp; Debug</h3>
          <kbd class="debug-key-tag">F9</kbd>
        </div>
        <button type="button" class="debug-close-btn" data-action="close" aria-label="Close Debug Drawer">
          ${renderIcon('close', 15)}
        </button>
      </header>

      <div class="debug-scroll-body">
        <section class="debug-section">
          <h4>Simulation Speed</h4>
          <div class="debug-speed-row" data-role="speed-row">${speedButtonsHtml}</div>
          <div class="debug-inline-actions">
            <button type="button" class="ss-btn ss-btn-sm ss-btn-wood debug-step-btn" data-action="step">
              ${renderIcon('step', 14)}
              <span>Step +1 Tick</span>
            </button>
            <label class="debug-check-row debug-check-compact">
              <input type="checkbox" data-opt="aiDisabled" />
              <span>Disable AI</span>
            </label>
          </div>
          <div class="debug-telemetry" data-role="telemetry">No active match</div>
        </section>

        <section class="debug-section">
          <h4>Render Overlays</h4>
          <label class="debug-check-row">
            <input type="checkbox" data-opt="showHitboxes" />
            <span>Hitboxes &amp; Attack Ranges</span>
          </label>
          <label class="debug-check-row">
            <input type="checkbox" data-opt="showAtlasBounds" />
            <span>Atlas Sprite Bounds</span>
          </label>
          <label class="debug-check-row">
            <input type="checkbox" data-opt="showGroundPlane" />
            <span>Ground Plane &amp; Anchors</span>
          </label>
        </section>

        <section class="debug-section" data-role="sandbox-section">
          <h4>Sandbox Cheats</h4>
          <div class="debug-team-toggle" role="group" aria-label="Target team">
            <button type="button" class="debug-team-btn is-active" data-team="0">Player (Team 0)</button>
            <button type="button" class="debug-team-btn" data-team="1">Enemy (Team 1)</button>
          </div>

          <div class="debug-cheat-grid">
            <button type="button" class="ss-btn ss-btn-sm ss-btn-gold" data-action="add-res">
              +500 Gold / +100 Mana
            </button>
            <button type="button" class="ss-btn ss-btn-sm ss-btn-cobalt" data-action="unlock-all">
              Unlock All Tech
            </button>
          </div>

          <div class="debug-spawn-row">
            <select class="debug-select" data-role="unit-select" aria-label="Unit to spawn"></select>
            <button type="button" class="ss-btn ss-btn-sm ss-btn-wood" data-action="spawn-unit">
              Spawn
            </button>
          </div>
        </section>

        <section class="debug-section">
          <h4>Atlas Diagnostics</h4>
          <div class="debug-atlas-list" data-role="atlas-list">
            <p class="debug-empty">No atlases reported yet.</p>
          </div>
        </section>
      </div>
    `;

    container.appendChild(this.drawerEl);

    // Cache controls
    this.speedBtns = SPEED_PRESETS.map((speed) => ({
      speed,
      el: this.drawerEl.querySelector<HTMLButtonElement>(`[data-speed="${speed}"]`)!,
    }));
    this.aiDisableInput = this.drawerEl.querySelector<HTMLInputElement>('[data-opt="aiDisabled"]')!;
    this.hitboxInput = this.drawerEl.querySelector<HTMLInputElement>('[data-opt="showHitboxes"]')!;
    this.atlasBoundsInput = this.drawerEl.querySelector<HTMLInputElement>('[data-opt="showAtlasBounds"]')!;
    this.groundPlaneInput = this.drawerEl.querySelector<HTMLInputElement>('[data-opt="showGroundPlane"]')!;
    this.teamBtn0 = this.drawerEl.querySelector<HTMLButtonElement>('[data-team="0"]')!;
    this.teamBtn1 = this.drawerEl.querySelector<HTMLButtonElement>('[data-team="1"]')!;
    this.unitSelect = this.drawerEl.querySelector<HTMLSelectElement>('[data-role="unit-select"]')!;
    this.simTelemetryEl = this.drawerEl.querySelector<HTMLElement>('[data-role="telemetry"]')!;
    this.atlasListEl = this.drawerEl.querySelector<HTMLElement>('[data-role="atlas-list"]')!;
    this.sandboxControlsWrap = this.drawerEl.querySelector<HTMLElement>('[data-role="sandbox-section"]')!;

    this.bindEvents();
    this.populateUnitSelect('vikings');
    this.syncOptionControls();
  }

  public render(state: SimState | null, atlasInfos: LoadedAtlasInfo[]): void {
    this.drawerEl.classList.toggle('is-closed', !this.options.open);
    this.drawerEl.setAttribute('aria-hidden', String(!this.options.open));

    if (!this.options.open) return;

    this.syncOptionControls();

    // Sync telemetry & sandbox controls
    const hasMatch = state !== null;
    this.sandboxControlsWrap.classList.toggle('is-disabled', !hasMatch);

    if (state) {
      let aliveUnits = 0;
      for (const u of state.units) {
        if (u.alive) aliveUnits += 1;
      }
      this.simTelemetryEl.textContent = `Tick ${state.tick} | ${state.elapsed.toFixed(1)}s | Units ${aliveUnits} | Proj ${state.projectiles.length}`;

      const targetFaction = state.teams[this.selectedTeam].faction;
      if (this.lastSpawnFaction !== targetFaction) {
        this.populateUnitSelect(targetFaction);
      }
    } else {
      this.simTelemetryEl.textContent = 'No active match — start a battle to use sandbox';
    }

    // Update Atlas Diagnostics only when values change
    const signature = atlasInfos
      .map((a) => `${a.name}:${a.imageWidth}x${a.imageHeight}:${a.frameCount}:${a.loaded ? 1 : 0}`)
      .join('|');

    if (signature !== this.lastAtlasSignature) {
      this.lastAtlasSignature = signature;
      if (atlasInfos.length === 0) {
        this.atlasListEl.innerHTML = `<p class="debug-empty">Waiting for sprite atlases...</p>`;
      } else {
        this.atlasListEl.innerHTML = atlasInfos
          .map(
            (info) => `
              <div class="debug-atlas-row">
                <div class="debug-atlas-name">${escapeHtml(info.name)}</div>
                <div class="debug-atlas-meta">
                  <span>${info.imageWidth}×${info.imageHeight}</span>
                  <span>${info.frameCount}f</span>
                  <span class="debug-status-dot ${info.loaded ? 'is-ok' : 'is-wait'}">
                    ${info.loaded ? 'LOADED' : 'PENDING'}
                  </span>
                </div>
              </div>
            `
          )
          .join('');
      }
    }
  }

  private bindEvents(): void {
    this.drawerEl.querySelector('[data-action="close"]')?.addEventListener('click', () => {
      this.options.open = false;
      this.emitOptionsChange();
      this.drawerEl.classList.add('is-closed');
    });

    for (const { speed, el } of this.speedBtns) {
      el.addEventListener('click', () => {
        this.options.simSpeed = speed;
        this.syncOptionControls();
        this.emitOptionsChange();
      });
    }

    this.drawerEl.querySelector('[data-action="step"]')?.addEventListener('click', () => {
      this.callbacks.onStepOneTick();
    });

    this.aiDisableInput.addEventListener('change', () => {
      this.options.aiDisabled = this.aiDisableInput.checked;
      this.emitOptionsChange();
    });

    this.hitboxInput.addEventListener('change', () => {
      this.options.showHitboxes = this.hitboxInput.checked;
      this.emitOptionsChange();
    });

    this.atlasBoundsInput.addEventListener('change', () => {
      this.options.showAtlasBounds = this.atlasBoundsInput.checked;
      this.emitOptionsChange();
    });

    this.groundPlaneInput.addEventListener('change', () => {
      this.options.showGroundPlane = this.groundPlaneInput.checked;
      this.emitOptionsChange();
    });

    const selectTeam = (team: TeamId): void => {
      this.selectedTeam = team;
      this.teamBtn0.classList.toggle('is-active', team === 0);
      this.teamBtn1.classList.toggle('is-active', team === 1);
      this.lastSpawnFaction = null; // Refresh select on next render
    };

    this.teamBtn0.addEventListener('click', () => selectTeam(0));
    this.teamBtn1.addEventListener('click', () => selectTeam(1));

    this.drawerEl.querySelector('[data-action="add-res"]')?.addEventListener('click', () => {
      this.callbacks.onAddResources(this.selectedTeam, 500, 100);
    });

    this.drawerEl.querySelector('[data-action="unlock-all"]')?.addEventListener('click', () => {
      this.callbacks.onUnlockAll(this.selectedTeam);
    });

    this.drawerEl.querySelector('[data-action="spawn-unit"]')?.addEventListener('click', () => {
      const unitId = this.unitSelect.value;
      if (unitId) {
        this.callbacks.onSpawnUnit(this.selectedTeam, unitId);
      }
    });
  }

  private syncOptionControls(): void {
    for (const { speed, el } of this.speedBtns) {
      const active = Math.abs(this.options.simSpeed - speed) < 0.01;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-pressed', String(active));
    }
    this.aiDisableInput.checked = this.options.aiDisabled;
    this.hitboxInput.checked = this.options.showHitboxes;
    this.atlasBoundsInput.checked = this.options.showAtlasBounds;
    this.groundPlaneInput.checked = this.options.showGroundPlane;
  }

  private emitOptionsChange(): void {
    this.callbacks.onOptionsChange({ ...this.options });
  }

  private populateUnitSelect(priorityFaction: FactionId): void {
    this.lastSpawnFaction = priorityFaction;
    const prevValue = this.unitSelect.value;

    const orderedFactions: FactionId[] = [
      priorityFaction,
      ...(['vikings', 'aztecs', 'chinese'] as FactionId[]).filter((f) => f !== priorityFaction),
    ];

    this.unitSelect.innerHTML = orderedFactions
      .map((fid) => {
        const factionName = FACTIONS[fid].name;
        const factionUnits = UNITS.filter((u) => u.faction === fid);
        const opts = factionUnits
          .map(
            (u) =>
              `<option value="${u.id}">${escapeHtml(u.name)} (${u.role}${u.isSummonOnly ? ', summon' : ''})</option>`
          )
          .join('');
        return `<optgroup label="${escapeHtml(factionName)}">${opts}</optgroup>`;
      })
      .join('');

    // Keep previous choice if still valid, else default to first combat unit of priority faction
    const hasPrev = Array.from(this.unitSelect.options).some((o) => o.value === prevValue);
    if (hasPrev) {
      this.unitSelect.value = prevValue;
    } else {
      const firstCombat = UNITS.find((u) => u.faction === priorityFaction && u.role !== 'worker');
      if (firstCombat) {
        this.unitSelect.value = firstCombat.id;
      }
    }
  }
}
