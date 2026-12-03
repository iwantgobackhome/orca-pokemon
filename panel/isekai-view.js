'use strict';

// Plain deferred script, like the other panel renderers. Asset paths are relative
// to the plugin root. A host with a data-only image CSP can supply resolveAsset(path).
(() => {
  const scriptUrl = document.currentScript?.src;
  const localAsset = path => scriptUrl ? new URL('../' + path, scriptUrl).href : '../' + path;
  const tile = 16;
  const biomes = {
    forest: { name: '의존성 숲', accent: '#b6df7c', fog: '#111c1a', soil: '#42533a', bed: '#485a3e', trace: '#526548', grit: '#788859',
      rock: '#20382e', mid: '#34533a', top: '#557444', light: '#88a961', water: '#274c47' },
    coast: { name: '스트림 해안', accent: '#71dbc9', fog: '#101e25', soil: '#a69b77', bed: '#9c906d', trace: '#b4a582', grit: '#d6c99f',
      rock: '#204a59', mid: '#286476', top: '#398898', light: '#84c9bc', water: '#236b7b' },
    cavern: { name: '레거시 동굴', accent: '#eec48e', fog: '#1a1724', soil: '#514959', bed: '#564d5d', trace: '#65596d', grit: '#827586',
      rock: '#312a40', mid: '#483b54', top: '#67526c', light: '#b39a81', water: '#3d465e' },
    snowfield: { name: '캐시 설원', accent: '#a1d5ff', fog: '#151f30', soil: '#a2bcc7', bed: '#aac2cb', trace: '#93afbf', grit: '#d4e4e5',
      rock: '#3e657e', mid: '#608da6', top: '#94bacc', light: '#def1ef', water: '#568aa8' },
    volcano: { name: '오버클럭 화산', accent: '#ffa36f', fog: '#22191d', soil: '#514446', bed: '#58484b', trace: '#655152', grit: '#927170',
      rock: '#342b34', mid: '#493440', top: '#65454b', light: '#dc805b', water: '#9b483c' }
  };
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  function hash(x, y) {
    let value = Math.imul(x + 19, 374761393) + Math.imul(y + 43, 668265263);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return (value ^ (value >>> 16)) >>> 0;
  }
  function rect(ctx, color, x, y, w, h) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  // All terrain is drawn on a 16 px grid. Keep adjoining edges continuous and
  // vary the interior independently, so wide surfaces don't repeat in lockstep.
  function terrain(ctx, map, kind, x, y, edge, banks) {
    const p = biomes[map], seed = hash(x, y), a = seed % 5, b = (seed >>> 6) % 5;
    const box = (c, xx, yy, w, h) => rect(ctx, c, xx, yy, w, h);
    if (kind === 0) {
      box(p.rock, 0, 0, 16, 16);
      if (map === 'forest') {
        // A branching package tree, with copper joints and stepped leaf clusters.
        box(p.mid, 0, 4 + b, 16, 5); box(p.mid, 2 + a, 0, 4, 12);
        box(p.mid, 7, 1 + b, 8, 8); box(p.top, 9, b, 5, 4); box(p.top, 7, 2 + b, 4, 4);
        box(p.top, a, 7, 5, 3); box(p.light, 9, b, 3, 1);
        box(p.rock, 6, 7, 2, 7); box(p.mid, 5, 11, 3, 4); box(p.top, 4, 13, 2, 3);
        box(p.rock, 12, 8, 2, 2); box(p.light, a, 8, 2, 1);
        if (edge) { box('#523f34', 6, 10, 4, 5); box('#876644', 7, 11, 1, 3); box(p.mid, 5, 14, 6, 1); }
      } else if (map === 'coast') {
        box(p.mid, 0, 3 + b, 16, 9); box(p.top, 0, 5 + b, 8 + a, 2);
        box(p.top, 8 + a, 4 + b, 8 - a, 2); box(p.light, 2 + a, 5 + b, 4, 1);
        box(p.mid, 0, 14, 6 + a, 1); box(p.top, 10, 13, 3, 1);
        if (edge) { box(p.light, 0, 12, 6 + a, 1); box(p.top, 6 + a, 13, 10 - a, 1); }
      } else if (map === 'cavern') {
        box(p.mid, 0, 2, 9 + a, 9); box(p.top, 1, 2, 7 + a, 2);
        box(p.mid, 10, 6 + b, 6, 8); box(p.top, 11, 6 + b, 5, 2);
        box(p.rock, 2 + a, 6, 4, 1); box(p.rock, 1 + a, 7, 1, 3);
        box(p.light, 2 + a, 9, 3, 1); box(p.top, 7, 13, 3, 1);
        if (seed % 4 === 0) {
          box('#a08a82', 2, 5, 8, 1); box(p.light, 4, 4, 1, 4);
          box(p.light, 6, 3, 1, 4); box(p.light, 8, 4, 1, 3);
        }
      } else if (map === 'snowfield') {
        box(p.mid, 0, 2 + b, 9 + a, 11); box(p.top, 0, b, 9 + a, 8);
        box(p.light, 0, b, 8 + a, 2); box(p.top, 10, 7, 6, 8);
        box(p.light, 10, 7, 6, 2); box(p.mid, 10, 12, 6, 4);
        box(p.light, 3 + a, 3 + b, 2, 1);
      } else {
        box(p.mid, 1, a, 12, 8); box(p.top, 2, a, 9, 2);
        box(p.mid, 7, 8 + b, 9, 5); box('#ab5847', 0, 9, 5 + a, 2);
        box('#ab5847', 4 + a, 7, 2, 3); box(p.light, 5 + a, 7, 4, 1);
        box(p.rock, 1, 4 + a, 4, 1);
      }
      if (edge) { box(p.rock, 0, 14, 16, 2); box(p.mid, 2 + a, 14, 4, 1); }
      return;
    }
    box(p.soil, 0, 0, 16, 16);
    const grain = (seed >>> 12) % 5;
    if (grain < 3) {
      box(p.bed, 1 + a, 3 + b, 8 - a, 2); box(p.bed, 3 + a, 5 + b, 8, 2);
      box(p.bed, 10, 4 + b, 3, 1);
    }
    if (grain === 1 && map === 'forest') {
      box(p.trace, 1 + a, 7, 4, 2); box(p.grit, a, 5, 1, 2); box(p.grit, 3 + a, 4, 1, 3);
    } else if (grain === 2 && map === 'coast') {
      box(p.bed, 5, 10, 6, 1); box(p.grit, 6, 8, 4, 2); box(p.trace, 7, 7, 2, 1);
    } else if (grain === 0 && map === 'snowfield') {
      box(p.grit, a, 7, 4, 1); box(p.grit, 4 + a, 6, 3, 1);
    } else if (grain === 2 && (map === 'cavern' || map === 'volcano')) {
      box(p.bed, a, 8, 8, 2); box(p.trace, 2 + a, 7, 4, 2); box(p.grit, 2 + a, 7, 2, 1);
    }
    box(p.trace, 2 + a, 12 - b, 2, 1); box(p.grit, 12 - b, 12 + (a % 2), 1, 1);
    if (seed % 5 === 0) {
      box(p.trace, 0, 4, 7, 1); box(p.trace, 6, 4, 1, 3 + b);
      box(p.trace, 6, 7 + b, 5, 1); box(p.grit, 11, 6 + b, 2, 2);
    }
    if (kind === 4 || (kind === 2 && (map === 'volcano' || map === 'coast'))) {
      const left = banks & 1 ? 2 : 0, top = banks & 2 ? 2 : 0;
      const right = banks & 4 ? 14 : 16, bottom = banks & 8 ? 14 : 16;
      box(p.water, left, top + 2, right - left, bottom - top - 4);
      box(p.water, left * 2, top, right - left * 2 - (16 - right), bottom - top);
      const lava = map === 'volcano', line = lava ? '#ffd07c' : p.light;
      box(lava ? '#d86e47' : p.top, left, 7 + b, 7 + a - left, 2);
      box(lava ? '#e8864e' : p.top, 7 + a, 5 + b, right - 7 - a, 2);
      box(line, 3 + a, 7 + b, 3, 1); box(line, 11 - b, 3 + a, 2, 1);
    } else if (kind === 2) {
      if (map === 'forest') {
        for (const [xx, yy] of [[1, 8], [5, 5], [10, 8]]) {
          box(p.mid, xx, yy, 5, 5); box(p.top, xx + 1, yy - 2, 3, 5); box(p.light, xx, yy, 2, 1);
        }
      } else if (map === 'snowfield') {
        box('#87b3c9', 1, 3, 14, 10); box('#cde4eb', 3, 2, 11, 2);
        box('#dcebef', 3 + a, 8, 5, 1); box('#dcebef', 7 + a, 7, 4, 1);
      } else {
        box(p.rock, 2, 10, 11, 3); box(p.mid, 3, 7, 7, 5); box(p.top, 4, 5, 5, 4);
        box(p.light, 4, 5, 4, 1); box(p.top, 10, 9, 4, 3);
      }
    }
  }
  function portal(ctx, p, x, y) {
    rect(ctx, p.rock, x + 1, y + 4, 14, 9); rect(ctx, p.mid, x + 3, y + 2, 10, 12);
    rect(ctx, p.accent, x + 4, y + 2, 8, 2); rect(ctx, p.accent, x + 2, y + 4, 2, 7);
    rect(ctx, p.accent, x + 12, y + 4, 2, 7); rect(ctx, p.accent, x + 4, y + 11, 8, 2);
    rect(ctx, p.fog, x + 5, y + 5, 6, 5); rect(ctx, p.light, x + 6, y + 7, 4, 1);
  }
  function crystal(ctx, x, y, large) {
    ctx.save(); ctx.translate(x, y); if (large) ctx.scale(2, 2);
    rect(ctx, '#243d49', -4, -1, 8, 2); rect(ctx, '#356d77', -2, -7, 5, 6);
    rect(ctx, '#78e4d0', -3, -6, 3, 4); rect(ctx, '#caffe8', -1, -9, 2, 5);
    rect(ctx, '#98b4ff', 1, -7, 2, 4); rect(ctx, '#ecfff2', -1, -9, 1, 1);
    if (large) { rect(ctx, '#e2ffe8', -6, -8, 1, 2); rect(ctx, '#9ad9dc', 5, -11, 2, 1); }
    ctx.restore();
  }
  function paintFloor(layout) {
    const surface = document.createElement('canvas');
    surface.width = layout.w * tile; surface.height = layout.h * tile;
    const ctx = surface.getContext('2d');
    const channel = k => k === 4 || (k === 2 && (layout.mapId === 'coast' || layout.mapId === 'volcano'));
    for (let y = 0; y < layout.h; y++) {
      for (let x = 0; x < layout.w; x++) {
        const i = y * layout.w + x, kind = layout.tiles[i];
        ctx.setTransform(1, 0, 0, 1, x * tile, y * tile);
        const banks = Number(x === 0 || !channel(layout.tiles[i - 1])) +
          2 * Number(!channel(layout.tiles[i - layout.w])) + 4 * Number(x === layout.w - 1 || !channel(layout.tiles[i + 1])) +
          8 * Number(!channel(layout.tiles[i + layout.w]));
        terrain(ctx, layout.mapId, kind, x, y, layout.tiles[i + layout.w] !== 0, banks);
        if (kind === 3) portal(ctx, biomes[layout.mapId], 0, 0);
      }
    }
    return surface;
  }
  // Frame.revealed is authoritative discovery. Within it, a local sight radius
  // and solid tiles determine the bright area (the contract has no visibility mask).
  function sight(layout, frame, discovered) {
    const [px, py] = frame.pos, visible = new Set(), radius = 5;
    for (let y = Math.max(0, py - radius); y < Math.min(layout.h, py + radius + 1); y++) {
      for (let x = Math.max(0, px - radius); x < Math.min(layout.w, px + radius + 1); x++) {
        const index = y * layout.w + x, dx = x - px, dy = y - py;
        if (!discovered.has(index) || dx * dx + dy * dy > radius * radius + 2) continue;
        const steps = Math.max(Math.abs(dx), Math.abs(dy));
        let clear = true;
        for (let s = 1; s < steps; s++) {
          const cell = layout.tiles[Math.round(py + dy * s / steps) * layout.w + Math.round(px + dx * s / steps)];
          if (cell === 0 || (cell === 2 && layout.mapId === 'forest')) { clear = false; break; }
        }
        if (clear) visible.add(index);
      }
    }
    return visible;
  }
  function element(tag, className, parent, label) {
    const node = document.createElement(tag);
    node.className = 'isekai-' + className;
    if (label) node.textContent = label;
    parent.append(node);
    return node;
  }
  function meter(parent, name, label) {
    const box = element('div', 'meter', parent);
    element('span', 'meter-label', box, label);
    const bar = element('progress', 'gauge', box);
    bar.classList.add('isekai-' + name);
    bar.setAttribute('aria-label', label); bar.max = 100; bar.value = 0;
    const value = element('span', 'value', box, '—');
    return (current, max) => {
      bar.max = Math.max(1, max); bar.value = current ?? 0;
      value.textContent = current == null ? '—' : name === 'hp' ? current + ' / ' + max : Math.round(current) + '%';
    };
  }
  const labels = { enter: '층 이동', battle: '전투', treasure: '발견', crisis: '위기', boss: '조우', clear: '완료', faint: '귀환', recall: '귀환' };
  const terminal = { clear: '최심부 도달', faint: '수련 종료', recall: '수련 종료' };
  // A single union crop across every walk and idle pose keeps feet at a stable
  // anchor. The packaged species vary substantially in transparent padding.
  function poseBounds(sheet) {
    const mask = document.createElement('canvas'); mask.width = 48; mask.height = 52;
    const ctx = mask.getContext('2d', { willReadFrequently: true });
    for (const [row, count] of [[0, 6], [1, 8], [2, 8], [7, 6]]) {
      for (let col = 0; col < count; col++) ctx.drawImage(sheet, col * 192, row * 208, 192, 208, 0, 0, 48, 52);
    }
    let pixels;
    try { pixels = ctx.getImageData(0, 0, 48, 52).data; }
    catch { return { x: 0, y: 0, w: 192, h: 208 }; }
    let x0 = 48, y0 = 52, x1 = 0, y1 = 0;
    for (let y = 0; y < 52; y++) {
      for (let x = 0; x < 48; x++) {
        if (pixels[(y * 48 + x) * 4 + 3] < 12) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
    return { x: x0 * 4, y: y0 * 4, w: Math.max(1, x1 - x0 + 1) * 4, h: Math.max(1, y1 - y0 + 1) * 4 };
  }
  // One instance per run. setFloor selects/registers a FloorView. push and
  // playFootprint accept Frame[] and { floors: FloorView[] } for mixed-floor
  // batches. setSpeed takes a multiplier; setResting accepts IsekaiRun.resting.
  function createIsekaiView(container, options = {}) {
    const { speciesId, resolveAsset = localAsset, restAfterMs = 15 * 60 * 1000 } = options;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const quiet = () => options.reducedMotion ?? motion.matches;
    const root = element('section', 'view', container);
    root.setAttribute('aria-label', '이세계 수련 관전');
    const header = element('header', 'header', root), heading = element('div', 'heading', header);
    const title = element('h2', 'title', heading, '이세계 수련'), status = element('span', 'status', heading);
    const route = element('div', 'route', header), pathText = element('bdi', 'path', route);
    const floorNumber = element('span', 'floor', route);
    const gauges = element('div', 'gauges', header), hpMeter = meter(gauges, 'hp', 'HP'), focusMeter = meter(gauges, 'focus', '집중');
    const stage = element('div', 'stage', root), canvas = element('canvas', 'map', stage);
    canvas.setAttribute('role', 'img');
    const turnLabel = element('span', 'turn', stage), notice = element('div', 'notice', stage);
    notice.setAttribute('role', 'status'); notice.hidden = true;
    const camp = element('div', 'camp', stage, '캠프에서 휴식 중 · 코딩하면 다시 출발해요');
    const journal = element('div', 'journal', root);
    element('h3', 'log-title', journal, '수련 기록');
    const log = element('ol', 'log', journal);
    log.setAttribute('role', 'log'); log.setAttribute('aria-label', '수련 기록'); log.tabIndex = 0;

    const ctx = canvas.getContext('2d', { alpha: false });
    const scene = document.createElement('canvas'), ink = scene.getContext('2d', { alpha: false });
    const layouts = new Map(), images = new Map(), appeared = new Map();
    let layout, land, frame, previous, crop, discovered = new Set(), visible = new Set(), hits = [];
    let camera, enteredAt = -Infinity, startedAt = 0, duration = 0, lastPaint = 0;
    let frames = [], head = 0, lastTurn = -Infinity, speed = 1, replay = false, timelapse = false;
    let sleeping = false, hostResting = false, onReplayEnd, ended = '', bannerUntil = 0, scale = 1, disposed = false, raf = 0, timer = 0;
    function wake() {
      if (disposed) return;
      clearTimeout(timer);
      if (!raf) raf = requestAnimationFrame(tick);
    }
    function getImage(path) {
      if (!images.has(path)) {
        images.set(path, null);
        Promise.resolve().then(() => resolveAsset(path)).then(url => {
          if (disposed || !url) return;
          const image = new Image();
          image.onload = () => {
            if (disposed) return;
            if (path.startsWith('pets/')) crop = poseBounds(image);
            images.set(path, image); wake();
          };
          image.src = url;
        }).catch(() => {}); // Keep the map marker if the host cannot supply art.
      }
      return images.get(path);
    }
    function resize() {
      const bounds = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(bounds.width * dpr)), h = Math.max(1, Math.round(bounds.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
      }
      scale = Math.max(1, Math.round(2 * dpr));
      scene.width = Math.ceil(w / scale); scene.height = Math.ceil(h / scale);
      ctx.imageSmoothingEnabled = false; ink.imageSmoothingEnabled = false;
      wake();
    }
    function setPath(path) { pathText.textContent = path; pathText.title = path; }
    function mode() {
      camp.hidden = !sleeping || replay || !!ended;
      status.textContent = ended || (replay ? '발자취 재생' : sleeping ? '휴식 중' : '관전 중');
      root.dataset.state = ended ? 'ended' : replay ? 'replay' : sleeping ? 'resting' : 'live';
    }
    function install(floor, now) {
      const changed = !!layout;
      layout = floor; land = paintFloor(floor);
      discovered = new Set(); visible = new Set(); appeared.clear(); hits = [];
      frame = previous = camera = null; ended = ''; notice.hidden = true; bannerUntil = 0;
      const p = biomes[floor.mapId];
      root.style.setProperty('--iv-accent', p.accent); root.style.setProperty('--iv-fog', p.fog);
      title.textContent = p.name; floorNumber.textContent = floor.floor + '층';
      hpMeter(null, 100); focusMeter(null, 100);
      setPath(floor.path ?? ('~/' + floor.mapId + (floor.floor > 1 ? '/' + floor.floor : '')));
      turnLabel.textContent = '— 턴'; canvas.setAttribute('aria-label', p.name + ' ' + floor.floor + '층');
      enteredAt = changed ? now : -Infinity;
    }
    function register(floors) { for (const floor of floors) layouts.set(floor.floor, floor); }
    function setFloor(floor) {
      if (disposed) return;
      if (layout && floor.mapId !== layout.mapId) { reset(); layouts.clear(); layout = null; }
      register([floor]);
      // Register incoming layouts without interrupting a backlog on an earlier floor.
      if (!layout || (head === frames.length && floor.floor !== layout.floor)) {
        install(floor, performance.now()); sleeping = !replay; mode();
      }
      wake();
    }
    function record(moment) {
      const pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 4;
      const row = element('li', 'entry', log);
      row.dataset.kind = moment.kind;
      element('span', 'stamp', row, moment.turn + '턴');
      element('span', 'kind', row, labels[moment.kind]);
      element('span', 'message', row, moment.text);
      if (log.children.length > 100) log.firstElementChild.remove();
      if (pinned) log.scrollTop = log.scrollHeight;
    }
    function advance(next, now) {
      const floor = layouts.get(next.floor);
      if (layout?.floor !== next.floor || layout.mapId !== floor.mapId) install(floor, now);
      previous = frame; frame = next; startedAt = now;
      const backlog = frames.length - head;
      duration = (replay && timelapse ? (next.moment ? 780 : 52) : 320 / (1 + Math.min(3, backlog / 18))) / speed;
      for (const i of next.revealed) discovered.add(i);
      visible = sight(layout, next, discovered);
      const seen = new Set();
      for (const enemy of next.enemies) {
        if (!inSight(enemy.pos)) continue;
        seen.add(enemy.id);
        if (!appeared.has(enemy.id)) appeared.set(enemy.id, now);
        const before = previous?.enemies.find(e => e.id === enemy.id);
        if (before && before.hp > enemy.hp) hits.push({ id: enemy.id, pos: enemy.pos, damage: before.hp - enemy.hp, at: now });
      }
      for (const id of appeared.keys()) if (!seen.has(id)) appeared.delete(id);
      if (previous && previous.hp > next.hp) hits.push({ pos: next.pos, damage: previous.hp - next.hp, at: now });
      if (next.moment) {
        record(next.moment);
        if (next.moment.kind === 'enter' && !layout.path) {
          const path = next.moment.text.match(/~\/[A-Za-z0-9_./-]+/);
          if (path) setPath(path[0].replace(/[.]+$/, ''));
        }
        if (next.moment.kind === 'crisis') {
          notice.textContent = '버그 발생'; notice.hidden = false; bannerUntil = now + 850;
        }
        ended = terminal[next.moment.kind] || '';
      }
      hpMeter(next.hp, next.maxHp); focusMeter(next.focus, 100);
      turnLabel.textContent = next.turn + '턴';
      canvas.setAttribute('aria-label', title.textContent + ' ' + next.floor + '층, ' + next.turn + '턴, 위치 ' + next.pos.join(', '));
      sleeping = hostResting && !replay; mode();
    }
    function inSight(pos) { return visible.has(pos[1] * layout.w + pos[0]); }
    function enqueue(batch, floors) {
      register(floors);
      for (const next of batch) {
        if (next.turn > lastTurn) { frames.push(next); lastTurn = next.turn; }
        else if (!replay && next.turn === lastTurn) {
          if (frames.length > head) frames[frames.length - 1] = next;
          else if (frame?.turn === next.turn) {
            // A completion or token signal can change the current turn without movement.
            if (frame.moment?.text === next.moment?.text) {
              frame = next; focusMeter(next.focus, 100);
            } else advance(next, performance.now());
          }
        }
      }
      wake();
    }
    function reset() {
      frames = []; head = 0; lastTurn = -Infinity; frame = previous = camera = null;
      discovered.clear(); visible.clear(); appeared.clear(); hits = []; log.replaceChildren();
      ended = ''; notice.hidden = true; bannerUntil = 0; replay = timelapse = false; onReplayEnd = null;
    }
    function push(batch, { floors = [], recentMoments = [] } = {}) {
      if (disposed) return;
      if (replay) { reset(); sleeping = true; mode(); }
      for (const moment of recentMoments) record(moment);
      enqueue(batch, floors);
    }
    function playFootprint(batch, { timelapse: fast = true, floors = [], onEnd } = {}) {
      if (disposed) return;
      reset(); replay = true; timelapse = fast; sleeping = false; onReplayEnd = onEnd;
      if (floors.length) { layouts.clear(); layout = land = null; }
      mode(); enqueue(batch, floors);
    }
    function setResting(value) { hostResting = sleeping = !!value; mode(); wake(); }
    function flashing(id, now) {
      return !quiet() && hits.some(hit => hit.id === id && now - hit.at < 110);
    }
    function drawEnemy(enemy, x, y, now) {
      const image = getImage('sprites/dex/' + enemy.speciesId + '.png');
      x = Math.round(x); y = Math.round(y);
      rect(ink, '#192a2b', x - 5, y + 4, 10, 2);
      if (!image) { rect(ink, '#ecae82', x - 2, y - 4, 5, 5); return; }
      const phase = quiet() ? 1 : clamp((now - appeared.get(enemy.id)) / 320, 0, 1);
      if (phase >= 1) { ink.drawImage(image, x - 12, y - 16, 24, 24); return; }
      for (let part = 0; part < 16; part++) {
        const col = part % 4, row = Math.floor(part / 4), scatter = 1 - phase;
        const dx = Math.round((col - 1.5) * scatter * 7), dy = Math.round((row - 2) * scatter * 6);
        ink.drawImage(image, col * image.width / 4, row * image.height / 4, image.width / 4, image.height / 4,
          x - 12 + col * 6 + dx, y - 16 + row * 6 + dy, 6, 6);
      }
    }
    function drawWalker(x, y, walking, now) {
      const p = biomes[layout.mapId];
      const image = Number.isInteger(speciesId) && speciesId > 0 && getImage('pets/' + speciesId + '.codex-pet/spritesheet.webp');
      rect(ink, p.rock, x - 6, y + 4, 12, 2); rect(ink, p.accent, x - 3, y + 6, 6, 1);
      if (image) {
        // 8 x 9 atlas of 192 x 208 cells. Row 7 is the shared vertical walk;
        // its source faces diagonally, so indicate vertical facing on the ground.
        const row = walking ? ({ left: 2, right: 1, up: 7, down: 7 })[frame.facing] : 0;
        const col = quiet() ? 0 : Math.floor(now / (walking ? 120 : 900)) % (row === 1 || row === 2 ? 8 : 6);
        const ratio = Math.min(20 / crop.w, 21 / crop.h);
        const w = Math.max(1, Math.round(crop.w * ratio)), h = Math.max(1, Math.round(crop.h * ratio));
        ink.save(); ink.translate(x, y + 6);
        if (flashing(undefined, now)) ink.filter = 'brightness(2) sepia(.6)';
        if (!walking && frame.facing === 'right') ink.scale(-1, 1);
        ink.drawImage(image, col * 192 + crop.x, row * 208 + crop.y, crop.w, crop.h, -Math.round(w / 2), -h, w, h);
        ink.restore();
      } else {
        rect(ink, p.rock, x - 4, y - 5, 8, 9); rect(ink, p.accent, x - 2, y - 4, 4, 6);
      }
      if (walking && (frame.facing === 'up' || frame.facing === 'down')) {
        const dy = frame.facing === 'up' ? -9 : 9;
        rect(ink, p.accent, x - 1, y + dy, 3, 1); rect(ink, p.accent, x, y + dy + Math.sign(dy), 1, 1);
      }
    }
    function draw(now) {
      const w = scene.width, h = scene.height, p = biomes[layout?.mapId] || biomes.forest;
      rect(ink, p.fog, 0, 0, w, h);
      let moving = false;
      if (frame && layout) {
        const progress = quiet() || !previous ? 1 : clamp((now - startedAt) / Math.max(1, duration * .88), 0, 1);
        const from = previous?.pos || frame.pos, target = frame.pos;
        moving = progress < 1 && (from[0] !== target[0] || from[1] !== target[1]);
        const px = (from[0] + (target[0] - from[0]) * progress + .5) * tile;
        const py = (from[1] + (target[1] - from[1]) * progress + .5) * tile;
        const aim = (point, size, world) => world < size ? (world - size) / 2 : clamp(point - size / 2, 0, world - size);
        const ax = aim(px, w, land.width), ay = aim(py, h, land.height);
        if (!camera || quiet()) camera = [ax, ay];
        const follow = 1 - Math.exp(-Math.max(1, now - lastPaint) / 65);
        camera[0] += (ax - camera[0]) * follow; camera[1] += (ay - camera[1]) * follow;
        moving ||= Math.abs(ax - camera[0]) + Math.abs(ay - camera[1]) > .6;
        const ox = Math.round(camera[0]), oy = Math.round(camera[1]);
        ink.drawImage(land, -ox, -oy);
        for (let y = Math.max(0, Math.floor(oy / tile)); y < Math.min(layout.h, Math.ceil((oy + h) / tile)); y++) {
          for (let x = Math.max(0, Math.floor(ox / tile)); x < Math.min(layout.w, Math.ceil((ox + w) / tile)); x++) {
            const i = y * layout.w + x;
            if (!visible.has(i)) {
              ink.globalAlpha = discovered.has(i) ? .58 : 1;
              rect(ink, p.fog, x * tile - ox, y * tile - oy, tile, tile);
              ink.globalAlpha = 1;
              if (!discovered.has(i) && hash(x, y) % 3 === 0) {
                ink.globalAlpha = .18; rect(ink, p.top, x * tile - ox + 8, y * tile - oy + 8, 1, 1); ink.globalAlpha = 1;
              }
            }
          }
        }
        for (const item of frame.items) if (inSight(item.pos)) {
          const x = item.pos[0] * tile - ox, y = item.pos[1] * tile - oy;
          if (item.kind === 'stairs') portal(ink, p, x, y);
          else crystal(ink, x + 8, y + 12, false);
        }
        const x = Math.round(px - ox), y = Math.round(py - oy);
        const enemies = frame.enemies.filter(e => appeared.has(e.id)).sort((a, b) => a.id.localeCompare(b.id));
        // Fights occupy the same logical tile. Fan sprites around the actual contact
        // point and keep a short tether so both opponents remain identifiable.
        const occupied = [[x, y]], placements = new Map();
        for (const enemy of enemies) {
          const ex = (enemy.pos[0] + .5) * tile - ox, ey = (enemy.pos[1] + .5) * tile - oy;
          const offsets = [[0,0],[26,0],[-26,0],[0,-26],[0,26],[26,-26],[-26,-26],[26,26],[-26,26]];
          const candidates = offsets.map(([dx,dy]) => [clamp(ex+dx,12,w-12),clamp(ey+dy,16,h-8)]);
          const point = candidates.find(([cx,cy]) => occupied.every(([ax,ay]) => Math.abs(cx-ax)>=24 || Math.abs(cy-ay)>=24)) ?? candidates[0];
          placements.set(enemy.id, point); occupied.push(point);
          if (Math.abs(point[0]-ex)+Math.abs(point[1]-ey)>4) {
            ink.strokeStyle=p.grit; ink.beginPath(); ink.moveTo(ex,ey); ink.lineTo(...point); ink.stroke();
          }
        }
        const enemyAt = enemy => {
          ink.save();
          if (flashing(enemy.id, now)) ink.filter = 'brightness(2) sepia(.6)';
          const [cx,cy] = placements.get(enemy.id);
          ink.beginPath(); ink.rect(cx-12,cy-16,24,24); ink.clip();
          drawEnemy(enemy, cx, cy, now);
          ink.restore();
        };
        for (const enemy of enemies) if (enemy.pos[1] <= py / tile - .5) enemyAt(enemy);
        drawWalker(x, y, !!previous && (from[0] !== target[0] || from[1] !== target[1]) && now - startedAt < duration, now);
        for (const enemy of enemies) if (enemy.pos[1] > py / tile - .5) enemyAt(enemy);
        hits = hits.filter(hit => now - hit.at < 560);
        for (const hit of hits) {
          const age = now - hit.at, [hx,hy] = placements.get(hit.id) ??
            (hit.id ? [(hit.pos[0]+.5)*tile-ox,(hit.pos[1]+.5)*tile-oy] : [x,y]);
          if (hit.id && !inSight(hit.pos)) continue;
          const ty = Math.max(9, Math.round(hy - 10 - (quiet() ? 0 : age / 80)));
          ink.textAlign = 'center'; ink.font = 'bold 9px monospace'; ink.lineWidth = 2;
          ink.strokeStyle = '#281c23'; ink.strokeText('−' + hit.damage, hx, ty);
          ink.fillStyle = '#fff0c9'; ink.fillText('−' + hit.damage, hx, ty);
        }
        if (frame.moment?.kind === 'clear') crystal(ink, x + 10, y - 6, true);
      }
      if (!quiet() && now - enteredAt < 170) {
        for (let i = 0; i < 4; i++) {
          const y = hash(i, Math.floor((now - enteredAt) / 40)) % h;
          ink.drawImage(scene, 0, y, w, 2, i % 2 ? 3 : -3, y, w, 2);
        }
      }
      ctx.drawImage(scene, 0, 0, w * scale, h * scale);
      lastPaint = now;
      return moving;
    }
    function tick(now) {
      raf = 0;
      if (disposed) return;
      const next = frames[head];
      if (next && layouts.has(next.floor) && (!frame || now - startedAt >= duration)) {
        head++; advance(next, now);
        if (head === frames.length) { frames = []; head = 0; }
        else if (head >= 128 && head * 2 >= frames.length) { frames = frames.slice(head); head = 0; }
      }
      if (frame && !replay && !ended && !sleeping && !frames.length && now - startedAt >= restAfterMs) { sleeping = true; mode(); }
      if (!notice.hidden && now >= bannerUntil) notice.hidden = true;
      const moving = draw(now);
      if (onReplayEnd && !frames.length && frame && now-startedAt >= duration) {
        const finish=onReplayEnd; onReplayEnd=null; finish();
        if (disposed) return;
      }
      const animating = !quiet() && (moving || now - enteredAt < 170 || hits.length ||
        [...appeared.values()].some(at => now - at < 320));
      if (animating) wake();
      else {
        const pending = frames[head], elapsed = now - startedAt;
        let delay = pending && layouts.has(pending.floor) ? Math.max(0, duration - elapsed) : Infinity;
        if (onReplayEnd && !pending && frame) delay = Math.min(delay, duration-elapsed);
        if (frame && !sleeping && !ended && !replay && !pending) delay = Math.min(delay, restAfterMs - elapsed);
        if (frame && !quiet() && !sleeping && !ended && (!replay || pending)) delay = Math.min(delay, 180);
        if (!notice.hidden) delay = Math.min(delay, bannerUntil - now);
        if (hits.length) delay = Math.min(delay, hits[0].at + 560 - now);
        if (Number.isFinite(delay)) timer = setTimeout(wake, Math.max(0, delay));
      }
    }
    function setSpeed(value) {
      if (!Number.isFinite(value) || value <= 0) return;
      const next = clamp(value, .25, 8);
      duration *= speed / next; speed = next; wake();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(stage); window.addEventListener('resize', resize); motion.addEventListener('change', wake);
    sleeping = true; mode(); resize();
    function destroy() {
      disposed = true; cancelAnimationFrame(raf); clearTimeout(timer); observer.disconnect();
      motion.removeEventListener('change', wake); window.removeEventListener('resize', resize);
      frames = []; layouts.clear(); images.clear(); land = layout = frame = previous = null; root.remove();
    }
    return { setFloor, setPath, push, setSpeed, setResting, playFootprint, destroy };
  }
  window.createIsekaiView = createIsekaiView;
  window.renderIsekaiTerrain = paintFloor;
})();
