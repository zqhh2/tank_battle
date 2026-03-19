(() => {
  "use strict";

  /** @type {HTMLCanvasElement} */
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });

  const hpText = document.getElementById("hpText");
  const scoreText = document.getElementById("scoreText");
  const waveText = document.getElementById("waveText");
  const pauseBtn = document.getElementById("pauseBtn");
  const exitBtn = document.getElementById("exitBtn");
  const restartBtn = document.getElementById("restartBtn");

  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlayTitle");
  const overlayDesc = document.getElementById("overlayDesc");
  const overlayRestartBtn = document.getElementById("overlayRestartBtn");
  const overlayCloseBtn = document.getElementById("overlayCloseBtn");

  const W = canvas.width;
  const H = canvas.height;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;
  const now = () => performance.now();

  function rgba(r, g, b, a) {
    return `rgba(${r},${g},${b},${a})`;
  }

  function dist2(ax, ay, bx, by) {
    const dx = ax - bx;
    const dy = ay - by;
    return dx * dx + dy * dy;
  }

  function aabb(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function normAngle(a) {
    while (a < -Math.PI) a += Math.PI * 2;
    while (a > Math.PI) a -= Math.PI * 2;
    return a;
  }

  const Keys = {
    pressed: new Set(),
    isDown(code) {
      return this.pressed.has(code);
    },
  };

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    Keys.pressed.add(e.code);
    if (e.code === "KeyR") Game.restart();
    if (e.code === "KeyP") Game.togglePause();
    if (e.code === "Escape") Game.togglePause(true);
  });
  window.addEventListener("keyup", (e) => Keys.pressed.delete(e.code));

  function showOverlay(title, desc, closable = true) {
    overlayTitle.textContent = title;
    overlayDesc.textContent = desc;
    overlay.hidden = false;
    overlayCloseBtn.hidden = !closable;
  }

  function hideOverlay() {
    overlay.hidden = true;
  }

  pauseBtn.addEventListener("click", () => Game.togglePause());
  exitBtn?.addEventListener("click", () => {
    // Return to home page. (More reliable than window.close in browsers.)
    window.location.href = "./index.html";
  });
  restartBtn.addEventListener("click", () => Game.restart());
  overlayRestartBtn.addEventListener("click", () => Game.restart());
  overlayCloseBtn.addEventListener("click", () => {
    hideOverlay();
    Game.setPaused(false);
  });

  // ---- Map / Tiles ---------------------------------------------------------
  const TILE = 30;
  const GRID_W = Math.floor(W / TILE);
  const GRID_H = Math.floor(H / TILE);

  const Tile = {
    Empty: 0,
    Brick: 1,
    Steel: 2,
    Water: 3,
    Grass: 4,
  };

  const tileProps = {
    [Tile.Empty]: { solid: false, bulletSolid: false, alpha: 0 },
    [Tile.Brick]: { solid: true, bulletSolid: true, alpha: 1 },
    [Tile.Steel]: { solid: true, bulletSolid: true, alpha: 1 },
    [Tile.Water]: { solid: true, bulletSolid: false, alpha: 1 },
    [Tile.Grass]: { solid: false, bulletSolid: false, alpha: 0.75 },
  };

  function tileAt(map, gx, gy) {
    if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) return Tile.Steel;
    return map[gy * GRID_W + gx] ?? Tile.Empty;
  }

  function setTile(map, gx, gy, v) {
    if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) return;
    map[gy * GRID_W + gx] = v;
  }

  function makeMap(wave) {
    const map = new Array(GRID_W * GRID_H).fill(Tile.Empty);

    // Border steel
    for (let x = 0; x < GRID_W; x++) {
      setTile(map, x, 0, Tile.Steel);
      setTile(map, x, GRID_H - 1, Tile.Steel);
    }
    for (let y = 0; y < GRID_H; y++) {
      setTile(map, 0, y, Tile.Steel);
      setTile(map, GRID_W - 1, y, Tile.Steel);
    }

    // Random blocks with symmetry-ish
    const brickCount = clamp(70 + wave * 8, 70, 150);
    const steelCount = clamp(18 + Math.floor(wave * 2.2), 18, 40);
    const waterCount = clamp(14 + Math.floor(wave * 1.8), 14, 36);
    const grassCount = clamp(25 + Math.floor(wave * 3.2), 25, 60);

    function place(type, n) {
      let tries = 0;
      while (n > 0 && tries++ < 5000) {
        const x = Math.floor(rand(2, GRID_W - 2));
        const y = Math.floor(rand(2, GRID_H - 2));
        if (tileAt(map, x, y) !== Tile.Empty) continue;
        // Keep spawn corridors a bit open
        if (y > GRID_H - 6 && x < 6) continue;
        if (y < 6 && x > GRID_W - 6) continue;
        setTile(map, x, y, type);
        // mirror
        if (Math.random() < 0.65) {
          const mx = GRID_W - 1 - x;
          const my = GRID_H - 1 - y;
          if (tileAt(map, mx, my) === Tile.Empty) setTile(map, mx, my, type);
        }
        n--;
      }
    }

    place(Tile.Brick, brickCount);
    place(Tile.Steel, steelCount);
    place(Tile.Water, waterCount);
    place(Tile.Grass, grassCount);

    // carve a safer area around player spawn (bottom-left)
    for (let y = GRID_H - 5; y < GRID_H - 1; y++) {
      for (let x = 1; x < 6; x++) {
        setTile(map, x, y, Tile.Empty);
      }
    }

    return map;
  }

  function tileRect(gx, gy) {
    return { x: gx * TILE, y: gy * TILE, w: TILE, h: TILE };
  }

  // ---- Entities ------------------------------------------------------------
  const EntityKind = {
    Player: "player",
    Enemy: "enemy",
    Bullet: "bullet",
    Spark: "spark",
    Explosion: "explosion",
    Pickup: "pickup",
  };

  const TEAM = {
    Player: 1,
    Enemy: 2,
  };

  function circleRectCollide(cx, cy, r, rx, ry, rw, rh) {
    const qx = clamp(cx, rx, rx + rw);
    const qy = clamp(cy, ry, ry + rh);
    return dist2(cx, cy, qx, qy) <= r * r;
  }

  function rectVsMap(map, x, y, w, h, solidForBullets = false) {
    const left = Math.floor(x / TILE);
    const right = Math.floor((x + w) / TILE);
    const top = Math.floor(y / TILE);
    const bottom = Math.floor((y + h) / TILE);
    for (let gy = top; gy <= bottom; gy++) {
      for (let gx = left; gx <= right; gx++) {
        const t = tileAt(map, gx, gy);
        const p = tileProps[t];
        const solid = solidForBullets ? p.bulletSolid : p.solid;
        if (!solid) continue;
        const r = tileRect(gx, gy);
        if (aabb(x, y, w, h, r.x, r.y, r.w, r.h)) return { hit: true, tile: t, gx, gy, rect: r };
      }
    }
    return { hit: false };
  }

  function lineOfSight(map, ax, ay, bx, by) {
    // DDA grid traversal, checking bullet-solid tiles
    const dx = bx - ax;
    const dy = by - ay;
    const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (TILE * 0.33));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = lerp(ax, bx, t);
      const y = lerp(ay, by, t);
      const gx = Math.floor(x / TILE);
      const gy = Math.floor(y / TILE);
      const tt = tileAt(map, gx, gy);
      if (tileProps[tt].bulletSolid) return false;
    }
    return true;
  }

  function makeTank(opts) {
    const t = {
      kind: opts.kind,
      team: opts.team,
      x: opts.x,
      y: opts.y,
      w: 26,
      h: 26,
      angle: opts.angle ?? 0,
      speed: opts.speed ?? 150,
      turnSpeed: opts.turnSpeed ?? 10,
      hp: opts.hp ?? 100,
      maxHp: opts.hp ?? 100,
      fireCooldownMs: opts.fireCooldownMs ?? 420,
      lastShotAt: -1e9,
      bulletSpeed: opts.bulletSpeed ?? 380,
      bulletDamage: opts.bulletDamage ?? 18,
      bulletBounces: opts.bulletBounces ?? 1,
      bulletLifeMs: opts.bulletLifeMs ?? 1600,
      dashCooldownMs: 2500,
      dashLastAt: -1e9,
      dashMs: 220,
      dashLeftMs: 0,
      dashSpeed: 330,
      ai: opts.ai ?? null,
      invulnLeftMs: 0,
      color: opts.color ?? "#5eead4",
      outline: "rgba(255,255,255,.18)",
      name: opts.name ?? "",
    };
    return t;
  }

  function makeBullet(fromTank, x, y, angle) {
    return {
      kind: EntityKind.Bullet,
      team: fromTank.team,
      x,
      y,
      r: 4.5,
      angle,
      vx: Math.cos(angle) * fromTank.bulletSpeed,
      vy: Math.sin(angle) * fromTank.bulletSpeed,
      damage: fromTank.bulletDamage,
      leftBounces: fromTank.bulletBounces,
      bornAt: now(),
      lifeMs: fromTank.bulletLifeMs,
      sparkle: 0,
    };
  }

  function makeExplosion(x, y, radius, color) {
    return {
      kind: EntityKind.Explosion,
      x,
      y,
      r: 0,
      maxR: radius,
      bornAt: now(),
      lifeMs: 420,
      color,
    };
  }

  function makeSpark(x, y, vx, vy, color) {
    return {
      kind: EntityKind.Spark,
      x,
      y,
      vx,
      vy,
      bornAt: now(),
      lifeMs: 320 + Math.random() * 220,
      color,
    };
  }

  function makePickup(x, y, type) {
    return {
      kind: EntityKind.Pickup,
      x,
      y,
      r: 10,
      type, // "hp" | "power" | "shield"
      bornAt: now(),
      lifeMs: 12000,
      wobble: Math.random() * 10,
    };
  }

  // ---- Game state ----------------------------------------------------------
  const Game = {
    map: makeMap(1),
    entities: [],
    player: null,
    score: 0,
    wave: 1,
    paused: false,
    over: false,
    lastTickAt: now(),
    uiDirtyAt: 0,
    enemySpawned: 0,
    enemyToSpawn: 0,
    enemyAlive: 0,
    enemySpawnTimer: 0,
    seed: Math.random() * 1e9,

    setPaused(v) {
      this.paused = v;
      pauseBtn.textContent = v ? "继续" : "暂停";
      if (v) showOverlay("已暂停", "按 P/ESC 或点“继续”返回游戏", true);
      else hideOverlay();
    },
    togglePause(forceToPause = false) {
      if (this.over) return;
      if (forceToPause) return this.setPaused(true);
      this.setPaused(!this.paused);
    },
    restart() {
      this.wave = 1;
      this.score = 0;
      this.over = false;
      this.paused = false;
      this.map = makeMap(this.wave);
      this.entities = [];
      this.player = makeTank({
        kind: EntityKind.Player,
        team: TEAM.Player,
        x: TILE * 2,
        y: H - TILE * 3,
        angle: -Math.PI / 2,
        hp: 120,
        speed: 175,
        fireCooldownMs: 320,
        bulletDamage: 18,
        bulletBounces: 1,
        color: "#5eead4",
        name: "YOU",
      });
      this.entities.push(this.player);
      this.enemySpawned = 0;
      this.enemyAlive = 0;
      this.enemyToSpawn = 6;
      this.enemySpawnTimer = 0;
      this.lastTickAt = now();
      this.uiDirtyAt = 0;
      pauseBtn.textContent = "暂停";
      hideOverlay();
      toast(`第 ${this.wave} 关开始`, "#60a5fa");
    },
    nextWave() {
      this.wave++;
      this.map = makeMap(this.wave);
      // keep player position in safe region
      this.player.x = TILE * 2;
      this.player.y = H - TILE * 3;
      this.player.angle = -Math.PI / 2;
      this.player.invulnLeftMs = 1400;
      this.enemySpawned = 0;
      this.enemyAlive = 0;
      this.enemyToSpawn = clamp(6 + Math.floor(this.wave * 1.7), 6, 18);
      this.enemySpawnTimer = 0;
      toast(`第 ${this.wave} 关开始`, "#60a5fa");
    },
    spawnWaveBanner() {
      // 保留这个函数名，方便以后扩展；目前改为不中断游戏节奏
      toast(`第 ${this.wave} 关开始`, "#60a5fa");
    },
    gameOver() {
      this.over = true;
      showOverlay("游戏结束", `得分：${this.score} · 关卡：${this.wave}\n按 R 或点击按钮重新开始`, false);
    },
  };

  function spawnEnemy() {
    // Spawn among multiple zones to diversify routes
    const jitter = () => rand(-10, 10);
    const zones = [
      { x: W - TILE * 3, y: TILE * 2, a: Math.PI },
      { x: W - TILE * 3, y: H * 0.45, a: Math.PI },
      { x: W * 0.55, y: TILE * 2, a: Math.PI / 2 },
      { x: W * 0.55, y: H * 0.18, a: Math.PI / 2 },
    ];
    const z = zones[Math.floor(Math.random() * zones.length)];
    const enemyTypeRoll = Math.random();

    const e = makeTank({
      kind: EntityKind.Enemy,
      team: TEAM.Enemy,
      x: z.x + jitter(),
      y: z.y + jitter(),
      angle: z.a,
      hp: enemyTypeRoll < 0.15 ? 160 : enemyTypeRoll < 0.45 ? 110 : 90,
      speed: enemyTypeRoll < 0.15 ? 135 : enemyTypeRoll < 0.45 ? 155 : 175,
      fireCooldownMs: enemyTypeRoll < 0.15 ? 520 : enemyTypeRoll < 0.45 ? 450 : 390,
      bulletDamage: enemyTypeRoll < 0.15 ? 22 : enemyTypeRoll < 0.45 ? 18 : 14,
      bulletSpeed: enemyTypeRoll < 0.15 ? 380 : 400,
      bulletBounces: enemyTypeRoll < 0.15 ? 1 : 0,
      color: enemyTypeRoll < 0.15 ? "#fb7185" : enemyTypeRoll < 0.45 ? "#60a5fa" : "#fbbf24",
      ai: {
        thinkAt: 0,
        desiredAngle: z.a,
        strafeDir: Math.random() < 0.5 ? -1 : 1,
        lastStrafeSwitchAt: now(),
        // personality knobs (per-enemy)
        preferredDist: 160 + Math.random() * 220,
        aggression: 0.35 + Math.random() * 0.65,
        roamUntil: 0,
        roamX: 0,
        roamY: 0,
        noisePhase: Math.random() * 1000,
      },
      name: "BOT",
    });

    // Ensure not inside wall
    const hit = rectVsMap(Game.map, e.x - e.w / 2, e.y - e.h / 2, e.w, e.h, false);
    if (hit.hit) {
      // try alternate spots
      for (let i = 0; i < 14; i++) {
        e.x = z.x - rand(0, TILE * 4);
        e.y = z.y + rand(0, TILE * 3);
        const h2 = rectVsMap(Game.map, e.x - e.w / 2, e.y - e.h / 2, e.w, e.h, false);
        if (!h2.hit) break;
      }
    }

    Game.entities.push(e);
    Game.enemySpawned++;
    Game.enemyAlive++;
  }

  function spawnPickups(x, y) {
    const roll = Math.random();
    if (roll < 0.22) {
      Game.entities.push(makePickup(x, y, "hp"));
    } else if (roll < 0.32) {
      Game.entities.push(makePickup(x, y, "shield"));
    } else if (roll < 0.40) {
      Game.entities.push(makePickup(x, y, "power"));
    }
  }

  // ---- Controls ------------------------------------------------------------
  function readMoveInput() {
    const up = Keys.isDown("KeyW") || Keys.isDown("ArrowUp");
    const down = Keys.isDown("KeyS") || Keys.isDown("ArrowDown");
    const left = Keys.isDown("KeyA") || Keys.isDown("ArrowLeft");
    const right = Keys.isDown("KeyD") || Keys.isDown("ArrowRight");
    let mx = 0, my = 0;
    if (up) my -= 1;
    if (down) my += 1;
    if (left) mx -= 1;
    if (right) mx += 1;
    const len = Math.hypot(mx, my) || 1;
    mx /= len; my /= len;
    return { mx, my, shoot: Keys.isDown("Space"), dash: Keys.isDown("ShiftLeft") || Keys.isDown("ShiftRight") };
  }

  function tankTryMove(tank, dx, dy, dt) {
    const map = Game.map;
    const nx = tank.x + dx * dt;
    const ny = tank.y + dy * dt;

    // Move axis-separated for stable collision
    let x = tank.x;
    let y = tank.y;
    if (dx !== 0) {
      const tx = nx;
      const hit = rectVsMap(map, tx - tank.w / 2, y - tank.h / 2, tank.w, tank.h, false);
      if (!hit.hit) x = tx;
    }
    if (dy !== 0) {
      const ty = ny;
      const hit = rectVsMap(map, x - tank.w / 2, ty - tank.h / 2, tank.w, tank.h, false);
      if (!hit.hit) y = ty;
    }

    tank.x = clamp(x, TILE + tank.w / 2, W - TILE - tank.w / 2);
    tank.y = clamp(y, TILE + tank.h / 2, H - TILE - tank.h / 2);
  }

  function tankShoot(tank) {
    const t = now();
    if (t - tank.lastShotAt < tank.fireCooldownMs) return;
    tank.lastShotAt = t;

    const nose = tank.w * 0.62;
    const bx = tank.x + Math.cos(tank.angle) * nose;
    const by = tank.y + Math.sin(tank.angle) * nose;
    const b = makeBullet(tank, bx, by, tank.angle);
    Game.entities.push(b);

    // muzzle sparks
    for (let i = 0; i < 10; i++) {
      const a = tank.angle + rand(-0.6, 0.6);
      const s = rand(40, 220);
      Game.entities.push(makeSpark(bx, by, Math.cos(a) * s, Math.sin(a) * s, rgba(255, 255, 255, 0.85)));
    }
  }

  function tankDash(tank) {
    const t = now();
    if (t - tank.dashLastAt < tank.dashCooldownMs) return;
    tank.dashLastAt = t;
    tank.dashLeftMs = tank.dashMs;
  }

  // ---- Update loop ---------------------------------------------------------
  function update(dt) {
    if (Game.over) return;

    // Enemy spawning
    if (Game.enemySpawned < Game.enemyToSpawn) {
      Game.enemySpawnTimer -= dt;
      const interval = clamp(1.3 - Game.wave * 0.05, 0.6, 1.3);
      if (Game.enemySpawnTimer <= 0) {
        Game.enemySpawnTimer = interval;
        spawnEnemy();
      }
    } else if (Game.enemyAlive <= 0) {
      Game.nextWave();
      return;
    }

    // Player controls
    const p = Game.player;
    if (!p) return;

    const input = readMoveInput();
    let speed = p.speed;
    if (p.dashLeftMs > 0) speed = p.dashSpeed;
    const dx = input.mx * speed;
    const dy = input.my * speed;

    if (dx !== 0 || dy !== 0) {
      const target = Math.atan2(dy, dx);
      const delta = normAngle(target - p.angle);
      p.angle = normAngle(p.angle + clamp(delta, -p.turnSpeed * dt, p.turnSpeed * dt));
      tankTryMove(p, dx, dy, dt);
    }

    if (input.dash) tankDash(p);
    if (input.shoot) tankShoot(p);

    // Invulnerability / dash timers
    for (const e of Game.entities) {
      if (e.kind === EntityKind.Player || e.kind === EntityKind.Enemy) {
        if (e.invulnLeftMs > 0) e.invulnLeftMs = Math.max(0, e.invulnLeftMs - dt * 1000);
        if (e.dashLeftMs > 0) e.dashLeftMs = Math.max(0, e.dashLeftMs - dt * 1000);
      }
    }

    // AI
    for (const e of Game.entities) {
      if (e.kind !== EntityKind.Enemy) continue;
      updateEnemyAI(e, dt);
    }

    // Bullets
    for (const e of Game.entities) {
      if (e.kind !== EntityKind.Bullet) continue;
      updateBullet(e, dt);
    }

    // Pickups
    for (const e of Game.entities) {
      if (e.kind !== EntityKind.Pickup) continue;
      if (now() - e.bornAt > e.lifeMs) e._dead = true;
      // collect
      if (circleRectCollide(e.x, e.y, e.r + 4, p.x - p.w / 2, p.y - p.h / 2, p.w, p.h)) {
        applyPickup(p, e.type);
        e._dead = true;
      }
    }

    // Sparks / explosions aging
    for (const e of Game.entities) {
      if (e.kind === EntityKind.Spark) {
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.vx *= Math.pow(0.03, dt);
        e.vy *= Math.pow(0.03, dt);
        if (now() - e.bornAt > e.lifeMs) e._dead = true;
      } else if (e.kind === EntityKind.Explosion) {
        const t = (now() - e.bornAt) / e.lifeMs;
        e.r = e.maxR * (t < 0.7 ? (t / 0.7) : (1 - (t - 0.7) / 0.3));
        if (t >= 1) e._dead = true;
      }
    }

    // Remove dead
    Game.entities = Game.entities.filter((e) => !e._dead);

    // UI
    if (now() - Game.uiDirtyAt > 60) {
      Game.uiDirtyAt = now();
      hpText.textContent = `${Math.max(0, Math.round(p.hp))}/${p.maxHp}`;
      scoreText.textContent = String(Game.score);
      waveText.textContent = String(Game.wave);
    }

    if (p.hp <= 0) {
      Game.gameOver();
    }
  }

  function applyPickup(player, type) {
    if (type === "hp") {
      player.hp = clamp(player.hp + 45, 0, player.maxHp);
      toast("拾取：修理包 +45 HP", "#5eead4");
    } else if (type === "shield") {
      player.invulnLeftMs = Math.max(player.invulnLeftMs, 2500);
      toast("拾取：护盾 2.5s", "#60a5fa");
    } else if (type === "power") {
      player.fireCooldownMs = Math.max(180, player.fireCooldownMs - 60);
      player.bulletDamage = clamp(player.bulletDamage + 2, 12, 30);
      toast("拾取：火力提升", "#fbbf24");
    }
    // small burst
    for (let i = 0; i < 18; i++) {
      const a = rand(0, Math.PI * 2);
      const s = rand(60, 260);
      Game.entities.push(makeSpark(player.x, player.y, Math.cos(a) * s, Math.sin(a) * s, rgba(255, 255, 255, 0.7)));
    }
  }

  // ---- Enemy AI ------------------------------------------------------------
  function updateEnemyAI(e, dt) {
    const p = Game.player;
    if (!p) return;
    const ai = e.ai;

    ai.thinkAt -= dt;
    if (ai.thinkAt <= 0) {
      // Different enemies think at different cadence
      const cadence = lerp(0.12, 0.34, 1 - (ai.aggression ?? 0.7));
      ai.thinkAt = rand(cadence * 0.8, cadence * 1.25);

      const canSee = lineOfSight(Game.map, e.x, e.y, p.x, p.y);
      const d = Math.sqrt(dist2(e.x, e.y, p.x, p.y));
      const baseDist = (ai.preferredDist ?? 210) + (e.hp > 120 ? 55 : 0);
      const desiredDist = clamp(baseDist, 120, 360);
      let targetAngle = Math.atan2(p.y - e.y, p.x - e.x);

      // strafe or approach/retreat
      let moveAngle = targetAngle;
      if (canSee) {
        const a = ai.aggression ?? 0.7;
        const backOffT = lerp(0.92, 0.78, a);
        const approachT = lerp(1.08, 1.22, a);
        if (d < desiredDist * backOffT) moveAngle = targetAngle + Math.PI; // back off
        else if (d > desiredDist * approachT) moveAngle = targetAngle; // approach
        else moveAngle = targetAngle + (Math.PI / 2) * ai.strafeDir; // strafe
      } else {
        // When no line-of-sight, roam toward a temporary target to avoid identical shortest paths
        const t = now();
        if (!ai.roamUntil || t > ai.roamUntil) {
          const tries = 18;
          let bestX = p.x;
          let bestY = p.y;
          let bestScore = -1e9;
          for (let i = 0; i < tries; i++) {
            const rx = clamp(p.x + rand(-260, 260), TILE * 2, W - TILE * 2);
            const ry = clamp(p.y + rand(-220, 220), TILE * 2, H - TILE * 2);
            const hit = rectVsMap(Game.map, rx - e.w / 2, ry - e.h / 2, e.w, e.h, false);
            if (hit.hit) continue;
            // Prefer points that are not directly blocked, but not always perfect
            const los = lineOfSight(Game.map, e.x, e.y, rx, ry) ? 1 : 0;
            const spread = -Math.sqrt(dist2(e.x, e.y, rx, ry));
            const jitter = rand(-40, 40);
            const score = spread + los * 60 + jitter;
            if (score > bestScore) {
              bestScore = score;
              bestX = rx;
              bestY = ry;
            }
          }
          ai.roamX = bestX;
          ai.roamY = bestY;
          ai.roamUntil = t + rand(550, 1200);
        }

        const roamAngle = Math.atan2(ai.roamY - e.y, ai.roamX - e.x);
        // Obstacle-aware steering around roam direction
        const candidates = [roamAngle, roamAngle + 0.55, roamAngle - 0.55, roamAngle + 1.05, roamAngle - 1.05];
        let best = candidates[0];
        let bestScore = -1e9;
        for (const a of candidates) {
          const nx = e.x + Math.cos(a) * 46;
          const ny = e.y + Math.sin(a) * 46;
          const hit = rectVsMap(Game.map, nx - e.w / 2, ny - e.h / 2, e.w, e.h, false);
          if (hit.hit) continue;
          // blend "get closer to player" and "reach roam target"
          const toPlayer = -Math.sqrt(dist2(nx, ny, p.x, p.y));
          const toRoam = -Math.sqrt(dist2(nx, ny, ai.roamX, ai.roamY));
          const score = toRoam * 0.85 + toPlayer * 0.25 + rand(-10, 10);
          if (score > bestScore) {
            bestScore = score;
            best = a;
          }
        }
        moveAngle = best;
      }

      // Add small per-enemy movement noise to prevent lockstep motion
      const noise = Math.sin((now() / 380) + (ai.noisePhase ?? 0)) * 0.12;
      ai.desiredAngle = moveAngle + noise;

      // Strafe direction changes
      const strafeEvery = lerp(1600, 650, ai.aggression ?? 0.7);
      if (now() - ai.lastStrafeSwitchAt > rand(strafeEvery * 0.8, strafeEvery * 1.25)) {
        ai.lastStrafeSwitchAt = now();
        ai.strafeDir *= -1;
      }

      // Shoot if has line of sight and roughly facing player
      if (canSee) {
        const face = normAngle(targetAngle - e.angle);
        if (Math.abs(face) < 0.55) {
          const shootChance = lerp(0.55, 0.9, ai.aggression ?? 0.7);
          if (Math.random() < shootChance) tankShoot(e);
        } else {
          // rotate toward player while moving
          ai.faceAngle = targetAngle;
        }
      }
    }

    // Movement
    const speed = e.speed;
    const dx = Math.cos(ai.desiredAngle) * speed;
    const dy = Math.sin(ai.desiredAngle) * speed;
    if (dx !== 0 || dy !== 0) tankTryMove(e, dx, dy, dt);

    // Facing (prefer face player if possible)
    const faceTo = ai.faceAngle ?? ai.desiredAngle;
    const delta = normAngle(faceTo - e.angle);
    e.angle = normAngle(e.angle + clamp(delta, -e.turnSpeed * dt, e.turnSpeed * dt));
  }

  // ---- Bullet update / collisions -----------------------------------------
  function damageTank(tank, dmg) {
    if (tank.invulnLeftMs > 0) return false;
    tank.hp -= dmg;
    tank.invulnLeftMs = tank.kind === EntityKind.Player ? 240 : 90;
    return true;
  }

  function killTank(tank) {
    tank._dead = true;
    if (tank.kind === EntityKind.Enemy) {
      Game.enemyAlive = Math.max(0, Game.enemyAlive - 1);
      const bonus = 60 + Math.floor(rand(0, 40)) + Math.floor(Game.wave * 8);
      Game.score += bonus;
      spawnPickups(tank.x, tank.y);
    }
    Game.entities.push(makeExplosion(tank.x, tank.y, tank.kind === EntityKind.Player ? 86 : 62, tank.color));
    for (let i = 0; i < 40; i++) {
      const a = rand(0, Math.PI * 2);
      const s = rand(40, 420);
      Game.entities.push(makeSpark(tank.x, tank.y, Math.cos(a) * s, Math.sin(a) * s, rgba(255, 255, 255, 0.65)));
    }
  }

  function updateBullet(b, dt) {
    const t = now();
    if (t - b.bornAt > b.lifeMs) {
      b._dead = true;
      return;
    }

    const step = Math.max(1, Math.ceil((Math.abs(b.vx) + Math.abs(b.vy)) * dt / 12));
    for (let i = 0; i < step; i++) {
      b.x += (b.vx * dt) / step;
      b.y += (b.vy * dt) / step;

      // Map collision
      const hit = rectVsMap(Game.map, b.x - b.r, b.y - b.r, b.r * 2, b.r * 2, true);
      if (hit.hit) {
        // Brick breaks, steel reflects (or absorbs)
        if (hit.tile === Tile.Brick) {
          setTile(Game.map, hit.gx, hit.gy, Tile.Empty);
          b._dead = true;
          Game.entities.push(makeExplosion(b.x, b.y, 28, rgba(255, 255, 255, 0.95)));
          for (let k = 0; k < 12; k++) {
            const a = rand(0, Math.PI * 2);
            const s = rand(60, 280);
            Game.entities.push(makeSpark(b.x, b.y, Math.cos(a) * s, Math.sin(a) * s, rgba(255, 255, 255, 0.7)));
          }
          return;
        }

        // bounce if can
        if (b.leftBounces > 0) {
          b.leftBounces--;
          // Determine bounce axis by comparing penetration
          const r = hit.rect;
          const dxL = Math.abs((b.x) - r.x);
          const dxR = Math.abs((r.x + r.w) - (b.x));
          const dyT = Math.abs((b.y) - r.y);
          const dyB = Math.abs((r.y + r.h) - (b.y));
          const minX = Math.min(dxL, dxR);
          const minY = Math.min(dyT, dyB);
          if (minX < minY) b.vx *= -1;
          else b.vy *= -1;
          b.sparkle = 1;
          for (let k = 0; k < 10; k++) {
            const a = rand(0, Math.PI * 2);
            const s = rand(60, 260);
            Game.entities.push(makeSpark(b.x, b.y, Math.cos(a) * s, Math.sin(a) * s, rgba(255, 255, 255, 0.7)));
          }
        } else {
          b._dead = true;
          Game.entities.push(makeExplosion(b.x, b.y, 22, rgba(255, 255, 255, 0.9)));
        }
        return;
      }

      // Entity collision (tanks)
      for (const e of Game.entities) {
        if (e.kind !== EntityKind.Player && e.kind !== EntityKind.Enemy) continue;
        if (e.team === b.team) continue;
        if (circleRectCollide(b.x, b.y, b.r, e.x - e.w / 2, e.y - e.h / 2, e.w, e.h)) {
          const did = damageTank(e, b.damage);
          b._dead = true;
          Game.entities.push(makeExplosion(b.x, b.y, 30, rgba(255, 255, 255, 0.95)));
          if (did) {
            if (e.kind === EntityKind.Player) Game.score = Math.max(0, Game.score - 10);
            else Game.score += 18;
          }
          if (e.hp <= 0) killTank(e);
          return;
        }
      }
    }

    if (b.sparkle > 0) b.sparkle = Math.max(0, b.sparkle - dt * 2.8);
  }

  // ---- Rendering -----------------------------------------------------------
  function draw() {
    // background fill
    ctx.fillStyle = "#07090d";
    ctx.fillRect(0, 0, W, H);

    // subtle grid
    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.strokeStyle = "rgba(255,255,255,.12)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += TILE) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += TILE) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
      ctx.stroke();
    }
    ctx.restore();

    drawMapBase(Game.map);

    // Sort to draw: explosions/sparks under, grass on top
    const under = [];
    const mid = [];
    const over = [];
    for (const e of Game.entities) {
      if (e.kind === EntityKind.Spark || e.kind === EntityKind.Explosion) under.push(e);
      else if (e.kind === EntityKind.Bullet || e.kind === EntityKind.Pickup) mid.push(e);
      else mid.push(e);
    }

    for (const e of under) drawEntity(e, false);
    for (const e of mid) drawEntity(e, false);

    drawGrassOverlay(Game.map);

    // vignette
    const g = ctx.createRadialGradient(W * 0.5, H * 0.5, 80, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,.55)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Player HUD bar
    drawPlayerBar(Game.player);
  }

  function drawMapBase(map) {
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const t = tileAt(map, gx, gy);
        if (t === Tile.Empty || t === Tile.Grass) continue;
        const r = tileRect(gx, gy);
        if (t === Tile.Brick) {
          ctx.fillStyle = "rgba(255,255,255,.06)";
          ctx.fillRect(r.x, r.y, r.w, r.h);
          ctx.fillStyle = "rgba(251,113,133,.55)";
          ctx.fillRect(r.x + 4, r.y + 4, r.w - 8, r.h - 8);
          ctx.strokeStyle = "rgba(255,255,255,.14)";
          ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
          // brick pattern
          ctx.globalAlpha = 0.2;
          ctx.fillStyle = "rgba(0,0,0,.6)";
          for (let k = 0; k < 4; k++) {
            ctx.fillRect(r.x + 2 + k * 7, r.y + 10, 3, 10);
          }
          ctx.globalAlpha = 1;
        } else if (t === Tile.Steel) {
          ctx.fillStyle = "rgba(255,255,255,.10)";
          ctx.fillRect(r.x, r.y, r.w, r.h);
          ctx.fillStyle = "rgba(96,165,250,.55)";
          ctx.fillRect(r.x + 5, r.y + 5, r.w - 10, r.h - 10);
          ctx.strokeStyle = "rgba(255,255,255,.18)";
          ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
        } else if (t === Tile.Water) {
          ctx.fillStyle = "rgba(0,0,0,.18)";
          ctx.fillRect(r.x, r.y, r.w, r.h);
          const gg = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
          gg.addColorStop(0, "rgba(59,130,246,.55)");
          gg.addColorStop(1, "rgba(94,234,212,.32)");
          ctx.fillStyle = gg;
          ctx.fillRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4);
          ctx.globalAlpha = 0.25;
          ctx.fillStyle = "rgba(255,255,255,.7)";
          ctx.fillRect(r.x + 6 + (Math.sin((now() / 600) + gx) * 3), r.y + 9, 8, 2);
          ctx.fillRect(r.x + 10 + (Math.cos((now() / 700) + gy) * 3), r.y + 18, 10, 2);
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  function drawGrassOverlay(map) {
    ctx.save();
    ctx.globalAlpha = 0.78;
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const t = tileAt(map, gx, gy);
        if (t !== Tile.Grass) continue;
        const r = tileRect(gx, gy);
        const gg = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
        gg.addColorStop(0, "rgba(94,234,212,.08)");
        gg.addColorStop(1, "rgba(34,197,94,.12)");
        ctx.fillStyle = gg;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = "rgba(34,197,94,.45)";
        for (let i = 0; i < 6; i++) {
          const x = r.x + 6 + i * 4 + Math.sin((now() / 500) + gx * 0.8 + i) * 1.2;
          ctx.beginPath();
          ctx.moveTo(x, r.y + 26);
          ctx.lineTo(x + 2, r.y + 8);
          ctx.stroke();
        }
        ctx.globalAlpha = 0.78;
      }
    }
    ctx.restore();
  }

  function drawEntity(e) {
    if (e.kind === EntityKind.Player || e.kind === EntityKind.Enemy) return drawTank(e);
    if (e.kind === EntityKind.Bullet) return drawBullet(e);
    if (e.kind === EntityKind.Spark) return drawSpark(e);
    if (e.kind === EntityKind.Explosion) return drawExplosion(e);
    if (e.kind === EntityKind.Pickup) return drawPickup(e);
  }

  function drawTank(tank) {
    ctx.save();
    ctx.translate(tank.x, tank.y);
    ctx.rotate(tank.angle);

    const blink = tank.invulnLeftMs > 0 ? (Math.floor(now() / 90) % 2 === 0) : true;
    const alpha = blink ? 1 : 0.35;
    ctx.globalAlpha = alpha;

    // shadow
    ctx.fillStyle = "rgba(0,0,0,.35)";
    roundRect(-tank.w / 2 + 1, -tank.h / 2 + 3, tank.w, tank.h, 7);
    ctx.fill();

    // body
    const body = ctx.createLinearGradient(-tank.w / 2, -tank.h / 2, tank.w / 2, tank.h / 2);
    body.addColorStop(0, rgba(255, 255, 255, 0.08));
    body.addColorStop(1, rgba(255, 255, 255, 0.02));
    ctx.fillStyle = body;
    roundRect(-tank.w / 2, -tank.h / 2, tank.w, tank.h, 7);
    ctx.fill();

    ctx.fillStyle = tank.color;
    ctx.globalAlpha = alpha * 0.9;
    roundRect(-tank.w / 2 + 3, -tank.h / 2 + 3, tank.w - 6, tank.h - 6, 6);
    ctx.fill();
    ctx.globalAlpha = alpha;

    // tracks
    ctx.fillStyle = "rgba(0,0,0,.35)";
    ctx.fillRect(-tank.w / 2 - 2, -tank.h / 2 + 3, 4, tank.h - 6);
    ctx.fillRect(tank.w / 2 - 2, -tank.h / 2 + 3, 4, tank.h - 6);

    // turret
    ctx.fillStyle = "rgba(255,255,255,.14)";
    ctx.beginPath();
    ctx.arc(0, 0, 7.8, 0, Math.PI * 2);
    ctx.fill();

    // barrel
    ctx.fillStyle = "rgba(255,255,255,.16)";
    ctx.fillRect(0, -2.2, 15, 4.4);
    ctx.fillStyle = "rgba(0,0,0,.25)";
    ctx.fillRect(12.5, -1.4, 3.2, 2.8);

    // outline
    ctx.globalAlpha = alpha * 0.9;
    ctx.strokeStyle = tank.outline;
    ctx.lineWidth = 1.2;
    roundRect(-tank.w / 2 + 0.6, -tank.h / 2 + 0.6, tank.w - 1.2, tank.h - 1.2, 7);
    ctx.stroke();
    ctx.restore();

    // HP bar
    const barW = 34;
    const barH = 5;
    const x = tank.x - barW / 2;
    const y = tank.y - tank.h / 2 - 12;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(0,0,0,.35)";
    roundRect(x, y, barW, barH, 3);
    ctx.fill();
    const t = clamp(tank.hp / tank.maxHp, 0, 1);
    const col = t > 0.55 ? "#5eead4" : t > 0.25 ? "#fbbf24" : "#fb7185";
    ctx.fillStyle = col;
    roundRect(x, y, Math.max(2, barW * t), barH, 3);
    ctx.fill();
    ctx.restore();
  }

  function drawBullet(b) {
    const glow = b.sparkle > 0 ? 0.9 : 0.5;
    ctx.save();
    ctx.globalAlpha = 0.95;
    const grad = ctx.createRadialGradient(b.x, b.y, 1, b.x, b.y, b.r * 3.2);
    grad.addColorStop(0, rgba(255, 255, 255, 0.95));
    grad.addColorStop(0.35, b.team === TEAM.Player ? rgba(94, 234, 212, 0.65) : rgba(251, 113, 133, 0.65));
    grad.addColorStop(1, rgba(0, 0, 0, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * (3 + glow), 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,.95)";
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSpark(s) {
    const t = clamp((now() - s.bornAt) / s.lifeMs, 0, 1);
    const a = 1 - t;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03);
    ctx.stroke();
    ctx.restore();
  }

  function drawExplosion(ex) {
    const t = clamp((now() - ex.bornAt) / ex.lifeMs, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.9 * (1 - t);
    const g = ctx.createRadialGradient(ex.x, ex.y, 0, ex.x, ex.y, ex.maxR);
    g.addColorStop(0, rgba(255, 255, 255, 0.95));
    g.addColorStop(0.25, ex.color);
    g.addColorStop(1, rgba(0, 0, 0, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ex.x, ex.y, Math.max(0, ex.r), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPickup(p) {
    const t = clamp((now() - p.bornAt) / p.lifeMs, 0, 1);
    const bob = Math.sin((now() / 240) + p.wobble) * 3.2;
    const pulse = 0.55 + 0.45 * Math.sin((now() / 380) + p.wobble);
    const col = p.type === "hp" ? "#5eead4" : p.type === "shield" ? "#60a5fa" : "#fbbf24";

    ctx.save();
    ctx.globalAlpha = 0.92 * (1 - t * 0.75);
    const g = ctx.createRadialGradient(p.x, p.y + bob, 2, p.x, p.y + bob, p.r * 3.2);
    g.addColorStop(0, rgba(255, 255, 255, 0.9));
    g.addColorStop(0.25, rgba(255, 255, 255, 0.25));
    g.addColorStop(1, rgba(0, 0, 0, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y + bob, p.r * 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = col;
    ctx.globalAlpha *= 0.85;
    ctx.beginPath();
    ctx.arc(p.x, p.y + bob, p.r * (1 + pulse * 0.12), 0, Math.PI * 2);
    ctx.fill();

    // icon
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = "rgba(0,0,0,.35)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (p.type === "hp") {
      ctx.moveTo(p.x, p.y + bob - 5);
      ctx.lineTo(p.x, p.y + bob + 5);
      ctx.moveTo(p.x - 5, p.y + bob);
      ctx.lineTo(p.x + 5, p.y + bob);
    } else if (p.type === "shield") {
      ctx.arc(p.x, p.y + bob, 5.8, Math.PI * 0.1, Math.PI * 0.9, false);
      ctx.lineTo(p.x, p.y + bob + 7);
      ctx.closePath();
    } else {
      ctx.moveTo(p.x - 5, p.y + bob + 4);
      ctx.lineTo(p.x + 5, p.y + bob - 4);
    }
    ctx.stroke();
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function drawPlayerBar(player) {
    if (!player) return;
    ctx.save();
    const pad = 12;
    const w = 220;
    const h = 34;
    const x = pad;
    const y = H - h - pad;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(0,0,0,.35)";
    roundRect(x, y, w, h, 12);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.14)";
    ctx.stroke();

    const t = clamp(player.hp / player.maxHp, 0, 1);
    const col = t > 0.55 ? "#5eead4" : t > 0.25 ? "#fbbf24" : "#fb7185";
    ctx.fillStyle = col;
    roundRect(x + 10, y + 18, (w - 20) * t, 8, 6);
    ctx.fill();

    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.font = "12px ui-sans-serif, system-ui, -apple-system, Segoe UI, Microsoft YaHei";
    const shield = player.invulnLeftMs > 0 ? ` · 护盾${Math.ceil(player.invulnLeftMs / 100) / 10}s` : "";
    ctx.fillText(`HP ${Math.max(0, Math.round(player.hp))}/${player.maxHp}${shield}`, x + 12, y + 14);
    ctx.restore();
  }

  // ---- Tiny toast ----------------------------------------------------------
  let toastMsg = null;
  let toastUntil = 0;
  let toastColor = "#5eead4";
  function toast(msg, color) {
    toastMsg = msg;
    toastColor = color;
    toastUntil = now() + 1800;
  }

  function drawToast() {
    if (!toastMsg) return;
    const t = now();
    const left = toastUntil - t;
    if (left <= 0) {
      toastMsg = null;
      return;
    }
    const a = clamp(left / 450, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.9 * a;
    ctx.font = "13px ui-sans-serif, system-ui, -apple-system, Segoe UI, Microsoft YaHei";
    const m = ctx.measureText(toastMsg);
    const w = m.width + 26;
    const h = 34;
    const x = (W - w) / 2;
    const y = 16;
    ctx.fillStyle = "rgba(0,0,0,.35)";
    roundRect(x, y, w, h, 14);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.14)";
    ctx.stroke();
    ctx.fillStyle = toastColor;
    ctx.fillText(toastMsg, x + 13, y + 22);
    ctx.restore();
  }

  // ---- Main loop -----------------------------------------------------------
  function frame() {
    const t = now();
    let dt = (t - Game.lastTickAt) / 1000;
    Game.lastTickAt = t;
    dt = clamp(dt, 0, 1 / 20);

    if (!Game.paused) update(dt);
    draw();
    drawToast();

    requestAnimationFrame(frame);
  }

  // Boot
  Game.restart();
  requestAnimationFrame(frame);
})();
