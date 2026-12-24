/* =====================================================================
   Falling snow that piles up, can be rolled into balls and stacked
   into snowmen. Plain JavaScript, no libraries.

   1. SETTINGS   numbers you can tune
   2. Pile       a row of column heights: how snow collects and settles
   3. SnowScene  flakes, snowballs, stacking, pointer, drawing
   ===================================================================== */
(() => {
  'use strict';

  /* ---------- 1. SETTINGS ---------- */
  const SETTINGS = {
    flakeArea: 7600,      // one near flake per this many square pixels
    maxFlakes: 260,
    fallSpeed: [45, 100], // pixels per second
    pileRate: 4.5,        // how much snow each landed flake adds
    groundDepth: 40,      // deepest snow on the ground
    slope: 0.7,           // steepest slope before snow slides (rise / run)
    gravity: 1500,
    growRate: 1.7,        // how fast a ball grows when rolled
    splatSpeed: 900,      // a dropped ball that hits harder than this bursts
    throwSpeed: 600,      // let go faster than this and it is a throw: it always bursts
    ballsForSnowman: 3,
    autoBuild: true       // build one snowman if nobody has touched the snow
  };

  const COLUMN = 3;       // width of one pile column in pixels
  const STEP = 1 / 60;    // physics time step in seconds

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  const popIn = (t) => {  // 0 to 1 with a small overshoot
    t = clamp(t, 0, 1) - 1;
    return 1 + 2.7 * t * t * t + 1.7 * t * t;
  };

  /* Soft dots and six-armed crystals, drawn once and then stamped. */
  function makeSprites() {
    const make = (size, paint) => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const ctx = c.getContext('2d');
      ctx.translate(size / 2, size / 2);
      paint(ctx, size / 2);
      return c;
    };
    const dot = make(32, (ctx, r) => {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, '#fff');
      g.addColorStop(0.45, 'rgba(255,255,255,.95)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-r, -r, r * 2, r * 2);
    });
    const crystals = [[0.45, 0.7], [0.35, 0.58, 0.8], [0.62]].map((twigs, k) => make(30, (ctx, r) => {
      ctx.strokeStyle = '#fff';
      ctx.lineCap = 'round';
      ctx.lineWidth = 2;
      for (let arm = 0; arm < 6; arm++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -r * 0.9);
        for (const at of twigs) {
          const len = r * (k === 2 ? 0.34 : 0.3 * (1.25 - at * 0.6));
          for (const side of [-1, 1]) {
            ctx.moveTo(0, -r * at);
            ctx.lineTo(side * len * 0.8, -r * at - len * 0.65);
          }
        }
        ctx.stroke();
      }
    }));
    return { dot, crystals };
  }

  /* ---------- 2. PILE ----------
     The snow on a surface is an array of heights, one per 3px column.
     Landing adds height, relax() lets steep places slide sideways,
     and dig() takes away whatever a rolling ball touches.            */
  class Pile {
    constructor(depth, element) {
      this.depth = depth;
      this.element = element || null;  // null means the ground
      this.heights = new Float32Array(0);
      this.left = this.right = this.top = this.radius = 0;
    }

    /* Follow the element if it moves or changes size. Returns the shift in y. */
    sync(width, height) {
      let left = 0, right = width, top = height, radius = 0;
      if (this.element) {
        const box = this.element.getBoundingClientRect();
        left = box.left + 3;
        right = box.right - 3;
        top = box.top;
        radius = this.cornerRadius ??= parseFloat(getComputedStyle(this.element).borderTopLeftRadius) || 0;
        this.bottom = box.bottom;
      }
      const count = Math.max(2, Math.ceil((right - left) / COLUMN) + 1);
      if (count !== this.heights.length) {
        const old = this.heights;
        this.heights = Float32Array.from({ length: count }, (_, i) =>
          old.length ? old[Math.round(i / (count - 1) * (old.length - 1))] : 0);
      }
      const shift = top - this.top;
      Object.assign(this, { left, right, top, radius });
      return shift;
    }

    index(x) { return clamp(Math.round((x - this.left) / COLUMN), 0, this.heights.length - 1); }
    covers(x) { return x >= this.left && x <= this.right; }

    /* The hard surface under the snow. It curves down at rounded corners. */
    base(x) {
      const r = this.radius;
      const inset = Math.min(x - this.left, this.right - x);
      if (!r || inset >= r) return this.top;
      const d = r - Math.max(0, inset);
      return this.top + r - Math.sqrt(r * r - d * d);
    }

    height(x) { return this.heights[this.index(x)]; }
    surface(x) { return this.base(x) - this.height(x); }

    /* A flake lands: spread its snow over three columns. */
    add(x, area) {
      const i = this.index(x), h = this.heights;
      // Uneven limit, so that the pile becomes a drift and not a flat slab.
      const limit = this.depth * (0.78 + 0.22 * Math.sin(x * 0.013 + 1) * Math.cos(x * 0.031));
      const room = clamp((limit - h[i]) / (limit * 0.35), 0, 1);
      const rise = area * room / COLUMN;
      h[i] += rise * 0.5;
      if (i > 0) h[i - 1] += rise * 0.25;
      if (i < h.length - 1) h[i + 1] += rise * 0.25;
    }

    /* Where one column is much higher than the next, move snow across. */
    relax(onSpill) {
      const h = this.heights, last = h.length - 1, steep = SETTINGS.slope * COLUMN;
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < last; i++) {
          const diff = h[i] - h[i + 1];
          const extra = Math.abs(diff) - steep;
          if (extra > 0) {
            const move = Math.sign(diff) * extra * 0.3;
            h[i] -= move;
            h[i + 1] += move;
          }
        }
        if (this.element) {           // snow slips off both ends of a box
          for (const [i, side] of [[0, -1], [last, 1]]) {
            const extra = h[i] - steep;
            if (extra > 0) { h[i] -= extra * 0.3; onSpill(this, side, extra); }
          }
        }
      }
    }

    /* Remove the snow inside a circle and return how much there was. */
    dig(cx, cy, r) {
      let area = 0;
      for (let x = Math.max(this.left, cx - r); x <= Math.min(this.right, cx + r); x += COLUMN) {
        const i = this.index(x);
        const circleBottom = cy + Math.sqrt(Math.max(0, r * r - (x - cx) ** 2));
        const cut = clamp(circleBottom - (this.base(x) - this.heights[i]), 0, this.heights[i]);
        this.heights[i] -= cut;
        area += cut * COLUMN;
      }
      return area;
    }

    average() { return this.heights.reduce((a, b) => a + b, 0) / this.heights.length; }
  }

  /* ---------- 3. SCENE ---------- */
  class SnowScene {
    constructor({ back, front, ledges, lights, scenery, onSnowman }) {
      this.back = back.getContext('2d');
      this.front = front.getContext('2d');
      Object.assign(this, { lights, scenery, onSnowman });
      this.sprites = makeSprites();
      this.shift = this.shiftGoal = 0;      // parallax
      this.piles = [...ledges].map((el) => new Pile(Number(el.dataset.snow), el));
      this.ground = new Pile(SETTINGS.groundDepth);
      this.piles.push(this.ground);

      this.flakes = [];     // near flakes: they land and pile up
      this.far = [];        // far flakes: only decoration
      this.crumbs = [];     // bits thrown up by splats and scoops
      this.balls = [];
      this.held = null;     // the ball in the user's hand
      this.bot = null;      // the automatic builder
      this.pointer = { x: -999, y: -999, vx: 0, vy: 0, time: 0 };
      this.time = 0;
      this.gust = 0;
      this.touched = false;
      this.running = false;
      this.enabled = false;
      this.made = 0;

      this.resize();
      this.readColors();
      for (const pile of this.piles) {
        pile.heights.forEach((_, i) => { pile.heights[i] = pile.depth * (0.2 + 0.08 * Math.sin(i * 0.07)); });
      }
      this.listen();
    }

    /* ----- Keep the snow for the next new tab ----- */
    save() {
      const stacks = [];
      for (const b of this.balls) {
        const pile = this.piles.indexOf(b.pile);
        if (!b.resting || (pile !== 0 && b.pile !== this.ground)) continue;
        stacks.push({
          on: pile === 0 ? 'box' : 'ground', id: b.id, r: this.stackOf(b).map((s) => s.r / this.maxRadius),
          at: (b.x - b.pile.left) / (b.pile.right - b.pile.left)
        });
      }
      const heights = [this.piles[0], this.ground].map((p) =>
        Array.from({ length: 90 }, (_, i) => Math.round(p.heights[Math.round(i / 89 * (p.heights.length - 1))] * 10) / 10));
      return { made: this.made, stacks, heights };
    }

    load(state) {
      [this.piles[0], this.ground].forEach((p, k) => p.heights.forEach((_, i) => {
        const at = i / (p.heights.length - 1) * 89, low = Math.floor(at), list = state.heights[k];
        p.heights[i] = clamp(list[low] + ((list[low + 1] ?? list[low]) - list[low]) * (at - low), 0, p.depth) || 0;
      }));
      this.made = state.made;
      for (const { on, id, r, at } of state.stacks) {
        const pile = on === 'box' ? this.piles[0] : this.ground;
        let below = null;
        for (const size of r) {
          const ball = this.newBall(pile.left + (pile.right - pile.left) * at, 0, clamp(size, 0.1, 1) * this.maxRadius);
          if (below) {
            Object.assign(ball, { below, y: below.y - (below.r + ball.r) * 0.8 });
            below.above = ball;
          } else {
            Object.assign(ball, { id, pile, resting: true, dressed: 3 });
            ball.y = this.seat(ball, pile);
          }
          below = ball;
        }
      }
    }

    /* ----- Setup ----- */
    resize() {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      for (const ctx of [this.back, this.front]) {
        ctx.canvas.width = Math.round(this.width * ratio);
        ctx.canvas.height = Math.round(this.height * ratio);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      }
      this.maxRadius = clamp(this.width * 0.05, 25, 38);
      this.syncPiles();
      for (const ball of this.balls) ball.x = clamp(ball.x, ball.r, this.width - ball.r);
    }

    /* Call this when elements with data-snow were added or removed. */
    setLedges(elements) {
      const old = new Map(this.piles.map((p) => [p.element, p]));
      this.piles = [...elements].map((el) => old.get(el) || new Pile(Number(el.dataset.snow), el));
      this.piles.push(this.ground);
      this.syncPiles();
      for (const pile of this.piles) if (!old.has(pile.element)) pile.heights.fill(3);
      for (const b of this.balls) if (b.pile && !this.piles.includes(b.pile)) Object.assign(b, { pile: null, resting: false });
      this.draw();
    }

    readColors() {
      const css = getComputedStyle(document.documentElement);
      const get = (name) => css.getPropertyValue(name).trim();
      this.colors = { snow: get('--snow'), shade: get('--shade'), line: get('--line') };
    }

    start() {
      this.enabled = true;
      const count = Math.min(SETTINGS.maxFlakes, Math.round(this.width * this.height / SETTINGS.flakeArea));
      while (this.flakes.length < count) this.flakes.push(this.newFlake(true));
      while (this.far.length < count) this.far.push(this.newFlake(true));
      if (this.running) return;
      this.running = true;
      let before = performance.now(), owed = 0;
      const frame = (now) => {
        if (!this.running) return;
        owed += Math.min(0.05, (now - before) / 1000);
        before = now;
        while (owed >= STEP) { this.step(STEP); owed -= STEP; }
        if (this.time - (this.auroraTime ?? -1) > 0.045) {
          this.auroraTime = this.time;
          this.scenery.aurora(this.time);
        }
        this.draw();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }

    /* Stop the snowfall. What is already there melts, then the loop ends. */
    stop() {
      this.enabled = false;
      this.held = this.bot = null;
      document.documentElement.classList.remove('snow-hover', 'snow-holding');
    }

    newFlake(anywhere) {
      const size = Math.random(), kind = Math.random();
      return {
        kind: kind < 0.1 ? 'crystal' : 'dot',
        which: Math.floor(rand(0, 3)),
        spin: rand(-0.8, 0.8),
        x: rand(-40, this.width + 40),
        y: anywhere ? rand(-this.height * 0.3, this.height * 0.75) : rand(-40, -5),
        r: 1.2 + size * 2 + (kind < 0.1 ? 1 : 0),
        speed: SETTINGS.fallSpeed[0] + size * (SETTINGS.fallSpeed[1] - SETTINGS.fallSpeed[0]),
        sway: rand(0, 6.3)
      };
    }

    /* ----- One physics step ----- */
    step(dt) {
      this.time += dt;
      this.gust *= 1 - 1.2 * dt;
      this.wind = 14 * Math.sin(this.time * 0.23) + this.gust;

      this.syncPiles();
      this.moveFlakes(dt);
      this.moveCrumbs(dt);
      if (this.held) this.moveHeld(dt);
      if (this.bot) this.moveBot(dt);
      this.moveBalls(dt);
      for (const pile of this.piles) pile.relax((p, side, amount) => this.spill(p, side, amount));

      if (!this.enabled) this.melt(dt);
      else if (SETTINGS.autoBuild && !this.touched && !this.bot && this.made === 0 &&
               this.piles[0].average() > 11) this.build();
    }

    syncPiles() {
      for (const pile of this.piles) {
        const shift = pile.sync(this.width, this.height);
        if (shift) for (const b of this.balls) if (b.pile === pile) b.y += shift;
      }
    }

    moveFlakes(dt) {
      const recycle = (list, i) => {
        if (this.enabled) list[i] = this.newFlake(false);
        else list.splice(i, 1);
      };
      for (let i = this.far.length - 1; i >= 0; i--) {
        const f = this.far[i];
        f.x += (this.wind * 0.5 + 6 * Math.sin(this.time + f.sway)) * dt;
        f.y += f.speed * 0.45 * dt;
        if (f.y > this.height) recycle(this.far, i);
      }
      for (let i = this.flakes.length - 1; i >= 0; i--) {
        const f = this.flakes[i], oldY = f.y;
        f.x += (this.wind + 12 * Math.sin(this.time * 1.3 + f.sway)) * dt;
        f.y += f.speed * dt;

        const ball = this.balls.find((b) => Math.hypot(b.x - f.x, b.y - f.y) < b.r);
        if (ball) {
          if (ball === this.held) this.grow(ball, f.r * f.r * 4);
          recycle(this.flakes, i);
        } else if (this.land(f, oldY, Math.PI * Math.min(9, f.r * f.r) * SETTINGS.pileRate)) {
          recycle(this.flakes, i);
        } else if (f.x < -60 || f.x > this.width + 60) {
          recycle(this.flakes, i);
        }
      }
    }

    /* If something small has reached a pile, add it there. */
    land(p, oldY, area) {
      for (const pile of this.piles) {
        if (!pile.covers(p.x) && pile.element) continue;
        const y = pile.surface(p.x);
        if (p.y >= y && (oldY <= y + 6 || !pile.element)) {
          if (this.enabled) pile.add(p.x, area);
          return true;
        }
        if (pile.element && p.y > y && p.y < pile.bottom) return true; // blown in from the side
      }
      return false;
    }

    moveCrumbs(dt) {
      for (let i = this.crumbs.length - 1; i >= 0; i--) {
        const c = this.crumbs[i], oldY = c.y;
        c.vy += SETTINGS.gravity * 0.6 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.age += dt;
        if ((c.vy > 0 && c.age > 0.08 && this.land(c, oldY, c.area)) || c.y > this.height + 20) {
          this.crumbs.splice(i, 1);
        }
      }
    }

    puff(x, y, count, speed, area = 3, vx = 0) {
      for (let i = 0; i < count && this.crumbs.length < 400; i++) {
        const angle = rand(Math.PI, Math.PI * 2), v = speed * rand(0.3, 1);
        this.crumbs.push({
          x: x + rand(-4, 4), y, r: rand(1, 3), area, age: 0,
          vx: Math.cos(angle) * v + vx, vy: Math.sin(angle) * v
        });
      }
    }

    spill(pile, side, amount) {
      if (Math.random() > amount * 0.25) return;
      const x = side < 0 ? pile.left - 3 : pile.right + 3;
      this.crumbs.push({ x, y: pile.top + 6, r: rand(1, 2.2), area: 6, age: 0, vx: side * rand(5, 30), vy: 0 });
    }

    /* ----- Snowballs -----
       A stack is a chain: base.above -> middle.above -> head.        */
    newBall(x, y, r) {
      const ball = {
        x, y, r, vx: 0, vy: 0, turn: 0, squash: 0,
        above: null, below: null, pile: null, resting: false, dressed: 0, id: 0,
        specks: Array.from({ length: 7 }, () => [rand(0, 6.3), rand(0.15, 0.8), rand(0.05, 0.1)])
      };
      this.balls.push(ball);
      if (this.balls.length > 18) {
        const old = this.balls.find((b) => b.resting && !b.above && !b.below);
        if (old) this.burst(old);
      }
      return ball;
    }

    stackOf(ball) {
      let b = ball;
      while (b.below) b = b.below;
      const stack = [];
      for (; b; b = b.above) stack.push(b);
      return stack;
    }

    grow(ball, area) {
      ball.r = Math.min(this.maxRadius, Math.sqrt(ball.r ** 2 + area * SETTINGS.growRate / Math.PI));
    }

    detach(ball) {
      if (ball.below) { ball.below.above = null; ball.below = null; }
    }

    attach(ball, below) {
      ball.below = below;
      below.above = ball;
      ball.resting = false;
      ball.pile = null;
      ball.vx = ball.vy = 0;
      below.squash = ball.squash = 1;
      this.puff(ball.x, ball.y + ball.r, 8, 130);
      const stack = this.stackOf(ball);
      if (stack.length === SETTINGS.ballsForSnowman) {   // it is a snowman now
        stack[0].id = this.made++;
        stack[0].dressed = 0;
        this.onSnowman?.();
        this.puff(ball.x, ball.y, 18, 260);
      }
    }

    burst(ball) {
      for (const b of this.stackOf(ball).filter((s) => s.y <= ball.y || s === ball)) {
        const count = Math.round(b.r * 0.9);
        this.puff(b.x, b.y, count, 330, Math.PI * b.r * b.r / count, b.vx * 0.2);
        this.detach(b);
        this.balls.splice(this.balls.indexOf(b), 1);
      }
    }

    /* Keep a ball that is being rolled on top of the box or the ground. */
    pressOnPile(ball, oldY) {
      for (const pile of this.piles) {
        if (!pile.covers(ball.x)) continue;
        const base = pile.base(ball.x);
        if (pile.element && oldY > base) continue;      // it is below the box already
        ball.y = Math.min(ball.y, base - ball.r + 1);
        return pile;
      }
      return null;
    }

    moveHeld(dt) {
      const ball = this.held, p = this.pointer, oldX = ball.x, oldY = ball.y;
      const follow = Math.min(1, 20 * dt);
      ball.x = clamp(ball.x + (p.x - ball.x) * follow, 4, this.width - 4);
      ball.y += (p.y - ball.y) * follow;
      this.pressOnPile(ball, oldY);
      ball.vx += ((ball.x - oldX) / dt - ball.vx) * 0.3;
      ball.vy += ((ball.y - oldY) / dt - ball.vy) * 0.3;
      if (!ball.above) this.roll(ball, ball.x - oldX);
    }

    /* Rolling through snow: remove it from the pile, add it to the ball. */
    roll(ball, dx) {
      let picked = 0;
      if (Math.abs(dx) > 0.15) for (const pile of this.piles) picked += pile.dig(ball.x, ball.y, ball.r);
      if (picked > 0) {
        this.grow(ball, picked);
        ball.turn += dx / ball.r;
        if (Math.random() < 0.3) this.puff(ball.x - Math.sign(dx) * ball.r * 0.6, ball.y + ball.r * 0.8, 1, 90);
      }
    }

    moveBalls(dt) {
      for (const ball of [...this.balls]) {
        if (!this.balls.includes(ball)) continue;       // burst earlier in this step
        ball.squash *= 1 - 7 * dt;

        if (ball.below) {                               // sits on another ball
          const under = ball.below, pull = Math.min(1, 16 * dt);
          ball.x += (under.x - ball.x) * pull;
          const seat = under.y - (under.r + ball.r) * 0.8;
          ball.y += (seat - ball.y) * (under.resting ? pull : 0.5);
          if (Math.abs(ball.x - under.x) > under.r * 1.6) this.detach(ball); // yanked away
        } else if (ball !== this.held && ball !== this.bot?.ball) {
          this.fall(ball, dt);
        }
        if (this.balls.includes(ball) && !ball.below) {
          ball.dressed = this.stackOf(ball).length >= SETTINGS.ballsForSnowman ? ball.dressed + dt : 0;
        }
      }
      this.separate();
    }

    fall(ball, dt) {
      if (ball.resting) {                               // settle if snow below is dug away
        if (!ball.pile.covers(ball.x)) { ball.resting = false; ball.pile = null; return; }
        ball.x += ball.vx * dt;
        ball.turn += ball.vx * dt / ball.r;
        ball.vx *= 1 - 5 * dt;
        const seat = this.seat(ball, ball.pile);
        if (seat > ball.y) ball.y += Math.min(seat - ball.y, 160 * dt);
        return;
      }
      const oldY = ball.y;
      ball.vy += SETTINGS.gravity * dt;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      if (ball.x < ball.r || ball.x > this.width - ball.r) {
        if (ball.thrown || Math.abs(ball.vx) > SETTINGS.splatSpeed * 0.6) return this.burst(ball);
        ball.x = clamp(ball.x, ball.r, this.width - ball.r);
        ball.vx *= -0.3;
      }
      const speed = Math.hypot(ball.vx, ball.vy);

      // Did it come down on another ball?
      for (const other of this.balls) {
        if (other === ball || other === this.held || this.stackOf(ball).includes(other)) continue;
        const dx = ball.x - other.x, dy = ball.y - other.y;
        if (Math.hypot(dx, dy) > (ball.r + other.r) * 0.9) continue;
        const room = this.stackOf(other).length + this.stackOf(ball).length <= SETTINGS.ballsForSnowman;
        if (ball.thrown || speed > SETTINGS.splatSpeed) {              // a snowball hit
          if (other.below) { this.detach(other); other.vx = ball.vx * 0.3; other.vy = -200; }
          return this.burst(ball);
        }
        if (room && !other.above && dy < 0 && Math.abs(dx) < other.r * 0.95 && ball.vy > 0) {
          return this.attach(ball, other);
        }
        if (dy < 0) ball.vx += (dx >= 0 ? 1 : -1) * 900 * dt; // slides off the side
      }

      // Did it reach a pile?
      for (const pile of this.piles) {
        if (!pile.covers(ball.x) || pile.right - pile.left < ball.r * 1.7) continue;
        const seat = this.seat(ball, pile);
        if (ball.y < seat || (pile.element && oldY > seat + 8)) continue;
        if (ball.thrown || speed > SETTINGS.splatSpeed) return this.burst(ball);
        if (ball.vy > 150) { ball.squash = 0.8; this.puff(ball.x, ball.y + ball.r, 6, 120); }
        Object.assign(ball, { y: seat, vy: 0, pile, resting: true });
        ball.vx = clamp(ball.vx, -220, 220);
        return;
      }
    }

    /* The height at which a ball rests: a little sunk into the snow. */
    seat(ball, pile) {
      const depth = (pile.height(ball.x - ball.r * 0.4) + pile.height(ball.x + ball.r * 0.4)) / 2;
      return pile.base(ball.x) - depth - ball.r + Math.min(ball.r * 0.3, depth * 0.7);
    }

    /* Balls on the same surface do not overlap. */
    separate() {
      const resting = this.balls.filter((b) => b.resting);
      for (const a of resting) for (const b of resting) {
        if (a.x > b.x || a === b || a.pile !== b.pile) continue;
        const overlap = (a.r + b.r) * 0.96 - (b.x - a.x);
        if (overlap > 0) {
          const share = b.r ** 2 / (a.r ** 2 + b.r ** 2); // the lighter one moves more
          a.x -= overlap * share * 0.2;
          b.x += overlap * (1 - share) * 0.2;
        }
      }
    }

    melt(dt) {
      if (Math.random() < 0.6) this.far.pop();
      for (const pile of this.piles) pile.heights.forEach((h, i) => { pile.heights[i] = h < 0.1 ? 0 : h * (1 - 1.6 * dt); });
      for (const ball of [...this.balls]) {
        ball.r *= 1 - 1.4 * dt;
        if (ball.r < 4) {
          if (ball.above) ball.above.below = null;
          this.detach(ball);
          this.balls.splice(this.balls.indexOf(ball), 1);
        }
      }
      const empty = !this.flakes.length && !this.far.length && !this.balls.length && !this.crumbs.length;
      if (empty && this.piles.every((p) => p.average() < 0.1)) {
        this.running = false;
        this.draw();
      }
    }

    /* ----- Automatic builder: roll, lift, drop, three times ----- */
    build() {
      if (this.bot || !this.enabled) return;
      const pile = this.piles[0], width = pile.right - pile.left;
      const taken = this.balls.filter((b) => b.pile === pile).map((b) => b.x);
      const free = (x) => Math.min(999, ...taken.map((t) => Math.abs(t - x)));
      const spots = [0.84, 0.16, 0.5, 0.67, 0.33].map((f) => pile.left + width * f);
      const site = spots.find((x) => free(x) > this.maxRadius * 2.2) ?? spots.sort((a, b) => free(b) - free(a))[0];
      if (free(site) < this.maxRadius * 1.6) {          // no room: clear that spot first
        for (const b of this.balls.filter((s) => s.pile === pile && Math.abs(s.x - site) < this.maxRadius * 2)) this.burst(b);
      }
      this.bot = { pile, site, part: 0, base: null, ball: null };
    }

    moveBot(dt) {
      const bot = this.bot, pile = bot.pile;
      const size = this.maxRadius * [0.92, 0.68, 0.5][bot.part];
      const dir = bot.site > (pile.left + pile.right) / 2 ? 1 : -1;

      if (!bot.ball) {                                  // begin the next ball
        if (bot.base && !this.balls.includes(bot.base)) { this.bot = null; return; }
        bot.pause = (bot.pause ?? 0) - dt;
        if (bot.pause > 0) return;
        const run = Math.min((pile.right - pile.left) * 0.55, 330) - bot.part * 50;
        bot.from = bot.site - dir * run;
        bot.to = bot.part ? bot.site - dir * (bot.base.r + size + 12) : bot.site;
        bot.ball = this.newBall(bot.from, pile.surface(bot.from) - 4, 6);
        bot.lift = 0;
      }

      const ball = bot.ball;
      if (!bot.lift) {                                  // roll it along the pile
        const dx = dir * 190 * dt;
        ball.x += dx;
        const done = clamp((ball.x - bot.from) / (bot.to - bot.from), 0, 1);
        const picked = pile.dig(ball.x, ball.y, ball.r);
        if (picked && Math.random() < 0.3) this.puff(ball.x, ball.y + ball.r * 0.8, 1, 90);
        ball.r = 6 + (size - 6) * Math.sqrt(done);
        ball.turn += dx / ball.r;
        ball.y += (this.seat(ball, pile) - ball.y) * 0.25;
        if (done >= 1) {
          if (bot.part) bot.lift = 0.001;
          else return this.botDrop();
          bot.startX = ball.x;
          bot.startY = ball.y;
        }
      } else {                                          // carry it over the stack
        bot.lift = Math.min(1, bot.lift + dt / 0.75);
        const stack = this.balls.includes(bot.base) ? this.stackOf(bot.base) : [];
        if (stack.length !== bot.part) { this.bot = null; return; } // someone changed it
        const top = stack[stack.length - 1];
        const t = bot.lift * bot.lift * (3 - 2 * bot.lift);
        const goalY = top.y - top.r - ball.r - 10;
        ball.x = bot.startX + (top.x - bot.startX) * t;
        ball.y = bot.startY + (goalY - bot.startY) * Math.sin(t * Math.PI / 2);
        if (bot.lift === 1) this.botDrop();
      }
    }

    botDrop() {
      const bot = this.bot;
      if (!bot.part) bot.base = bot.ball;
      bot.ball.vx = bot.ball.vy = 0;
      bot.ball = null;
      bot.pause = 0.45;
      if (++bot.part === SETTINGS.ballsForSnowman) this.bot = null;
    }

    /* ----- Pointer ----- */
    ballAt(x, y) {
      return [...this.balls].reverse().find((b) => Math.hypot(b.x - x, b.y - y) < b.r + 4);
    }

    pileAt(x, y) {
      return this.piles.find((p) => p.covers(x) && p.height(x) > 1.5 && y > p.surface(x) - 12 && y < p.base(x) + 2);
    }

    listen() {
      const root = document.documentElement;

      const grab = (event) => {
        if (!this.enabled || event.button) return;
        const { clientX: x, clientY: y } = event;
        let ball = this.ballAt(x, y);
        const pile = !ball && this.pileAt(x, y);
        if (!ball && !pile) return;
        event.preventDefault();
        event.stopPropagation();
        this.touched = true;

        if (ball) {                                     // pick it up, with all that is on it
          this.detach(ball);
          if (this.bot) this.bot = null;
        } else {                                        // scoop a new ball
          ball = this.newBall(x, y - 6, 6);
          this.grow(ball, pile.dig(x, y, 13));
          this.puff(x, y, 6, 140);
        }
        Object.assign(ball, { resting: false, pile: null, vx: 0, vy: 0, thrown: false });
        Object.assign(this.pointer, { x, y });
        this.trail = [{ x, y, t: event.timeStamp }];
        this.held = ball;
        root.classList.add('snow-holding');
      };

      const move = (event) => {
        const p = this.pointer, dt = Math.max(1, event.timeStamp - p.time) / 1000;
        const vx = (event.clientX - p.x) / dt;
        Object.assign(p, { x: event.clientX, y: event.clientY, time: event.timeStamp });
        if (this.held) {                                // remember the last moment of the drag
          this.trail.push({ x: p.x, y: p.y, t: p.time });
          while (p.time - this.trail[0].t > 90) this.trail.shift();
        }
        if (!this.enabled || this.held) return;
        const pile = this.pileAt(p.x, p.y);
        root.classList.toggle('snow-hover', Boolean(pile || this.ballAt(p.x, p.y)));
        // A quick sweep brushes loose snow away.
        if (pile && dt < 0.1 && Math.abs(vx) > 700) {
          const area = pile.dig(p.x, pile.surface(p.x) - 5, 11);   // only the top layer
          this.puff(p.x, pile.surface(p.x) - 4, Math.min(10, area / 25), 170, 14, clamp(vx * 0.25, -420, 420));
        }
      };

      const release = (event) => {
        if (!this.held) return;
        const ball = this.held, first = this.trail[0], last = this.trail[this.trail.length - 1];
        // Use the speed of the hand, not of the ball: the ground may be holding the ball back.
        const still = event.type !== 'pointerup' || event.timeStamp - last.t > 90;
        const time = Math.max(16, last.t - first.t) / 1000;
        ball.vx = still ? 0 : clamp((last.x - first.x) / time, -1600, 1600);
        ball.vy = still ? 0 : clamp((last.y - first.y) / time, -1600, 1600);
        const speed = Math.hypot(ball.vx, ball.vy);
        ball.thrown = speed > SETTINGS.throwSpeed;
        // Thrown along the ground: a small hop, so that it flies before it breaks.
        if (ball.thrown && Math.abs(ball.vy) < speed * 0.35) ball.vy -= 260;
        this.held = null;
        root.classList.remove('snow-holding');
      };

      window.addEventListener('pointerdown', grab, { capture: true });
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      window.addEventListener('blur', release);
            // On touch screens, stop the page from scrolling while a ball is held.
      window.addEventListener('touchstart', (event) => {
        const t = event.touches[0];
        if (this.held || (this.enabled && (this.ballAt(t.clientX, t.clientY) || this.pileAt(t.clientX, t.clientY)))) event.preventDefault();
      }, { passive: false, capture: true });
    }

    /* ----- Drawing ----- */
    draw() {
      const { back, front } = this;
      back.clearRect(0, 0, this.width, this.height);
      front.clearRect(0, 0, this.width, this.height);

      const dt = clamp(this.time - (this.drawn ?? this.time), 0, 0.1);
      this.drawn = this.time;
      this.shift += (this.shiftGoal - this.shift) * Math.min(1, dt * 3);
      const { far, near } = this.scenery.layers;
      far.style.transform = `translateX(${this.shift * 0.3}px)`;
      near.style.transform = `translateX(${this.shift * 0.8}px)`;
      this.scenery.animate(back, this.time, dt, this.wind || 0, this.shift * 0.8);

      this.stamp(back, this.far, 0.75, 0.7);

      this.drawLights();
      // Balls first, then the piles, so that each ball looks sunk into the snow.
      const roots = this.balls.filter((b) => !b.below && b !== this.held);
      if (this.held) roots.push(this.held);
      for (const root of roots) if (root.resting) this.drawStack(root);
      for (const pile of this.piles) this.drawPile(pile);
      for (const root of roots) if (!root.resting) this.drawStack(root);

      if (this.held) this.drawTarget();
      this.stamp(front, this.flakes, 1, 1);
      this.stamp(front, this.crumbs, 1, 1);
    }

    stamp(ctx, list, scale, opacity) {
      const { dot, crystals } = this.sprites;
      ctx.globalAlpha = opacity;
      for (const d of list) {
        if (d.kind === 'crystal') {
          const r = (3.4 + d.r) * scale;
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.sway + this.time * d.spin);
          ctx.drawImage(crystals[d.which], -r, -r, r * 2, r * 2);
          ctx.restore();
        } else {
          const r = d.r * 1.45 * scale;
          ctx.drawImage(dot, d.x - r, d.y - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
    }

    /* A string of lights hangs from the lower edge of the search box. */
    drawLights() {
      if (!this.lights) return;
      const ctx = this.front, box = this.lights.getBoundingClientRect();
      const left = box.left + 20, right = box.right - 20, y = box.bottom;
      const swags = Math.max(2, Math.round((right - left) / 165)), span = (right - left) / swags;
      const colors = ['#ff5b52', '#ffc94d', '#4fd58a', '#5fb2ff', '#ff8ad0'];
      const glow = this.scenery.skin.glow;
      const sag = (u) => 4 * u * (1 - u) * 17;
      const sway = Math.sin(this.time * 0.9) * 0.05 + clamp((this.wind || 0) * 0.002, -0.3, 0.3);

      ctx.strokeStyle = '#1d3a35';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let s = 0; s < swags; s++) {
        ctx.moveTo(left + s * span, y);
        ctx.quadraticCurveTo(left + (s + 0.5) * span, y + 34, left + (s + 1) * span, y);
      }
      ctx.stroke();

      const each = 6;
      for (let s = 0, n = 0; s < swags; s++) for (let i = 0; i < each; i++, n++) {
        const u = (i + 0.5) / each, x = left + (s + u) * span, top = y + sag(u);
        const color = colors[n % colors.length];
        const on = 0.62 + 0.38 * Math.sin(this.time * 1.5 + n * 2.1);
        ctx.save();
        ctx.translate(x, top);
        ctx.rotate(sway + (0.5 - u) * -0.5);
        if (glow > 0.2) {
          ctx.globalCompositeOperation = 'lighter';
          const g = ctx.createRadialGradient(0, 7, 0, 0, 7, 21);
          g.addColorStop(0, color + 'b0');
          g.addColorStop(0.4, color + '3c');
          g.addColorStop(1, color + '00');
          ctx.globalAlpha = on * glow;
          ctx.fillStyle = g;
          ctx.fillRect(-21, -14, 42, 42);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = '#1d3a35';
        ctx.fillRect(-1.9, -0.5, 3.8, 3.6);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-2.4, 3);
        ctx.bezierCurveTo(-5, 7, -3.4, 11.5, 0, 13);
        ctx.bezierCurveTo(3.4, 11.5, 5, 7, 2.4, 3);
        ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.45 * on})`;
        ctx.beginPath();
        ctx.ellipse(-0.9, 6.6, 1.1, 2.1, 0.2, 0, 7);
        ctx.fill();
        ctx.restore();
      }
    }

    drawPile(pile) {
      const ctx = this.front, h = pile.heights, last = h.length - 1;
      if (pile.average() < 0.15) return;
      const at = (i) => h[clamp(i, 0, last)];
      const soft = Array.from(h, (_, i) => (at(i - 3) + at(i - 2) * 2 + at(i - 1) * 3 + at(i) * 4 + at(i + 1) * 3 + at(i + 2) * 2 + at(i + 3)) / 16);
      const X = (i) => Math.min(pile.left + i * COLUMN, pile.right);
      const top = new Path2D();
      for (let i = 0; i <= last; i++) top[i ? 'lineTo' : 'moveTo'](X(i), pile.base(X(i)) - soft[i]);
      const body = new Path2D(top);
      for (let i = last; i >= 0; i--) {
        // Snow hangs a little over the front edge, unevenly
        const lip = pile.element ? Math.min(soft[i] * 0.3, 2.5 + 2.5 * Math.sin(X(i) * 0.09) * Math.sin(X(i) * 0.037 + 2)) : 0;
        body.lineTo(X(i), pile.base(X(i)) + Math.max(0, lip) + (pile.element ? 1 : 0));
      }
      body.closePath();

      ctx.save();
      if (pile.element) { ctx.shadowColor = 'rgba(6,18,48,.3)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 3; }
      const fill = ctx.createLinearGradient(0, pile.top - pile.depth * 0.9, 0, pile.top + 5);
      fill.addColorStop(0, this.colors.snow);
      fill.addColorStop(0.4, this.colors.snow);
      fill.addColorStop(1, this.colors.shade);
      ctx.fillStyle = fill;
      ctx.fill(body);
      ctx.restore();

      ctx.save();                                       // cool shade just below the crest
      ctx.clip(body);
      ctx.strokeStyle = this.colors.shade;
      ctx.globalAlpha = 0.16;
      ctx.translate(0, pile.depth * 0.42);
      ctx.lineWidth = pile.depth * 0.3;
      ctx.stroke(top);
      ctx.restore();
      ctx.strokeStyle = this.colors.line;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.5;
      ctx.stroke(top);
      ctx.globalAlpha = 1;

      // Glints: single grains catch the light for a moment
      ctx.fillStyle = '#fff';
      for (let k = 0; k < (last + 1) / 9; k++) {
        const i = Math.floor((k * 0.618034 % 1) * last), deep = k * 0.381966 % 1;
        if (soft[i] < 5) continue;
        const shine = Math.max(0, Math.sin(this.time * 1.1 + k * 2.4)) ** 24;
        if (shine < 0.05) continue;
        const x = X(i), y = pile.base(x) - soft[i] * (0.25 + deep * 0.7), r = 3.6 * shine;
        ctx.globalAlpha = shine;
        ctx.beginPath();
        for (let p = 0; p < 8; p++) {
          const a = p * Math.PI / 4, d = p % 2 ? r * 0.2 : r;
          ctx.lineTo(x + Math.sin(a) * d, y - Math.cos(a) * d);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    drawBall(b) {
      const ctx = this.front, r = b.r;
      ctx.save();
      ctx.translate(b.x, b.y + r * b.squash * 0.12);
      ctx.scale(1 + b.squash * 0.12, 1 - b.squash * 0.12);
      const light = ctx.createRadialGradient(-r * 0.35, -r * 0.42, r * 0.1, -r * 0.08, -r * 0.1, r * 1.12);
      light.addColorStop(0, '#ffffff');
      light.addColorStop(0.5, this.colors.snow);
      light.addColorStop(1, this.colors.shade);
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, 7);
      ctx.fill();
      ctx.clip();
      // Soft dents turn with the ball, so that you can see it roll
      ctx.lineCap = 'round';
      for (const [angle, far, size] of b.specks) {
        const x = Math.cos(angle + b.turn) * far * r, y = Math.sin(angle + b.turn) * far * r, d = r * (0.08 + size);
        ctx.strokeStyle = this.colors.shade;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = Math.max(1, r * 0.055);
        ctx.beginPath();
        ctx.arc(x, y, d, 3.5, 5.6);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.55;                           // light from below, off the snow
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = r * 0.07;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.95, 0.5, 1.9);
      ctx.stroke();
      ctx.restore();
    }

    drawStack(root) {
      const stack = this.stackOf(root);
      const isMan = stack.length >= SETTINGS.ballsForSnowman && root.dressed > 0;
      if (isMan) this.drawArms(stack[1], root);
      for (const ball of stack) {
        this.drawBall(ball);
        if (ball.above) this.drawContact(ball);
      }
      if (isMan) this.drawClothes(stack, root);
    }

    /* The shadow that the upper ball throws on the lower one. */
    drawContact(ball) {
      const ctx = this.front, up = ball.above;
      ctx.save();
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.r, 0, 7);
      ctx.clip();
      const y = up.y + up.r * 0.92;
      const g = ctx.createRadialGradient(up.x, y, 0, up.x, y, up.r * 0.95);
      g.addColorStop(0, this.colors.shade);
      g.addColorStop(1, this.colors.shade + '00');
      ctx.fillStyle = g;
      ctx.fillRect(up.x - up.r, y - up.r, up.r * 2, up.r * 2);
      ctx.restore();
    }

    drawArms(body, root) {
      const ctx = this.front, t = root.dressed;
      const grown = popIn((t - 0.5) / 0.4);
      if (grown <= 0) return;
      const wave = Math.sin(t * 9) * 0.28 * (t % 9 < 2.6 ? 1 : 0);
      ctx.strokeStyle = '#6b4630';
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(body.x + side * body.r * 0.8, body.y - body.r * 0.15);
        ctx.scale(side * grown, grown);
        ctx.rotate(-0.55 + (side > 0 ? wave - 0.15 : 0.15));
        const len = body.r * 1.15;
        ctx.lineWidth = Math.max(2, body.r * 0.11);
        ctx.beginPath();
        ctx.moveTo(-body.r * 0.3, 0);
        ctx.lineTo(len, 0);
        ctx.moveTo(len * 0.66, 0);
        ctx.lineTo(len * 0.95, -len * 0.27);
        ctx.moveTo(len * 0.72, 0);
        ctx.lineTo(len * 0.98, len * 0.2);
        ctx.stroke();
        ctx.restore();
      }
    }

    drawClothes(stack, root) {
      const ctx = this.front, t = root.dressed;
      const body = stack[1], head = stack[2], r = head.r;
      const color = ['#c23b33', '#2f7d5b', '#d08a1e', '#5a55b0'][root.id % 4];
      const dark = '#1d2531';
      const dot = (x, y, size, delay) => {
        const s = popIn((t - delay) / 0.3);
        if (s <= 0) return;
        ctx.beginPath();
        ctx.arc(x, y, size * s, 0, 7);
        ctx.fill();
      };

      // Buttons
      ctx.fillStyle = dark;
      [-0.22, 0.2, 0.6].forEach((y, i) => dot(body.x, body.y + y * body.r, body.r * 0.085, 0.8 + i * 0.1));

      // Scarf, with an end that moves in the wind
      const scarf = popIn((t - 0.65) / 0.35);
      if (scarf > 0) {
        const y = head.y + r * 0.86;
        ctx.save();
        ctx.translate(head.x, y);
        ctx.scale(scarf, scarf);
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineCap = 'round';
        ctx.lineWidth = r * 0.36;
        ctx.save();
        ctx.translate(r * 0.42, r * 0.1);
        ctx.rotate(-0.12 - clamp(this.wind * 0.006, -0.5, 0.5) + Math.sin(t * 2.2) * 0.05);
        ctx.beginPath();
        ctx.roundRect(-r * 0.17, 0, r * 0.36, r * 0.98, r * 0.08);
        ctx.fill();
        ctx.fillStyle = '#fff4e4';                      // stripes and fringe
        for (const at of [0.42, 0.64]) ctx.fillRect(-r * 0.17, r * at, r * 0.36, r * 0.1);
        ctx.strokeStyle = color;
        ctx.lineWidth = r * 0.06;
        ctx.beginPath();
        for (let i = 0; i < 4; i++) { ctx.moveTo((-0.12 + i * 0.09) * r, r * 0.96); ctx.lineTo((-0.12 + i * 0.09) * r, r * 1.12); }
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = color;
        ctx.lineWidth = r * 0.36;
        ctx.beginPath();
        ctx.moveTo(-r * 0.68, -r * 0.08);
        ctx.quadraticCurveTo(0, r * 0.32, r * 0.68, -r * 0.08);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.22)';
        ctx.lineWidth = r * 0.07;
        ctx.beginPath();
        ctx.moveTo(-r * 0.66, -r * 0.16);
        ctx.quadraticCurveTo(0, r * 0.22, r * 0.66, -r * 0.16);
        ctx.stroke();
        ctx.restore();
      }

      // Eyes follow the pointer and blink
      const dx = this.pointer.x - head.x, dy = this.pointer.y - head.y;
      const far = Math.max(60, Math.hypot(dx, dy));
      const look = this.pointer.x < -900 ? [0, 0] : [dx / far * r * 0.08, dy / far * r * 0.08];
      const blink = (t + root.id) % 3.7 < 0.12 ? 0.15 : 1;
      ctx.fillStyle = dark;
      for (const side of [-1, 1]) {
        const s = popIn((t - 0.15) / 0.3);
        if (s <= 0) continue;
        ctx.beginPath();
        ctx.ellipse(head.x + side * r * 0.34 + look[0], head.y - r * 0.14 + look[1], r * 0.105 * s, r * 0.125 * s * blink, 0, 0, 7);
        ctx.fill();
      }
      // Rosy cheeks
      for (const side of [-1, 1]) {
        const x = head.x + side * r * 0.56, y = head.y + r * 0.16, a = clamp((t - 0.5) / 0.4, 0, 1);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.24);
        g.addColorStop(0, `rgba(255,120,120,${0.5 * a})`);
        g.addColorStop(1, 'rgba(255,120,120,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r * 0.24, y - r * 0.24, r * 0.48, r * 0.48);
      }
      // A glint in each eye
      ctx.fillStyle = '#fff';
      if (blink === 1) for (const side of [-1, 1]) dot(head.x + side * r * 0.34 + look[0] - r * 0.035, head.y - r * 0.19 + look[1], r * 0.035, 0.25);
      ctx.fillStyle = dark;
      // Pebble smile
      [-0.4, -0.2, 0, 0.2, 0.4].forEach((x, i) =>
        dot(head.x + x * r, head.y + r * (0.5 - x * x * 0.95), r * 0.05, 0.4 + i * 0.05));

      // Carrot
      const nose = popIn((t - 0.3) / 0.35);
      if (nose > 0) {
        ctx.save();
        ctx.translate(head.x + look[0] * 0.5, head.y + r * 0.08);
        ctx.scale(nose, nose);
        ctx.fillStyle = '#e8772e';
        ctx.beginPath();
        ctx.moveTo(-r * 0.06, -r * 0.13);
        ctx.quadraticCurveTo(r * 0.3, -r * 0.08, r * 0.72, r * 0.1);
        ctx.quadraticCurveTo(r * 0.3, r * 0.16, -r * 0.06, r * 0.13);
        ctx.arc(-r * 0.06, 0, r * 0.13, Math.PI / 2, Math.PI * 1.5);
        ctx.fill();
        ctx.restore();
      }

      // Hat drops in last: a top hat or a knitted one
      const drop = clamp((t - 1) / 0.35, 0, 1);
      if (drop > 0) {
        ctx.save();
        ctx.globalAlpha = drop;
        ctx.translate(head.x, head.y - r * 0.62 - (1 - drop * drop) * r * 2);
        ctx.rotate(-0.1);
        if (root.id % 2 === 0) {
          ctx.fillStyle = '#2a3140';
          ctx.beginPath();
          ctx.roundRect(-r * 0.95, -r * 0.12, r * 1.9, r * 0.2, r * 0.1);
          ctx.roundRect(-r * 0.6, -r * 1.05, r * 1.2, r * 1.05, r * 0.1);
          ctx.fill();
          ctx.fillStyle = color;
          ctx.fillRect(-r * 0.6, -r * 0.36, r * 1.2, r * 0.24);
          ctx.fillStyle = 'rgba(255,255,255,.1)';
          ctx.fillRect(-r * 0.46, -r * 0.98, r * 0.16, r * 0.62);
          ctx.fillStyle = '#3f9a63';                    // a sprig of holly
          for (const [x, a] of [[0.2, -0.5], [0.46, 0.5]]) {
            ctx.beginPath();
            ctx.ellipse(r * x, -r * 0.27, r * 0.19, r * 0.09, a, 0, 7);
            ctx.fill();
          }
          ctx.fillStyle = '#ff5b52';
          ctx.beginPath();
          ctx.arc(r * 0.33, -r * 0.24, r * 0.075, 0, 7);
          ctx.fill();
          ctx.fillStyle = this.colors.snow;             // snow on the brim and the crown
          ctx.beginPath();
          ctx.roundRect(-r * 0.56, -r * 1.11, r * 1.1, r * 0.13, r * 0.07);
          ctx.roundRect(-r * 0.93, -r * 0.17, r * 0.36, r * 0.1, r * 0.05);
          ctx.fill();
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.ellipse(0, 0, r * 0.82, r * 0.85, 0, Math.PI, 0);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,.28)';    // knitted ribs
          ctx.lineWidth = r * 0.06;
          ctx.beginPath();
          for (const x of [-0.5, -0.25, 0, 0.25, 0.5]) { ctx.moveTo(x * r * 1.2, 0); ctx.quadraticCurveTo(x * r * 1.15, -r * 0.5, x * r * 0.3, -r * 0.82); }
          ctx.stroke();
          ctx.fillStyle = '#f4ead6';
          ctx.beginPath();
          ctx.roundRect(-r * 0.92, -r * 0.16, r * 1.84, r * 0.32, r * 0.16);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(0, -r * 0.92, r * 0.24, 0, 7);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    /* While a ball is held near a stack, show where it would sit. */
    drawTarget() {
      const ball = this.held, held = this.stackOf(ball).length;
      const spot = this.balls.find((b) => b !== ball && !b.above && b.resting | Boolean(b.below) &&
        !this.stackOf(b).includes(ball) && this.stackOf(b).length + held <= SETTINGS.ballsForSnowman &&
        Math.abs(b.x - ball.x) < b.r * 0.95 && ball.y < b.y - b.r * 0.5 && b.y - ball.y < 260);
      if (!spot) return;
      const ctx = this.front;
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.colors.line;
      ctx.beginPath();
      ctx.arc(spot.x, spot.y - (spot.r + ball.r) * 0.8, ball.r, 0, 7);
      ctx.stroke();
      ctx.restore();
    }
  }

  window.SnowScene = SnowScene;
})();
