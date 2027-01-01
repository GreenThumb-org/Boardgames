import { FACTION_THEMES, PALETTE } from '../core/palette';
import type { FactionId, SimState, TechNodeDefinition } from '../core/types';
import { FACTIONS, getFactionTechTree, getSpellDef, getTechDef, getUnitDef } from '../data/factions';
import { getFactionCrestIcon, getSpellIcon, getUnitRoleIcon, renderIcon, type IconName } from './icons';

interface TechNodeRefs {
  def: TechNodeDefinition;
  button: HTMLButtonElement;
  statusPill: HTMLElement;
  costPill: HTMLElement;
}

interface TrackConnectorRef {
  fromId: string;
  toId: string;
  trackEl: HTMLElement;
  pathEl: SVGPathElement;
}

interface TrackSpec {
  id: 'economy' | 'units' | 'spells';
  title: string;
  icon: IconName;
}

const TRACKS: readonly TrackSpec[] = [
  { id: 'economy', title: 'Economy & Base', icon: 'mine' },
  { id: 'units', title: 'Warband Units', icon: 'sword' },
  { id: 'spells', title: 'Battle Spells', icon: 'mana' },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getTechNodeIcon(tech: TechNodeDefinition): IconName {
  if (tech.unlocksUnit) {
    const unit = getUnitDef(tech.unlocksUnit);
    return getUnitRoleIcon(unit.role, unit.id);
  }
  if (tech.unlocksSpell) {
    const spell = getSpellDef(tech.unlocksSpell);
    return getSpellIcon(spell);
  }
  if (tech.effect?.baseTurret || tech.effect?.baseMaxHpBonus) return 'turret';
  if (tech.effect?.manaRegenMult) return 'mana';
  if (tech.effect?.miningSpeedMult || tech.effect?.carryCapBonus) return 'pickaxe';
  if (tech.effect?.unitStatMult) return 'sword';
  return 'tech';
}

function assignTrackPositions(nodes: TechNodeDefinition[]): Map<string, { row: number; col: number }> {
  const byId = new Map<string, TechNodeDefinition>();
  for (const n of nodes) byId.set(n.id, n);

  // Determine root ancestor for each node so dependency chains share a clean horizontal row
  const rootOf = (node: TechNodeDefinition): string => {
    let cur = node;
    let guard = 0;
    while (cur.requires && byId.has(cur.requires) && guard < 8) {
      cur = byId.get(cur.requires)!;
      guard += 1;
    }
    return cur.id;
  };

  const occupied = new Set<string>();
  const rootRow = new Map<string, number>();
  const positions = new Map<string, { row: number; col: number }>();

  // Sort roots first by tier then original order
  const ordered = [...nodes].sort((a, b) => a.tier - b.tier);

  for (const node of ordered) {
    const col = Math.max(1, Math.min(3, node.tier));
    const rootId = rootOf(node);

    let row = rootRow.get(rootId);
    if (row === undefined) {
      // Try row 1, then row 2, then row 3 looking for an open slot at this tier column
      row = 1;
      while (occupied.has(`${row}:${col}`) && row < 4) {
        row += 1;
      }
      rootRow.set(rootId, row);
    } else if (occupied.has(`${row}:${col}`)) {
      // Fallback if another chain already took that cell
      let alt = 1;
      while (occupied.has(`${alt}:${col}`) && alt < 4) {
        alt += 1;
      }
      row = alt;
    }

    occupied.add(`${row}:${col}`);
    positions.set(node.id, { row, col });
  }

  return positions;
}

export class TechTreeModal {
  private readonly layerEl: HTMLDivElement;
  private readonly onUnlock: (techId: string) => void;
  private readonly onClose: () => void;

  private open = false;
  private builtFaction: FactionId | null = null;
  private goldEl: HTMLElement | null = null;
  private unlockedCountEl: HTMLElement | null = null;
  private nodeRefs = new Map<string, TechNodeRefs>();
  private connectors: TrackConnectorRef[] = [];
  private trackSvgs: { trackEl: HTMLElement; svgEl: SVGSVGElement }[] = [];

  private readonly onResizeBound: () => void;

  constructor(container: HTMLElement, onUnlock: (techId: string) => void, onClose: () => void) {
    this.onUnlock = onUnlock;
    this.onClose = onClose;

    this.layerEl = document.createElement('div');
    this.layerEl.className = 'tech-modal-layer is-hidden';
    this.layerEl.setAttribute('role', 'dialog');
    this.layerEl.setAttribute('aria-modal', 'true');
    this.layerEl.setAttribute('aria-label', 'Faction Tech Tree');
    container.appendChild(this.layerEl);

    this.layerEl.addEventListener('click', (e) => {
      if (e.target === this.layerEl) {
        this.onClose();
      }
    });

    this.onResizeBound = () => {
      if (this.open) {
        this.layoutConnectors();
      }
    };
    window.addEventListener('resize', this.onResizeBound);
  }

  public setOpen(open: boolean, state?: SimState): void {
    this.open = open;
    this.layerEl.classList.toggle('is-hidden', !open);

    if (open && state) {
      this.update(state);
      requestAnimationFrame(() => this.layoutConnectors());
    }
  }

  public isOpen(): boolean {
    return this.open;
  }

  public update(state: SimState): void {
    if (!this.open) return;

    const pTeam = state.teams[0];
    if (this.builtFaction !== pTeam.faction) {
      this.buildForFaction(pTeam.faction);
    }

    const unlocked = new Set(pTeam.unlockedTechs);
    const totalTechs = this.nodeRefs.size;

    if (this.goldEl) {
      this.goldEl.textContent = String(Math.floor(pTeam.gold));
    }
    if (this.unlockedCountEl) {
      this.unlockedCountEl.textContent = `${unlocked.size} / ${totalTechs}`;
    }

    for (const ref of this.nodeRefs.values()) {
      const def = ref.def;
      const isOwned = unlocked.has(def.id);
      const reqMet = !def.requires || unlocked.has(def.requires);
      const canAfford = pTeam.gold >= def.cost;
      const isAvailable = !isOwned && reqMet;
      const isLocked = !isOwned && !reqMet;

      ref.button.classList.toggle('is-owned', isOwned);
      ref.button.classList.toggle('is-available', isAvailable);
      ref.button.classList.toggle('is-affordable', isAvailable && canAfford);
      ref.button.classList.toggle('is-unaffordable', isAvailable && !canAfford);
      ref.button.classList.toggle('is-locked', isLocked);
      ref.button.disabled = isOwned || isLocked || !canAfford;

      if (isOwned) {
        ref.statusPill.textContent = 'OWNED';
        ref.costPill.classList.add('is-hidden');
      } else if (isLocked) {
        const reqName = def.requires ? getTechDef(def.requires).name : 'Prior Tech';
        ref.statusPill.textContent = `Needs ${reqName}`;
        ref.costPill.classList.remove('is-hidden');
      } else if (canAfford) {
        ref.statusPill.textContent = 'UNLOCK';
        ref.costPill.classList.remove('is-hidden');
      } else {
        ref.statusPill.textContent = 'NEED GOLD';
        ref.costPill.classList.remove('is-hidden');
      }
    }

    // Update connector line states
    for (const conn of this.connectors) {
      const bothOwned = unlocked.has(conn.fromId) && unlocked.has(conn.toId);
      const parentOwned = unlocked.has(conn.fromId);
      conn.pathEl.setAttribute(
        'stroke',
        bothOwned ? PALETTE.jadeBright : parentOwned ? PALETTE.sunGold : PALETTE.mistBlue
      );
      conn.pathEl.setAttribute('stroke-dasharray', parentOwned ? 'none' : '6 5');
      conn.pathEl.setAttribute('opacity', parentOwned ? '1' : '0.6');
    }
  }

  private buildForFaction(factionId: FactionId): void {
    this.builtFaction = factionId;
    this.nodeRefs.clear();
    this.connectors = [];
    this.trackSvgs = [];

    const faction = FACTIONS[factionId];
    const theme = FACTION_THEMES[factionId];
    const allTechs = getFactionTechTree(factionId);

    const panel = document.createElement('div');
    panel.className = 'tech-modal-panel';
    panel.style.setProperty('--faction-primary', theme.primary);
    panel.style.setProperty('--faction-accent', theme.accent);

    panel.innerHTML = `
      <header class="tech-modal-header">
        <div class="tech-header-title">
          <span class="tech-crest" style="background:${theme.primary};">
            ${renderIcon(getFactionCrestIcon(factionId), 26)}
          </span>
          <div>
            <h2>${escapeHtml(faction.name)} Tech Tree</h2>
            <p class="tech-header-sub">Research upgrades to unlock stronger warband units, base turrets &amp; spells.</p>
          </div>
        </div>
        <div class="tech-header-right">
          <div class="tech-stat-chip">
            ${renderIcon('gold', 18)}
            <span class="tech-gold-val" data-role="tech-gold">0</span>
          </div>
          <div class="tech-stat-chip tech-progress-chip">
            ${renderIcon('check', 16)}
            <span class="tech-count-val" data-role="tech-count">0 / ${allTechs.length}</span>
          </div>
          <button type="button" class="ss-btn ss-btn-sm ss-btn-wood tech-close-btn" data-action="close-tech" aria-label="Close Tech Tree">
            ${renderIcon('close', 16)}
            <span>Close</span>
          </button>
        </div>
      </header>
      <div class="tech-tracks-wrap" data-role="tracks-wrap"></div>
    `;

    this.layerEl.innerHTML = '';
    this.layerEl.appendChild(panel);

    this.goldEl = panel.querySelector('[data-role="tech-gold"]');
    this.unlockedCountEl = panel.querySelector('[data-role="tech-count"]');
    panel.querySelector('[data-action="close-tech"]')?.addEventListener('click', () => this.onClose());

    const tracksWrap = panel.querySelector('[data-role="tracks-wrap"]') as HTMLElement;

    for (const trackSpec of TRACKS) {
      const trackNodes = allTechs.filter((t) => t.track === trackSpec.id);
      const positions = assignTrackPositions(trackNodes);

      const trackRow = document.createElement('section');
      trackRow.className = 'tech-track-row';
      trackRow.setAttribute('aria-label', trackSpec.title);

      const labelEl = document.createElement('div');
      labelEl.className = 'tech-track-label';
      labelEl.innerHTML = `
        <span class="tech-track-icon">${renderIcon(trackSpec.icon, 22)}</span>
        <span class="tech-track-name">${escapeHtml(trackSpec.title)}</span>
      `;
      trackRow.appendChild(labelEl);

      const canvasWrap = document.createElement('div');
      canvasWrap.className = 'tech-track-grid-wrap';

      const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgEl.setAttribute('class', 'tech-connector-svg');
      svgEl.setAttribute('aria-hidden', 'true');
      canvasWrap.appendChild(svgEl);
      this.trackSvgs.push({ trackEl: canvasWrap, svgEl });

      const gridEl = document.createElement('div');
      gridEl.className = 'tech-track-grid';

      for (const tech of trackNodes) {
        const pos = positions.get(tech.id) ?? { row: 1, col: Math.max(1, tech.tier) };
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tech-node-card';
        btn.dataset.techId = tech.id;
        btn.style.gridColumn = String(pos.col);
        btn.style.gridRow = String(pos.row);

        const iconName = getTechNodeIcon(tech);
        btn.innerHTML = `
          <div class="tech-node-top">
            <span class="tech-node-icon">${renderIcon(iconName, 20)}</span>
            <span class="tech-node-title">${escapeHtml(tech.name)}</span>
            <span class="tech-node-cost" data-role="cost">
              ${renderIcon('gold', 13)}
              <span>${tech.cost}</span>
            </span>
          </div>
          <p class="tech-node-desc">${escapeHtml(tech.description)}</p>
          <div class="tech-node-footer">
            <span class="tech-tier-tag">Tier ${tech.tier}</span>
            <span class="tech-status-pill" data-role="status">LOCKED</span>
          </div>
        `;

        btn.addEventListener('click', () => {
          this.onUnlock(tech.id);
        });

        gridEl.appendChild(btn);

        this.nodeRefs.set(tech.id, {
          def: tech,
          button: btn,
          statusPill: btn.querySelector('[data-role="status"]') as HTMLElement,
          costPill: btn.querySelector('[data-role="cost"]') as HTMLElement,
        });
      }

      // Create SVG connector paths for prerequisites within this track
      for (const tech of trackNodes) {
        if (!tech.requires) continue;
        const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        pathEl.setAttribute('fill', 'none');
        pathEl.setAttribute('stroke', PALETTE.mistBlue);
        pathEl.setAttribute('stroke-width', '3.5');
        pathEl.setAttribute('stroke-linecap', 'round');
        svgEl.appendChild(pathEl);

        this.connectors.push({
          fromId: tech.requires,
          toId: tech.id,
          trackEl: canvasWrap,
          pathEl,
        });
      }

      canvasWrap.appendChild(gridEl);
      trackRow.appendChild(canvasWrap);
      tracksWrap.appendChild(trackRow);
    }

    requestAnimationFrame(() => this.layoutConnectors());
  }

  private layoutConnectors(): void {
    for (const { trackEl, svgEl } of this.trackSvgs) {
      const w = trackEl.clientWidth;
      const h = trackEl.clientHeight;
      if (w <= 0 || h <= 0) continue;
      svgEl.setAttribute('width', String(w));
      svgEl.setAttribute('height', String(h));
      svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }

    for (const conn of this.connectors) {
      const fromRef = this.nodeRefs.get(conn.fromId);
      const toRef = this.nodeRefs.get(conn.toId);
      if (!fromRef || !toRef) continue;

      const trackRect = conn.trackEl.getBoundingClientRect();
      const fromRect = fromRef.button.getBoundingClientRect();
      const toRect = toRef.button.getBoundingClientRect();
      if (trackRect.width <= 0 || fromRect.width <= 0 || toRect.width <= 0) continue;

      const x1 = fromRect.right - trackRect.left;
      const y1 = fromRect.top + fromRect.height * 0.5 - trackRect.top;
      const x2 = toRect.left - trackRect.left;
      const y2 = toRect.top + toRect.height * 0.5 - trackRect.top;
      const midX = x1 + (x2 - x1) * 0.5;

      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${midX.toFixed(1)} ${y1.toFixed(1)}, ${midX.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      conn.pathEl.setAttribute('d', d);
    }
  }
}
