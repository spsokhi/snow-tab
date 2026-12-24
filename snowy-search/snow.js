/* =====================================================================
   Falling snow that piles up, can be rolled into balls and stacked
   into snowmen. Plain JavaScript, no libraries.

   1. SETTINGS   numbers you can tune
   2. Pile       a row of column heights: how snow collects and settles
   3. SnowScene  flakes, snowballs, stacking, pointer, drawing
   4. Page       buttons and start-up
   ===================================================================== */
(() => {
  'use strict';

  /* ---------- 1. SETTINGS ---------- */
  const SETTINGS = {
    flakeArea: 8500,      // one near flake per this many square pixels
    maxFlakes: 230,
    fallSpeed: [45, 100], // pixels per second
    pileRate: 4.5,        // how much snow each landed flake adds
    boxDepth: 27,         // deepest snow on the prompt box
    groundDepth: 46,      // deepest snow on the ground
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
    constructor({ back, front, ledges }) {
      this.back = back.getContext('2d');
      this.front = front.getContext('2d');
      this.piles = ledges.map((el) => new Pile(SETTINGS.boxDepth, el));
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
        pile.heights.forEach((_, i) => { pile.heights[i] = 4 + 2 * Math.sin(i * 0.07); });
      }
      this.listen();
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

    readColors() {
      const css = getComputedStyle(document.documentElement);
      const get = (name) => css.getPropertyValue(name).trim();
      this.colors = { snow: get('--snow'), shade: get('--snow-shade'), line: get('--snow-line') };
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
      const size = Math.random();
      return {
        x: rand(-40, this.width + 40),
        y: anywhere ? rand(-this.height * 0.3, this.height * 0.75) : rand(-40, -5),
        r: 1.2 + size * 2,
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
        } else if (this.land(f, oldY, Math.PI * f.r * f.r * SETTINGS.pileRate)) {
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
        if (!pile.covers(ball.x)) continue;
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
      if (empty && this.piles.every((p) => p.average() < 0.1)) this.running = false;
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
      return this.piles.find((p) => p.covers(x) && p.height(x) > 3 && y > p.surface(x) - 8 && y < p.base(x) + 2);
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
      window.addEventListener('resize', () => this.resize());
      // On touch screens, stop the page from scrolling while a ball is held.
      window.addEventListener('touchstart', (event) => {
        const t = event.touches[0];
        if (this.held || (this.enabled && (this.ballAt(t.clientX, t.clientY) || this.pileAt(t.clientX, t.clientY)))) event.preventDefault();
      }, { passive: false, capture: true });
    }

    /* ----- Drawing ----- */
    draw() {
      const { back, front, colors } = this;
      back.clearRect(0, 0, this.width, this.height);
      front.clearRect(0, 0, this.width, this.height);

      back.fillStyle = colors.snow;
      back.globalAlpha = 0.5;
      this.dots(back, this.far, 0.65);
      back.globalAlpha = 1;

      // Balls first, then the piles, so that each ball looks sunk into the snow.
      const roots = this.balls.filter((b) => !b.below && b !== this.held);
      if (this.held) roots.push(this.held);
      for (const root of roots) if (root.resting) this.drawStack(root);
      for (const pile of this.piles) this.drawPile(pile);
      for (const root of roots) if (!root.resting) this.drawStack(root);

      if (this.held) this.drawTarget();
      front.fillStyle = colors.snow;
      this.dots(front, this.flakes, 1);
      this.dots(front, this.crumbs, 1);
    }

    dots(ctx, list, scale) {
      ctx.beginPath();
      for (const d of list) {
        ctx.moveTo(d.x + d.r * scale, d.y);
        ctx.arc(d.x, d.y, d.r * scale, 0, 7);
      }
      ctx.fill();
    }

    drawPile(pile) {
      const ctx = this.front, h = pile.heights, last = h.length - 1;
      if (pile.average() < 0.15) return;
      const smooth = (i) => (h[Math.max(0, i - 2)] + h[Math.max(0, i - 1)] + h[i] * 2 +
                             h[Math.min(last, i + 1)] + h[Math.min(last, i + 2)]) / 6;
      const top = new Path2D();
      for (let i = 0; i <= last; i++) {
        const x = Math.min(pile.left + i * COLUMN, pile.right);
        top[i ? 'lineTo' : 'moveTo'](x, pile.base(x) - smooth(i));
      }
      const body = new Path2D(top);
      for (let i = last; i >= 0; i--) {
        const x = Math.min(pile.left + i * COLUMN, pile.right);
        body.lineTo(x, pile.base(x) + (pile.element ? Math.min(2, smooth(i)) : 0));
      }
      body.closePath();
      const fill = ctx.createLinearGradient(0, pile.top - pile.depth, 0, pile.top + 4);
      fill.addColorStop(0, this.colors.snow);
      fill.addColorStop(0.45, this.colors.snow);
      fill.addColorStop(1, this.colors.shade);
      ctx.fillStyle = fill;
      ctx.fill(body);
      ctx.strokeStyle = this.colors.line;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.6;
      ctx.stroke(top);
      ctx.globalAlpha = 1;
    }

    drawBall(b) {
      const ctx = this.front;
      ctx.save();
      ctx.translate(b.x, b.y + b.r * b.squash * 0.12);
      ctx.scale(1 + b.squash * 0.12, 1 - b.squash * 0.12);
      const light = ctx.createRadialGradient(-b.r * 0.35, -b.r * 0.45, b.r * 0.2, 0, 0, b.r * 1.05);
      light.addColorStop(0, this.colors.snow);
      light.addColorStop(0.55, this.colors.snow);
      light.addColorStop(1, this.colors.shade);
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, 7);
      ctx.fill();
      ctx.strokeStyle = this.colors.line;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.6;
      ctx.stroke();
      ctx.fillStyle = this.colors.shade;                // specks show the rolling
      ctx.globalAlpha = 0.45;
      for (const [angle, far, size] of b.specks) {
        ctx.beginPath();
        ctx.arc(Math.cos(angle + b.turn) * far * b.r, Math.sin(angle + b.turn) * far * b.r, size * b.r, 0, 7);
        ctx.fill();
      }
      ctx.restore();
    }

    drawStack(root) {
      const stack = this.stackOf(root);
      const isMan = stack.length >= SETTINGS.ballsForSnowman && root.dressed > 0;
      if (isMan) this.drawArms(stack[1], root);
      for (const ball of stack) this.drawBall(ball);
      if (isMan) this.drawClothes(stack, root);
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
        ctx.restore();
        ctx.beginPath();
        ctx.moveTo(-r * 0.68, -r * 0.08);
        ctx.quadraticCurveTo(0, r * 0.32, r * 0.68, -r * 0.08);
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
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.ellipse(0, 0, r * 0.82, r * 0.85, 0, Math.PI, 0);
          ctx.fill();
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

  /* ---------- 4. PAGE ---------- */
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const saved = {                                       // storage can be blocked, so be careful
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } }
  };

  root.dataset.theme = saved.get('theme') ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  const hour = new Date().getHours();
  $('greeting').textContent = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const scene = new SnowScene({
    back: $('snow-back'),
    front: $('snow-front'),
    ledges: [...document.querySelectorAll('[data-snow]')]
  });
  window.snowScene = scene;                             // handy in the console

  function setSnow(on) {
    $('snow-toggle').setAttribute('aria-pressed', on);
    if (on) scene.start(); else scene.stop();
  }

  // Off at first for people who ask their system for less motion.
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const choice = saved.get('snow');
  setSnow(choice ? choice === 'on' : !calm);

  $('snow-toggle').addEventListener('click', () => {
    const on = !scene.enabled;
    saved.set('snow', on ? 'on' : 'off');
    setSnow(on);
  });

  $('theme-toggle').addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    saved.set('theme', root.dataset.theme);
    scene.readColors();
  });

  $('build').addEventListener('click', () => {
    if (!scene.enabled) setSnow(true);
    scene.touched = true;
    scene.build();
  });

  const message = $('message');
  message.addEventListener('input', () => {             // the box grows and the snow follows
    message.style.height = 'auto';
    message.style.height = message.scrollHeight + 'px';
  });

  /* ---------- Google search ---------- */
  const SEARCH_URL = 'https://www.google.com/search?q=';

  function toAddress(text) {            // "example.com/page" is an address, "blue cheese" is not
    if (/^https?:\/\/\S+$/i.test(text)) return text;
    if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(text)) return 'https://' + text;
    return null;
  }

  $('prompt').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = message.value.trim();
    if (!text) { message.focus(); return; }
    const link = document.createElement('a');           // opens in a new tab
    Object.assign(link, { href: toAddress(text) || SEARCH_URL + encodeURIComponent(text), target: '_blank', rel: 'noopener' });
    document.body.append(link);
    link.click();
    link.remove();
    message.value = '';
    message.style.height = 'auto';
    scene.gust = 260;                                   // a gust of wind on search
  });

  message.addEventListener('keydown', (event) => {      // Enter searches
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    $('prompt').requestSubmit();
  });
})();
