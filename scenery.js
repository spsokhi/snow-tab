/* =====================================================================
   The winter landscape: sky, aurora, mountains, forest and cabin.
   Everything is drawn with code, there are no image files.

   The still parts are painted once on their own canvases. Only the
   aurora, twinkling stars, smoke and window glow move.
   ===================================================================== */
(() => {
  'use strict';

  /* Four times of day. Change a color here and the whole scene follows. */
  const SKIES = {
    dawn: {
      sky: ['#3d4f86', '#8c7fae', '#e3a3a6', '#fbd6b4'], stars: 0.15, aurora: 0, glow: 0.65,
      light: { x: 0.24, y: 0.6, r: 30, color: '#fff1d6', halo: '#ffc79a' }, cloud: '#ffd9cf',
      far: ['#f3cdc9', '#8b83ae'], near: ['#ffe6dc', '#7480ad'], haze: '#eebfb6',
      hills: [['#e9d5de', '#b9b5d3'], ['#f5e3e4', '#b3b5d6'], ['#fdf0ec', '#a9b1d6']],
      trees: ['#7f82a8', '#4d5f86', '#2c426a'], frost: ['#cbbfd6', '#e9d9e2', '#fbeeed'],
      css: { ink: '#ffffff', shadow: 'rgba(38,40,86,.55)', panel: 'rgba(255,248,246,.9)', field: '#25304f', soft: '#5c6488', edge: 'rgba(255,255,255,.75)', snow: '#fffaf8', shade: '#a9aed4', line: '#8289b8' }
    },
    day: {
      sky: ['#2f79be', '#5b9fd6', '#9cc9ea', '#dceefa'], stars: 0, aurora: 0, glow: 0.1,
      light: { x: 0.2, y: 0.2, r: 34, color: '#ffffff', halo: '#fff3c9' }, cloud: '#ffffff',
      far: ['#edf6fd', '#8db2d3'], near: ['#ffffff', '#6f9cc6'], haze: '#cfe5f6',
      hills: [['#e4f0fa', '#b5d1e9'], ['#f0f7fd', '#a9c9e6'], ['#ffffff', '#9dc0e0']],
      trees: ['#7ca2bd', '#3f7284', '#1f5260'], frost: ['#dcebf6', '#f3f9fd', '#ffffff'],
      css: { ink: '#ffffff', shadow: 'rgba(14,58,104,.6)', panel: 'rgba(250,253,255,.92)', field: '#12304d', soft: '#44637f', edge: 'rgba(255,255,255,.9)', snow: '#ffffff', shade: '#9fc2e2', line: '#5e90bd' }
    },
    dusk: {
      sky: ['#1b2152', '#573d7c', '#bd5f7d', '#f8a86f'], stars: 0.45, aurora: 0, glow: 1,
      light: { x: 0.3, y: 0.61, r: 34, color: '#ffe9b8', halo: '#ff9a5c' }, cloud: '#e58a92',
      far: ['#d98f96', '#5d4a80'], near: ['#eda9a0', '#4b4279'], haze: '#c97484',
      hills: [['#a883ab', '#75659d'], ['#bc97b8', '#62599a'], ['#d3b0c6', '#574f91']],
      trees: ['#574a7c', '#342f5f', '#1b1d44'], frost: ['#9d7fa8', '#b99ac0', '#d8bbd2'],
      css: { ink: '#fff6ef', shadow: 'rgba(26,16,60,.6)', panel: 'rgba(37,29,74,.78)', field: '#fff4ec', soft: '#d3c0dc', edge: 'rgba(255,214,196,.35)', snow: '#fff3f0', shade: '#a48dc4', line: '#ffe1d6' }
    },
    night: {
      sky: ['#050b1f', '#0c1c40', '#1b3a69', '#3f6a97'], stars: 1, aurora: 1, glow: 1,
      light: { x: 0.17, y: 0.2, r: 32, color: '#f7f3e3', halo: '#a9c8ff' }, cloud: null,
      far: ['#7d9fc8', '#27466f'], near: ['#94b4d8', '#1d3860'], haze: '#345b88',
      hills: [['#6186b2', '#36588a'], ['#7fa2cb', '#2f5183'], ['#a3c0e0', '#2b4a7c']],
      trees: ['#26466c', '#122c4c', '#081a33'], frost: ['#5d82ad', '#83a6cd', '#a9c5e4'],
      css: { ink: '#f2f8ff', shadow: 'rgba(3,9,28,.65)', panel: 'rgba(13,28,60,.76)', field: '#eef6ff', soft: '#b3c8e2', edge: 'rgba(190,218,255,.3)', snow: '#f6faff', shade: '#7f9fca', line: '#ffffff' }
    }
  };

  /* Random numbers that are the same each time, so the scene never jumps. */
  const seeded = (a) => () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const alpha = (hex, a) => hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');

  /* A color between two others: t = 0 is the first, t = 1 the second. */
  const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => {
    const from = parseInt(a.slice(i, i + 2), 16), to = parseInt(b.slice(i, i + 2), 16);
    return Math.round(from + (to - from) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, '0');
  }).join('');

  function glowSpot(ctx, x, y, r, color, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, alpha(color, a));
    g.addColorStop(0.35, alpha(color, a * 0.42));
    g.addColorStop(1, alpha(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  class Scenery {
    /* layers: { sky, aurora, far, near } canvases, back to front */
    constructor(layers) {
      this.layers = layers;
      this.over = 24;               // extra border, so that parallax shows no edge
      this.name = 'night';
      this.puffs = [];
      this.meteor = null;
    }

    set(name) {
      this.name = name;
      this.skin = SKIES[name];
      this.paint();
    }

    canvas(el) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      el.width = Math.round(this.w * ratio);
      el.height = Math.round(this.h * ratio);
      const ctx = el.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      return ctx;
    }

    paint() {
      this.w = window.innerWidth + this.over * 2;
      this.h = window.innerHeight + this.over * 2;
      this.scale = Math.max(0.62, Math.min(1.25, this.w / 1300));
      this.paintSky(this.canvas(this.layers.sky));
      this.paintFar(this.canvas(this.layers.far));
      this.paintNear(this.canvas(this.layers.near));
      this.layers.aurora.width = 180;
      this.layers.aurora.height = 90;
    }

    /* ----- Sky ----- */
    paintSky(ctx) {
      const { w, h, skin } = this, rng = seeded(7);
      const g = ctx.createLinearGradient(0, 0, 0, h * 0.76);
      skin.sky.forEach((c, i) => g.addColorStop([0, 0.36, 0.72, 1][i], c));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      this.stars = [];
      if (skin.stars) {
        const count = Math.round(w * h / 3600);
        for (let i = 0; i < count; i++) {
          const x = rng() * w, y = rng() ** 1.4 * h * 0.66, big = rng();
          const a = skin.stars * (0.25 + rng() * 0.7) * (1 - y / (h * 0.8));
          if (big > 0.955) { this.stars.push({ x: x - this.over, y: y - this.over, r: 1 + rng() * 0.9, a: skin.stars, t: rng() * 6 }); continue; }
          ctx.fillStyle = `rgba(255,255,255,${a})`;
          ctx.beginPath();
          ctx.arc(x, y, 0.4 + big * 0.7, 0, 7);
          ctx.fill();
        }
      }

      // Sun or moon
      const sun = skin.light, x = sun.x * w, y = sun.y * h, r = sun.r * this.scale;
      glowSpot(ctx, x, y, r * 13, sun.halo, 0.4);
      glowSpot(ctx, x, y, r * 4, sun.halo, 0.65);
      ctx.fillStyle = sun.color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 7);
      ctx.fill();
      if (this.name === 'night') {
        ctx.save();
        ctx.clip();
        for (const [cx, cy, cr] of [[-0.3, -0.25, 0.27], [0.32, 0.1, 0.2], [-0.1, 0.42, 0.24], [0.2, -0.5, 0.13], [-0.62, 0.2, 0.14]]) {
          ctx.fillStyle = 'rgba(150,164,196,.28)';
          ctx.beginPath();
          ctx.arc(x + cx * r, y + cy * r, cr * r, 0, 7);
          ctx.fill();
        }
        ctx.restore();
      }

      if (skin.cloud) {
        for (let i = 0; i < 7; i++) this.cloud(ctx, rng, rng() * w, h * (0.1 + rng() * 0.4), (90 + rng() * 130) * this.scale);
      }
    }

    cloud(ctx, rng, x, y, size) {
      for (let i = 0; i < 16; i++) {
        const t = rng() * 2 - 1;
        ctx.save();
        ctx.translate(x + t * size, y - (1 - t * t) * size * 0.13 * rng());
        ctx.scale(1, 0.3);
        glowSpot(ctx, 0, 0, size * (0.3 + rng() * 0.35) * (1.2 - Math.abs(t) * 0.5), this.skin.cloud, 0.2);
        ctx.restore();
      }
    }

    /* ----- Mountains ----- */
    peak(ctx, rng, x, top, base, half, [lit, dark]) {
      const height = base - top, steps = 14;
      const sunLeft = this.skin.light.x * this.w < x;
      const slope = (side) => {
        const pts = [];
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const rough = (rng() - 0.5) * half * 0.055;
          pts.push([x + side * half * (t ** 1.12) + rough, top + height * (t + (rng() - 0.5) * 0.03)]);
        }
        pts[steps - 1] = [x + side * half, base];
        return pts;
      };
      const left = slope(-1), right = slope(1);
      const spine = [];
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        spine.push([x + (rng() - 0.5) * half * 0.13 * (0.35 + t) + half * (0.08 * t + 0.07 * Math.sin(t * 7 + x)), top + height * t]);
      }
      const shape = (edge) => {
        ctx.beginPath();
        ctx.moveTo(x, top);
        edge.forEach((p) => ctx.lineTo(...p));
        [...spine].reverse().forEach((p) => ctx.lineTo(...p));
        ctx.closePath();
      };
      const sides = [[left, sunLeft], [right, !sunLeft]];
      for (const [edge, bright] of sides) {
        ctx.fillStyle = bright ? lit : dark;
        shape(edge);
        ctx.fill();
        // Ribs of rock and snow that run down the face
        ctx.save();
        ctx.clip();
        ctx.fillStyle = bright ? dark : lit;
        for (let i = 0; i < 11; i++) {
          const t = 0.12 + rng() * 0.8, k = rng();
          const px = x + (edge[0][0] < x ? -1 : 1) * half * t * k, py = top + height * t;
          const lean = (px - x) / height * 1.5, len = height * (0.07 + rng() * 0.22);
          ctx.globalAlpha = bright ? 0.24 : 0.14;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + lean * len + len * 0.07, py + len * 0.7);
          ctx.lineTo(px + lean * len, py + len);
          ctx.lineTo(px + lean * len * 0.4 - len * 0.09, py + len * 0.6);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
      // Haze gathers at the foot
      const g = ctx.createLinearGradient(0, top + height * 0.25, 0, base);
      g.addColorStop(0, alpha(this.skin.haze, 0));
      g.addColorStop(1, alpha(this.skin.haze, 0.94));
      ctx.fillStyle = g;
      for (const [edge] of sides) { shape(edge); ctx.fill(); }
    }

    paintFar(ctx) {
      const { w, h, skin } = this, rng = seeded(21);
      const row = (count, base, low, high, colors) => {
        const peaks = Array.from({ length: count }, (_, i) => ({
          x: (i + 0.5 + (rng() - 0.5) * 0.7) / count * w * 1.1 - w * 0.05,
          tall: h * (low + rng() * (high - low))
        }));
        // Lower toward the middle, to leave calm sky behind the clock
        for (const p of peaks) p.tall *= 0.72 + 0.5 * Math.abs(p.x / w - 0.5) * 2;
        peaks.sort((a, b) => b.tall - a.tall);
        for (const p of peaks) this.peak(ctx, rng, p.x, base - p.tall, base, p.tall * (1.05 + rng() * 0.45), colors);
      };
      const crowd = Math.max(4, Math.round(w / h * 4.4));
      row(crowd, h * 0.76, 0.2, 0.36, skin.far);
      row(crowd + 1, h * 0.79, 0.1, 0.2, skin.near);
      const g = ctx.createLinearGradient(0, h * 0.62, 0, h * 0.82);
      g.addColorStop(0, alpha(skin.haze, 0));
      g.addColorStop(1, alpha(skin.haze, 0.85));
      ctx.fillStyle = g;
      ctx.fillRect(0, h * 0.62, w, h * 0.38);
    }

    /* ----- Forest, hills, cabin ----- */
    hillY(layer, x) {
      const u = x / this.w, h = this.h;
      return [
        h * (0.765 + 0.022 * Math.sin(u * 7 + 1) + 0.01 * Math.sin(u * 17)),
        h * (0.83 + 0.026 * Math.sin(u * 5.2 + 3.4) + 0.007 * Math.sin(u * 15 + 2)),
        h * (0.91 + 0.022 * Math.sin(u * 4.1 + 0.6) + 0.006 * Math.sin(u * 13))
      ][layer];
    }

    hill(ctx, layer) {
      const [top, bottom] = this.skin.hills[layer];
      ctx.beginPath();
      ctx.moveTo(0, this.h);
      for (let x = 0; x <= this.w + 8; x += 8) ctx.lineTo(x, this.hillY(layer, x));
      ctx.lineTo(this.w, this.h);
      ctx.closePath();
      const y = this.h * [0.74, 0.8, 0.885][layer];
      const g = ctx.createLinearGradient(0, y, 0, y + this.h * 0.15);
      g.addColorStop(0, top);
      g.addColorStop(1, bottom);
      ctx.fillStyle = g;
      ctx.fill();
    }

    pine(ctx, rng, x, y, tall, layer) {
      const dark = this.skin.trees[layer], frost = this.skin.frost[layer];
      const tiers = tall > 60 ? 8 : 5, half = tall * (0.21 + rng() * 0.05);
      const sunLeft = this.skin.light.x * this.w < x;
      ctx.fillStyle = dark;
      ctx.fillRect(x - tall * 0.018, y - tall * 0.12, tall * 0.036, tall * 0.13);
      for (let i = 0; i < tiers; i++) {                 // from the lowest branches up
        const t = i / tiers;
        const wide = half * (1 - t) ** 0.85 + tall * 0.018;
        const low = y - tall * (0.07 + t * 0.8), high = low - tall * (0.27 - t * 0.09);
        const teeth = tall > 60 ? 7 : 4, edge = [];
        for (let k = 0; k <= teeth; k++) {
          const u = k / teeth * 2 - 1;
          edge.push([x + u * wide * (0.94 + rng() * 0.12), low + (1 - u * u) * tall * 0.028 + (k % 2 ? -1 : 1) * tall * 0.011 + rng() * tall * 0.01]);
        }
        ctx.fillStyle = dark;
        ctx.beginPath();
        ctx.moveTo(x, high);
        ctx.quadraticCurveTo(x - wide * 0.42, low - tall * 0.055, ...edge[0]);
        edge.slice(1).forEach((p) => ctx.lineTo(...p));
        ctx.quadraticCurveTo(x + wide * 0.42, low - tall * 0.055, x, high);
        ctx.fill();
        // Snow lies on the upper side of each tier
        for (const side of [-1, 1]) {
          const reach = 0.8 + rng() * 0.18, bright = (side < 0) === sunLeft;
          ctx.globalAlpha = bright ? 0.95 : 0.55;
          ctx.fillStyle = frost;
          ctx.beginPath();
          ctx.moveTo(x, high);
          ctx.quadraticCurveTo(x + side * wide * 0.42, low - tall * 0.055, x + side * wide * reach, low - tall * 0.004);
          ctx.quadraticCurveTo(x + side * wide * 0.66, low - tall * 0.024, x + side * wide * 0.52, low - tall * 0.012);
          ctx.quadraticCurveTo(x + side * wide * 0.4, low - tall * 0.055, x + side * wide * 0.22, low - tall * 0.052);
          ctx.quadraticCurveTo(x + side * wide * 0.1, low - tall * 0.1, x, high + tall * 0.05);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }

    paintNear(ctx) {
      const { w, h } = this, rng = seeded(99), s = this.scale;
      const cabinX = w * (w < 700 ? 0.74 : 0.79);
      const plant = (layer, count, low, high, keep) => {
        const trees = Array.from({ length: count }, () => ({ x: rng() * w, t: (low + rng() * (high - low)) * s, d: rng() }));
        for (const t of trees.sort((a, b) => a.d - b.d)) {
          if (keep(t.x)) this.pine(ctx, rng, t.x, this.hillY(layer, t.x) + 3 + t.d * h * 0.015, t.t, layer);
        }
      };
      const clearing = (x) => Math.abs(x - cabinX) > 92 * s;

      plant(0, Math.round(w / 12), 26, 58, () => true);
      this.hill(ctx, 0);
      plant(1, Math.round(w / 22), 58, 118, (x) => clearing(x) && Math.abs(x / w - 0.45) > 0.13);
      this.hill(ctx, 1);
      this.cabin(ctx, cabinX, this.hillY(1, cabinX) + 14 * s, 1.05 * s);
      this.hill(ctx, 2);
      // Tall trees at the sides frame the view
      const big = Math.min(h * 0.44, 330) * Math.max(0.72, Math.min(1, w / 1000));
      for (const [u, size, drop] of [[0.012, 1, 0.02], [0.075, 0.72, 0.035], [0.135, 0.46, 0.03], [0.992, 0.94, 0.03], [0.935, 0.62, 0.045]]) {
        const x = u * w;
        glowSpot(ctx, x, this.hillY(2, x) + drop * h, big * size * 0.3, this.skin.trees[2], 0.35);
        this.pine(ctx, rng, x, this.hillY(2, x) + drop * h, big * size, 2);
      }
    }

    cabin(ctx, x, y, s) {
      const lamp = this.skin.glow, night = lamp > 0.8;
      const wood = night ? ['#5a3a33', '#3d2730'] : ['#8e5b41', '#6b4236'];
      const snow = this.skin.css.snow, shade = this.skin.css.shade;
      const box = (l, t, bw, bh, r = 0) => { ctx.beginPath(); ctx.roundRect(l * s, t * s, bw * s, bh * s, r * s); ctx.fill(); };
      ctx.save();
      ctx.translate(x, y);

      if (lamp > 0.2) glowSpot(ctx, 0, 0, 150 * s, '#ffb45e', 0.34 * lamp);   // light on the snow

      ctx.fillStyle = night ? '#4b3f4c' : '#7d7480';                          // chimney
      box(26, -92, 15, 38);
      ctx.fillStyle = snow;
      box(23.5, -96, 20, 7, 3.5);

      const wall = ctx.createLinearGradient(0, -46 * s, 0, 0);                // log walls
      wall.addColorStop(0, wood[1]);
      wall.addColorStop(0.35, wood[0]);
      wall.addColorStop(1, wood[0]);
      ctx.fillStyle = wall;
      box(-52, -46, 104, 48);
      ctx.strokeStyle = 'rgba(20,10,20,.35)';
      ctx.lineWidth = Math.max(0.6, s);
      for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(-52 * s, (-46 + i * 8) * s); ctx.lineTo(52 * s, (-46 + i * 8) * s); ctx.stroke(); }

      for (const wx of [-41, 22]) {                                           // windows
        ctx.fillStyle = '#3a2430';
        box(wx - 2, -35, 23, 21, 1.5);
        const pane = ctx.createLinearGradient(0, -33 * s, 0, -16 * s);
        pane.addColorStop(0, lamp > 0.2 ? '#ffd982' : '#bcd8ee');
        pane.addColorStop(1, lamp > 0.2 ? '#ffac4a' : '#8fb6d6');
        ctx.fillStyle = pane;
        box(wx, -33, 19, 17);
        ctx.fillStyle = '#3a2430';
        box(wx + 8.7, -33, 1.6, 17);
        box(wx, -25.4, 19, 1.6);
        ctx.fillStyle = snow;
        box(wx - 3, -16, 25, 4, 2);
      }
      ctx.fillStyle = '#7a2f33';                                              // door and wreath
      box(-10, -34, 20, 35, 2);
      ctx.strokeStyle = '#3f8f63';
      ctx.lineWidth = 2.6 * s;
      ctx.beginPath();
      ctx.arc(0, -23 * s, 4.6 * s, 0, 7);
      ctx.stroke();
      ctx.fillStyle = '#ffd982';
      box(5, -15, 2.4, 2.4, 1.2);

      ctx.beginPath();                                                        // roof under deep snow
      ctx.moveTo(-64 * s, -42 * s);
      ctx.quadraticCurveTo(-67 * s, -49 * s, -58 * s, -54 * s);
      ctx.lineTo(-38 * s, -78 * s);
      ctx.quadraticCurveTo(-33 * s, -84 * s, -24 * s, -84 * s);
      ctx.lineTo(24 * s, -84 * s);
      ctx.quadraticCurveTo(33 * s, -84 * s, 38 * s, -78 * s);
      ctx.lineTo(58 * s, -54 * s);
      ctx.quadraticCurveTo(67 * s, -49 * s, 64 * s, -42 * s);
      for (let i = 0; i < 8; i++) {
        const right = 64 - i * 16;
        ctx.quadraticCurveTo((right - 8) * s, (-36 + (i % 3) * 2.4) * s, (right - 16) * s, -42 * s);
      }
      const roof = ctx.createLinearGradient(-20 * s, -84 * s, 10 * s, -36 * s);
      roof.addColorStop(0, snow);
      roof.addColorStop(0.5, snow);
      roof.addColorStop(1, shade);
      ctx.fillStyle = roof;
      ctx.fill();

      ['#ff6257', '#ffd15c', '#63d08c', '#6cb4ff'].forEach((color, k) => {    // lights along the eave
        for (let i = k; i < 13; i += 4) {
          const lx = (-55 + i * 9.2) * s, ly = (-37 + Math.sin(i * 1.4) * 1.6) * s;
          if (lamp > 0.2) glowSpot(ctx, lx, ly, 8 * s, color, 0.75 * lamp);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(lx, ly, 1.7 * s, 0, 7);
          ctx.fill();
        }
      });
      ctx.fillStyle = mix(...this.skin.hills[1], (y + 3 * s - this.h * 0.8) / (this.h * 0.15) * 0.45); // drift against the wall
      ctx.beginPath();
      ctx.ellipse(-36 * s, 3 * s, 38 * s, 7 * s, 0, 0, 7);
      ctx.ellipse(38 * s, 3 * s, 32 * s, 6 * s, 0, 0, 7);
      ctx.fill();
      ctx.restore();

      this.chimney = { x: x + 33.5 * s - this.over, y: y - 98 * s - this.over, s };
      this.windows = [-31.5, 31.5].map((wx) => ({ x: x + wx * s - this.over, y: y - 24 * s - this.over, r: 40 * s }));
    }

    /* ----- The parts that move, drawn behind the far snow ----- */
    animate(ctx, time, dt, wind, shift) {
      const { skin } = this;
      for (const s of this.stars) {
        const a = s.a * (0.45 + 0.55 * Math.sin(time * 1.4 + s.t * 5) ** 2);
        glowSpot(ctx, s.x, s.y, s.r * 4.5, '#cfe2ff', a * 0.7);
        ctx.fillStyle = `rgba(255,255,255,${a})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 0.8, 0, 7);
        ctx.fill();
      }

      if (skin.stars > 0.4) {                                                 // now and then a shooting star
        if (!this.meteor && Math.random() < dt / 22) this.meteor = { x: this.w * (0.25 + Math.random() * 0.6), y: this.h * Math.random() * 0.18, t: 0 };
        const m = this.meteor;
        if (m) {
          m.t += dt / 0.9;
          const x = m.x - m.t * 330, y = m.y + m.t * 130;
          const g = ctx.createLinearGradient(x, y, x + 120, y - 47);
          g.addColorStop(0, `rgba(255,255,255,${Math.sin(Math.min(1, m.t) * Math.PI)})`);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 120, y - 47);
          ctx.stroke();
          if (m.t >= 1) this.meteor = null;
        }
      }

      // Chimney smoke
      const c = this.chimney;
      this.smoke = (this.smoke || 0) + dt;
      if (this.smoke > 0.32) { this.smoke = 0; this.puffs.push({ x: 0, y: 0, t: 0, k: Math.random() }); }
      this.puffs = this.puffs.filter((p) => (p.t += dt / 6.5) < 1);
      for (const p of this.puffs) {
        p.x += (wind * 0.35 + 5 + Math.sin(time + p.k * 6) * 4) * dt * c.s;
        p.y -= (17 - p.t * 7) * dt * c.s;
        glowSpot(ctx, c.x + p.x + shift, c.y + p.y, (6 + p.t * 24) * c.s, '#e9eefa', 0.34 * Math.sin(Math.min(1, p.t * 5) * 1.57) * (1 - p.t));
      }

      if (skin.glow > 0.2) {                                                  // firelight in the windows
        ctx.globalCompositeOperation = 'lighter';
        this.windows.forEach((win, i) => glowSpot(ctx, win.x + shift, win.y, win.r, '#ff9d3f',
          skin.glow * (0.36 + 0.06 * Math.sin(time * 7 + i) + 0.05 * Math.sin(time * 11.3 + i * 2))));
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    /* Aurora: curtains of light on a tiny canvas that CSS stretches and blurs. */
    aurora(time) {
      const el = this.layers.aurora, ctx = el.getContext('2d'), W = el.width, H = el.height;
      ctx.clearRect(0, 0, W, H);
      if (!this.skin.aurora) return;
      if (!this.strip) {
        this.strip = [['#43f0a8', '#2fc6c0', '#7a63e8'], ['#5ff5bd', '#38a9d8', '#a35be0'], ['#38d9b0', '#4a7fe6', '#c25fd0']].map((colors) => {
          const c = document.createElement('canvas');
          c.width = 1;
          c.height = 64;
          const x = c.getContext('2d'), g = x.createLinearGradient(0, 64, 0, 0);
          g.addColorStop(0, alpha(colors[0], 0));
          g.addColorStop(0.1, alpha(colors[0], 1));
          g.addColorStop(0.4, alpha(colors[1], 0.55));
          g.addColorStop(0.75, alpha(colors[2], 0.25));
          g.addColorStop(1, alpha(colors[2], 0));
          x.fillStyle = g;
          x.fillRect(0, 0, 1, 64);
          return c;
        });
      }
      ctx.globalCompositeOperation = 'lighter';
      this.strip.forEach((strip, k) => {
        const t = time * (0.1 + k * 0.025) + k * 9;
        for (let x = 0; x < W; x++) {
          const u = x / W;
          const foot = H * (0.56 - k * 0.1 + 0.11 * Math.sin(u * 5 + t) + 0.05 * Math.sin(u * 11 - t * 1.6));
          const rays = 0.55 + 0.25 * Math.sin(u * 46 + t * 3) + 0.2 * Math.sin(u * 87 - t * 4.2);
          const drift = Math.max(0, Math.sin(u * 4.2 + t * 0.8 + k * 1.7) * 0.6 + 0.45);
          const tall = H * (0.34 + 0.16 * Math.sin(u * 7 - t));
          ctx.globalAlpha = Math.min(1, rays * drift * 0.8);
          ctx.drawImage(strip, x, foot - tall, 1.4, tall);
        }
      });
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  window.Scenery = Scenery;
  window.SKIES = SKIES;
})();
