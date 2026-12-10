// Flottenkampf – Epic Fullscreen Winner (Fireworks + Confetti) & Loser (Sinking Ship + Bubbles + Ash) FX

export class EndgameFX {
  constructor(overlayEl, canvasEl, cardEl) {
    this.overlayEl = overlayEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
    this.cardEl = cardEl;
    this.rafId = null;
    this.particles = [];
    this.rockets = [];
    this.mode = null; // 'win' | 'lose'
    this.lastTime = 0;
    this.rocketTimer = 0;
    this._onResize = () => this._resize();
  }

  _resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * dpr);
    this.canvas.height = Math.floor(this.h * dpr);
    if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  _spawnFireworkBurst(x, y) {
    const palettes = [
      ['#fbbf24', '#fef08a', '#f97316'],
      ['#38bdf8', '#7dd3fc', '#e0f2fe'],
      ['#34d399', '#6ee7b7', '#a7f3d0'],
      ['#f472b6', '#fbcfe8', '#c084fc']
    ];
    const pal = palettes[Math.floor(Math.random() * palettes.length)];
    const count = 44 + Math.floor(Math.random() * 20);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.16;
      const spd = 120 + Math.random() * 260;
      this.particles.push({
        kind: 'spark',
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.5 + Math.random() * 2.5,
        color: pal[i % pal.length],
        life: 0.9 + Math.random() * 0.65,
        maxLife: 1.55
      });
    }
  }

  _spawnConfetti(n = 90) {
    const colors = ['#fbbf24', '#38bdf8', '#34d399', '#fb7185', '#c084fc', '#fde047'];
    for (let i = 0; i < n; i++) {
      this.particles.push({
        kind: 'confetti',
        x: Math.random() * this.w,
        y: -20 - Math.random() * this.h * 0.6,
        vx: (Math.random() - 0.5) * 90,
        vy: 110 + Math.random() * 170,
        w: 7 + Math.random() * 6,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9,
        color: colors[i % colors.length],
        life: 999
      });
    }
  }

  _spawnLoserAtmosphere() {
    // Rising underwater bubbles
    for (let i = 0; i < 65; i++) {
      this.particles.push({
        kind: 'bubble',
        x: Math.random() * this.w,
        y: this.h + Math.random() * this.h * 0.6,
        vx: (Math.random() - 0.5) * 28,
        vy: -(55 + Math.random() * 115),
        r: 3 + Math.random() * 9,
        wobble: Math.random() * Math.PI * 2,
        life: 999
      });
    }
    // Falling glowing embers / dark ash
    for (let i = 0; i < 45; i++) {
      this.particles.push({
        kind: 'ash',
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        vx: (Math.random() - 0.5) * 45,
        vy: 30 + Math.random() * 55,
        r: 2 + Math.random() * 3.5,
        hot: Math.random() < 0.35,
        life: 999
      });
    }
  }

  play({ isWinner, title, subtitle, statsText }) {
    if (!this.overlayEl || !this.canvas || !this.ctx) return;
    this.stop();
    this.mode = isWinner ? 'win' : 'lose';
    this._resize();
    window.addEventListener('resize', this._onResize);

    this.overlayEl.classList.remove('hidden', 'mode-win', 'mode-lose');
    this.overlayEl.classList.add(isWinner ? 'mode-win' : 'mode-lose');

    const titleEl = this.cardEl.querySelector('#endgame-title');
    const subEl = this.cardEl.querySelector('#endgame-sub');
    const statsEl = this.cardEl.querySelector('#endgame-stats');
    const iconWrap = this.cardEl.querySelector('#endgame-icon');

    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;
    if (statsEl) statsEl.textContent = statsText || '';
    if (iconWrap) {
      iconWrap.innerHTML = isWinner
        ? '<div class="fx-sunburst"></div><div class="fx-trophy">🏆</div>'
        : '<div class="fx-water-wave"></div><div class="fx-sinking-ship">🚢</div><div class="fx-skull">☠️</div>';
    }

    this.particles = [];
    this.rockets = [];
    this.rocketTimer = 0.15;

    if (isWinner) {
      this._spawnConfetti(110);
      this._spawnFireworkBurst(this.w * 0.28, this.h * 0.32);
      this._spawnFireworkBurst(this.w * 0.72, this.h * 0.28);
    } else {
      this._spawnLoserAtmosphere();
    }

    this.lastTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      this._step(dt);
      this._draw();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _step(dt) {
    if (this.mode === 'win') {
      this.rocketTimer -= dt;
      if (this.rocketTimer <= 0) {
        this.rocketTimer = 0.55 + Math.random() * 0.55;
        this.rockets.push({
          x: this.w * (0.15 + Math.random() * 0.7),
          y: this.h + 10,
          vx: (Math.random() - 0.5) * 90,
          vy: -(520 + Math.random() * 220),
          targetY: this.h * (0.16 + Math.random() * 0.34)
        });
      }

      for (let i = this.rockets.length - 1; i >= 0; i--) {
        const rk = this.rockets[i];
        rk.x += rk.vx * dt;
        rk.y += rk.vy * dt;
        rk.vy += 240 * dt;
        if (rk.y <= rk.targetY || rk.vy >= 0) {
          this._spawnFireworkBurst(rk.x, rk.y);
          this.rockets.splice(i, 1);
        }
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (p.kind === 'spark') {
        p.life -= dt;
        if (p.life <= 0) { this.particles.splice(i, 1); continue; }
        p.vy += 260 * dt;
        p.vx *= 0.985;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      } else if (p.kind === 'confetti') {
        p.x += p.vx * dt + Math.sin(p.rot) * 28 * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;
        if (p.y > this.h + 24) {
          p.y = -18;
          p.x = Math.random() * this.w;
        }
      } else if (p.kind === 'bubble') {
        p.wobble += dt * 3.2;
        p.x += (p.vx + Math.sin(p.wobble) * 24) * dt;
        p.y += p.vy * dt;
        if (p.y < -20) {
          p.y = this.h + 15;
          p.x = Math.random() * this.w;
        }
      } else if (p.kind === 'ash') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y > this.h + 10) {
          p.y = -10;
          p.x = Math.random() * this.w;
        }
      }
    }
  }

  _draw() {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.w, this.h);

    for (const rk of this.rockets) {
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(rk.x, rk.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const p of this.particles) {
      if (p.kind === 'spark') {
        const a = Math.max(0, Math.min(1, p.life / p.maxLife));
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'confetti') {
        ctx.save();
        ctx.globalAlpha = 0.92;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.restore();
      } else if (p.kind === 'bubble') {
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(224, 242, 254, 0.25)';
        ctx.beginPath();
        ctx.arc(p.x - p.r * 0.3, p.y - p.r * 0.3, p.r * 0.26, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'ash') {
        ctx.globalAlpha = p.hot ? 0.85 : 0.4;
        ctx.fillStyle = p.hot ? '#fb7185' : '#94a3b8';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this._onResize);
    if (this.overlayEl) {
      this.overlayEl.classList.add('hidden');
      this.overlayEl.classList.remove('mode-win', 'mode-lose');
    }
    this.particles = [];
    this.rockets = [];
    this.mode = null;
  }
}
