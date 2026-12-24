/* The page: clock, Google search, shortcuts, buttons. */
(() => {
  'use strict';

  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const isExtension = location.protocol === 'chrome-extension:';

  const saved = {                       // storage can be blocked, so be careful
    get(key, fallback) {
      try { return JSON.parse(localStorage.getItem('snowtab-' + key)) ?? fallback; } catch { return fallback; }
    },
    set(key, value) { try { localStorage.setItem('snowtab-' + key, JSON.stringify(value)); } catch { /* ignore */ } }
  };

  /* ---------- Clock ---------- */
  function tick() {
    const now = new Date(), hour = now.getHours();
    const time = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).formatToParts(now);
    $('clock').textContent = time.filter((p) => ['hour', 'minute'].includes(p.type)).map((p) => p.value).join(':');
    const hello = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning.' : hour < 17 ? 'Good afternoon.' : 'Good evening.';
    const day = new Intl.DateTimeFormat([], { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
    $('hello').textContent = hello + ' ';
    $('day').textContent = `It’s ${day}.`;
  }

  /* ---------- Search ---------- */
  const SEARCH_URL = 'https://www.google.com/search?q=';

  function toAddress(text) {            // "example.com/page" is an address, "blue cheese" is not
    if (/^https?:\/\/\S+$/i.test(text)) return text;
    if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(text)) return 'https://' + text;
    return null;
  }

  function go(url) {
    if (isExtension) { location.href = url; return; }
    const link = document.createElement('a');   // on a web page, open a new tab
    Object.assign(link, { href: url, target: '_blank', rel: 'noopener' });
    document.body.append(link);
    link.click();
    link.remove();
  }

  $('search').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('q').value.trim();
    if (!text) { $('q').focus(); return; }
    scene.gust = 260;
    go(toAddress(text) || SEARCH_URL + encodeURIComponent(text));
  });

  // Start typing anywhere on the page to search.
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1 || event.key === ' ') return;
    if ($('editor').open || event.target.matches('input')) return;
    if (event.key === '/') event.preventDefault();
    $('q').focus();
  });

  /* ---------- Shortcuts ---------- */
  let links = saved.get('links', [
    ['YouTube', 'https://www.youtube.com'],
    ['Gmail', 'https://mail.google.com'],
    ['WhatsApp', 'https://web.whatsapp.com'],
    ['Maps', 'https://www.google.com/maps']
  ]);

  function showLinks() {
    const items = links.map(([name, url]) => {
      const a = document.createElement('a');
      a.textContent = name;
      a.href = url;
      a.dataset.snow = 9;
      if (!isExtension) Object.assign(a, { target: '_blank', rel: 'noopener' });
      return a;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.setAttribute('aria-label', 'Edit shortcuts');
    add.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    add.dataset.snow = 9;
    add.addEventListener('click', () => { $('editor-error').textContent = ''; $('editor').showModal(); });
    $('links').replaceChildren(...items, add);

    $('editor-list').replaceChildren(...links.map(([name], i) => {
      const li = document.createElement('li'), label = document.createElement('span'), remove = document.createElement('button');
      label.textContent = name;
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${name}`);
      remove.addEventListener('click', () => { links.splice(i, 1); saveLinks(); });
      li.append(label, remove);
      return li;
    }));
  }

  function saveLinks() {
    saved.set('links', links);
    showLinks();
    scene.setLedges(document.querySelectorAll('[data-snow]'));
  }

  $('editor-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('new-name').value.trim(), url = toAddress($('new-url').value.trim());
    if (!name || !url) { $('editor-error').textContent = 'Enter a web address such as example.com.'; return; }
    if (links.length >= 10) { $('editor-error').textContent = 'Ten shortcuts is the limit. Remove one first.'; return; }
    links.push([name, url]);
    event.target.reset();
    $('editor-error').textContent = '';
    saveLinks();
  });
  $('editor-close').addEventListener('click', () => $('editor').close());

  /* ---------- Scene ---------- */
  const scenery = new Scenery({ sky: $('sky'), aurora: $('aurora'), far: $('far'), near: $('near') });
  const ORDER = ['auto', 'dawn', 'day', 'dusk', 'night'];
  let skyChoice = saved.get('sky', 'auto');

  function skyNow() {
    if (skyChoice !== 'auto') return skyChoice;
    const now = new Date(), hour = now.getHours() + now.getMinutes() / 60;
    return hour < 5.5 ? 'night' : hour < 8 ? 'dawn' : hour < 16.5 ? 'day' : hour < 18.75 ? 'dusk' : 'night';
  }

  function applySky(force) {
    const name = skyNow();
    $('sky-name').textContent = 'Sky: ' + skyChoice;
    if (name === scenery.name && scenery.skin && !force) return;
    for (const [key, value] of Object.entries(SKIES[name].css)) root.style.setProperty('--' + key, value);
    scenery.set(name);
    scenery.aurora(performance.now() / 1000);
    scene?.readColors();
  }

  let scene = null;
  showLinks();
  tick();
  applySky(true);
  scene = new SnowScene({
    back: $('snow-back'),
    front: $('snow-front'),
    ledges: document.querySelectorAll('[data-snow]'),
    lights: $('search'),
    scenery,
    onSnowman: () => { if (scene.touched) { $('hint').classList.add('done'); saved.set('knows', true); } }
  });
  window.snowScene = scene;

  // Remember the drifts and the snowmen, so that the next new tab goes on from here.
  try {
    const before = saved.get('scene', null);
    if (before) scene.load(before);
  } catch { /* old or broken data: start fresh */ }
  const keep = () => { if (scene.enabled && !document.hidden) saved.set('scene', scene.save()); };
  setInterval(keep, 4000);
  window.addEventListener('pagehide', () => { if (scene.enabled) saved.set('scene', scene.save()); });
  $('hint').classList.toggle('done', saved.get('knows', false));

  setInterval(() => { tick(); applySky(); }, 1000);

  $('sky-toggle').addEventListener('click', () => {
    skyChoice = ORDER[(ORDER.indexOf(skyChoice) + 1) % ORDER.length];
    saved.set('sky', skyChoice);
    applySky();
  });

  function setSnow(on) {
    $('snow-toggle').setAttribute('aria-pressed', on);
    if (on) scene.start(); else scene.stop();
  }
  // Off at first for people who ask their system for less motion.
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  setSnow(saved.get('snow', !calm));
  $('snow-toggle').addEventListener('click', () => {
    saved.set('snow', !scene.enabled);
    setSnow(!scene.enabled);
  });

  $('build').addEventListener('click', () => {
    if (!scene.enabled) setSnow(true);
    scene.build();
  });

  // The layers shift a little with the pointer, which gives depth.
  if (!calm) {
    window.addEventListener('pointermove', (event) => {
      const x = event.clientX / innerWidth - 0.5;
      scene.shiftGoal = -x * 26;
    });
  }

  let wait;
  window.addEventListener('resize', () => {
    scene.resize();
    clearTimeout(wait);
    wait = setTimeout(() => { scenery.paint(); scenery.aurora(scene.time); scene.draw(); }, 120);
  });
})();
