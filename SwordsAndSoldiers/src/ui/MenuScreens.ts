import { BIOME_CONFIGS, FACTION_THEMES } from '../core/palette';
import type {
  AppScreen,
  BiomeId,
  Difficulty,
  FactionId,
  MapLayoutId,
  MapSizeId,
  MatchConfig,
  SimState,
  StageDefinition,
} from '../core/types';
import { FACTIONS, getFactionSpells, getFactionUnits } from '../data/factions';
import { buildMapGeometry, MAP_LAYOUTS, MAP_SIZES } from '../data/maps';
import { CAMPAIGN_STAGES, getStageById, SKIRMISH_BIOMES } from '../data/stages';
import { getFactionCrestIcon, getSpellIcon, getUnitRoleIcon, renderIcon } from './icons';

export interface MenuCallbacks {
  onStartSkirmish: (config: MatchConfig) => void;
  onStartCampaignStage: (stage: StageDefinition) => void;
  onResume: () => void;
  onRestart: () => void;
  onQuitToTitle: () => void;
  onNextCampaignStage: (stageId: string) => void;
}

const FACTION_ORDER: readonly FactionId[] = ['vikings', 'aztecs', 'chinese'];
const DIFFICULTY_LIST: readonly { id: Difficulty; label: string; desc: string }[] = [
  { id: 'easy', label: 'Easy', desc: 'Steady pacing for learning faction combos.' },
  { id: 'normal', label: 'Normal', desc: 'Balanced warband pushes & spell timing.' },
  { id: 'hard', label: 'Hard', desc: 'Aggressive economy, tech rushes & heavy sieges.' },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class MenuScreens {
  private readonly layerEl: HTMLDivElement;
  private readonly callbacks: MenuCallbacks;

  private activeScreen: AppScreen = 'title';
  private lastState: SimState | null = null;
  private completedStages = new Set<string>();

  // Interactive UI selection state
  private showcaseFaction: FactionId = 'vikings';
  private skirmishPlayerFaction: FactionId = 'vikings';
  private skirmishEnemyFaction: FactionId = 'aztecs';
  private skirmishBiome: BiomeId = 'fjord';
  private skirmishMapLayout: MapLayoutId = 'twin_pass';
  private skirmishMapSize: MapSizeId = 'medium';
  private skirmishDifficulty: Difficulty = 'normal';
  private skirmishCenterMine = true;

  constructor(container: HTMLElement, callbacks: MenuCallbacks) {
    this.callbacks = callbacks;

    this.layerEl = document.createElement('div');
    this.layerEl.className = 'menu-screen-layer is-hidden';
    container.appendChild(this.layerEl);
  }

  public renderScreen(screen: AppScreen, state: SimState | null, completedStages: Set<string>): void {
    this.activeScreen = screen;
    this.lastState = state;
    this.completedStages = new Set(completedStages);
    this.renderCurrent();
  }

  private renderCurrent(): void {
    if (this.activeScreen === 'playing') {
      this.layerEl.classList.add('is-hidden');
      this.layerEl.innerHTML = '';
      return;
    }

    this.layerEl.classList.remove('is-hidden');
    this.layerEl.dataset.screen = this.activeScreen;

    switch (this.activeScreen) {
      case 'title':
        this.renderTitle();
        break;
      case 'skirmish':
        this.renderSkirmish();
        break;
      case 'campaign':
        this.renderCampaign();
        break;
      case 'paused':
        this.renderPaused();
        break;
      case 'victory':
        this.renderEndgame(true);
        break;
      case 'defeat':
        this.renderEndgame(false);
        break;
    }
  }

  private renderTitle(): void {
    const faction = FACTIONS[this.showcaseFaction];
    const theme = FACTION_THEMES[this.showcaseFaction];
    const units = getFactionUnits(this.showcaseFaction);
    const spells = getFactionSpells(this.showcaseFaction);

    const factionTabsHtml = FACTION_ORDER.map((fid) => {
      const f = FACTIONS[fid];
      const t = FACTION_THEMES[fid];
      const isSelected = fid === this.showcaseFaction;
      return `
        <button
          type="button"
          class="menu-faction-tab ${isSelected ? 'is-selected' : ''}"
          data-showcase-faction="${fid}"
          style="--tab-accent:${t.primary};"
          aria-pressed="${String(isSelected)}"
        >
          <span class="menu-faction-crest" style="background:${t.primary};">
            ${renderIcon(getFactionCrestIcon(fid), 26)}
          </span>
          <span class="menu-faction-tab-text">
            <strong>${escapeHtml(f.name)}</strong>
            <span>${escapeHtml(f.tagline)}</span>
          </span>
        </button>
      `;
    }).join('');

    const unitsHtml = units
      .map(
        (u) => `
        <li class="codex-item">
          <span class="codex-item-icon">${renderIcon(getUnitRoleIcon(u.role, u.id), 18)}</span>
          <div class="codex-item-body">
            <div class="codex-item-row">
              <strong>${escapeHtml(u.name)}</strong>
              <span class="codex-cost codex-cost-gold">${renderIcon('gold', 12)} ${u.cost}</span>
            </div>
            <p>${escapeHtml(u.shortDesc)}</p>
          </div>
        </li>
      `
      )
      .join('');

    const spellsHtml = spells
      .map(
        (s) => `
        <li class="codex-item">
          <span class="codex-item-icon">${renderIcon(getSpellIcon(s), 18)}</span>
          <div class="codex-item-body">
            <div class="codex-item-row">
              <strong>${escapeHtml(s.name)}</strong>
              <span class="codex-cost codex-cost-mana">${renderIcon('mana', 12)} ${s.manaCost}</span>
            </div>
            <p>${escapeHtml(s.description)}</p>
          </div>
        </li>
      `
      )
      .join('');

    this.layerEl.innerHTML = `
      <div class="menu-backdrop menu-backdrop-title">
        <div class="menu-topbar-nav">
          <a class="ss-hub-link" href="../../index.html">
            ${renderIcon('arrowLeft', 16)}
            <span>Back to Hub</span>
          </a>
        </div>

        <div class="menu-title-layout">
          <div class="menu-hero-crest">
            <div class="menu-crest-shield">
              <div class="menu-crest-emblems">
                ${renderIcon('vikingCrest', 28)}
                ${renderIcon('aztecCrest', 28)}
                ${renderIcon('chineseCrest', 28)}
              </div>
              <h1 class="menu-game-title">SWORDS &amp; SOLDIERS</h1>
              <p class="menu-game-sub">Command Vikings, Aztecs &amp; Chinese across one relentless side-scrolling battle lane.</p>
            </div>

            <div class="menu-primary-actions">
              <button type="button" class="ss-btn ss-btn-lg ss-btn-gold" data-nav="campaign">
                ${renderIcon('trophy', 20)}
                <span>Play Campaign</span>
              </button>
              <button type="button" class="ss-btn ss-btn-lg ss-btn-cobalt" data-nav="skirmish">
                ${renderIcon('frontline', 20)}
                <span>Skirmish Battle</span>
              </button>
            </div>
          </div>

          <section class="menu-codex-panel" style="--faction-primary:${theme.primary};" aria-label="Faction showcase">
            <div class="menu-faction-tabs" role="tablist" aria-label="Choose faction to preview">
              ${factionTabsHtml}
            </div>

            <div class="menu-codex-sheet">
              <div class="menu-codex-intro">
                <span class="menu-codex-crest" style="background:${theme.primary};">
                  ${renderIcon(getFactionCrestIcon(this.showcaseFaction), 28)}
                </span>
                <div>
                  <h2>${escapeHtml(faction.name)}</h2>
                  <p>${escapeHtml(faction.description)}</p>
                </div>
              </div>

              <div class="menu-codex-columns">
                <div class="menu-codex-col">
                  <h3>Warband Roster</h3>
                  <ul class="codex-list">${unitsHtml}</ul>
                </div>
                <div class="menu-codex-col">
                  <h3>Arcane &amp; Battle Spells</h3>
                  <ul class="codex-list">${spellsHtml}</ul>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    `;

    this.layerEl.querySelector('[data-nav="campaign"]')?.addEventListener('click', () => {
      this.activeScreen = 'campaign';
      this.renderCurrent();
    });

    this.layerEl.querySelector('[data-nav="skirmish"]')?.addEventListener('click', () => {
      this.skirmishPlayerFaction = this.showcaseFaction;
      if (this.skirmishEnemyFaction === this.skirmishPlayerFaction) {
        this.skirmishEnemyFaction = FACTION_ORDER.find((f) => f !== this.skirmishPlayerFaction) ?? 'aztecs';
      }
      this.activeScreen = 'skirmish';
      this.renderCurrent();
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-showcase-faction]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fid = btn.dataset.showcaseFaction as FactionId;
        if (fid && fid !== this.showcaseFaction) {
          this.showcaseFaction = fid;
          this.renderTitle();
        }
      });
    });
  }

  private buildMapStripSvg(layout: MapLayoutId, size: MapSizeId, hasCenterMine: boolean): string {
    const geo = buildMapGeometry(layout, size, hasCenterMine);
    const svgW = 480;
    const svgH = 62;
    const baseY = 44;
    const toX = (wx: number): number => 18 + (wx / geo.laneWidth) * (svgW - 36);

    const upperPaths = geo.splits
      .map((s) => {
        const x1 = toX(s.startX);
        const x2 = toX(s.endX);
        const midY = 20;
        return `<path d="M ${x1} ${baseY} Q ${x1 + 12} ${midY} ${x1 + 22} ${midY} L ${x2 - 22} ${midY} Q ${x2 - 12} ${midY} ${x2} ${baseY}" fill="none" stroke="#1c1917" stroke-width="6.5" stroke-linecap="round"/><path d="M ${x1} ${baseY} Q ${x1 + 12} ${midY} ${x1 + 22} ${midY} L ${x2 - 22} ${midY} Q ${x2 - 12} ${midY} ${x2} ${baseY}" fill="none" stroke="#6c9258" stroke-width="3" stroke-linecap="round"/>`;
      })
      .join('');

    const mines = geo.mines
      .map((m) => {
        const mx = toX(m.x);
        const my = m.branch === 'upper' ? 20 : baseY;
        return `<circle cx="${mx}" cy="${my}" r="6.5" fill="#e6a82e" stroke="#1c1917" stroke-width="2"/><path d="M ${mx - 2.6} ${my - 2.6} L ${mx + 2.6} ${my + 2.6} M ${mx + 2.6} ${my - 2.6} L ${mx - 2.6} ${my + 2.6}" stroke="#b8352c" stroke-width="1.8" stroke-linecap="round"/>`;
      })
      .join('');

    const pads = geo.towerPads
      .map((p) => {
        const px = toX(p.x);
        const py = p.branch === 'upper' ? 12 : baseY - 8;
        return `<path d="M ${px - 5} ${py + 6} L ${px - 4} ${py - 5} L ${px - 7} ${py - 5} L ${px - 7} ${py - 9} L ${px + 7} ${py - 9} L ${px + 7} ${py - 5} L ${px + 4} ${py - 5} L ${px + 5} ${py + 6} Z" fill="#f0e2c4" stroke="#1c1917" stroke-width="1.8" stroke-linejoin="round"/>`;
      })
      .join('');

    const baseL = `<rect x="8" y="${baseY - 12}" width="18" height="16" rx="2" fill="#2f6ea8" stroke="#1c1917" stroke-width="2"/>`;
    const baseR = `<rect x="${svgW - 26}" y="${baseY - 12}" width="18" height="16" rx="2" fill="#b8352c" stroke="#1c1917" stroke-width="2"/>`;

    return `<svg class="map-strip-svg" viewBox="0 0 ${svgW} ${svgH}" aria-hidden="true">
      <line x1="18" y1="${baseY}" x2="${svgW - 18}" y2="${baseY}" stroke="#1c1917" stroke-width="7.5" stroke-linecap="round"/>
      <line x1="18" y1="${baseY}" x2="${svgW - 18}" y2="${baseY}" stroke="#6e4b32" stroke-width="3.5" stroke-linecap="round"/>
      ${upperPaths}
      ${pads}
      ${mines}
      ${baseL}
      ${baseR}
    </svg>`;
  }

  private renderSkirmish(): void {
    const renderFactionChoices = (role: 'player' | 'enemy', selected: FactionId): string =>
      FACTION_ORDER.map((fid) => {
        const f = FACTIONS[fid];
        const t = FACTION_THEMES[fid];
        const active = fid === selected;
        return `
          <button
            type="button"
            class="skirmish-choice-btn ${active ? 'is-selected' : ''}"
            data-pick-${role}="${fid}"
            style="--choice-accent:${t.primary};"
            aria-pressed="${String(active)}"
          >
            <span class="skirmish-choice-crest" style="background:${t.primary};">
              ${renderIcon(getFactionCrestIcon(fid), 22)}
            </span>
            <span class="skirmish-choice-meta">
              <strong>${escapeHtml(f.name)}</strong>
              <span>${escapeHtml(f.tagline)}</span>
            </span>
          </button>
        `;
      }).join('');

    const biomeChoicesHtml = SKIRMISH_BIOMES.map((b) => {
      const cfg = BIOME_CONFIGS[b.id];
      const active = b.id === this.skirmishBiome;
      return `
        <button
          type="button"
          class="skirmish-biome-btn ${active ? 'is-selected' : ''}"
          data-pick-biome="${b.id}"
          aria-pressed="${String(active)}"
        >
          <span
            class="skirmish-biome-swatch"
            style="background:linear-gradient(180deg, ${cfg.skyTop} 0%, ${cfg.skyBottom} 52%, ${cfg.groundTurf} 53%, ${cfg.roadDirt} 100%);"
          ></span>
          <span class="skirmish-choice-meta">
            <strong>${escapeHtml(b.name)}</strong>
            <span>${escapeHtml(b.desc)}</span>
          </span>
        </button>
      `;
    }).join('');

    const diffChoicesHtml = DIFFICULTY_LIST.map((d) => {
      const active = d.id === this.skirmishDifficulty;
      return `
        <button
          type="button"
          class="skirmish-diff-btn ${active ? 'is-selected' : ''}"
          data-pick-diff="${d.id}"
          aria-pressed="${String(active)}"
        >
          <strong>${escapeHtml(d.label)}</strong>
          <span>${escapeHtml(d.desc)}</span>
        </button>
      `;
    }).join('');

    const mapSizeChoicesHtml = MAP_SIZES.map((s) => {
      const active = s.id === this.skirmishMapSize;
      return `
        <button
          type="button"
          class="skirmish-size-btn ${active ? 'is-selected' : ''}"
          data-pick-map-size="${s.id}"
          aria-pressed="${String(active)}"
        >
          <strong>${escapeHtml(s.label)}</strong>
          <span>${s.width}px</span>
        </button>
      `;
    }).join('');

    const mapLayoutChoicesHtml = MAP_LAYOUTS.map((m) => {
      const active = m.id === this.skirmishMapLayout;
      return `
        <button
          type="button"
          class="skirmish-map-card ${active ? 'is-selected' : ''}"
          data-pick-map-layout="${m.id}"
          aria-pressed="${String(active)}"
        >
          <div class="skirmish-map-card-head">
            <strong>${escapeHtml(m.name)}</strong>
            <span>${escapeHtml(m.subtitle)}</span>
          </div>
          ${this.buildMapStripSvg(m.id, this.skirmishMapSize, this.skirmishCenterMine)}
        </button>
      `;
    }).join('');

    this.layerEl.innerHTML = `
      <div class="menu-backdrop">
        <div class="menu-wood-modal menu-skirmish-modal">
          <header class="menu-modal-header">
            <div class="menu-modal-title-wrap">
              ${renderIcon('frontline', 26)}
              <h2>Skirmish Battle Setup</h2>
            </div>
            <button type="button" class="ss-btn ss-btn-sm ss-btn-wood" data-nav="title">
              ${renderIcon('arrowLeft', 15)}
              <span>Back</span>
            </button>
          </header>

          <div class="skirmish-body">
            <div class="skirmish-matchup-grid">
              <fieldset class="skirmish-group">
                <legend>Your Faction (Left Base)</legend>
                <div class="skirmish-stack">${renderFactionChoices('player', this.skirmishPlayerFaction)}</div>
              </fieldset>

              <fieldset class="skirmish-group">
                <legend>Enemy Faction (Right Base)</legend>
                <div class="skirmish-stack">${renderFactionChoices('enemy', this.skirmishEnemyFaction)}</div>
              </fieldset>
            </div>

            <fieldset class="skirmish-group">
              <legend>Choose Map &amp; Size</legend>
              <div class="skirmish-size-row">${mapSizeChoicesHtml}</div>
              <div class="skirmish-map-list">${mapLayoutChoicesHtml}</div>
            </fieldset>

            <fieldset class="skirmish-group">
              <legend>Battleground Biome</legend>
              <div class="skirmish-biome-row">${biomeChoicesHtml}</div>
            </fieldset>

            <div class="skirmish-bottom-row">
              <fieldset class="skirmish-group skirmish-diff-group">
                <legend>AI Difficulty</legend>
                <div class="skirmish-diff-row">${diffChoicesHtml}</div>
              </fieldset>

              <label class="skirmish-toggle-card">
                <input type="checkbox" data-role="center-mine" ${this.skirmishCenterMine ? 'checked' : ''} />
                <span class="skirmish-toggle-icon">${renderIcon('mine', 22)}</span>
                <span class="skirmish-toggle-text">
                  <strong>Contested Center Gold Mine</strong>
                  <span>High-yield gold vein (+55%) right at the clash point.</span>
                </span>
              </label>
            </div>
          </div>

          <footer class="menu-modal-footer">
            <button type="button" class="ss-btn ss-btn-wood" data-nav="title">Cancel</button>
            <button type="button" class="ss-btn ss-btn-lg ss-btn-gold" data-action="launch-skirmish">
              ${renderIcon('play', 18)}
              <span>Launch Battle</span>
            </button>
          </footer>
        </div>
      </div>
    `;

    this.layerEl.querySelectorAll('[data-nav="title"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeScreen = 'title';
        this.renderCurrent();
      });
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-pick-player]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.skirmishPlayerFaction = btn.dataset.pickPlayer as FactionId;
        this.renderSkirmish();
      });
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-pick-enemy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.skirmishEnemyFaction = btn.dataset.pickEnemy as FactionId;
        this.renderSkirmish();
      });
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-pick-biome]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.skirmishBiome = btn.dataset.pickBiome as BiomeId;
        this.renderSkirmish();
      });
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-pick-map-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.skirmishMapSize = btn.dataset.pickMapSize as MapSizeId;
        this.renderSkirmish();
      });
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-pick-map-layout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.skirmishMapLayout = btn.dataset.pickMapLayout as MapLayoutId;
        this.renderSkirmish();
      });
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-pick-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.skirmishDifficulty = btn.dataset.pickDiff as Difficulty;
        this.renderSkirmish();
      });
    });

    const mineCheck = this.layerEl.querySelector<HTMLInputElement>('[data-role="center-mine"]');
    mineCheck?.addEventListener('change', () => {
      this.skirmishCenterMine = mineCheck.checked;
    });

    this.layerEl.querySelector('[data-action="launch-skirmish"]')?.addEventListener('click', () => {
      const config: MatchConfig = {
        mode: 'skirmish',
        playerFaction: this.skirmishPlayerFaction,
        enemyFaction: this.skirmishEnemyFaction,
        biome: this.skirmishBiome,
        mapLayout: this.skirmishMapLayout,
        mapSize: this.skirmishMapSize,
        difficulty: this.skirmishDifficulty,
        seed: ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 1337,
        hasCenterMine: this.skirmishCenterMine,
      };
      this.callbacks.onStartSkirmish(config);
    });
  }

  private renderCampaign(): void {
    const completedCount = CAMPAIGN_STAGES.filter((s) => this.completedStages.has(s.id)).length;
    const nextUnfinished = CAMPAIGN_STAGES.find((s) => !this.completedStages.has(s.id))?.id ?? null;

    const stagesHtml = CAMPAIGN_STAGES.map((stage) => {
      const done = this.completedStages.has(stage.id);
      const isNext = stage.id === nextUnfinished;
      const pTheme = FACTION_THEMES[stage.playerFaction];
      const eTheme = FACTION_THEMES[stage.enemyFaction];
      const biome = BIOME_CONFIGS[stage.biome];

      return `
        <article class="campaign-stage-card ${done ? 'is-completed' : ''} ${isNext ? 'is-next' : ''}">
          <div class="campaign-stage-head">
            <span class="campaign-stage-medal ${done ? 'is-done' : ''}">
              ${done ? renderIcon('check', 18) : `<span>${stage.number}</span>`}
            </span>
            <div class="campaign-stage-titles">
              <h3>${escapeHtml(stage.title)}</h3>
              <p>${escapeHtml(stage.subtitle)}</p>
            </div>
            <span class="campaign-diff-pill campaign-diff-${stage.difficulty}">
              ${escapeHtml(stage.difficulty.toUpperCase())}
            </span>
          </div>

          <div class="campaign-stage-meta">
            <div class="campaign-matchup">
              <span class="campaign-faction-chip" style="background:${pTheme.primary};">
                ${renderIcon(getFactionCrestIcon(stage.playerFaction), 15)}
                <span>${escapeHtml(FACTIONS[stage.playerFaction].name)}</span>
              </span>
              <span class="campaign-vs">VS</span>
              <span class="campaign-faction-chip" style="background:${eTheme.primary};">
                ${renderIcon(getFactionCrestIcon(stage.enemyFaction), 15)}
                <span>${escapeHtml(FACTIONS[stage.enemyFaction].name)}</span>
              </span>
            </div>

            <div class="campaign-tags">
              <span class="campaign-biome-tag">${escapeHtml(biome.name)}</span>
              ${stage.hasCenterMine ? `<span class="campaign-mine-tag">${renderIcon('mine', 12)} Center Mine</span>` : ''}
            </div>
          </div>

          <div class="campaign-stage-foot">
            <span class="campaign-stage-status">
              ${done ? 'Conquered' : isNext ? 'Recommended Next' : `Stage ${stage.number} of ${CAMPAIGN_STAGES.length}`}
            </span>
            <button
              type="button"
              class="ss-btn ss-btn-sm ${isNext ? 'ss-btn-gold' : 'ss-btn-cobalt'}"
              data-stage-id="${stage.id}"
            >
              ${renderIcon('play', 14)}
              <span>${done ? 'Replay Stage' : 'Battle Stage'}</span>
            </button>
          </div>
        </article>
      `;
    }).join('');

    this.layerEl.innerHTML = `
      <div class="menu-backdrop">
        <div class="menu-wood-modal menu-campaign-modal">
          <header class="menu-modal-header">
            <div class="menu-modal-title-wrap">
              ${renderIcon('trophy', 26)}
              <h2>Campaign Trail</h2>
              <span class="campaign-progress-pill">${completedCount} / ${CAMPAIGN_STAGES.length} Conquered</span>
            </div>
            <button type="button" class="ss-btn ss-btn-sm ss-btn-wood" data-nav="title">
              ${renderIcon('arrowLeft', 15)}
              <span>Back</span>
            </button>
          </header>

          <div class="campaign-trail-grid">
            ${stagesHtml}
          </div>
        </div>
      </div>
    `;

    this.layerEl.querySelector('[data-nav="title"]')?.addEventListener('click', () => {
      this.activeScreen = 'title';
      this.renderCurrent();
    });

    this.layerEl.querySelectorAll<HTMLButtonElement>('[data-stage-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.stageId;
        if (!id) return;
        const stage = getStageById(id);
        if (stage) {
          this.callbacks.onStartCampaignStage(stage);
        }
      });
    });
  }

  private renderPaused(): void {
    this.layerEl.innerHTML = `
      <div class="menu-backdrop menu-backdrop-dim">
        <div class="menu-wood-modal menu-pause-modal" role="dialog" aria-modal="true" aria-label="Game paused">
          <header class="menu-modal-header menu-modal-header-center">
            ${renderIcon('pause', 24)}
            <h2>Battle Paused</h2>
          </header>

          <div class="pause-controls-legend">
            <span><kbd>1</kbd>–<kbd>6</kbd> Train Units</span>
            <span><kbd>Q</kbd>–<kbd>T</kbd> Cast Spells</span>
            <span><kbd>Tab</kbd> Tech Tree</span>
            <span><kbd>Space</kbd> Frontline</span>
            <span><kbd>A</kbd>/<kbd>D</kbd> or Drag Pan</span>
            <span><kbd>F9</kbd> Sandbox</span>
          </div>

          <div class="menu-pause-actions">
            <button type="button" class="ss-btn ss-btn-lg ss-btn-gold" data-action="resume">
              ${renderIcon('play', 18)}
              <span>Resume Battle</span>
            </button>
            <button type="button" class="ss-btn ss-btn-cobalt" data-action="restart">
              <span>Restart Match</span>
            </button>
            <button type="button" class="ss-btn ss-btn-wood" data-action="quit">
              <span>Back to Title</span>
            </button>
            <a class="ss-hub-link ss-hub-link-block" href="../../index.html">
              ${renderIcon('arrowLeft', 15)}
              <span>Return to Hub</span>
            </a>
          </div>
        </div>
      </div>
    `;

    this.layerEl.querySelector('[data-action="resume"]')?.addEventListener('click', () => this.callbacks.onResume());
    this.layerEl.querySelector('[data-action="restart"]')?.addEventListener('click', () => this.callbacks.onRestart());
    this.layerEl.querySelector('[data-action="quit"]')?.addEventListener('click', () => this.callbacks.onQuitToTitle());
  }

  private renderEndgame(victory: boolean): void {
    const state = this.lastState;
    const stats = state?.stats[0];
    const elapsed = state?.elapsed ?? 0;

    let subtitle = victory
      ? 'You shattered the enemy fortress and claimed the lane!'
      : 'Your fortress fell beneath the enemy onslaught.';

    let nextStage: StageDefinition | null = null;
    if (state?.config.mode === 'campaign' && state.config.stageId) {
      const currentStage = getStageById(state.config.stageId);
      if (currentStage) {
        subtitle = victory
          ? `Stage ${currentStage.number}: ${currentStage.title} conquered!`
          : `Fallen at Stage ${currentStage.number}: ${currentStage.title}.`;
        if (victory) {
          const idx = CAMPAIGN_STAGES.findIndex((s) => s.id === currentStage.id);
          if (idx >= 0 && idx + 1 < CAMPAIGN_STAGES.length) {
            nextStage = CAMPAIGN_STAGES[idx + 1];
          }
        }
      }
    }

    const nextStageBtnHtml = nextStage
      ? `
        <button type="button" class="ss-btn ss-btn-lg ss-btn-gold" data-action="next-stage" data-next-id="${nextStage.id}">
          ${renderIcon('play', 18)}
          <span>Next Stage: ${escapeHtml(nextStage.title)}</span>
        </button>
      `
      : '';

    this.layerEl.innerHTML = `
      <div class="menu-backdrop menu-backdrop-dim">
        <div class="menu-wood-modal menu-endgame-modal ${victory ? 'is-victory' : 'is-defeat'}" role="dialog" aria-modal="true" aria-label="${victory ? 'Victory' : 'Defeat'} summary">
          <div class="endgame-banner">
            <span class="endgame-emblem">${renderIcon(victory ? 'trophy' : 'skulls', 38)}</span>
            <h2>${victory ? 'VICTORY!' : 'DEFEAT'}</h2>
            <p>${escapeHtml(subtitle)}</p>
          </div>

          <div class="endgame-stats-grid">
            <div class="endgame-stat-box">
              <span class="endgame-stat-label">${renderIcon('clock', 15)} Match Time</span>
              <strong class="endgame-stat-val">${formatDuration(elapsed)}</strong>
            </div>
            <div class="endgame-stat-box">
              <span class="endgame-stat-label">${renderIcon('sword', 15)} Units Trained</span>
              <strong class="endgame-stat-val">${stats ? stats.unitsTrained : 0}</strong>
            </div>
            <div class="endgame-stat-box">
              <span class="endgame-stat-label">${renderIcon('skulls', 15)} Enemies Slain</span>
              <strong class="endgame-stat-val">${stats ? stats.enemiesSlain : 0}</strong>
            </div>
            <div class="endgame-stat-box">
              <span class="endgame-stat-label">${renderIcon('gold', 15)} Gold Mined</span>
              <strong class="endgame-stat-val">${stats ? Math.floor(stats.goldEarned) : 0}</strong>
            </div>
            <div class="endgame-stat-box">
              <span class="endgame-stat-label">${renderIcon('mana', 15)} Spells Cast</span>
              <strong class="endgame-stat-val">${stats ? stats.spellsCast : 0}</strong>
            </div>
            <div class="endgame-stat-box">
              <span class="endgame-stat-label">${renderIcon('tech', 15)} Techs Unlocked</span>
              <strong class="endgame-stat-val">${stats ? stats.techsUnlocked : 0}</strong>
            </div>
          </div>

          <div class="endgame-actions">
            ${nextStageBtnHtml}
            <button type="button" class="ss-btn ${nextStage ? 'ss-btn-cobalt' : 'ss-btn-lg ss-btn-gold'}" data-action="rematch">
              <span>Rematch</span>
            </button>
            <button type="button" class="ss-btn ss-btn-wood" data-action="menu">
              <span>Main Menu</span>
            </button>
          </div>
        </div>
      </div>
    `;

    const nextBtn = this.layerEl.querySelector<HTMLButtonElement>('[data-action="next-stage"]');
    nextBtn?.addEventListener('click', () => {
      const nextId = nextBtn.dataset.nextId;
      if (nextId) this.callbacks.onNextCampaignStage(nextId);
    });

    this.layerEl.querySelector('[data-action="rematch"]')?.addEventListener('click', () => this.callbacks.onRestart());
    this.layerEl.querySelector('[data-action="menu"]')?.addEventListener('click', () => this.callbacks.onQuitToTitle());
  }
}
