// Amoung Thumb – Canvas2D Spaceship, Character (+ 15 Distinct Wearables), Fog-of-War & Ejection Renderer

import { getColorDef } from './cosmetics.js';
import {
  TILE,
  ROOMS,
  CORRIDORS,
  DOORS,
  VENTS,
  TASK_STATIONS,
  CONSOLES,
  computeVisibilityPolygon
} from './mapData.js';

/**
 * Draws an Among Us–style bean character with all 3 combinable wearable slots (15 unique items total).
 * Used on the main game canvas, Wardrobe preview, and Meeting Tablet portraits!
 */
export function drawCrewmate(ctx, {
  x = 0,
  y = 0,
  scale = 1,
  colorId = 'red',
  wearables = {},
  facing = 1,
  walkPhase = 0,
  isGhost = false,
  isBody = false,
  name = '',
  nameColor = '#ffffff',
  scanning = false,
  timeSec = 0
}) {
  const col = getColorDef(colorId);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // MedBay green holographic scan beam
  if (scanning && !isBody) {
    const scanY = Math.sin(timeSec * 5) * 18;
    ctx.fillStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.fillRect(-22, -26, 44, 52);
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-24, scanY);
    ctx.lineTo(24, scanY);
    ctx.stroke();
  }

  // Ground shadow
  if (!isGhost) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.ellipse(0, 21, 17, 7, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (isGhost) {
    ctx.globalAlpha = 0.52;
  }

  ctx.save();
  ctx.scale(facing < 0 ? -1 : 1, 1);

  if (isBody) {
    // Classic cartoon fallen half-bean + bone
    ctx.fillStyle = col.shadow;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-15, 2, 30, 17, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = col.main;
    ctx.beginPath();
    ctx.ellipse(0, 4, 15, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cartoon bone
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(-4, -10, 8, 14, 3);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-4, -10, 4.5, 0, Math.PI * 2);
    ctx.arc(4, -10, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
    ctx.restore();
    return;
  }

  const bob = Math.abs(Math.sin(walkPhase)) * -2.8;
  const legSwing = Math.sin(walkPhase) * 4.5;
  ctx.translate(0, bob);

  // 1. Backpack (behind body)
  ctx.fillStyle = col.shadow;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(-21, -8, 10, 22, 5);
  ctx.fill();
  ctx.stroke();

  // 2. Legs OR Ghost wavy tail
  if (isGhost) {
    ctx.fillStyle = col.main;
    ctx.beginPath();
    ctx.moveTo(-14, 8);
    ctx.quadraticCurveTo(-7, 24 + Math.sin(timeSec * 6) * 3, 0, 16);
    ctx.quadraticCurveTo(7, 24 - Math.sin(timeSec * 6) * 3, 14, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // Left leg
    ctx.fillStyle = col.shadow;
    ctx.beginPath();
    ctx.roundRect(-12, 10 + legSwing * 0.4, 10, 12, 4);
    ctx.fill();
    ctx.stroke();
    // Right leg
    ctx.fillStyle = col.main;
    ctx.beginPath();
    ctx.roundRect(2, 10 - legSwing * 0.4, 10, 12, 4);
    ctx.fill();
    ctx.stroke();
  }

  // 3. Main Bean Body
  ctx.fillStyle = col.main;
  ctx.beginPath();
  ctx.roundRect(-15, -20, 30, 34, [15, 15, 8, 8]);
  ctx.fill();
  ctx.stroke();

  // Subtle shading highlight on top-right
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath();
  ctx.ellipse(4, -13, 8, 5, -0.3, 0, Math.PI * 2);
  ctx.fill();

  // 4. PANTS / OUTFITS (5 distinct wearables)
  const pants = wearables?.pants || 'none';
  if (pants === 'jeans') {
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.roundRect(-14, 2, 28, 12, [0, 0, 7, 7]);
    ctx.fill();
    // Belt + gold buckle
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-14, 1, 28, 4);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0.5, 6, 5);
  } else if (pants === 'tuxedo') {
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(-14, -1, 28, 15, [0, 0, 7, 7]);
    ctx.fill();
    // Crisp white shirt V
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-4, -1);
    ctx.lineTo(8, -1);
    ctx.lineTo(2, 11);
    ctx.closePath();
    ctx.fill();
    // Red bow tie
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(2, 2);
    ctx.lineTo(-3, -1);
    ctx.lineTo(-3, 5);
    ctx.closePath();
    ctx.moveTo(2, 2);
    ctx.lineTo(7, -1);
    ctx.lineTo(7, 5);
    ctx.closePath();
    ctx.fill();
  } else if (pants === 'overalls') {
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.roundRect(-14, 1, 28, 13, [0, 0, 7, 7]);
    ctx.fill();
    // Straps
    ctx.fillRect(-9, -6, 4, 8);
    ctx.fillRect(6, -6, 4, 8);
    // Brass buttons
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(-7, 2, 2, 0, Math.PI * 2);
    ctx.arc(8, 2, 2, 0, Math.PI * 2);
    ctx.fill();
  } else if (pants === 'labcoat') {
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-15, -2, 30, 16, [2, 2, 6, 6]);
    ctx.fill();
    ctx.stroke();
    // Pocket + cyan pen
    ctx.strokeStyle = '#64748b';
    ctx.strokeRect(4, 3, 7, 6);
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(7, 4);
    ctx.lineTo(7, 0);
    ctx.stroke();
  } else if (pants === 'tutu') {
    ctx.fillStyle = '#f472b6';
    ctx.strokeStyle = '#be185d';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-16, 4);
    ctx.lineTo(16, 4);
    ctx.lineTo(20, 14);
    ctx.lineTo(10, 11);
    ctx.lineTo(0, 15);
    ctx.lineTo(-10, 11);
    ctx.lineTo(-20, 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fde047';
    ctx.fillRect(-15, 2, 30, 3);
  }

  // 5. Classic Glossy Visor
  ctx.fillStyle = col.visor;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.roundRect(-1, -14, 19, 12, 6);
  ctx.fill();
  ctx.stroke();

  // Visor shine
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(10, -11, 5, 2.2, -0.15, 0, Math.PI * 2);
  ctx.fill();

  // 6. GLASSES / VISORS (5 distinct wearables)
  const glasses = wearables?.glasses || 'none';
  if (glasses === 'shades') {
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(-2, -13, 10, 7, 2);
    ctx.roundRect(9, -13, 10, 7, 2);
    ctx.fill();
    ctx.fillRect(7, -11, 3, 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -11); ctx.lineTo(3, -8);
    ctx.moveTo(11, -11); ctx.lineTo(14, -8);
    ctx.stroke();
  } else if (glasses === 'monocle') {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.4;
    ctx.fillStyle = 'rgba(254, 240, 138, 0.35)';
    ctx.beginPath();
    ctx.arc(12, -8, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Hanging chain
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(17, -6);
    ctx.quadraticCurveTo(18, 2, 13, 6);
    ctx.stroke();
  } else if (glasses === 'cyber_visor') {
    ctx.fillStyle = '#e879f9';
    ctx.strokeStyle = '#86198f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-3, -12);
    ctx.lineTo(20, -14);
    ctx.lineTo(18, -5);
    ctx.lineTo(-2, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(1, -11, 15, 2);
  } else if (glasses === 'nerd_glasses') {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.arc(3, -8, 5, 0, Math.PI * 2);
    ctx.arc(14, -8, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // White tape bridge
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(7, -10, 3, 4);
  } else if (glasses === 'eyepatch') {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-12, -14);
    ctx.lineTo(18, -6);
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(11, -8, 5.5, 4.5, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. HATS (5 distinct wearables)
  const hat = wearables?.hat || 'none';
  if (hat === 'crown') {
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#854d0e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-12, -19);
    ctx.lineTo(-14, -32);
    ctx.lineTo(-5, -25);
    ctx.lineTo(0, -35);
    ctx.lineTo(5, -25);
    ctx.lineTo(14, -32);
    ctx.lineTo(12, -19);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, -23, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (hat === 'sprout') {
    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, -19);
    ctx.quadraticCurveTo(0, -29, 2, -33);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.strokeStyle = '#14532d';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(-6, -30, 7, 4, -0.45, 0, Math.PI * 2);
    ctx.ellipse(8, -31, 7, 4, 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (hat === 'cowboy') {
    ctx.fillStyle = '#92400e';
    ctx.strokeStyle = '#451a03';
    ctx.lineWidth = 2;
    // Wide curved brim
    ctx.beginPath();
    ctx.ellipse(0, -19, 21, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Hat crown
    ctx.beginPath();
    ctx.roundRect(-11, -33, 22, 15, [8, 8, 2, 2]);
    ctx.fill();
    ctx.stroke();
    // Leather band
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(-11, -23, 22, 3.5);
  } else if (hat === 'astro_antenna') {
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, -19);
    ctx.lineTo(0, -35);
    ctx.stroke();
    // Dish arcs
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -35, 8, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    // Glowing red tip
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, -37, 4.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (hat === 'chef') {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-8, -31, 8, 0, Math.PI * 2);
    ctx.arc(0, -35, 9, 0, Math.PI * 2);
    ctx.arc(8, -31, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(-11, -26, 22, 8);
    ctx.strokeRect(-11, -26, 22, 8);
  }

  ctx.restore();

  // Name tag above hat
  if (name) {
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(name, 0, -40);
    ctx.fillStyle = nameColor;
    ctx.fillText(name, 0, -40);
  }

  ctx.restore();
}

export class ShipRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 960;
    this.height = 600;
    this.stars = Array.from({ length: 110 }, (_, i) => ({
      x: ((i * 193) % 1000) / 1000,
      y: ((i * 337) % 1000) / 1000,
      r: 1 + (i % 3) * 0.7
    }));
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  renderWorld({
    state,
    localId,
    camX,
    camY,
    zoom = 1.12,
    walkPhases,
    timeSec,
    closedDoors,
    activeCameraIdx = -1
  }) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const me = state.players.get(localId);

    // 1. Starry space background
    ctx.fillStyle = '#050814';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
    for (const s of this.stars) {
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    // 2. Draw Corridors & Rooms (ship interior)
    // Dark metal outer hull stroke
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 10;

    for (const c of CORRIDORS) {
      ctx.fillRect(c.tx * TILE, c.ty * TILE, c.tw * TILE, c.th * TILE);
      ctx.strokeRect(c.tx * TILE, c.ty * TILE, c.tw * TILE, c.th * TILE);
    }
    for (const r of ROOMS) {
      ctx.fillStyle = r.floor;
      ctx.fillRect(r.tx * TILE, r.ty * TILE, r.tw * TILE, r.th * TILE);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 6;
      ctx.strokeRect(r.tx * TILE, r.ty * TILE, r.tw * TILE, r.th * TILE);
    }

    // Re-fill corridor interiors cleanly over room border seams
    ctx.fillStyle = '#243044';
    for (const c of CORRIDORS) {
      ctx.fillRect(c.tx * TILE + 2, c.ty * TILE + 2, c.tw * TILE - 4, c.th * TILE - 4);
    }

    // Subtle deck tile lines & Room labels
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    for (const r of ROOMS) {
      const rx = r.tx * TILE;
      const ry = r.ty * TILE;
      const rw = r.tw * TILE;
      const rh = r.th * TILE;
      for (let x = rx + TILE; x < rx + rw; x += TILE) {
        ctx.beginPath(); ctx.moveTo(x, ry); ctx.lineTo(x, ry + rh); ctx.stroke();
      }
      for (let y = ry + TILE; y < ry + rh; y += TILE) {
        ctx.beginPath(); ctx.moveTo(rx, y); ctx.lineTo(rx + rw, y); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.font = '800 22px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.name.toUpperCase(), rx + rw * 0.5, ry + rh * 0.5);
    }

    // 3. Cafeteria Emergency Table
    const em = CONSOLES.emergency;
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(em.x, em.y, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Red emergency button
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(em.x, em.y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 4. Special Consoles (Admin Map, Security Cams, Lights Fix, Reactor Scanners)
    const drawConsole = (c, color, icon, pulse = false) => {
      const r = pulse ? 24 + Math.sin(timeSec * 8) * 4 : 20;
      ctx.fillStyle = pulse ? 'rgba(239, 68, 68, 0.35)' : 'rgba(15, 23, 42, 0.85)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(c.x - r, c.y - r * 0.8, r * 2, r * 1.6, 8);
      ctx.fill();
      ctx.stroke();
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(icon, c.x, c.y);
    };

    drawConsole(CONSOLES.adminMap, '#2dd4bf', '🗺️');
    drawConsole(CONSOLES.securityCams, '#60a5fa', '📹');
    drawConsole(CONSOLES.lightsFix, state.sabotage.lights ? '#ef4444' : '#facc15', '⚡', state.sabotage.lights);
    drawConsole(CONSOLES.reactorFixTop, state.sabotage.reactorDeadline > 0 ? '#ef4444' : '#a78bfa', '✋', state.sabotage.reactorDeadline > 0);
    drawConsole(CONSOLES.reactorFixBot, state.sabotage.reactorDeadline > 0 ? '#ef4444' : '#a78bfa', '✋', state.sabotage.reactorDeadline > 0);

    // 5. Vents
    for (const v of VENTS) {
      const isImp = me && (me.role === 'impostor' || state.freeplay);
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = isImp ? '#f87171' : '#0f172a';
      ctx.lineWidth = isImp ? 2.5 : 2;
      ctx.beginPath();
      ctx.roundRect(v.x - 18, v.y - 12, 36, 24, 5);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      for (let gx = -10; gx <= 10; gx += 7) {
        ctx.beginPath(); ctx.moveTo(v.x + gx, v.y - 8); ctx.lineTo(v.x + gx, v.y + 8); ctx.stroke();
      }
    }

    // 6. Task Stations (highlight player's pending tasks in bright yellow!)
    const myPendingTasks = new Set((me?.tasks || []).filter((t) => !t.done).map((t) => t.stationId));
    for (const st of TASK_STATIONS) {
      const isMine = myPendingTasks.has(st.id);
      if (isMine) {
        const glow = 20 + Math.sin(timeSec * 5) * 4;
        ctx.fillStyle = 'rgba(250, 204, 21, 0.28)';
        ctx.beginPath();
        ctx.arc(st.x, st.y, glow, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = isMine ? '#facc15' : '#475569';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(st.x - 12, st.y - 10, 24, 20, 5);
      ctx.fill();
      ctx.stroke();
    }

    // 7. Closed Sabotage Doors
    for (const d of DOORS) {
      if (!closedDoors.has(d.id)) continue;
      ctx.fillStyle = '#991b1b';
      ctx.strokeStyle = '#fca5a5';
      ctx.lineWidth = 3;
      ctx.fillRect(d.tx * TILE, d.ty * TILE, d.tw * TILE, d.th * TILE);
      ctx.strokeRect(d.tx * TILE, d.ty * TILE, d.tw * TILE, d.th * TILE);
    }

    // 8. Dead Bodies
    for (const b of state.bodies) {
      drawCrewmate(ctx, {
        x: b.x,
        y: b.y,
        colorId: b.color,
        wearables: b.wearables,
        isBody: true
      });
    }

    // 9. Characters (sorted by Y; ghosts only visible to other ghosts)
    const viewerIsGhost = me ? !me.alive : false;
    const players = Array.from(state.players.values())
      .filter((p) => !p.inVent)
      .filter((p) => p.alive || viewerIsGhost)
      .sort((a, b) => a.y - b.y);

    for (const p of players) {
      const showImpRed = me && me.role === 'impostor' && p.role === 'impostor';
      drawCrewmate(ctx, {
        x: p.x,
        y: p.y,
        colorId: p.color,
        wearables: p.wearables,
        facing: p.facing || 1,
        walkPhase: walkPhases.get(p.id) || 0,
        isGhost: !p.alive,
        name: p.name,
        nameColor: showImpRed ? '#f87171' : '#ffffff',
        scanning: p.scanningUntil > Date.now(),
        timeSec
      });
    }

    // 10. Dynamic Line-of-Sight Fog-of-War (skipped for Ghosts & Security Cams)
    if (me && me.alive && activeCameraIdx < 0) {
      let vision = me.role === 'impostor' ? state.settings.impostorVision : state.settings.crewVision;
      if (state.sabotage.lights && me.role !== 'impostor') {
        vision = 105; // Classic dark lights sabotage!
      }
      const poly = computeVisibilityPolygon(me.x, me.y, vision, closedDoors, 108);

      ctx.save();
      ctx.beginPath();
      ctx.rect(camX - w, camY - h, w * 2, h * 2);
      if (poly.length > 2) {
        ctx.moveTo(poly[0].x, poly[0].y);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
        ctx.closePath();
      }
      ctx.fillStyle = state.sabotage.lights && me.role !== 'impostor'
        ? 'rgba(2, 6, 16, 0.96)'
        : 'rgba(4, 9, 20, 0.78)';
      ctx.fill('evenodd');
      ctx.restore();
    }

    ctx.restore();

    // 11. Reactor Meltdown red pulsing screen vignette
    if (state.sabotage.reactorDeadline > 0) {
      const pulse = 0.14 + Math.abs(Math.sin(timeSec * 5)) * 0.2;
      ctx.fillStyle = `rgba(220, 38, 38, ${pulse})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 12. Security Cam overlay border
    if (activeCameraIdx >= 0) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 6;
      ctx.strokeRect(12, 12, w - 24, h - 24);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(36, 36, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 16px Inter, system-ui, sans-serif';
      ctx.fillText('REC · SICHERHEITSKAMERA', 54, 41);
    }
  }

  renderEjection(ejection, timeSec) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.fillStyle = '#030612';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    for (const s of this.stars) {
      ctx.beginPath();
      ctx.arc(((s.x * w + timeSec * 40) % w), s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (ejection.ejectedId && ejection.color) {
      const progress = Math.max(0, Math.min(1, 1 - (ejection.endsAt - Date.now()) / 4500));
      const ex = -60 + progress * (w + 120);
      const ey = h * 0.46 + Math.sin(progress * Math.PI * 2) * 26;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(progress * Math.PI * 4.5);
      drawCrewmate(ctx, {
        x: 0,
        y: 0,
        scale: 1.5,
        colorId: ejection.color,
        wearables: ejection.wearables
      });
      ctx.restore();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 28px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ejection.message, w * 0.5, h * 0.68);
  }
}
