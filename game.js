// ============================================================
// UNLIMITED BLADE WORKS — A 2D Action RPG
// Zelda-inspired top-down combat
// ============================================================

const CANVAS_W  = 800;
const CANVAS_H  = 600;
const WORLD_W   = 6500;
const WORLD_H   = 600;
const TILE      = 32;

// ============================================================
// UTILITIES
// ============================================================

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t)    { return a + (b - a) * t; }
function dist(ax, ay, bx, by) { return Math.sqrt((bx-ax)**2 + (by-ay)**2); }
function rectRect(ax,ay,aw,ah, bx,by,bw,bh) {
  return ax < bx+bw && ax+aw > bx && ay < by+bh && ay+ah > by;
}

// Simple seeded RNG so world generation is deterministic
class RNG {
  constructor(seed) { this.s = seed; }
  next() { this.s = (this.s * 9301 + 49297) % 233280; return this.s / 233280; }
  range(lo, hi) { return lo + this.next() * (hi - lo); }
  int(lo, hi)   { return Math.floor(this.range(lo, hi)); }
}

// ============================================================
// INPUT
// ============================================================

class Input {
  constructor() {
    this.held = {};
    this.pressed = {};
    window.addEventListener('keydown', e => {
      if (!this.held[e.code]) this.pressed[e.code] = true;
      this.held[e.code] = true;
      // Prevent page scroll on arrow keys / space
      if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))
        e.preventDefault();
    });
    window.addEventListener('keyup', e => { this.held[e.code] = false; });
  }
  isDown(code)    { return !!this.held[code]; }
  wasPressed(code){ return !!this.pressed[code]; }
  flush()         { this.pressed = {}; }
}

// ============================================================
// PARTICLES
// ============================================================

class Particle {
  constructor(x, y, vx, vy, color, size, life) {
    Object.assign(this, { x, y, vx, vy, color, size, life, maxLife: life });
  }
  update() {
    this.x += this.vx; this.y += this.vy;
    this.vx *= 0.9;    this.vy *= 0.9;
    this.life--;
  }
  draw(ctx, cx, cy) {
    const a = this.life / this.maxLife;
    ctx.globalAlpha = a;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x - cx, this.y - cy, this.size * a + 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  dead() { return this.life <= 0; }
}

function burst(particles, x, y, count, colors, speed = 3, size = 3, life = 25) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = speed * (0.4 + Math.random() * 0.6);
    particles.push(new Particle(x, y,
      Math.cos(a)*s, Math.sin(a)*s,
      colors[Math.floor(Math.random() * colors.length)],
      size * (0.5 + Math.random()), life + Math.random() * life * 0.5));
  }
}

// ============================================================
// WORLD GENERATION
// ============================================================

const ZONE_NAMES = ['Forest Entrance', 'Deep Forest', 'Dark Thicket', 'Castle Approach'];
const ZONE_BOUNDS = [0, 1600, 3200, 4800, 6000];

// Ground palette per zone
const GROUND = [
  { deep: '#1e3d0a', mid: '#2d5a14', path: '#3a7020' },  // Forest Entrance
  { deep: '#0f2407', mid: '#183a0a', path: '#234f10' },  // Deep Forest
  { deep: '#080f05', mid: '#0e1e08', path: '#142b0b' },  // Dark Thicket
  { deep: '#1a1008', mid: '#2a1c0e', path: '#3a2a18' },  // Castle Approach
];

function getZone(worldX) {
  for (let i = ZONE_BOUNDS.length - 2; i >= 0; i--)
    if (worldX >= ZONE_BOUNDS[i]) return i;
  return 0;
}

class World {
  constructor() {
    const rng = new RNG(42);
    this.trees   = [];
    this.rocks   = [];
    this.torches = [];
    this.castleX = 6120;

    const PATH_CY  = WORLD_H / 2;
    const PATH_HALF = 120;

    // Dense border trees top & bottom
    for (let x = -60; x < WORLD_W + 60; x += 40 + rng.range(0, 20)) {
      this.trees.push({ x, y: rng.range(0, 80),            s: rng.range(18,32), v: rng.int(0,3) });
      this.trees.push({ x, y: WORLD_H - rng.range(0, 80), s: rng.range(18,32), v: rng.int(0,3) });
    }

    // Interior trees — avoid the walkable path centre
    for (let x = 300; x < WORLD_W - 200; x += 50 + rng.range(0, 30)) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const y = rng.range(60, WORLD_H - 60);
        if (Math.abs(y - PATH_CY) > PATH_HALF + 10) {
          this.trees.push({ x: x + rng.range(-20, 20), y, s: rng.range(14, 28), v: rng.int(0, 3) });
          break;
        }
      }
    }

    // Rocks scattered on path edges
    for (let i = 0; i < 120; i++) {
      this.rocks.push({
        x: rng.range(0, WORLD_W),
        y: PATH_CY + (rng.next() > 0.5 ? 1 : -1) * rng.range(PATH_HALF - 30, PATH_HALF + 40),
        s: rng.range(5, 14)
      });
    }

    // Torches in later zones to add atmosphere
    for (let x = 1800; x < 6000; x += 300 + rng.range(0, 100)) {
      this.torches.push({ x, y: PATH_CY + (rng.next() > 0.5 ? 1 : -1) * (PATH_HALF - 20), frame: rng.int(0,4) });
    }
  }

  // Approximate collision: keep player away from solid tree bases
  treeSolid(px, py, pw, ph) {
    const cx = px + pw / 2, cy = py + ph / 2;
    for (const t of this.trees) {
      const r = t.s * 0.45;
      if (dist(cx, cy, t.x, t.y + t.s * 0.55) < r + pw * 0.35) return true;
    }
    return false;
  }

  draw(ctx, camX, frame) {
    const zone = getZone(camX + CANVAS_W / 2);
    const pal  = GROUND[Math.min(zone, GROUND.length - 1)];

    // --- Ground strips ---
    const startTX = Math.floor(camX / TILE) * TILE;
    for (let tx = startTX - TILE; tx < camX + CANVAS_W + TILE; tx += TILE) {
      const z = getZone(tx);
      const p = GROUND[Math.min(z, GROUND.length - 1)];
      ctx.fillStyle = p.deep;
      ctx.fillRect(tx - camX, 0, TILE, CANVAS_H);
    }

    // Path corridor
    const PATH_CY = WORLD_H / 2;
    const PATH_H  = 240;
    const grad = ctx.createLinearGradient(0, PATH_CY - PATH_H/2, 0, PATH_CY + PATH_H/2);
    grad.addColorStop(0,   pal.mid);
    grad.addColorStop(0.3, pal.path);
    grad.addColorStop(0.7, pal.path);
    grad.addColorStop(1,   pal.mid);
    ctx.fillStyle = grad;
    ctx.fillRect(0, PATH_CY - PATH_H/2, CANVAS_W, PATH_H);

    // Zone transition gradient overlay
    if (zone < GROUND.length - 1) {
      const nx = ZONE_BOUNDS[zone + 1];
      const fade = clamp((camX + CANVAS_W - nx) / CANVAS_W, 0, 1);
      if (fade > 0) {
        const np = GROUND[zone + 1];
        ctx.fillStyle = np.deep;
        ctx.globalAlpha = fade;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
        ctx.globalAlpha = 1;
        // Redraw path for next zone colour
        const g2 = ctx.createLinearGradient(0, PATH_CY - PATH_H/2, 0, PATH_CY + PATH_H/2);
        g2.addColorStop(0,   np.mid);
        g2.addColorStop(0.35, np.path);
        g2.addColorStop(0.65, np.path);
        g2.addColorStop(1,   np.mid);
        ctx.fillStyle = g2;
        ctx.globalAlpha = fade;
        ctx.fillRect(0, PATH_CY - PATH_H/2, CANVAS_W, PATH_H);
        ctx.globalAlpha = 1;
      }
    }

    // Global darkness in later zones
    const darkness = Math.min(0.55, zone * 0.18);
    if (darkness > 0) {
      ctx.fillStyle = `rgba(0,0,0,${darkness})`;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    }

    // Rocks
    for (const r of this.rocks) {
      if (r.x < camX - 60 || r.x > camX + CANVAS_W + 60) continue;
      const sx = r.x - camX, sy = r.y;
      ctx.fillStyle = '#444';
      ctx.beginPath();
      ctx.ellipse(sx, sy, r.s, r.s * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#666';
      ctx.beginPath();
      ctx.ellipse(sx - r.s * 0.2, sy - r.s * 0.25, r.s * 0.55, r.s * 0.35, -0.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Trees — sort by Y so closer ones draw on top
    const visTrees = this.trees
      .filter(t => t.x > camX - 80 && t.x < camX + CANVAS_W + 80)
      .sort((a, b) => a.y - b.y);
    for (const t of visTrees) this._drawTree(ctx, t, camX);

    // Torches
    for (const tc of this.torches) {
      if (tc.x < camX - 40 || tc.x > camX + CANVAS_W + 40) continue;
      this._drawTorch(ctx, tc, camX, frame);
    }

    // Castle
    if (this.castleX - camX < CANVAS_W + 400 && this.castleX - camX > -400)
      this._drawCastle(ctx, camX, frame);

    // Vignette
    const vig = ctx.createRadialGradient(CANVAS_W/2, CANVAS_H/2, CANVAS_H*0.3, CANVAS_W/2, CANVAS_H/2, CANVAS_H*0.85);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  _drawTree(ctx, t, camX) {
    const sx = t.x - camX, sy = t.y, s = t.s;
    // Trunk
    ctx.fillStyle = '#2a1400';
    ctx.fillRect(sx - s * 0.14, sy + s * 0.45, s * 0.28, s * 0.8);
    // Foliage variants
    if (t.v === 0) {                             // round canopy
      ctx.fillStyle = '#123008'; ctx.beginPath(); ctx.arc(sx, sy, s, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = '#1e4e10'; ctx.beginPath(); ctx.arc(sx - s*0.2, sy - s*0.2, s*0.65, 0, Math.PI*2); ctx.fill();
    } else if (t.v === 1) {                      // pine
      ctx.fillStyle = '#0b2205';
      ctx.beginPath(); ctx.moveTo(sx, sy - s*1.1); ctx.lineTo(sx + s*0.9, sy + s*0.6); ctx.lineTo(sx - s*0.9, sy + s*0.6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#163a0c';
      ctx.beginPath(); ctx.moveTo(sx, sy - s*0.75); ctx.lineTo(sx + s*0.7, sy + s*0.35); ctx.lineTo(sx - s*0.7, sy + s*0.35); ctx.closePath(); ctx.fill();
    } else {                                     // twisted dark tree
      ctx.fillStyle = '#0a1805';
      ctx.beginPath(); ctx.arc(sx, sy, s*0.85, 0, Math.PI*2); ctx.fill();
      ctx.beginPath(); ctx.arc(sx + s*0.4, sy - s*0.3, s*0.55, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = '#122a08';
      ctx.beginPath(); ctx.arc(sx - s*0.3, sy + s*0.1, s*0.45, 0, Math.PI*2); ctx.fill();
    }
  }

  _drawTorch(ctx, tc, camX, frame) {
    const sx = tc.x - camX, sy = tc.y;
    // Pole
    ctx.fillStyle = '#5a3a10';
    ctx.fillRect(sx - 2, sy - 24, 4, 28);
    // Flame flicker
    const flicker = Math.sin(frame * 0.18 + tc.x) * 4;
    const h = 10 + Math.abs(flicker) * 0.5;
    ctx.fillStyle = '#ff8800';
    ctx.beginPath();
    ctx.ellipse(sx, sy - 30, 5, h, Math.sin(frame * 0.12 + tc.x) * 0.3, 0, Math.PI*2);
    ctx.fill();
    ctx.fillStyle = '#ffdd00';
    ctx.beginPath();
    ctx.ellipse(sx, sy - 30, 2.5, h * 0.55, 0, 0, Math.PI*2);
    ctx.fill();
    // Glow
    const glow = ctx.createRadialGradient(sx, sy - 30, 2, sx, sy - 30, 45);
    glow.addColorStop(0, 'rgba(255,160,30,0.22)');
    glow.addColorStop(1, 'rgba(255,100,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(sx, sy - 30, 45, 0, Math.PI*2); ctx.fill();
  }

  _drawCastle(ctx, camX, frame) {
    const bx = this.castleX - camX;    // left edge of castle on screen
    const W = 380, H = CANVAS_H;

    // Stone walls
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(bx, 0, W, H);

    // Stone bricks pattern
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    for (let row = 0; row < H; row += 20) {
      const off = (row / 20 % 2) * 30;
      for (let col = -off; col < W; col += 60) {
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + col, row, 58, 18);
      }
    }

    // Left tower
    ctx.fillStyle = '#303030';
    ctx.fillRect(bx - 40, 0, 80, H);
    // Right tower
    ctx.fillRect(bx + W - 40, 0, 80, H);

    // Battlements
    ctx.fillStyle = '#282828';
    for (let i = 0; i < 12; i++) {
      ctx.fillRect(bx + i * (W / 12), 0, W/16, 35);
    }
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(bx - 40 + i * 22, 0, 14, 45);
      ctx.fillRect(bx + W - 40 + i * 22, 0, 14, 45);
    }

    // Glowing windows
    const pulse = Math.sin(frame * 0.04) * 0.3 + 0.7;
    const winColors = ['#ff6600', '#cc3300', '#ff9900'];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 3; col++) {
        const wx = bx + 60 + col * 100;
        const wy = 60 + row * 130;
        // Window arch
        ctx.fillStyle = `rgba(${200 + row*10}, ${80 + col*20}, 0, ${pulse * 0.9})`;
        ctx.beginPath();
        ctx.arc(wx, wy + 12, 14, Math.PI, 0);
        ctx.fillRect(wx - 14, wy + 12, 28, 22);
        ctx.fill();
        // Inner glow
        const wg = ctx.createRadialGradient(wx, wy + 18, 2, wx, wy + 18, 30);
        wg.addColorStop(0, `rgba(255,150,0,${pulse*0.4})`);
        wg.addColorStop(1, 'rgba(255,80,0,0)');
        ctx.fillStyle = wg;
        ctx.beginPath(); ctx.arc(wx, wy + 18, 30, 0, Math.PI*2); ctx.fill();
      }
    }

    // Gate arch
    const gx = bx + W / 2;
    const gy = CANVAS_H / 2 - 55;
    // Gate glow
    const gg = ctx.createRadialGradient(gx, gy + 60, 10, gx, gy + 60, 100);
    gg.addColorStop(0, `rgba(255,200,50,${0.35 * pulse})`);
    gg.addColorStop(1, 'rgba(255,100,0,0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(gx, gy + 60, 100, 0, Math.PI*2); ctx.fill();

    ctx.fillStyle = '#0a0a0a';
    ctx.beginPath();
    ctx.arc(gx, gy + 42, 42, Math.PI, 0);
    ctx.fillRect(gx - 42, gy + 42, 84, 115);
    ctx.fill();

    // Gate bars
    ctx.strokeStyle = '#2a1800';
    ctx.lineWidth = 5;
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(gx + i * 12, gy + 42);
      ctx.lineTo(gx + i * 12, gy + 155);
      ctx.stroke();
    }

    // "CASTLE" label
    ctx.fillStyle = `rgba(255,200,50,${pulse * 0.7})`;
    ctx.font = 'bold 14px serif';
    ctx.textAlign = 'center';
    ctx.fillText('UNLIMITED CASTLE', gx, gy - 10);
    ctx.textAlign = 'left';
  }
}

// ============================================================
// DIRECTION
// ============================================================
const DIR = { RIGHT: 0, UP: 1, LEFT: 2, DOWN: 3 };
const DIR_VEC = [[1,0],[0,-1],[-1,0],[0,1]];

// ============================================================
// PLAYER
// ============================================================

class Player {
  constructor() {
    this.x      = 80;
    this.y      = WORLD_H / 2 - 14;
    this.w      = 22;
    this.h      = 30;
    this.spd    = 3.2;
    this.maxHp  = 10;
    this.hp     = 10;
    this.dir    = DIR.RIGHT;

    // Attack
    this.atk         = false;
    this.atkTimer    = 0;
    this.atkDuration = 22;
    this.atkCooldown = 0;
    this.atkCoolMax  = 28;
    this.atkHit      = new Set();
    this.atkDmg      = 2;
    this.whichSword  = 0;  // alternates 0/1

    // Invincibility after hit
    this.inv     = false;
    this.invTime = 0;
    this.invMax  = 80;
    this.flash   = 0;

    // Walk animation
    this.wFrame  = 0;
    this.wTimer  = 0;
    this.moving  = false;

    // Cape physics
    this.capeA  = 0;   // angle
    this.capeV  = 0;   // velocity

    // Death
    this.dead      = false;
    this.deathTime = 0;
  }

  update(input, world, enemies, particles) {
    if (this.dead) { this.deathTime++; return; }

    // --- Movement ---
    let dx = 0, dy = 0;
    if (input.isDown('ArrowLeft')  || input.isDown('KeyA')) { dx -= 1; this.dir = DIR.LEFT;  }
    if (input.isDown('ArrowRight') || input.isDown('KeyD')) { dx += 1; this.dir = DIR.RIGHT; }
    if (input.isDown('ArrowUp')    || input.isDown('KeyW')) { dy -= 1; this.dir = DIR.UP;    }
    if (input.isDown('ArrowDown')  || input.isDown('KeyS')) { dy += 1; this.dir = DIR.DOWN;  }
    if (dx && dy) { dx *= 0.707; dy *= 0.707; }

    const nx = this.x + dx * this.spd;
    const ny = this.y + dy * this.spd;
    // Boundary
    const bx = clamp(nx, 0, WORLD_W - this.w);
    const by = clamp(ny, 80, WORLD_H - 80 - this.h);
    // Tree collision
    if (!world.treeSolid(bx, this.y, this.w, this.h)) this.x = bx;
    if (!world.treeSolid(this.x, by, this.w, this.h)) this.y = by;

    this.moving = !!(dx || dy);

    // Walk animation
    if (this.moving) {
      if (++this.wTimer > 7) { this.wFrame = (this.wFrame + 1) % 4; this.wTimer = 0; }
    } else {
      this.wFrame = 0;
    }

    // Cape: resists horizontal motion, sways
    this.capeV += (-dx * 0.35 - this.capeA * 0.12) * 0.55;
    this.capeV *= 0.82;
    this.capeA  = clamp(this.capeA + this.capeV, -0.9, 0.9);

    // --- Attack ---
    if (this.atkCooldown > 0) this.atkCooldown--;
    if ((input.wasPressed('KeyZ') || input.wasPressed('Space') || input.wasPressed('KeyX'))
        && this.atkCooldown === 0) {
      this.atk        = true;
      this.atkTimer   = 0;
      this.whichSword = 1 - this.whichSword;
      this.atkHit.clear();
    }
    if (this.atk) {
      this.atkTimer++;
      this._checkHits(enemies, particles);
      if (this.atkTimer >= this.atkDuration) {
        this.atk = false; this.atkTimer = 0; this.atkHit.clear();
        this.atkCooldown = this.atkCoolMax;
      }
    }

    // --- Invincibility ---
    if (this.inv) {
      this.flash++;
      if (--this.invTime <= 0) { this.inv = false; this.flash = 0; }
    }
  }

  _atkHitbox() {
    const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
    const r  = 52;
    const [vx, vy] = DIR_VEC[this.dir];
    return { x: cx + vx * r * 0.5, y: cy + vy * r * 0.5, r: r * 0.75 };
  }

  _checkHits(enemies, particles) {
    if (this.atkTimer < 4 || this.atkTimer > this.atkDuration - 4) return;
    const hb = this._atkHitbox();
    for (const e of enemies) {
      if (e.dead || this.atkHit.has(e.id)) continue;
      const ex = e.x + e.w/2, ey = e.y + e.h/2;
      if (dist(hb.x, hb.y, ex, ey) < hb.r + e.w * 0.5) {
        this.atkHit.add(e.id);
        e.takeDamage(this.atkDmg, this.dir);
        burst(particles, ex, ey, 10, ['#ff4400','#ff8800','#ffcc00'], 4, 3, 22);
        // Sword spark at contact
        burst(particles, (hb.x+ex)/2, (hb.y+ey)/2, 5, ['#ffffff','#ccccff'], 5, 2, 12);
      }
    }
  }

  takeDamage(amount) {
    if (this.inv || this.dead) return;
    this.hp -= amount;
    this.inv     = true;
    this.invTime = this.invMax;
    if (this.hp <= 0) { this.hp = 0; this.dead = true; }
  }

  draw(ctx, camX) {
    const sx = this.x - camX;
    const sy = this.y;
    const w  = this.w, h = this.h;
    const cx = sx + w/2, cy = sy + h/2;

    // Visibility flash
    if (this.inv && Math.floor(this.flash / 4) % 2 === 1) {
      ctx.globalAlpha = 0.25;
    }

    // --- Cape (behind body) ---
    ctx.save();
    ctx.translate(cx, cy - 4);
    ctx.rotate(this.capeA);
    const cg = ctx.createLinearGradient(-w*0.55, 0, w*0.55, h*0.6);
    cg.addColorStop(0, '#cc0000');
    cg.addColorStop(1, '#6e0000');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.moveTo(-w*0.48, -h*0.28);
    ctx.lineTo( w*0.48, -h*0.28);
    ctx.lineTo( w*0.65 + this.capeA*8, h*0.58);
    ctx.lineTo(-w*0.65 - this.capeA*8, h*0.58);
    ctx.closePath();
    ctx.fill();
    // Cape highlight
    ctx.fillStyle = 'rgba(255,80,80,0.18)';
    ctx.beginPath();
    ctx.moveTo(-w*0.3, -h*0.25);
    ctx.lineTo( w*0.1, -h*0.25);
    ctx.lineTo( w*0.15, h*0.1);
    ctx.lineTo(-w*0.28, h*0.1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // --- Legs ---
    const legBob = Math.sin(this.wFrame * Math.PI * 0.5) * 3;
    ctx.fillStyle = '#14224a';
    ctx.fillRect(cx - w*0.38, sy + h*0.65,  w*0.3, h*0.38 + legBob);
    ctx.fillRect(cx + w*0.08, sy + h*0.65,  w*0.3, h*0.38 - legBob);
    // Boots
    ctx.fillStyle = '#261000';
    ctx.fillRect(cx - w*0.42, sy + h*0.88 + legBob, w*0.36, h*0.14);
    ctx.fillRect(cx + w*0.06, sy + h*0.88 - legBob, w*0.36, h*0.14);

    // --- Body ---
    const bg = ctx.createLinearGradient(cx - w*0.5, sy + h*0.28, cx + w*0.5, sy + h*0.65);
    bg.addColorStop(0, '#253470');
    bg.addColorStop(1, '#16204a');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - w*0.48, sy + h*0.28, w*0.96, h*0.4);
    // Belt
    ctx.fillStyle = '#4a3210';
    ctx.fillRect(cx - w*0.48, sy + h*0.62, w*0.96, h*0.07);
    ctx.fillStyle = '#c8a800';
    ctx.fillRect(cx - w*0.07, sy + h*0.61, w*0.14, h*0.09);
    // Shoulder guards
    ctx.fillStyle = '#1c285e';
    ctx.fillRect(cx - w*0.58, sy + h*0.28, w*0.18, h*0.12);
    ctx.fillRect(cx + w*0.4,  sy + h*0.28, w*0.18, h*0.12);
    // Arms
    ctx.fillStyle = '#253470';
    ctx.fillRect(cx - w*0.76, sy + h*0.3,  w*0.3, h*0.34);
    ctx.fillRect(cx + w*0.46, sy + h*0.3,  w*0.3, h*0.34);
    // Bracers
    ctx.fillStyle = '#1a0e00';
    ctx.fillRect(cx - w*0.78, sy + h*0.52, w*0.28, h*0.14);
    ctx.fillRect(cx + w*0.5,  sy + h*0.52, w*0.28, h*0.14);

    // --- Neck ---
    ctx.fillStyle = '#d4aa80';
    ctx.fillRect(cx - w*0.16, sy + h*0.2, w*0.32, h*0.1);

    // --- Head ---
    ctx.fillStyle = '#d4aa80';
    ctx.fillRect(cx - w*0.36, sy + h*0.0, w*0.72, h*0.24);
    // Jaw shadow
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.fillRect(cx - w*0.36, sy + h*0.18, w*0.72, h*0.06);

    // --- White Hair ---
    ctx.fillStyle = '#e8e8ff';
    ctx.fillRect(cx - w*0.4,  sy - h*0.04, w*0.8,  h*0.1);   // top band
    ctx.fillRect(cx - w*0.44, sy + h*0.0,  w*0.12, h*0.18);  // left sideburn
    ctx.fillRect(cx + w*0.32, sy + h*0.0,  w*0.12, h*0.18);  // right sideburn
    // Hair highlight
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx - w*0.2,  sy - h*0.05, w*0.28, h*0.07);

    // --- Eyes ---
    // Eyes always shown from front perspective
    ctx.fillStyle = '#1a90ff';
    ctx.fillRect(cx - w*0.28, sy + h*0.08, w*0.14, h*0.08);
    ctx.fillRect(cx + w*0.14, sy + h*0.08, w*0.14, h*0.08);
    ctx.fillStyle = '#003388';
    ctx.fillRect(cx - w*0.24, sy + h*0.09, w*0.08, h*0.06);
    ctx.fillRect(cx + w*0.16, sy + h*0.09, w*0.08, h*0.06);
    // Eyebrows
    ctx.fillStyle = '#ccccff';
    ctx.fillRect(cx - w*0.3, sy + h*0.05, w*0.15, h*0.04);
    ctx.fillRect(cx + w*0.15, sy + h*0.05, w*0.15, h*0.04);

    // --- Swords ---
    this._drawSwords(ctx, sx, sy, w, h);

    // --- Attack arc ---
    if (this.atk) this._drawArc(ctx, cx, cy);

    ctx.globalAlpha = 1;
  }

  _drawSwords(ctx, sx, sy, w, h) {
    const cx = sx + w/2, cy = sy + h/2;
    // Right sword — hand position right
    const rx = cx + w * 0.68, ry = cy + h * 0.08;
    // Left sword  — hand position left
    const lx = cx - w * 0.68, ly = cy + h * 0.08;

    // Swing angle per direction and active sword
    const t = this.atkTimer / this.atkDuration;
    let a1 = 0.05 + Math.sin(Date.now() * 0.002) * 0.04; // idle
    let a2 = -0.05 + Math.cos(Date.now() * 0.002) * 0.04;

    if (this.atk) {
      const dir = this.dir;
      const swing = t * Math.PI * 1.0 - Math.PI * 0.5;
      if (this.whichSword === 0) {
        a1 = dir === DIR.RIGHT ? swing :
             dir === DIR.LEFT  ? -swing + Math.PI * 0.1 :
             dir === DIR.UP    ? swing - Math.PI * 0.5 :
                                 swing + Math.PI * 0.5;
      } else {
        a2 = dir === DIR.LEFT  ? swing :
             dir === DIR.RIGHT ? -swing + Math.PI * 0.1 :
             dir === DIR.UP    ? -swing + Math.PI * 0.5 :
                                 -swing - Math.PI * 0.5;
      }
    }

    ctx.save(); ctx.translate(rx, ry); ctx.rotate(a1); this._sword(ctx); ctx.restore();
    ctx.save(); ctx.translate(lx, ly); ctx.rotate(a2); this._sword(ctx); ctx.restore();
  }

  _sword(ctx) {
    // Blade
    const bl = ctx.createLinearGradient(-2, -36, 2, 0);
    bl.addColorStop(0, '#e8e8ff');
    bl.addColorStop(0.5, '#ffffff');
    bl.addColorStop(1, '#aaaacc');
    ctx.fillStyle = bl;
    ctx.fillRect(-2, -36, 4, 34);
    // Tip
    ctx.fillStyle = '#d0d0ff';
    ctx.beginPath();
    ctx.moveTo(-2, -36); ctx.lineTo(2, -36); ctx.lineTo(0, -44);
    ctx.closePath(); ctx.fill();
    // Guard
    ctx.fillStyle = '#c8a800';
    ctx.fillRect(-7, -3, 14, 4);
    // Handle wrap
    ctx.fillStyle = '#3a1a00';
    ctx.fillRect(-2, 1, 4, 11);
    ctx.fillStyle = '#8a5000';
    for (let i = 0; i < 3; i++) ctx.fillRect(-2, 1 + i*3.5, 4, 2);
    // Pommel
    ctx.fillStyle = '#c8a800';
    ctx.beginPath(); ctx.arc(0, 13, 3.5, 0, Math.PI*2); ctx.fill();
  }

  _drawArc(ctx, cx, cy) {
    const t = this.atkTimer / this.atkDuration;
    const r = 52;
    const angles = [
      [-0.6, 0.25],     // RIGHT
      [-Math.PI*1.1, -Math.PI*0.1], // UP
      [Math.PI*0.75, Math.PI*1.65], // LEFT
      [Math.PI*0.05, Math.PI*1.05], // DOWN
    ];
    const [sa, ea] = angles[this.dir];
    const ca = sa + (ea - sa) * t;

    // Trail arcs
    [[52, 0.35, '#ffffff'], [36, 0.5, '#88aaff'], [22, 0.6, '#aaddff']].forEach(([rad, alpha, col]) => {
      ctx.globalAlpha = (1 - t) * alpha;
      ctx.strokeStyle = col;
      ctx.lineWidth = rad === 52 ? 3 : 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, sa, ca);
      ctx.stroke();
    });
    ctx.globalAlpha = 1; ctx.lineWidth = 1;
  }
}

// ============================================================
// ENEMIES
// ============================================================

let _eid = 0;

class Enemy {
  constructor(x, y, type) {
    this.id   = _eid++;
    this.x    = x;
    this.y    = y;
    this.type = type;
    this.dead = false;
    this.deathT  = 0;
    this.deathMax = 45;

    // Per-type stats
    const S = {
      wolf:   { w:24, h:24, hp:4,  spd:1.6, dmg:1, arange:30, acoolMax:55,  aggro:190, pts:10  },
      bat:    { w:20, h:18, hp:3,  spd:2.4, dmg:1, arange:24, acoolMax:42,  aggro:210, pts:15  },
      shadow: { w:24, h:30, hp:7,  spd:1.9, dmg:2, arange:32, acoolMax:72,  aggro:200, pts:30  },
      boss:   { w:52, h:56, hp:32, spd:1.1, dmg:3, arange:58, acoolMax:100, aggro:320, pts:300 },
    }[type];
    Object.assign(this, S);
    this.maxHp = this.hp;

    // AI
    this.aiState    = 'patrol';
    this.patrolDir  = Math.random() > 0.5 ? 1 : -1;
    this.patrolT    = 0;
    this.patrolMax  = 100 + Math.random() * 120;
    this.acool      = 0;
    this.isAttacking = false;
    this.atkAnim    = 0;

    // Physics
    this.vx = 0; this.vy = 0;

    // Visuals
    this.hitFlash   = 0;
    this.hoverPhase = Math.random() * Math.PI * 2;
    this.wingFrame  = 0; this.wingT = 0;
    this.startX     = x; this.startY = y;
  }

  update(player, particles) {
    if (this.dead) { this.deathT++; return; }

    // Knockback
    this.x += this.vx; this.y += this.vy;
    this.vx *= 0.78;   this.vy *= 0.78;

    const px = player.x + player.w/2, py = player.y + player.h/2;
    const ex = this.x  + this.w/2,   ey = this.y  + this.h/2;
    const d  = dist(ex, ey, px, py);

    // State transitions
    if (!player.dead && d < this.aggro) this.aiState = 'chase';
    else if (d > this.aggro * 1.6)      this.aiState = 'patrol';

    if (this.aiState === 'patrol') {
      this.patrolT++;
      if (this.patrolT >= this.patrolMax) {
        this.patrolDir *= -1; this.patrolT = 0;
        this.patrolMax = 100 + Math.random() * 120;
      }
      if (this.type === 'bat') {
        this.y = this.startY + Math.sin(Date.now() * 0.002 + this.hoverPhase) * 22;
      }
      this.x += this.patrolDir * this.spd * 0.4;
      this.x = clamp(this.x, this.startX - 120, this.startX + 120);
    } else {
      // Chase / attack
      const angle = Math.atan2(py - ey, px - ex);
      if (d > this.arange) {
        this.x += Math.cos(angle) * this.spd;
        this.y += Math.sin(angle) * this.spd;
        if (this.type === 'bat')
          this.y += Math.sin(Date.now() * 0.003 + this.hoverPhase) * 0.6;
      } else {
        // Attack
        if (this.acool <= 0 && !player.dead) {
          this.acool      = this.acoolMax;
          this.isAttacking = true;
          this.atkAnim    = 18;
          if (!player.inv) player.takeDamage(this.dmg);
          burst(particles, px, py, 6, ['#ff0000','#ff6600'], 3, 2, 18);
        }
      }
    }

    if (this.acool > 0) this.acool--;
    if (this.atkAnim > 0) { this.atkAnim--; if (this.atkAnim === 0) this.isAttacking = false; }
    if (this.hitFlash > 0) this.hitFlash--;

    // Wing animation (bat)
    if (++this.wingT > 5) { this.wingFrame = (this.wingFrame + 1) % 4; this.wingT = 0; }

    // Boss death explosion
    if (this.dead && this.deathT === 1) {
      burst(particles, ex, ey, 30, ['#ff0000','#aa0000','#ff6600','#ffcc00'], 6, 5, 50);
    }
  }

  takeDamage(amount, dir) {
    if (this.dead) return;
    this.hp -= amount;
    this.hitFlash = 14;
    // Knockback
    const kb = this.type === 'boss' ? 1.8 : 4.5;
    const [vx, vy] = DIR_VEC[dir];
    this.vx = vx * kb; this.vy = vy * kb;
    if (this.hp <= 0) { this.hp = 0; this.dead = true; }
  }

  draw(ctx, camX) {
    const sx = this.x - camX, sy = this.y;
    const alpha = this.dead ? Math.max(0, 1 - this.deathT / this.deathMax) : 1;
    if (alpha <= 0) return;

    ctx.globalAlpha = alpha * (this.hitFlash > 0 && Math.floor(this.hitFlash/3)%2===0 ? 0.25 : 1);

    switch (this.type) {
      case 'wolf':   this._drawWolf(ctx, sx, sy);   break;
      case 'bat':    this._drawBat(ctx, sx, sy);    break;
      case 'shadow': this._drawShadow(ctx, sx, sy); break;
      case 'boss':   this._drawBoss(ctx, sx, sy);   break;
    }

    // HP bar for tougher enemies
    if ((this.type === 'shadow' || this.type === 'boss') && !this.dead) {
      ctx.globalAlpha = 1;
      const bw = this.w + 12, bx = sx - 6, by = sy - 13;
      ctx.fillStyle = '#330000'; ctx.fillRect(bx, by, bw, 6);
      ctx.fillStyle = '#cc0000'; ctx.fillRect(bx, by, bw * (this.hp/this.maxHp), 6);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(bx, by, bw, 6);
    }

    ctx.globalAlpha = 1;
  }

  _drawWolf(ctx, sx, sy) {
    const w = this.w, h = this.h;
    const cx = sx + w/2, cy = sy + h/2;
    // Body
    ctx.fillStyle = '#7a0015';
    ctx.fillRect(sx, sy + h*0.22, w, h*0.58);
    // Head
    ctx.fillStyle = '#990022';
    ctx.beginPath(); ctx.arc(cx, sy + h*0.24, h*0.24, 0, Math.PI*2); ctx.fill();
    // Horns
    ctx.fillStyle = '#3d0000';
    [[cx-w*0.18, -0.15], [cx+w*0.18, 0.15]].forEach(([hx, tilt]) => {
      ctx.save(); ctx.translate(hx, sy + h*0.06); ctx.rotate(tilt);
      ctx.beginPath();
      ctx.moveTo(-w*0.1, h*0.05); ctx.lineTo(0, -h*0.18); ctx.lineTo(w*0.1, h*0.05);
      ctx.closePath(); ctx.fill(); ctx.restore();
    });
    // Eyes
    ctx.fillStyle = '#ff4400';
    ctx.fillRect(cx - w*0.22, sy + h*0.16, w*0.14, h*0.08);
    ctx.fillRect(cx + w*0.08, sy + h*0.16, w*0.14, h*0.08);
    // Claws
    ctx.fillStyle = '#3d0000';
    ctx.fillRect(sx - w*0.12, sy + h*0.56, w*0.22, h*0.16);
    ctx.fillRect(sx + w*0.9,  sy + h*0.56, w*0.22, h*0.16);
    // Attack ring
    if (this.isAttacking) {
      ctx.strokeStyle = 'rgba(255,0,0,0.6)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, w*0.95, 0, Math.PI*2); ctx.stroke();
      ctx.lineWidth = 1;
    }
  }

  _drawBat(ctx, sx, sy) {
    const w = this.w, h = this.h;
    const cx = sx + w/2;
    const hover = Math.sin(Date.now() * 0.004 + this.hoverPhase) * 4;
    const ws = [1.0, 0.72, 0.42, 0.72][this.wingFrame];
    // Wings
    ctx.fillStyle = '#2d003d';
    [[-1, 1], [1, 1]].forEach(([side]) => {
      ctx.beginPath();
      ctx.moveTo(cx, sy + h*0.4 + hover);
      ctx.lineTo(cx + side * w*1.3*ws, sy + h*0.1 + hover);
      ctx.lineTo(cx + side * w*0.35,   sy + h*0.7 + hover);
      ctx.closePath(); ctx.fill();
    });
    // Membrane details
    ctx.strokeStyle = '#4a005a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, sy + h*0.4 + hover);
    ctx.lineTo(cx - w*1.3*ws, sy + h*0.1 + hover);
    ctx.stroke();
    // Body
    ctx.fillStyle = '#3d0050';
    ctx.beginPath(); ctx.ellipse(cx, sy + h*0.5 + hover, w*0.38, h*0.45, 0, 0, Math.PI*2); ctx.fill();
    // Head
    ctx.fillStyle = '#550070';
    ctx.beginPath(); ctx.arc(cx, sy + h*0.2 + hover, h*0.27, 0, Math.PI*2); ctx.fill();
    // Ears
    ctx.fillStyle = '#3d0050';
    [[cx-w*0.16, -0.4], [cx+w*0.16, 0.4]].forEach(([ex, tilt]) => {
      ctx.save(); ctx.translate(ex, sy + h*0.05 + hover); ctx.rotate(tilt);
      ctx.beginPath();
      ctx.moveTo(-w*0.08, h*0.04); ctx.lineTo(0, -h*0.22); ctx.lineTo(w*0.08, h*0.04);
      ctx.closePath(); ctx.fill(); ctx.restore();
    });
    // Eyes
    ctx.fillStyle = '#ff0088';
    ctx.fillRect(cx - w*0.22, sy + h*0.15 + hover, w*0.12, h*0.09);
    ctx.fillRect(cx + w*0.1,  sy + h*0.15 + hover, w*0.12, h*0.09);
  }

  _drawShadow(ctx, sx, sy) {
    const w = this.w, h = this.h;
    const cx = sx + w/2, cy = sy + h/2;
    const p = Math.sin(Date.now() * 0.003) * 0.25 + 0.75;
    // Aura
    const ag = ctx.createRadialGradient(cx, cy, 4, cx, cy, w*1.1);
    ag.addColorStop(0, `rgba(130,0,200,${p*0.4})`);
    ag.addColorStop(1, 'rgba(80,0,120,0)');
    ctx.fillStyle = ag;
    ctx.beginPath(); ctx.arc(cx, cy, w*1.1, 0, Math.PI*2); ctx.fill();
    // Cloak
    ctx.fillStyle = '#18002a';
    ctx.beginPath();
    ctx.moveTo(cx, sy);
    ctx.lineTo(sx + w, sy + h);
    ctx.lineTo(sx,     sy + h);
    ctx.closePath(); ctx.fill();
    // Inner robe
    ctx.fillStyle = '#2a0044';
    ctx.fillRect(cx - w*0.28, sy + h*0.2, w*0.56, h*0.52);
    // Skull face
    ctx.fillStyle = '#d8d0c8';
    ctx.beginPath(); ctx.arc(cx, sy + h*0.24, h*0.19, 0, Math.PI*2); ctx.fill();
    // Eye sockets
    ctx.fillStyle = '#18002a';
    ctx.fillRect(cx - w*0.22, sy + h*0.16, w*0.14, h*0.1);
    ctx.fillRect(cx + w*0.08, sy + h*0.16, w*0.14, h*0.1);
    // Purple eyes
    ctx.fillStyle = `rgba(200,0,255,${p})`;
    ctx.beginPath(); ctx.arc(cx - w*0.15, sy + h*0.19, w*0.06, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w*0.15, sy + h*0.19, w*0.06, 0, Math.PI*2); ctx.fill();
    // Claws at bottom
    ctx.fillStyle = '#3a0055';
    for (let i = 0; i < 3; i++) {
      const clx = sx + w*0.1 + i * w*0.38;
      ctx.fillRect(clx, sy + h*0.72, w*0.1, h*0.34);
      ctx.beginPath();
      ctx.moveTo(clx, sy + h*1.06); ctx.lineTo(clx + w*0.05, sy + h*1.16); ctx.lineTo(clx + w*0.1, sy + h*1.06);
      ctx.closePath(); ctx.fill();
    }
    if (this.isAttacking) {
      ctx.strokeStyle = `rgba(180,0,255,0.7)`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, w*1.05, 0, Math.PI*2); ctx.stroke();
      ctx.lineWidth = 1;
    }
  }

  _drawBoss(ctx, sx, sy) {
    const w = this.w, h = this.h;
    const cx = sx + w/2, cy = sy + h/2;
    const p = Math.sin(Date.now() * 0.003) * 0.3 + 0.7;

    // Outer aura ring
    const ag = ctx.createRadialGradient(cx, cy, w*0.3, cx, cy, w*1.6);
    ag.addColorStop(0, `rgba(200,0,0,${p*0.35})`);
    ag.addColorStop(1, 'rgba(100,0,0,0)');
    ctx.fillStyle = ag;
    ctx.beginPath(); ctx.arc(cx, cy, w*1.6, 0, Math.PI*2); ctx.fill();

    // Legs
    ctx.fillStyle = '#2d0000';
    ctx.fillRect(cx - w*0.38, sy + h*0.8, w*0.32, h*0.22);
    ctx.fillRect(cx + w*0.06, sy + h*0.8, w*0.32, h*0.22);

    // Body
    const bg = ctx.createLinearGradient(cx, sy + h*0.22, cx, sy + h*0.82);
    bg.addColorStop(0, '#5a0000');
    bg.addColorStop(1, '#330000');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - w*0.42, sy + h*0.22, w*0.84, h*0.62);
    // Chest scar
    ctx.strokeStyle = '#ff0000';
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(cx - w*0.12, sy + h*0.32); ctx.lineTo(cx + w*0.12, sy + h*0.58);
    ctx.moveTo(cx + w*0.12, sy + h*0.32); ctx.lineTo(cx - w*0.12, sy + h*0.58);
    ctx.stroke();
    ctx.globalAlpha = ctx.globalAlpha; // keep current alpha chain
    ctx.lineWidth = 1;

    // Arms — muscular
    ctx.fillStyle = '#440000';
    ctx.fillRect(cx - w*0.72, sy + h*0.24, w*0.32, h*0.5);
    ctx.fillRect(cx + w*0.4,  sy + h*0.24, w*0.32, h*0.5);
    // Fists
    ctx.fillStyle = '#3d0000';
    ctx.beginPath(); ctx.arc(cx - w*0.56, sy + h*0.76, w*0.18, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w*0.56, sy + h*0.76, w*0.18, 0, Math.PI*2); ctx.fill();

    // Head
    ctx.fillStyle = '#660000';
    ctx.beginPath(); ctx.arc(cx, sy + h*0.17, h*0.21, 0, Math.PI*2); ctx.fill();

    // Crown of 5 horns
    ctx.fillStyle = '#220000';
    for (let i = 0; i < 5; i++) {
      const hx = cx - w*0.44 + i * w*0.22;
      ctx.beginPath();
      ctx.moveTo(hx - w*0.07, sy + h*0.05);
      ctx.lineTo(hx, sy - h*0.1 - (i===2 ? h*0.06 : 0));
      ctx.lineTo(hx + w*0.07, sy + h*0.05);
      ctx.closePath(); ctx.fill();
    }

    // Glowing eyes
    ctx.shadowColor = '#ff0000'; ctx.shadowBlur = 18;
    ctx.fillStyle = '#ff2200';
    ctx.beginPath(); ctx.arc(cx - w*0.2, sy + h*0.12, w*0.09, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + w*0.2, sy + h*0.12, w*0.09, 0, Math.PI*2); ctx.fill();
    ctx.shadowBlur = 0;

    // Mouth with fangs
    ctx.fillStyle = '#110000';
    ctx.fillRect(cx - w*0.22, sy + h*0.21, w*0.44, h*0.1);
    ctx.fillStyle = '#eeeeee';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(cx - w*0.18 + i*w*0.12, sy + h*0.21);
      ctx.lineTo(cx - w*0.14 + i*w*0.12, sy + h*0.31);
      ctx.lineTo(cx - w*0.10 + i*w*0.12, sy + h*0.21);
      ctx.closePath(); ctx.fill();
    }

    // Attack burst
    if (this.isAttacking) {
      ctx.strokeStyle = '#ff0000';
      ctx.lineWidth = 4;
      ctx.shadowColor = '#ff0000'; ctx.shadowBlur = 15;
      ctx.beginPath(); ctx.arc(cx, cy, w*1.2, 0, Math.PI*2); ctx.stroke();
      ctx.shadowBlur = 0; ctx.lineWidth = 1;
    }
  }
}

// ============================================================
// ENEMY SPAWNER
// ============================================================

function spawnEnemies() {
  const rng = new RNG(777);
  const CY  = WORLD_H / 2;
  const arr = [];

  const add = (x, y, type) => arr.push(new Enemy(x, y, type));

  // Zone 0 — Forest Entrance (x 450–1500)
  for (let i = 0; i < 8; i++)
    add(480 + i*140 + rng.range(0,60), CY + rng.range(-100,100), 'wolf');
  for (let i = 0; i < 4; i++)
    add(550 + i*220 + rng.range(0,60), CY + rng.range(-100,100), 'bat');

  // Zone 1 — Deep Forest (x 1700–3100)
  for (let i = 0; i < 10; i++)
    add(1750 + i*140 + rng.range(0,60), CY + rng.range(-110,110), 'wolf');
  for (let i = 0; i < 6; i++)
    add(1850 + i*220 + rng.range(0,60), CY + rng.range(-110,110), 'bat');
  for (let i = 0; i < 3; i++)
    add(2300 + i*320 + rng.range(0,60), CY + rng.range(-90,90),  'shadow');

  // Zone 2 — Dark Thicket (x 3300–4700)
  for (let i = 0; i < 8; i++)
    add(3350 + i*170 + rng.range(0,60), CY + rng.range(-110,110), 'wolf');
  for (let i = 0; i < 7; i++)
    add(3450 + i*200 + rng.range(0,60), CY + rng.range(-110,110), 'shadow');
  for (let i = 0; i < 4; i++)
    add(3700 + i*250 + rng.range(0,60), CY + rng.range(-100,100), 'bat');

  // Zone 3 — Castle Approach (x 4900–5900)
  for (let i = 0; i < 7; i++)
    add(4950 + i*150 + rng.range(0,60), CY + rng.range(-100,100), 'shadow');
  for (let i = 0; i < 4; i++)
    add(5050 + i*180 + rng.range(0,60), CY + rng.range(-100,100), 'wolf');

  // Gate boss
  add(5980, CY - 28, 'boss');

  return arr;
}

// ============================================================
// CAMERA
// ============================================================

class Camera {
  constructor() { this.x = 0; this.shakeT = 0; }
  update(player) {
    const tx = clamp(player.x + player.w/2 - CANVAS_W/2, 0, WORLD_W - CANVAS_W);
    this.x = lerp(this.x, tx, 0.1);
    if (this.shakeT > 0) this.shakeT--;
  }
  shake(t) { this.shakeT = t; }
  get sx() { return this.x + (this.shakeT > 0 ? (Math.random()-0.5)*7 : 0); }
}

// ============================================================
// HUD
// ============================================================

class HUD {
  constructor() {
    this.score     = 0;
    this.zoneMsg   = '';
    this.zoneMsgT  = 0;
    this.lastZone  = -1;
  }

  update(player, world) {
    const z = getZone(player.x);
    if (z !== this.lastZone) {
      this.lastZone = z;
      if (z < ZONE_NAMES.length) { this.zoneMsg = ZONE_NAMES[z]; this.zoneMsgT = 180; }
    }
    if (this.zoneMsgT > 0) this.zoneMsgT--;
  }

  addScore(pts) { this.score += pts; }

  draw(ctx, player, enemies) {
    // Hearts
    for (let i = 0; i < player.maxHp; i++) {
      this._heart(ctx, 12 + i*26, 12, i < player.hp);
    }

    // Enemy counter
    const alive = enemies.filter(e => !e.dead).length;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(CANVAS_W - 148, 8, 140, 28);
    ctx.fillStyle = '#ff6644';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`☠ Demons: ${alive}`, CANVAS_W - 12, 27);

    // Score
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(CANVAS_W - 148, 42, 140, 26);
    ctx.fillStyle = '#ffd700';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`Score: ${this.score}`, CANVAS_W - 12, 59);
    ctx.textAlign = 'left';

    // Controls hint (bottom)
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, CANVAS_H - 24, 320, 24);
    ctx.fillStyle = '#888888';
    ctx.font = '11px monospace';
    ctx.fillText('Move: WASD/Arrows   Attack: Z / Space / X', 8, CANVAS_H - 8);

    // Zone announcement
    if (this.zoneMsgT > 0) {
      const a  = Math.min(1, this.zoneMsgT / 40) * Math.min(1, (this.zoneMsgT) / 40);
      ctx.globalAlpha = a;
      const tw = ctx.measureText(`— ${this.zoneMsg} —`).width + 60;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(CANVAS_W/2 - tw/2 - 4, 85, tw + 8, 44);
      ctx.strokeStyle = '#4a3000';
      ctx.lineWidth = 2;
      ctx.strokeRect(CANVAS_W/2 - tw/2 - 4, 85, tw + 8, 44);
      ctx.lineWidth = 1;
      ctx.fillStyle = '#ffd700';
      ctx.font = 'bold 21px serif';
      ctx.textAlign = 'center';
      ctx.fillText(`— ${this.zoneMsg} —`, CANVAS_W/2, 115);
      ctx.textAlign = 'left';
      ctx.globalAlpha = 1;
    }
  }

  _heart(ctx, x, y, filled) {
    const s = 9;
    ctx.fillStyle = filled ? '#cc0000' : '#2a2a2a';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + s,     y + s*0.4);
    ctx.bezierCurveTo(x+s, y,    x+s*2, y,    x+s*2, y+s*0.4);
    ctx.bezierCurveTo(x+s*2, y+s, x+s,  y+s*1.5, x+s, y+s*1.8);
    ctx.bezierCurveTo(x+s, y+s*1.5, x,  y+s,   x,   y+s*0.4);
    ctx.bezierCurveTo(x, y,    x+s, y,    x+s, y+s*0.4);
    ctx.fill(); ctx.stroke();
    if (filled) {
      ctx.fillStyle = 'rgba(255,100,100,0.45)';
      ctx.beginPath();
      ctx.ellipse(x + s*0.65, y + s*0.45, s*0.28, s*0.2, -0.3, 0, Math.PI*2);
      ctx.fill();
    }
  }
}

// ============================================================
// TITLE / END SCREENS
// ============================================================

function drawTitle(ctx, f) {
  // Sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
  sky.addColorStop(0, '#010110');
  sky.addColorStop(1, '#0a0520');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Stars
  for (let i = 0; i < 120; i++) {
    const sx = (i*173.7 + f*0.08) % CANVAS_W;
    const sy = (i*97.3)  % (CANVAS_H * 0.65);
    const blink = Math.sin(f*0.06 + i) > 0.3;
    if (blink) {
      ctx.fillStyle = `rgba(255,255,255,${0.4 + (i%3)*0.2})`;
      ctx.fillRect(sx, sy, i%5===0 ? 2 : 1, i%5===0 ? 2 : 1);
    }
  }

  // Forest silhouette
  ctx.fillStyle = '#040d02';
  for (let i = 0; i < 22; i++) {
    const tx = (i * 39) % CANVAS_W;
    const th = 90 + (i*37) % 90;
    const tw = 35 + (i*13) % 20;
    ctx.beginPath();
    ctx.moveTo(tx, CANVAS_H);
    ctx.lineTo(tx + tw/2, CANVAS_H - th);
    ctx.lineTo(tx + tw, CANVAS_H);
    ctx.fill();
  }

  // Red moon
  const moonGlow = ctx.createRadialGradient(CANVAS_W*0.8, 80, 8, CANVAS_W*0.8, 80, 70);
  moonGlow.addColorStop(0, 'rgba(180,0,0,0.25)');
  moonGlow.addColorStop(1, 'rgba(80,0,0,0)');
  ctx.fillStyle = moonGlow;
  ctx.beginPath(); ctx.arc(CANVAS_W*0.8, 80, 70, 0, Math.PI*2); ctx.fill();
  ctx.fillStyle = '#cc0000';
  ctx.beginPath(); ctx.arc(CANVAS_W*0.8, 80, 28, 0, Math.PI*2); ctx.fill();
  ctx.fillStyle = '#ff2200';
  ctx.beginPath(); ctx.arc(CANVAS_W*0.8 - 5, 75, 22, 0, Math.PI*2); ctx.fill();

  // Title glow
  const gp = Math.sin(f*0.045)*0.5 + 0.5;
  ctx.shadowColor = '#aa00ff';
  ctx.shadowBlur  = 18 + gp*22;

  ctx.fillStyle = '#f0f0ff';
  ctx.font = 'bold 56px serif';
  ctx.textAlign = 'center';
  ctx.fillText('UNLIMITED', CANVAS_W/2, CANVAS_H*0.28);
  ctx.fillStyle = '#cc0000';
  ctx.fillText('BLADE WORKS', CANVAS_W/2, CANVAS_H*0.28 + 66);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#888899';
  ctx.font = '15px monospace';
  ctx.fillText('Journey through the cursed forest · Reach the Castle', CANVAS_W/2, CANVAS_H*0.28+100);

  // Player silhouette
  _drawHeroSilhouette(ctx, CANVAS_W/2, CANVAS_H*0.62, f);

  // Blink prompt
  if (Math.floor(f/28) % 2 === 0) {
    ctx.fillStyle = '#ffd700';
    ctx.font = 'bold 17px monospace';
    ctx.fillText('▶  Press ENTER or SPACE to Begin  ◀', CANVAS_W/2, CANVAS_H*0.88);
  }
  ctx.fillStyle = '#555566';
  ctx.font = '12px monospace';
  ctx.fillText('WASD / Arrows: Move   Z / Space / X: Attack', CANVAS_W/2, CANVAS_H*0.94);
  ctx.textAlign = 'left';
}

function _drawHeroSilhouette(ctx, px, py, f) {
  const bob = Math.sin(f*0.055) * 3;
  // Cape
  ctx.fillStyle = '#880000';
  ctx.beginPath();
  ctx.moveTo(px-14, py-8+bob); ctx.lineTo(px+14, py-8+bob);
  ctx.lineTo(px+18, py+32+bob); ctx.lineTo(px-18, py+32+bob);
  ctx.closePath(); ctx.fill();
  // Body
  ctx.fillStyle = '#1a2248';
  ctx.fillRect(px-11, py-10+bob, 22, 28);
  // Head
  ctx.fillStyle = '#c8a070';
  ctx.fillRect(px-9,  py-30+bob, 18, 22);
  // White hair
  ctx.fillStyle = '#e8e8ff';
  ctx.fillRect(px-11, py-34+bob, 22, 8);
  // Crossed swords
  ctx.strokeStyle = '#c8c8e0';
  ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(px-26, py-28+bob); ctx.lineTo(px+6,  py+14+bob); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(px+26, py-28+bob); ctx.lineTo(px-6,  py+14+bob); ctx.stroke();
  // Sword guards
  ctx.strokeStyle = '#c8a800';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(px-18, py-10+bob); ctx.lineTo(px-6,  py-2+bob);  ctx.stroke();
  ctx.beginPath(); ctx.moveTo(px+18, py-10+bob); ctx.lineTo(px+6,  py-2+bob);  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawGameOver(ctx, f) {
  ctx.fillStyle = 'rgba(0,0,0,0.82)';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  const gp = Math.sin(f*0.06)*0.5+0.5;
  ctx.shadowColor = '#ff0000'; ctx.shadowBlur = 20+gp*18;
  ctx.fillStyle = '#ff1100';
  ctx.font = 'bold 66px serif';
  ctx.textAlign = 'center';
  ctx.fillText('GAME OVER', CANVAS_W/2, CANVAS_H*0.38);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#888899';
  ctx.font = '20px monospace';
  ctx.fillText('The warrior fell to the darkness…', CANVAS_W/2, CANVAS_H*0.54);
  if (Math.floor(f/28) % 2 === 0) {
    ctx.fillStyle = '#ffd700';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('Press ENTER to Try Again', CANVAS_W/2, CANVAS_H*0.72);
  }
  ctx.textAlign = 'left';
}

function drawVictory(ctx, f) {
  ctx.fillStyle = 'rgba(0,0,8,0.88)';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  // Golden confetti
  for (let i = 0; i < 28; i++) {
    const px = (i*157.3 + f*2.2) % CANVAS_W;
    const py = CANVAS_H - ((f*1.4 + i*55) % CANVAS_H);
    ctx.fillStyle = `hsl(${(f*3+i*15)%360},100%,68%)`;
    ctx.fillRect(px, py, 5, 5);
  }
  // Glow banner
  const gp = Math.sin(f*0.05)*0.4+0.6;
  ctx.shadowColor = '#ffd700'; ctx.shadowBlur = 28+gp*18;
  ctx.fillStyle = '#ffd700';
  ctx.font = 'bold 22px serif';
  ctx.textAlign = 'center';
  ctx.fillText('★  UNLIMITED BLADE WORKS  ★', CANVAS_W/2, CANVAS_H*0.22);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 54px serif';
  ctx.fillText('VICTORY', CANVAS_W/2, CANVAS_H*0.42);
  ctx.fillStyle = '#ccccdd';
  ctx.font = '20px serif';
  ctx.fillText('The warrior has reached the castle.', CANVAS_W/2, CANVAS_H*0.57);
  ctx.fillText('Every demon met the edge of his blades.', CANVAS_W/2, CANVAS_H*0.64);
  ctx.fillStyle = '#ff6644';
  ctx.font = 'italic 18px serif';
  ctx.fillText('"These swords will never stop cutting."', CANVAS_W/2, CANVAS_H*0.74);
  if (Math.floor(f/28) % 2 === 0) {
    ctx.fillStyle = '#88ffaa';
    ctx.font = 'bold 15px monospace';
    ctx.fillText('Press ENTER to Play Again', CANVAS_W/2, CANVAS_H*0.88);
  }
  ctx.textAlign = 'left';
}

// ============================================================
// GAME
// ============================================================

class Game {
  constructor() {
    this.canvas = document.getElementById('gameCanvas');
    this.ctx    = this.canvas.getContext('2d');
    this.canvas.width  = CANVAS_W;
    this.canvas.height = CANVAS_H;

    this.input  = new Input();
    this.state  = 'title';
    this.frame  = 0;
    this._init();
    this._loop();
  }

  _init() {
    this.world     = new World();
    this.player    = new Player();
    this.enemies   = spawnEnemies();
    this.camera    = new Camera();
    this.hud       = new HUD();
    this.particles = [];
  }

  _update() {
    this.frame++;
    const { input } = this;
    const restart = input.wasPressed('Enter') || input.wasPressed('Space');

    switch (this.state) {
      case 'title':
        if (restart) { this.state = 'playing'; this.frame = 0; this._init(); }
        break;

      case 'playing': {
        this.player.update(input, this.world, this.enemies, this.particles);

        for (const e of this.enemies)
          e.update(this.player, this.particles);

        // Collect score from fully-expired dead enemies
        this.enemies = this.enemies.filter(e => {
          if (e.dead && e.deathT >= e.deathMax) {
            this.hud.addScore(e.pts);
            return false;
          }
          return true;
        });

        // Particles
        this.particles = this.particles.filter(p => { p.update(); return !p.dead(); });

        this.camera.update(this.player);
        this.hud.update(this.player, this.world);

        // Camera shake on player hit
        if (this.player.invTime === this.player.invMax - 1) this.camera.shake(12);

        // Win: player reaches castle gate
        if (this.player.x > this.world.castleX + 50) {
          this.state = 'win';
          this.frame = 0;
        }
        // Game Over
        if (this.player.dead && this.player.deathTime > 80) {
          this.state = 'gameover';
          this.frame = 0;
        }
        break;
      }

      case 'gameover':
      case 'win':
        if (restart) { this.state = 'title'; this.frame = 0; }
        break;
    }

    input.flush();
  }

  _draw() {
    const { ctx } = this;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    if (this.state === 'title') {
      drawTitle(ctx, this.frame);
      return;
    }

    const camX = this.camera.sx;

    // World
    this.world.draw(ctx, camX, this.frame);

    // Particles behind entities
    for (const p of this.particles) p.draw(ctx, camX, 0);

    // Enemies sorted by Y (painter's algorithm)
    const vis = this.enemies.filter(e => e.x > camX - 100 && e.x < camX + CANVAS_W + 100);
    vis.sort((a, b) => a.y - b.y);
    for (const e of vis) e.draw(ctx, camX);

    // Player
    if (!this.player.dead || this.player.deathTime < 60)
      this.player.draw(ctx, camX);

    // HUD
    this.hud.draw(ctx, this.player, this.enemies);

    // Overlay screens
    if (this.state === 'gameover') drawGameOver(ctx, this.frame);
    if (this.state === 'win')      drawVictory(ctx, this.frame);
  }

  _loop() {
    this._update();
    this._draw();
    requestAnimationFrame(() => this._loop());
  }
}

// ============================================================
// BOOT
// ============================================================
window.addEventListener('load', () => new Game());
