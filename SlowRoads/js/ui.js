import { CARDINALS_DE, wrapSignedDeg, normalizeAngleDeg } from './compass.js';

const SPEED_ARC_LENGTH = 169.65; // 270 deg of r=36 circle (2 * PI * 36 * 0.75)
const MAX_TEAMMATE_PIPS = 3;

function formatNumber(n) {
  return Math.round(Number(n) || 0).toLocaleString('de-DE');
}

function formatDistance(meters) {
  const m = Math.max(0, Number(meters) || 0);
  if (m >= 1000) {
    return `${(m / 1000).toFixed(1)} km`;
  }
  return `${Math.round(m)} m`;
}

export class HudController {
  constructor() {
    this.compassRoot = document.getElementById('compass-root');
    this.compassTape = document.getElementById('compass-tape');
    this.compassHeading = document.getElementById('compass-heading');
    this.compassTargetPin = document.getElementById('compass-target-pin');
    this.compassTargetDist = document.getElementById('compass-target-dist');

    this.missionHud = document.getElementById('mission-hud');
    this.missionPhaseBadge = document.getElementById('mission-phase-badge');
    this.missionLabel = document.getElementById('mission-label');
    this.missionDist = document.getElementById('mission-dist');
    this.missionReward = document.getElementById('mission-reward');
    this.missionToast = document.getElementById('mission-toast');

    this.groupScoreEl = document.getElementById('hud-group-score');
    this.lobbyBestScoreEl = document.getElementById('lobby-best-score');

    this.speedEl = document.getElementById('hud-speed');
    this.speedArcEl = document.getElementById('hud-speed-arc');
    this.surfaceEl = document.getElementById('hud-surface');
    this.biomeEl = document.getElementById('hud-biome');
    this.boostFillEl = document.getElementById('hud-boost-fill');
    this.distEl = document.getElementById('hud-dist');
    this.cruiseBtn = document.getElementById('btn-cruise');
    this.resetBtn = document.getElementById('btn-reset');

    this.soloBest = 0;
    this.coopBest = 0;
    this.isCoop = false;
    this._lastGroupScore = 0;
    this._lastBiomeId = '';
    this._toastTimer = null;
    this._activeToastVariant = '';

    this._ticks = [];
    this._teammatePips = [];
    this._initCompassTape();
  }

  _initCompassTape() {
    if (!this.compassTape) return;

    // 24 ticks spaced every 15 degrees around the 360-deg compass rose
    for (let deg = 0; deg < 360; deg += 15) {
      const isMajor = deg % 45 === 0;
      const el = document.createElement('div');
      el.className = 'compass-tick' + (isMajor ? ' major' : '') + (deg === 0 ? ' cardinal-n' : '');

      const mark = document.createElement('span');
      mark.className = 'compass-tick-mark';
      el.appendChild(mark);

      if (isMajor) {
        const label = document.createElement('span');
        label.className = 'compass-tick-label';
        const idx = Math.round(deg / 45) % 8;
        label.textContent = CARDINALS_DE[idx];
        el.appendChild(label);
      }

      this.compassTape.appendChild(el);
      this._ticks.push({ deg, el });
    }

    // Pool up to 3 teammate pips (lower z-index than active mission pin)
    for (let i = 0; i < MAX_TEAMMATE_PIPS; i++) {
      const pip = document.createElement('span');
      pip.className = 'compass-teammate-pip hidden';
      this.compassTape.appendChild(pip);
      this._teammatePips.push(pip);
    }
  }

  renderCompass(compassState, phase = 'pickup', teammatePips = []) {
    if (!compassState) return;

    const fovSpanDeg = compassState.fovSpanDeg ?? (compassState.halfSpan ? compassState.halfSpan * 2 : 140);
    const halfSpan = fovSpanDeg * 0.5;
    const viewerAz = Number.isFinite(compassState.viewerAzimuthDeg)
      ? normalizeAngleDeg(compassState.viewerAzimuthDeg)
      : compassState.headingDeg;

    if (this.compassHeading) {
      const padded = String(compassState.headingDeg).padStart(3, '0');
      this.compassHeading.textContent = `${padded}° ${compassState.cardinal}`;
    }

    for (let i = 0; i < this._ticks.length; i++) {
      const tick = this._ticks[i];
      const rel = wrapSignedDeg(tick.deg - viewerAz);
      if (Math.abs(rel) > halfSpan + 6) {
        tick.el.style.display = 'none';
      } else {
        const pct = 50 + (rel / halfSpan) * 50;
        tick.el.style.display = 'flex';
        tick.el.style.left = `${pct.toFixed(2)}%`;
      }
    }

    const pips = Array.isArray(teammatePips) ? teammatePips : [];
    for (let i = 0; i < this._teammatePips.length; i++) {
      const pipEl = this._teammatePips[i];
      if (i < pips.length && pips[i]) {
        const p = pips[i];
        let norm = p.normalizedOffset;
        if (!Number.isFinite(norm) && Number.isFinite(p.relDeg)) {
          norm = Math.max(-1, Math.min(1, p.relDeg / halfSpan));
        }
        if (Number.isFinite(norm)) {
          const pct = 50 + Math.max(-1, Math.min(1, norm)) * 50;
          pipEl.style.left = `${pct.toFixed(2)}%`;
          pipEl.style.backgroundColor = p.color || '#3b82f6';
          pipEl.title = p.name || 'Mitspieler';
          pipEl.classList.remove('hidden');
          continue;
        }
      }
      pipEl.classList.add('hidden');
    }

    const hasTarget = compassState.hasTarget !== false;
    if (this.compassTargetPin) {
      if (!hasTarget) {
        this.compassTargetPin.style.display = 'none';
      } else {
        this.compassTargetPin.style.display = '';
        const activePhase = (phase === 'delivery' || phase === 'completed') ? 'delivery' : 'pickup';
        this.compassTargetPin.classList.remove('phase-pickup', 'phase-delivery', 'clamped-left', 'clamped-right');
        this.compassTargetPin.classList.add(`phase-${activePhase}`);

        if (compassState.clampedToEdge) {
          if (compassState.edgeSide === 'left') {
            this.compassTargetPin.classList.add('clamped-left');
            this.compassTargetPin.style.left = '0%';
          } else {
            this.compassTargetPin.classList.add('clamped-right');
            this.compassTargetPin.style.left = '100%';
          }
        } else {
          const pct = 50 + compassState.normalizedOffset * 50;
          this.compassTargetPin.style.left = `${pct.toFixed(2)}%`;
        }
      }
    }

    if (this.compassTargetDist) {
      if (!hasTarget) {
        this.compassTargetDist.style.display = 'none';
        this.compassTargetDist.textContent = '';
      } else {
        this.compassTargetDist.style.display = '';
        this.compassTargetDist.textContent = formatDistance(compassState.distanceM);
      }
    }
  }

  renderMission(missionSnapshot, playerPos = null) {
    if (!missionSnapshot) return;

    const phase = missionSnapshot.phase || 'pickup';
    this._lastGroupScore = missionSnapshot.groupScore || 0;

    if (this.missionHud) {
      this.missionHud.classList.remove('phase-pickup', 'phase-delivery', 'phase-completed');
      this.missionHud.classList.add(`phase-${phase}`);
    }

    if (this.missionPhaseBadge) {
      if (phase === 'delivery') this.missionPhaseBadge.textContent = 'LIEFERUNG';
      else if (phase === 'completed') this.missionPhaseBadge.textContent = 'GELIEFERT';
      else this.missionPhaseBadge.textContent = 'ABHOLUNG';
    }

    const target = phase === 'delivery' ? missionSnapshot.dropoff : missionSnapshot.pickup;

    if (this.missionLabel) {
      if (phase === 'completed') {
        const pts = formatNumber(missionSnapshot.lastAwardedPoints || missionSnapshot.potentialPoints);
        const by = missionSnapshot.carrierName ? ` · ${missionSnapshot.carrierName}` : '';
        this.missionLabel.textContent = `+${pts} Pkt${by}`;
      } else if (phase === 'delivery') {
        const carrier = missionSnapshot.carrierName ? `${missionSnapshot.carrierName} → ` : 'Ziel: ';
        this.missionLabel.textContent = `${carrier}${target?.label || 'Zielort'}`;
      } else {
        this.missionLabel.textContent = `Paket: ${target?.label || 'Abholpunkt'}`;
      }
    }

    if (this.missionDist) {
      if (phase === 'completed') {
        this.missionDist.textContent = '✓';
      } else if (playerPos && target) {
        const dist = Math.hypot(target.x - playerPos.x, target.z - playerPos.z);
        this.missionDist.textContent = formatDistance(dist);
      } else {
        this.missionDist.textContent = formatDistance(missionSnapshot.distanceM);
      }
    }

    if (this.missionReward) {
      this.missionReward.textContent = `+${formatNumber(missionSnapshot.potentialPoints)} Pkt`;
    }

    this._refreshGroupScorePill();
  }

  isToastActive() {
    return !!(this.missionToast && !this.missionToast.classList.contains('hidden'));
  }

  showToast(title, subtitle = '', variant = 'info', durationMs = 3400) {
    if (!this.missionToast) return;

    // Never let a passive biome discovery banner overwrite an active mission pickup/delivery banner
    if (
      variant === 'biome' &&
      this.isToastActive() &&
      (this._activeToastVariant === 'pickup' || this._activeToastVariant === 'delivery')
    ) {
      return;
    }

    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }

    this._activeToastVariant = variant;
    this.missionToast.textContent = '';

    const titleEl = document.createElement('div');
    titleEl.className = 'mission-toast-title';
    titleEl.textContent = title;
    this.missionToast.appendChild(titleEl);

    if (subtitle) {
      const subEl = document.createElement('div');
      subEl.className = 'mission-toast-sub';
      subEl.textContent = subtitle;
      this.missionToast.appendChild(subEl);
    }

    this.missionToast.className = `mission-toast variant-${variant}`;
    this._toastTimer = setTimeout(() => {
      this.missionToast.classList.add('hidden');
      this._activeToastVariant = '';
      this._toastTimer = null;
    }, durationMs);
  }

  updateTelemetry({
    speedKmh = 0,
    roadKm = 0,
    offRoad = false,
    boostFuel = 1,
    biome = null,
    cruiseActive = false,
    cruiseSpeedKmh = 0,
    resetCooldown = 0
  }) {
    const kmh = Math.max(0, Math.round(speedKmh));
    if (this.speedEl) {
      this.speedEl.textContent = kmh;
    }

    if (this.speedArcEl) {
      const ratio = Math.max(0, Math.min(1, kmh / 200));
      const offset = SPEED_ARC_LENGTH * (1 - ratio);
      this.speedArcEl.style.strokeDashoffset = offset.toFixed(2);
      this.speedArcEl.style.stroke = kmh > 165 ? '#38bdf8' : '#34d399';
    }

    if (this.surfaceEl) {
      this.surfaceEl.textContent = offRoad ? 'GELÄNDE' : 'ASPHALT';
      this.surfaceEl.classList.toggle('off-road', !!offRoad);
    }

    if (this.biomeEl && biome && biome.id !== this._lastBiomeId) {
      this._lastBiomeId = biome.id;
      this.biomeEl.textContent = biome.label;
      this.biomeEl.style.background = biome.badgeBg;
      this.biomeEl.style.borderColor = biome.badgeBorder;
      this.biomeEl.style.color = biome.badgeText;
    }

    if (this.cruiseBtn) {
      this.cruiseBtn.classList.toggle('active', !!cruiseActive);
      this.cruiseBtn.textContent = cruiseActive
        ? `Tempomat: ${cruiseSpeedKmh} km/h`
        : 'Tempomat (Q)';
    }

    if (this.resetBtn) {
      const cooling = resetCooldown > 0.05;
      this.resetBtn.classList.toggle('cooldown', cooling);
      this.resetBtn.textContent = cooling
        ? `Straße (${resetCooldown.toFixed(1)}s)`
        : 'Straße (R)';
    }

    if (this.boostFillEl) {
      const pct = Math.max(0, Math.min(1, Number(boostFuel ?? 1))) * 100;
      this.boostFillEl.style.width = `${pct.toFixed(1)}%`;
    }

    if (this.distEl) {
      this.distEl.textContent = (Number(roadKm) || 0).toFixed(2);
    }
  }

  setGroupBestScore(soloBest, coopBest, isCoop = false, totalDeliveries = null) {
    this.soloBest = Math.max(0, Number(soloBest) || 0);
    this.coopBest = Math.max(0, Number(coopBest) || 0);
    this.isCoop = !!isCoop;

    if (this.lobbyBestScoreEl) {
      const base = `Rekord Solo: ${formatNumber(this.soloBest)} Pkt · Koop: ${formatNumber(this.coopBest)} Pkt`;
      if (Number.isFinite(totalDeliveries) && totalDeliveries > 0) {
        this.lobbyBestScoreEl.textContent = `${base} · ${formatNumber(totalDeliveries)} Lieferungen`;
      } else {
        this.lobbyBestScoreEl.textContent = base;
      }
    }

    this._refreshGroupScorePill();
  }

  _refreshGroupScorePill() {
    if (!this.groupScoreEl) return;
    const modeBest = this.isCoop ? this.coopBest : this.soloBest;
    const rekord = Math.max(modeBest, this._lastGroupScore);
    this.groupScoreEl.textContent = `Gruppe: ${formatNumber(this._lastGroupScore)} Pkt · Rekord: ${formatNumber(rekord)}`;
  }
}
