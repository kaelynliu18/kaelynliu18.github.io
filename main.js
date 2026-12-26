(() => {
  const root = document.documentElement;
  root.classList.add('js');
  const params = new URLSearchParams(location.search);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || params.has('still');
  const DPR = Math.min(window.devicePixelRatio || 1, 1.5);

  /* ---------------- Brush toolkit ---------------- */
  const imgCache = new Map();
  const loadImage = (src) => {
    if (!imgCache.has(src)) imgCache.set(src, new Promise((res, rej) => { const i = new Image(); i.decoding = 'async'; i.onload = () => res(i); i.onerror = rej; i.src = src; }));
    return imgCache.get(src);
  };
  const samplerCache = new Map();
  function sampler(img, sw = 240) {
    const key = img.src + sw;
    if (samplerCache.has(key)) return samplerCache.get(key);
    const sh = Math.max(2, Math.round(sw * img.naturalHeight / img.naturalWidth));
    const c = document.createElement('canvas'); c.width = sw; c.height = sh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, sw, sh);
    const d = x.getImageData(0, 0, sw, sh).data; // throws on file:// (tainted); callers fall back
    const L = (j) => d[j] * .3 + d[j + 1] * .59 + d[j + 2] * .11;
    const S = {
      sw, sh, small: c,
      at(u, v) {
        const sx = Math.min(sw - 2, Math.max(1, Math.round(u * sw)));
        const sy = Math.min(sh - 2, Math.max(1, Math.round(v * sh)));
        const i = (sy * sw + sx) * 4;
        const gx = L(i + 4) - L(i - 4), gy = L(i + sw * 4) - L(i - sw * 4);
        return { r: d[i], g: d[i + 1], b: d[i + 2], gx, gy, mag: Math.abs(gx) + Math.abs(gy), lum: L(i) };
      },
    };
    samplerCache.set(key, S);
    return S;
  }
  const coverUV = (S, w, h) => {
    const ia = S.sw / S.sh, ba = w / h;
    return (x, y) => {
      let u = x / w, v = y / h;
      if (ia > ba) { const k = ba / ia; u = (1 - k) / 2 + u * k; } else { const k = ia / ba; v = (1 - k) / 2 + v * k; }
      return [u, v];
    };
  };
  // One brush mark: a slightly curved fan of uneven bristles, loaded at the head and dry at the tail.
  function bristles(ctx, x, y, a, len, wid, style, alphaBase) {
    const n = Math.max(5, Math.min(11, Math.round(wid / 1.8)));
    const cos = Math.cos(a), sin = Math.sin(a), px = -sin, py = cos;
    const bend = (Math.random() - .5) * len * .28;
    ctx.lineCap = 'round';
    ctx.strokeStyle = style;
    for (let i = 0; i < n; i++) {
      if (Math.random() < .12) continue;
      const off = ((i + .5) / n - .5) * wid + (Math.random() - .5) * wid / n;
      const l0 = len * (.38 + Math.random() * .16), l1 = len * (.3 + Math.random() * .24);
      const bx = x + px * off, by = y + py * off;
      const sx = bx - cos * l0, sy = by - sin * l0, ex = bx + cos * l1, ey = by + sin * l1;
      const cx = bx + px * bend, cy = by + py * bend;
      const mx = (sx + 2 * cx + ex) / 4, my = (sy + 2 * cy + ey) / 4;
      const w = wid / n * (.9 + Math.random() * 1.1);
      const load = alphaBase * (.55 + Math.random() * .45);
      ctx.lineWidth = w * 1.15; ctx.globalAlpha = load;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo((sx + cx) / 2, (sy + cy) / 2, mx, my); ctx.stroke();
      ctx.lineWidth = w * .7; ctx.globalAlpha = load * (.35 + Math.random() * .3);
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.quadraticCurveTo((ex + cx) / 2, (ey + cy) / 2, ex, ey); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function stroke(ctx, x, y, len, wid, s, o) {
    let { r, g, b } = s;
    const j = o.jitter ?? 26;
    r += (Math.random() - .5) * j; g += (Math.random() - .5) * j; b += (Math.random() - .5) * j;
    if (s.lum < 95) { b += 18; r -= 5; }          // shadows lean blue-violet, never black
    if (o.lighten) { const k = o.lighten; r += (250 - r) * k; g += (251 - g) * k; b += (252 - b) * k; }
    const a = o.horizontal
      ? (Math.random() - .5) * .35 + (s.mag > 14 ? (Math.atan2(s.gy, s.gx) + Math.PI / 2) * .25 : 0)
      : (s.mag < 7 ? Math.sin(x * .004 + y * .002) * 1.2 + Math.cos(y * .003) * .8 : Math.atan2(s.gy, s.gx) + Math.PI / 2 + (Math.random() - .5) * .45);
    bristles(ctx, x, y, a, len, wid, `rgb(${r | 0},${g | 0},${b | 0})`, o.alpha ?? .88);
  }
  function paintAll(ctx, w, h, S, o = {}) {
    const uv = coverUV(S, w, h);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    const t = document.createElement('canvas'); t.width = 16; t.height = Math.max(2, Math.round(16 * S.sh / S.sw));
    t.getContext('2d').drawImage(S.small, 0, 0, t.width, t.height);
    ctx.drawImage(t, 0, 0, w, h);
    if (o.lighten) { ctx.fillStyle = `rgba(250,251,252,${o.lighten})`; ctx.fillRect(0, 0, w, h); }
    const base = Math.max(w, h), area = w * h, k = o.density ?? .8;
    [[.07, .03], [.04, .016], [.022, .008], [.012, .0045]].forEach(([l, wd], p) => {
      const L = base * l, W = base * wd, n = Math.round(area / (L * W) * k);
      for (let i = 0; i < n; i++) {
        let x, y, s, tries = 0;
        do { x = Math.random() * w; y = Math.random() * h; s = S.at(...uv(x, y)); tries++; }
        while (p > 1 && s.mag < 10 && Math.random() < .5 && tries < 4);
        stroke(ctx, x, y, L * (.7 + Math.random() * .6), W, s, { lighten: o.lighten, alpha: .9, horizontal: o.horizontal, jitter: o.jitter });
      }
    });
    ctx.restore();
  }
  // The painting washes away in brush-shaped strokes, sweeping left to right.
  function wash(canvas, ms, done) {
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height, base = Math.max(w, h);
    const total = Math.round((w * h) / (base * base * .045 * .012) * 3.2);
    let n = 0, t0 = null;
    const tick = (t) => {
      if (!canvas.isConnected) return;
      if (t0 === null) t0 = t;
      const p = Math.min(1, (t - t0) / ms);
      const target = Math.round(total * (1 - Math.pow(1 - p, 2)));
      ctx.globalCompositeOperation = 'destination-out';
      while (n < target) {
        const reach = Math.min(1, (n / total) * 1.35 + .12);
        const x = Math.random() * w * reach, y = Math.random() * h;
        const a = (Math.random() - .5) * .9;
        bristles(ctx, x, y, a, base * (.03 + Math.random() * .03), base * (.008 + Math.random() * .008), '#000', .7 + Math.random() * .3);
        n++;
      }
      ctx.globalCompositeOperation = 'source-over';
      if (p < 1) requestAnimationFrame(tick); else { ctx.clearRect(0, 0, w, h); done && done(); }
    };
    requestAnimationFrame(tick);
  }
  // Fades a canvas back to clear a little each frame, then stops once nothing has been drawn for a while.
  function fader(canvas, rate = .045) {
    const ctx = canvas.getContext('2d'); let running = false, last = 0;
    const frame = (t) => {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0,0,0,${rate})`; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      if (t - last < 2600) requestAnimationFrame(frame); else { ctx.clearRect(0, 0, canvas.width, canvas.height); running = false; }
    };
    return () => { last = performance.now(); if (!running) { running = true; requestAnimationFrame(frame); } };
  }
  const sizeCanvas = (c, w, h) => { c.width = Math.max(1, Math.round(w * DPR)); c.height = Math.max(1, Math.round(h * DPR)); };

  /* ---------------- Painted page: Water Lilies, washed light (static) ---------------- */
  loadImage('assets/lilies-bg.webp').then((img) => {
    let S; try { S = sampler(img); } catch { return; }
    const bg = document.createElement('canvas'); bg.id = 'bg'; bg.setAttribute('aria-hidden', 'true');
    document.body.prepend(bg);
    const paintBg = () => { sizeCanvas(bg, innerWidth, innerHeight); paintAll(bg.getContext('2d'), bg.width, bg.height, S, { lighten: .66, density: .7, horizontal: true }); };
    paintBg();
    let rt, lastW = innerWidth;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 40) { lastW = innerWidth; paintBg(); } }, 200); });

    // Press and drag on the background to paint strokes that stay.
    const ink = document.createElement('canvas'); ink.id = 'ink'; ink.setAttribute('aria-hidden', 'true');
    bg.after(ink); sizeCanvas(ink, innerWidth, innerHeight);
    // An open project gets its own sheet over the panel: paint there never reaches the background, and the
    // background drawing never covers a panel. The sheet is wiped when the project closes.
    const pink = document.createElement('canvas'); pink.id = 'pink'; pink.setAttribute('aria-hidden', 'true');
    ink.after(pink); sizeCanvas(pink, innerWidth, innerHeight);
    const sheets = [ink, pink];
    const onPanel = () => root.classList.contains('project-open');
    let ictx = ink.getContext('2d');
    const sheet = () => { const c = onPanel() ? pink : ink; ictx = c.getContext('2d'); return c; };
    addEventListener('resize', () => sheets.forEach((c) => {
      const keep = document.createElement('canvas'); keep.width = c.width; keep.height = c.height;
      keep.getContext('2d').drawImage(c, 0, 0);
      sizeCanvas(c, innerWidth, innerHeight); c.getContext('2d').drawImage(keep, 0, 0);
    }));
    let wasOpen = onPanel();
    new MutationObserver(() => {
      const open = onPanel();
      if (wasOpen && !open) pink.getContext('2d').clearRect(0, 0, pink.width, pink.height);
      wasOpen = open;
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
    const NO_DRAW = 'a, button, input, textarea, select, label, video, .tile, .stage-bar, .views, .nav';
    let drawing = false, dx = 0, dy = 0;
    let dir = 0, erasing = false;
    const rub = (x, y) => {
      ictx.globalCompositeOperation = 'destination-out';
      ictx.beginPath(); ictx.arc(x, y, 16 * DPR, 0, Math.PI * 2); ictx.fill();
      ictx.globalCompositeOperation = 'source-over';
    };
    const dab = (x, y) => {
      if (erasing) return rub(x, y);
      const uv = coverUV(S, ink.width, ink.height), base = Math.max(ink.width, ink.height);
      const s = S.at(...uv(x, y)), j = 30;
      let r = s.r + (Math.random() - .5) * j, g = s.g + (Math.random() - .5) * j, b = s.b + (Math.random() - .5) * j;
      if (s.lum < 95) { b += 18; r -= 5; }
      bristles(ictx, x + (Math.random() - .5) * 3 * DPR, y + (Math.random() - .5) * 3 * DPR, dir + (Math.random() - .5) * .25,
        base * (.012 + Math.random() * .006), base * (.005 + Math.random() * .0015), `rgb(${r | 0},${g | 0},${b | 0})`, .8);
    };
    addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0 || e.target.closest(NO_DRAW)) return;
      e.preventDefault();                       // no text selection while painting
      sheet();
      drawing = true; dx = e.clientX * DPR; dy = e.clientY * DPR;
      dab(dx, dy);
      root.classList.add('painting');
    });
    addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const x = e.clientX * DPR, y = e.clientY * DPR, d = Math.hypot(x - dx, y - dy), step = 5 * DPR;
      if (d < step) return;
      dir = Math.atan2(y - dy, x - dx);
      for (let t = step; t <= d; t += step) dab(dx + (x - dx) * t / d, dy + (y - dy) * t / d);
      dx = x; dy = y;
    }, { passive: true });
    // Toolbar (appears once something is drawn): eraser toggle + clear.
    // Toolbar: Eraser + Clear, with a small hint underneath.
    const tools = document.createElement('div'); tools.className = 'ink-tools';
    tools.innerHTML = '<div class="ink-btns"><button type="button" class="erase" aria-pressed="false">Eraser</button><button type="button" class="clear">Clear drawing</button></div>';
    document.body.append(tools);
    const eraseBtn = tools.querySelector('.erase');
    const setErase = (on) => { erasing = on; eraseBtn.setAttribute('aria-pressed', String(on)); root.classList.toggle('erasing', on); };
    eraseBtn.addEventListener('click', () => setErase(!erasing));
    tools.querySelector('.clear').addEventListener('click', () => { const c = sheet(); ictx.clearRect(0, 0, c.width, c.height); setErase(false); });
    const stop = () => { drawing = false; root.classList.remove('painting'); };
    addEventListener('pointerup', stop); addEventListener('pointercancel', stop); addEventListener('blur', stop);

    if (reduce) return;
    // Cursor trail: Monet strokes that fade, anywhere on the page.
    const trail = document.createElement('canvas'); trail.id = 'trail'; trail.setAttribute('aria-hidden', 'true');
    bg.after(trail); sizeCanvas(trail, innerWidth, innerHeight);
    addEventListener('resize', () => sizeCanvas(trail, innerWidth, innerHeight));
    const tctx = trail.getContext('2d');
    const wake = fader(trail, .05);
    let px = -1, py = -1;
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const x = e.clientX * DPR, y = e.clientY * DPR;
      if (px >= 0 && Math.hypot(x - px, y - py) < 6) return;
      px = x; py = y;
      const uv = coverUV(S, trail.width, trail.height), base = Math.max(trail.width, trail.height);
      for (let i = 0; i < 3; i++) {
        const ox = x + (Math.random() - .5) * base * .021, oy = y + (Math.random() - .5) * base * .021;
        stroke(tctx, ox, oy, base * (.0112 + Math.random() * .0098), base * (.0035 + Math.random() * .0028), S.at(...uv(ox, oy)), { alpha: .55, lighten: .15 });
      }
      wake();
    }, { passive: true });
  }).catch(() => {});

  /* ---------------- The hang: click a cover and its project opens in place ---------------- */
  const top = document.querySelector('.top');
  if (!top) return;
  const tiles = [...top.querySelectorAll('.tile')];
  const details = [...top.querySelectorAll('.detail')];
  const stage = top.querySelector('.stage');
  let cur = -1;

  function show(i, fromTile) {
    cur = i;
    details.forEach((d, k) => d.classList.toggle('active', k === cur));
    tiles.forEach((t, k) => t.setAttribute('aria-expanded', String(k === cur)));
    const wasOpen = top.classList.contains('open');
    top.classList.add('open'); root.classList.add('project-open');
    details[cur].querySelector('h3').focus({ preventScroll: true });
    // bring the opened project up to fill the screen, wherever the visitor had scrolled to
    if (!wasOpen) {
      const navH = parseFloat(getComputedStyle(root).getPropertyValue('--nav-h')) || 0;
      const el = innerWidth <= 760 ? stage : top;
      scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + scrollY - navH), behavior: 'instant' });
    }
    history.replaceState(null, '', '#' + details[cur].id.slice(2));
  }
  function close() {
    if (cur < 0) return;
    const k = cur; cur = -1;
    top.classList.remove('open'); root.classList.remove('project-open');
    tiles.forEach((t) => t.setAttribute('aria-expanded', 'false'));
    tiles[k].focus({ preventScroll: true });
    if (innerWidth <= 760) tiles[k].scrollIntoView({ block: 'center' });
    history.replaceState(null, '', location.pathname + location.search);
  }

  tiles.forEach((t, k) => { t.setAttribute('aria-expanded', 'false'); t.addEventListener('click', () => show(k, t)); });
  stage.querySelector('.back').addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (cur < 0) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });

  // Keep the gap under the contact line equal to the gap above it (the gap above grows with screen height)
  const contactLine = document.querySelector('.contact .reach'), foot = document.querySelector('.foot'), wall = document.querySelector('.tiles');
  if (contactLine && foot && wall) {
    const balance = () => {
      if (top.classList.contains('open')) return;
      foot.style.marginTop = '0px';
      const above = contactLine.getBoundingClientRect().top - wall.getBoundingClientRect().bottom;
      const below = foot.getBoundingClientRect().top - contactLine.getBoundingClientRect().bottom;
      foot.style.marginTop = Math.max(0, Math.round(above - below)) + 'px';
    };
    balance(); addEventListener('resize', balance); addEventListener('load', balance);
    if (document.fonts) document.fonts.ready.then(balance);
  }

  // Figure videos: honour reduced motion (show the poster with controls instead of autoplaying)
  if (reduce) document.querySelectorAll('.fig-video').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); v.controls = true; });

  // Figure view tabs (e.g. ThinkClear: Glasses / System flow)
  document.querySelectorAll('.views').forEach((bar) => {
    const tabs = [...bar.querySelectorAll('[role="tab"]')];
    const pick = (t) => tabs.forEach((x) => {
      const on = x === t;
      x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
    });
    tabs.forEach((t, k) => {
      t.addEventListener('click', () => pick(t));
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault(); e.stopPropagation();
        const n = tabs[(k + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]; pick(n); n.focus();
      });
    });
  });


  // Rings: items stand on a ring that turns (the ePill app screens, and the project covers on the wall). Drag, swipe,
  // scroll sideways, tap a side item or use the arrow keys; it always settles with one item facing you, and going past
  // the last brings the first back around.
  function makeRing(spin, o = {}) {
    const { rx: RX = 1.25, rz: RZ = 1.5, lift = 0.06, turn = 0.45, back = 0.18, side = 0.4, grey = true, onTurn } = o;
    const stage = spin.querySelector('.spin-stage');
    const ring = spin.querySelector('.spin-track');
    const items = [...ring.children];
    const n = items.length, STEP = 360 / n;
    const dots = [...spin.querySelectorAll('.spin-dots i')];
    const cap = spin.querySelector('.spin-cap');
    let angle = 0, target = 0, pw = 200, cur = -1, anim = 0;
    const idx = (a) => ((Math.round(a / STEP) % n) + n) % n;
    const setCap = (k) => {
      if (k === cur) return;
      const first = cur < 0; cur = k;
      dots.forEach((d, j) => d.classList.toggle('on', j === k));
      if (onTurn) onTurn(k);
      if (!cap) return;
      const fill = () => { cap.innerHTML = `<b>${k + 1}. ${items[k].dataset.title}</b>${items[k].dataset.note}`; cap.classList.remove('fade'); };
      if (first || reduce) return fill();
      cap.classList.add('fade'); setTimeout(fill, 180);
    };
    // each item sits on an oval seen from slightly above: x from sin, depth from cos; it turns only partway so its face stays readable
    const render = () => {
      const rx = pw * RX, rz = pw * RZ;
      items.forEach((ph, i) => {
        const rel = ((i * STEP - angle) % 360 + 540) % 360 - 180;
        const t = rel * Math.PI / 180, c = Math.cos(t);
        const x = Math.sin(t) * rx, z = (c - 1) * rz, y = (1 - c) * -pw * lift;
        ph.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateY(${(rel * turn).toFixed(1)}deg)`;
        ph.style.zIndex = String(Math.round(100 + c * 100));
        // only the item facing you is in full colour; the rest go grey and see-through, blending back in as they turn to the front
        const w = Math.max(0, Math.min(1, (c - 0.6) / 0.4)), base = back + side * (c + 1) / 2;
        ph.style.opacity = String(Math.min(1, base + (1 - base) * w).toFixed(3));
        ph.style.filter = w > 0.99 ? '' : grey ? `grayscale(${(1 - w).toFixed(3)}) brightness(${(0.92 + 0.08 * w).toFixed(3)})` : `brightness(${(0.8 + 0.2 * w).toFixed(3)}) saturate(${(0.7 + 0.3 * w).toFixed(3)})`;
        ph.style.pointerEvents = c > -0.2 ? '' : 'none';
      });
      setCap(idx(angle));
    };
    const go = (to) => {
      target = to; cancelAnimationFrame(anim);
      if (reduce) { angle = to; return render(); }
      const from = angle, t0 = performance.now(), dur = 650;
      const tick = (now) => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3); angle = from + (to - from) * e; render(); if (k < 1) anim = requestAnimationFrame(tick); };
      anim = requestAnimationFrame(tick);
    };
    // turn the shortest way round to item i
    const goTo = (i) => { const rel = ((i * STEP - target) % 360 + 540) % 360 - 180; go(Math.round((target + rel) / STEP) * STEP); };
    const snap = () => go(Math.round(angle / STEP) * STEP);
    const measure = () => { if (!items[0].offsetWidth) return; pw = items[0].offsetWidth; render(); };
    // drag with mouse, pen or finger; a short tap on a side item turns it to the front
    let drag = null, frontAtDown = 0, dragged = false;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      frontAtDown = idx(angle); dragged = false;
      cancelAnimationFrame(anim); drag = { x: e.clientX, a: angle, moved: false, id: e.pointerId };
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) > 4) { drag.moved = dragged = true; stage.classList.add('dragging'); stage.setPointerCapture(drag.id); }
      if (drag.moved) { angle = drag.a - dx * (STEP / (pw * 1.1)); render(); }
    });
    const end = (e) => {
      if (!drag) return;
      const was = drag; drag = null; stage.classList.remove('dragging');
      if (!was.moved && e.type === 'pointerup') {
        const ph = items.find((it) => it.contains(e.target));
        if (ph) { goTo(items.indexOf(ph)); return; }
      }
      snap();
    };
    stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
    // a drag never counts as a click on whatever was under it
    stage.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);
    // trackpads: a sideways scroll turns the ring; vertical scrolling still scrolls the page
    let wheelT = 0;
    stage.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      cancelAnimationFrame(anim); stage.classList.add('dragging'); angle += e.deltaX * 0.25; render();
      clearTimeout(wheelT); wheelT = setTimeout(() => { stage.classList.remove('dragging'); snap(); }, 140);
    }, { passive: false });
    stage.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault(); e.stopPropagation();
      go(target + (e.key === 'ArrowRight' ? STEP : -STEP));
      if (o.focusFront) items[idx(target)].querySelector(o.focusFront).focus({ preventScroll: true });
    });
    // the panel may start hidden, so measure once it has a size
    new ResizeObserver(measure).observe(stage);
    render();
    return { goTo, step: (d) => goTo(idx(target) + d), front: () => idx(angle), frontAtDown: () => frontAtDown };
  }

  // web screens are wide, so they sit on a flatter ring than the phones do
  document.querySelectorAll('.spin').forEach((spin) => makeRing(spin, spin.classList.contains('spin-web') ? { rx: 0.98, rz: 1.1, lift: 0.03 } : {}));

  // the wall: covers in rows of uneven widths and heights (the wide one alternates sides row to row). Hovering one
  // (or tabbing to it) widens it and deepens its row while the others give way and fade; its role and one-liner slide
  // in. Two per row, as many rows as it takes; a lone last card just stretches to fill.
  const grid = top.querySelector('.tiles');
  if (grid) {
    const items = [...grid.children];
    const n = items.length, cols = 2, rows = Math.ceil(n / cols);
    const PATTERNS = cols === 2 ? [[1.5, 1], [1, 1.5]] : [[1.6, 1, 1.25], [1, 1.45, 1], [1.25, 1, 1.6]];
    const ROW_W = [1.12, 0.88, 1, 1.06, 0.94];
    const rowOf = (k) => Math.floor(k / cols), colOf = (k) => k % cols;
    // a line break after each full row keeps the rows separate
    items.forEach((li, k) => {
      if (colOf(k) === cols - 1 && k < n - 1) {
        const br = document.createElement('li'); br.className = 'row-break'; br.setAttribute('aria-hidden', 'true');
        li.after(br);
      }
    });
    grid.style.setProperty('--rows', rows);
    grid.style.setProperty('--rows-fit', Math.min(rows, 2)); // size rows as if two fit a screen; more rows just scroll
    let active = -2; // so the first setActive(-1) lays out the resting sizes
    const setActive = (k) => {
      if (k === active) return;
      active = k;
      grid.classList.toggle('has-active', k >= 0);
      tiles.forEach((t, j) => t.classList.toggle('on', j === k));
      const rw = Array.from({ length: rows }, (_, r) => (k >= 0 && r === rowOf(k) ? 1.55 : ROW_W[r % ROW_W.length]));
      const sum = rw.reduce((x, y) => x + y, 0);
      items.forEach((li, j) => {
        const base = PATTERNS[rowOf(j) % PATTERNS.length][colOf(j)];
        li.style.setProperty('--grow', j === k ? Math.max(...PATTERNS[rowOf(j) % PATTERNS.length]) * 1.55 : base);
        li.style.setProperty('--rh', (rw[rowOf(j)] / sum).toFixed(4));
      });
    };
    setActive(-1);
    const hoverable = matchMedia('(hover: hover) and (pointer: fine)');
    tiles.forEach((t, k) => {
      t.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' || hoverable.matches) setActive(k); });
      t.addEventListener('focus', () => { if (t.matches(':focus-visible')) setActive(k); });
      t.addEventListener('blur', () => { if (!grid.matches(':hover')) setActive(-1); });
    });
    grid.addEventListener('pointerleave', () => setActive(-1));

    // the cursor becomes a "View" bubble over the covers (mouse only)
    if (hoverable.matches) {
      const dot = document.createElement('div');
      dot.className = 'view-cursor'; dot.setAttribute('aria-hidden', 'true'); dot.textContent = 'Click to view';
      document.body.append(dot);
      let x = innerWidth / 2, y = innerHeight / 2, cx = x, cy = y, raf = 0;
      const follow = () => {
        cx += (x - cx) * (reduce ? 1 : 0.28); cy += (y - cy) * (reduce ? 1 : 0.28);
        dot.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)`;
        raf = Math.abs(x - cx) + Math.abs(y - cy) > 0.3 ? requestAnimationFrame(follow) : 0;
      };
      addEventListener('pointermove', (e) => {
        x = e.clientX; y = e.clientY;
        const over = !!(e.target.closest && e.target.closest('.tiles .tile')) && !top.classList.contains('open');
        if (over && !dot.classList.contains('show')) { cx = x; cy = y; }
        dot.classList.toggle('show', over);
        if (!raf) raf = requestAnimationFrame(follow);
      }, { passive: true });
      document.addEventListener('pointerleave', () => dot.classList.remove('show'));
      tiles.forEach((t) => t.addEventListener('click', () => dot.classList.remove('show')));
    }
  }

  const start = details.findIndex((d) => '#' + d.id.slice(2) === location.hash);
  if (start >= 0) show(start);
})();

// Email links: copy the address on click (mailto still fires for people with a mail app set up)
document.querySelectorAll('.reach a[href^="mailto:"], .foot-mail').forEach((a) => {
  const note = document.createElement('span');
  note.className = 'copied';
  note.setAttribute('role', 'status');
  a.after(note);
  let t;
  a.addEventListener('click', () => {
    const addr = a.href.replace('mailto:', '');
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(addr).then(() => {
      note.textContent = 'Copied to clipboard';
      note.classList.add('on');
      clearTimeout(t);
      t = setTimeout(() => note.classList.remove('on'), 1800);
    }).catch(() => {});
  });
});

/* ---------- Scroll scene: the name lands in the header, the painting zooms, the cards paint in ---------- */
(() => {
  const $ = (s) => document.querySelector(s);
  const nm = $('.nm'), h1 = $('#name'), brand = $('.brand'), hero = $('.hero');
  if (!nm || !hero) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const cue = document.createElement('a');
  cue.className = 'scroll-cue'; cue.href = '#projects';
  cue.innerHTML = 'Projects<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M4 9l4 4 4-4"/></svg>';
  hero.appendChild(cue);
  // the intro plays once; hiding the hero for a project and showing it again must not replay it
  setTimeout(() => document.documentElement.classList.add('intro-done'), 2600);
  if (reduce) return;

  document.documentElement.classList.add('scene');
  const fades = [...document.querySelectorAll('.hero .hi, .name-row .year, .hero-id > .edu, .hero-pitch'), cue];
  const getFades = () => { const m = document.querySelector('.tw-machine'); return m ? [...fades.filter((n) => !m.contains(n)), m] : fades; };
  const frames = [...document.querySelectorAll('.tiles .frame')];
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);

  // brushstroke wipe mask: solid on the left, ragged bristle edge, clear on the right
  let streaks = '';
  for (let k = 0; k < 30; k++) {
    const y = k * 3.35, len = 4 + ((k * 53) % 31) + (k % 4) * 3;
    streaks += `<rect x="140" y="${y}" width="${len + 6}" height="${2.6 + (k % 3) * 0.5}" rx="1.4" opacity="${0.55 + (k % 3) * 0.2}"/>`;
  }
  const mask = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 100" preserveAspectRatio="none"><g fill="#000"><rect width="145" height="100"/>${streaks}</g></svg>`)}")`;
  frames.forEach((f) => { f.style.webkitMaskImage = mask; f.style.maskImage = mask; });

  let base = null;
  function measure() {
    if ($('.top.open')) return;
    nm.style.transform = '';
    const s = scrollY, r = nm.getBoundingClientRect(), b = brand.getBoundingClientRect();
    const k = parseFloat(getComputedStyle(brand).fontSize) / parseFloat(getComputedStyle(h1).fontSize);
    base = { x: r.left, y: r.top + s, h: r.height, bx: b.left, by: b.top + b.height / 2, k, heroH: hero.offsetHeight };
  }

  function frame() {
    const s = scrollY, vh = innerHeight;
    const max = Math.max(1, document.documentElement.scrollHeight - vh);

    // the name pins, shrinks and lands in the header; the other hero lines drift up and fade
    if ($('.top.open')) brand.style.opacity = 1;
    else if (base) {
      const e = smooth(clamp(s / (base.heroH * 0.7)));
      const X = lerp(base.x, base.bx, e), Y = lerp(base.y, base.by - (base.h * base.k) / 2, e);
      nm.style.transform = `translate(${X - base.x}px, ${Y - (base.y - s)}px) scale(${lerp(1, base.k, e)})`;
      const swap = clamp((e - 0.92) / 0.08);
      nm.style.opacity = 1 - swap;
      brand.style.opacity = swap;
      const f = clamp(s / (base.heroH * 0.35));
      getFades().forEach((el, i) => { el.style.filter = `opacity(${1 - f})`; el.style.translate = `0 ${-f * (24 + i * 10)}px`; });
    }

    // the painting slowly zooms and drifts as you go down
    const bg = document.getElementById('bg');
    if (bg) bg.style.transform = `scale(${1 + 0.28 * (s / max)}) translateY(${-3 * (s / max)}%)`;

    // each card is painted in by a brushstroke as it rises into view
    frames.forEach((f, i) => {
      const top = f.getBoundingClientRect().top + (parseFloat(f.style.translate.split(' ')[1]) || 0);
      const r = smooth(clamp((vh - top - 30) / (vh * 0.35) - (i % 2) * 0.12)); // fully in by the time it's well on screen
      const pos = `${(1 - r) * 100}% 0`;
      f.style.webkitMaskPosition = pos; f.style.maskPosition = pos;
      f.style.translate = `0 ${(1 - r) * 40}px`;
    });
  }

  let ticking = false;
  const tick = () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; frame(); }); } };
  addEventListener('scroll', tick, { passive: true });
  addEventListener('resize', () => { measure(); frame(); });
  // re-measure once a project closes, since the hero was hidden while it was open
  let wasOpen = false;
  new MutationObserver(() => {
    const open = !!$('.top.open');
    if (wasOpen && !open) {
      // back from a project: land on the gallery, where the visitor came from
      const wall = document.getElementById('projects');
      measure();
      scrollTo(0, wall.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h')));
    }
    wasOpen = open; measure(); frame();
  }).observe($('.top'), { attributes: true, attributeFilter: ['class'] });
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => setTimeout(() => { measure(); frame(); }, 50));
  measure(); frame();
})();

/* a hand-painted wobble for outlines (the bucket and typewriter), so they don't read as clean vector cartoon */
(() => {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg');
  s.setAttribute('aria-hidden', 'true'); s.style.cssText = 'position:absolute;width:0;height:0';
  s.innerHTML = '<filter id="brushy" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="5"/><feDisplacementMap in="SourceGraphic" scale="4" xChannelSelector="R" yChannelSelector="G"/></filter>';
  document.body.appendChild(s);
})();

/* ---------- Intro: a cartoon paint bucket swings in from the left and pours; the paint bursts into a glossy splat
   (uneven arms, drips, a spray of droplets) centred behind "Hi, I'm Kaelyn!" that stays and wobbles like jelly
   under the cursor. The letters pop up as the splat reaches them, then the major and current role type out ---------- */
(() => {
  const nm = document.querySelector('.nm'), h1 = document.getElementById('name');
  if (!nm || !h1) return;
  const q = new URLSearchParams(location.search);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || q.has('still') || innerWidth <= 760) return;
  const root = document.documentElement;
  root.classList.add('spill');                      // letters wait hidden for the paint; the old ball bounce is off
  const failsafe = setTimeout(() => root.classList.add('spill-done'), 4000);
  // "Hi, I'm" comes out of the bucket word by word
  const hiWords = [];
  const split = (box, into) => {
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), texts = [];
    while (w.nextNode()) if (w.currentNode.nodeValue.trim()) texts.push(w.currentNode);
    texts.forEach((tn) => {
      const frag = document.createDocumentFragment();
      tn.nodeValue.split(/(\s+)/).forEach((bit) => {
        if (!bit) return;
        if (/^\s+$/.test(bit)) frag.appendChild(document.createTextNode(bit));
        else { const sp = document.createElement('span'); sp.className = 'fly'; sp.textContent = bit; frag.appendChild(sp); into.push(sp); }
      });
      tn.replaceWith(frag);
    });
    box.querySelectorAll('.dot, svg.i').forEach((n) => { n.classList.add('fly'); into.push(n); });
  };
  document.querySelectorAll('.hero .hi').forEach((box) => split(box, hiWords));
  // the major and current role are typed out letter by letter, with a caret
  root.classList.add('typing');
  setTimeout(() => root.classList.remove('typing'), 9000);   // failsafe
  // a cartoon typewriter sits at the bottom right of the hero; the major and current role are typed onto a sheet
  // of paper that feeds up out of it, line by line
  const hero = document.querySelector('.hero'), eduP = document.querySelector('.hero .edu');
  const machine = document.createElement('div'); machine.className = 'tw-machine';
  machine.innerHTML = `<div class="tw-carriage"><div class="tw-slot"><div class="tw-paper"></div></div>
    <svg class="tw-roller" viewBox="0 0 380 40" aria-hidden="true"><path d="M30 20 L4 2" fill="none" stroke="#34416d" stroke-width="5" stroke-linecap="round"/><circle cx="4" cy="2" r="5" fill="#b3c6ae" stroke="#34416d" stroke-width="3"/>
      <rect x="26" y="8" width="328" height="24" rx="12" fill="#6c8566" stroke="#34416d" stroke-width="3"/><path d="M40 14 H340" stroke="#8aa284" stroke-width="3" stroke-linecap="round"/>
      <circle cx="26" cy="20" r="14" fill="#b3c6ae" stroke="#34416d" stroke-width="3"/><circle cx="354" cy="20" r="14" fill="#b3c6ae" stroke="#34416d" stroke-width="3"/>
      <circle cx="22" cy="16" r="4" fill="#fff" opacity=".7"/><circle cx="350" cy="16" r="4" fill="#fff" opacity=".7"/></svg></div>
    <svg class="tw-body" viewBox="0 0 360 150" aria-hidden="true"></svg>`;
  hero.appendChild(machine);
  const paper = machine.querySelector('.tw-paper');
  paper.append(eduP);
  { // the body: a blue deck, a cream case, three rows of round keys and a space bar
    const B = machine.querySelector('.tw-body'), L = 'stroke="#34416d" stroke-width="3" stroke-linejoin="round"';
    let keys = '';
    [[10, 74], [9, 96], [8, 117]].forEach(([n, y], r) => { for (let i = 0; i < n; i++) { const x = 180 + (i - (n - 1) / 2) * 27; keys += `<g class="tw-key"><circle cx="${x}" cy="${y + 2.5}" r="9" fill="#34416d"/><circle cx="${x}" cy="${y}" r="9" fill="#fff" ${L.replace('3', '2.2')}/><circle cx="${x - 2.5}" cy="${y - 2.5}" r="2.4" fill="#dfe6f0"/></g>`; } });
    B.innerHTML = `<ellipse cx="180" cy="145" rx="170" ry="6" fill="#34416d" opacity=".12"/>
      <rect x="44" y="14" width="272" height="40" rx="16" fill="#b3c6ae" ${L}/><path d="M60 24 H150" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".55"/>
      <path d="M150 54 A30 26 0 0 1 210 54 Z" fill="#24402c"/>
      <path d="M28 46 H332 Q342 46 343 56 L352 132 Q353 142 343 142 H17 Q7 142 8 132 L17 56 Q18 46 28 46 Z" fill="#eef2f7" ${L}/>
      <path d="M20 62 H340" stroke="#d3dbe7" stroke-width="3"/>${keys}
      <g class="tw-key"><rect x="112" y="130" width="136" height="9" rx="4.5" fill="#fff" ${L.replace('3', '2.2')}/></g>
      <rect x="30" y="140" width="22" height="8" rx="3" fill="#34416d"/><rect x="308" y="140" width="22" height="8" rx="3" fill="#34416d"/>`;
  }
  const keys = [...machine.querySelectorAll('.tw-key')];
  root.classList.add('typing');
  setTimeout(() => { root.classList.remove('typing'); machine.classList.add('in'); }, 9000);   // failsafe
  const typed = [];
  [eduP].forEach((box) => {
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), texts = [];
    while (w.nextNode()) if (w.currentNode.nodeValue.length) texts.push(w.currentNode);
    texts.forEach((tn) => {
      const frag = document.createDocumentFragment();
      [...tn.nodeValue].forEach((ch) => { const sp = document.createElement('span'); sp.className = 'tw'; sp.textContent = ch; frag.appendChild(sp); typed.push(sp); });
      tn.replaceWith(frag);
    });
  });
  const fit = () => machine.style.setProperty('--k', Math.min(1.4, Math.max(.75, Math.min(innerWidth / 1050, innerHeight / 880))).toFixed(3));
  fit(); addEventListener('resize', fit);
  const feed = (lineBottom) => { paper.style.transform = `translateY(${(paper.offsetHeight - lineBottom - 57).toFixed(1)}px)`; };
  const strike = () => {
    const k = keys[(Math.random() * (keys.length - 1)) | 0];
    k.classList.add('down'); setTimeout(() => k.classList.remove('down'), 70);
    machine.classList.remove('clack'); void machine.offsetWidth; machine.classList.add('clack');
  };
  const typeOut = (delay) => {
    setTimeout(() => machine.classList.add('in'), Math.max(0, delay * 1000 - 350));   // the machine hops in first
    feed(0);
    let t = delay * 1000 + 250, prevBox = null;
    const steps = typed.map((sp) => {
      const box = sp.closest('p');
      if (prevBox && box !== prevBox) t += 180;          // a beat before the next line
      prevBox = box;
      t += 9 + Math.random() * 12 + (/[+@(]/.test(sp.textContent) ? 45 : 0);
      return { sp, t, box, bottom: sp.offsetTop + sp.offsetHeight, cx: sp.offsetLeft + sp.offsetWidth / 2 };
    });
    const t0 = performance.now();
    let i = 0, line = -1;
    const tick = (now) => {
      const el = now - t0;
      let struck = false;
      while (i < steps.length && steps[i].t <= el) {
        const st = steps[i++];
        st.sp.classList.add('on');
        if (st.bottom !== line) { line = st.bottom; feed(line); }     // new line: the paper feeds up
        struck = struck || st.sp.textContent.trim() !== '';
      }
      if (struck) strike();
      if (i < steps.length) return requestAnimationFrame(tick);
      setTimeout(() => root.classList.remove('typing'), 260);
    };
    if (typed.length) requestAnimationFrame(tick); else root.classList.remove('typing');
  };
  let T0 = performance.now();
  const NS = 'http://www.w3.org/2000/svg';
  const PAINT = '#b3c6ae', LINE = '#34416d';   // a softer Monet blue, and a painted rather than inked outline
  const el = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent && parent.appendChild(n); return n; };
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const easeOut = (u) => 1 - Math.pow(1 - u, 3), easeIn = (u) => u * u;
  const backOut = (u) => { const c = 1.9; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };
  const wobble = (k, f = 26, d = 9) => Math.exp(-d * k) * Math.cos(k * f);
  const rnd = (a, b) => a + Math.random() * (b - a);

  const start = () => {
    // the name is set a little smaller than the splat was designed for; the art keeps its size, in units of the old em
    const NAME_K = 0.78, fs0 = parseFloat(getComputedStyle(h1).fontSize), em = fs0 / NAME_K;
    // centre the bucket + splat + name in the room left of the typewriter, whatever the screen
    {
      const mKs = parseFloat(machine.style.getPropertyValue('--k')) || 1;
      const mLeft = hero.getBoundingClientRect().right - parseFloat(getComputedStyle(machine).right) - machine.offsetWidth * mKs;
      const cur = parseFloat(getComputedStyle(h1).marginLeft) || 0, base = h1.getBoundingClientRect().left - cur;
      const Wn = nm.offsetWidth, room = [Math.max(base, 8), mLeft - 0.2 * em];
      const c = (room[0] + room[1]) / 2 + 0.45 * em;              // the bucket hangs further out on the left than the splat does on the right
      const ml = Math.max(1.25 * em, c - Wn / 2 - base);
      h1.style.marginLeft = (ml / fs0).toFixed(3) + 'em';
    }
    const probe = document.createElement('span'); probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    nm.appendChild(probe); const yb = probe.offsetTop; probe.remove();
    const W = nm.offsetWidth, nr = nm.getBoundingClientRect();
    const chars = [...nm.querySelectorAll('.ch:not(.sp)')].map((c) => ({ c, cx: c.offsetLeft + c.offsetWidth / 2, oy: yb - c.offsetTop, tilt: rnd(-16, 16) }));
    chars.forEach((s) => { s.c.style.transformOrigin = `50% ${s.oy}px`; });

    const mk = (z) => {
      const s = el('svg', { 'aria-hidden': 'true', class: 'nm-art' });
      s.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${nm.offsetHeight}px;overflow:visible;pointer-events:none;z-index:${z}`;
      nm.appendChild(s); return [s, el('g', {}, s)];
    };
    nm.style.position = 'relative'; nm.style.isolation = 'isolate';
    const [backSvg, back] = mk(-1), [frontSvg, front] = mk(1);
    // the art is laid out in pixels for this font size; if the name is resized, scale it with the name
    addEventListener('resize', () => { const k = parseFloat(getComputedStyle(h1).fontSize) / fs0; back.setAttribute('transform', `scale(${k})`); front.setAttribute('transform', `scale(${k})`); });
    const sw = 0.024 * em;

    // glossy liquid: blur + alpha threshold merges the circles into one goo, then light it for a 3D sheen
    const fid = 'goo' + Math.random().toString(36).slice(2, 7);
    const defs = el('defs', {}, backSvg);
    const f = el('filter', { id: fid, filterUnits: 'userSpaceOnUse', x: -2 * em, y: yb - 3 * em, width: W + 8 * em, height: 5 * em, 'color-interpolation-filters': 'sRGB' }, defs);
    el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 0.05 * em, result: 'b' }, f);
    el('feColorMatrix', { in: 'b', mode: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11', result: 'goo' }, f);
    el('feGaussianBlur', { in: 'goo', stdDeviation: 0.035 * em, result: 'gb' }, f);
    const dl = el('feDiffuseLighting', { in: 'gb', surfaceScale: 0.022 * em, diffuseConstant: 1.12, 'lighting-color': '#fff', result: 'diff' }, f);
    el('feDistantLight', { azimuth: 235, elevation: 55 }, dl);
    el('feComposite', { in: 'goo', in2: 'diff', operator: 'arithmetic', k1: 1, k2: 0, k3: 0, k4: 0, result: 'lit' }, f);
    const sl = el('feSpecularLighting', { in: 'gb', surfaceScale: 0.03 * em, specularConstant: 0.35, specularExponent: 10, 'lighting-color': '#fff', result: 'spec' }, f);
    el('feDistantLight', { azimuth: 235, elevation: 50 }, sl);
    el('feComposite', { in: 'spec', in2: 'goo', operator: 'in', result: 'specIn' }, f);
    el('feComposite', { in: 'lit', in2: 'specIn', operator: 'arithmetic', k1: 0, k2: 1, k3: 0.6, k4: 0, result: 'wet' }, f);
    // misty: a soft, slightly see-through finish rather than a hard gloss (crisp edges)
    const mist = el('feComponentTransfer', { in: 'wet' }, f); el('feFuncA', { type: 'linear', slope: 0.9 }, mist);
    const goo = el('g', { filter: `url(#${fid})`, fill: PAINT }, back);

    // the bucket swings in from off the left edge and stays tipped up above the K, pouring; its base runs off the screen
    const bw = 0.82 * em, bh = 0.93 * em, lip = 0.06 * em;
    const mouthOf = (x, y, a) => [x + Math.sin(a) * (bh / 2 + lip), y - Math.cos(a) * (bh / 2 + lip)];
    const tIn = 0.22, tTip = 0.32;   // in upright, then a quick tip
    // centre the splat on the whole name block ("Hi, I'm" over "Kaelyn!")
    const hiEl = h1.querySelector('.hi'), hr = hiEl ? hiEl.getBoundingClientRect() : nr;
    const navY = (parseFloat(getComputedStyle(root).getPropertyValue('--nav-h')) || 60) + 14 - nr.top;   // the nav's bottom, in the art's space
    const eduTop = yb + 0.72 * em;   // how far below the name the paint may reach
    const leftX = 10 - nr.left;
    const mr = hero.getBoundingClientRect().right - parseFloat(getComputedStyle(machine).right), mK = parseFloat(machine.style.getPropertyValue('--k')) || 1;
    const rightX = mr - machine.offsetWidth * mK - 24 - nr.left;
    // the top of the typewriter's paper once it has fed up (about 155px above the machine at k = 1): paint over there stays above it
    const paperTop = hero.getBoundingClientRect().bottom - parseFloat(getComputedStyle(machine).bottom) - machine.offsetHeight * mK - 130 * mK - 18 - nr.top;
    const floorAt = (x) => x > rightX - 0.1 * em ? Math.min(eduTop, paperTop) : eduTop;                                          // and short of the typewriter                                                                          // the screen's left edge
    const top = hr.top - nr.top, bot = yb + 0.14 * em;
    const E = { x: W / 2, y: (top + bot) / 2 + 0.04 * em, rx: W / 2 + 0.42 * em };   // the name sits in the middle of the splat, a touch high so it isn't top-heavy
    E.rx = Math.max(W / 2 + 0.12 * em, Math.min(E.rx, (rightX - E.x) / 1.14));   // the body stays clear of the typewriter
    E.ry = Math.min((bot - top) / 2 + 0.42 * em, (eduTop - E.y - 0.3 * em) / 1.06);
    if (E.x + E.rx * 1.1 > rightX) E.ry = Math.max((bot - top) / 2 + 0.1 * em, Math.min(E.ry, (paperTop - E.y) / 1.02));   // its right side reaches over the paper   // the wobbly rim stays clear of the scroll cue
    // the bucket rests off the splat's top-left, its mouth just touching the rim (centre and tilt: mouth down and to the right)
    const REST = { a: 1.66 }, mx0 = E.x - E.rx * 0.8, my0 = E.y - E.ry * 0.78;
    REST.x = mx0 - Math.sin(REST.a) * (bh / 2 + lip) - 0.2 * em; REST.y = my0 + Math.cos(REST.a) * (bh / 2 + lip) - 0.4 * em;
    const mouth = mouthOf(REST.x, REST.y, REST.a);
    // a wobbly outline, so it reads as poured paint rather than an ellipse
    const ph = [rnd(0, 6.3), rnd(0, 6.3), rnd(0, 6.3), rnd(0, 6.3)];
    const wob = (a) => 1 + .07 * Math.sin(3 * a + ph[0]) + .05 * Math.sin(5 * a + ph[1]) + .035 * Math.sin(8 * a + ph[2]) + .02 * Math.sin(13 * a + ph[3]);
    // where the paint leaves the splat on its right side, heading for the typewriter
    nm.dripSide = () => { const a = 0.3, w = wob(a) * .82; return [E.x + Math.cos(a) * E.rx * w, E.y + Math.sin(a) * E.ry * w, fs0]; };
    nm.dripFrom = (xl) => { const u = clamp((xl - E.x) / E.rx, -.7, .7); return [E.x + u * E.rx, E.y + E.ry * Math.sqrt(1 - u * u) * .84 * wob(Math.atan2(Math.sqrt(1 - u * u), u)), fs0]; };
    dispatchEvent(new Event('splat-ready'));   // the drip starts from the splat
    const C = [E.x - E.rx * .6, E.y - E.ry * .5];       // where the pour hits: the splat's top-left
    const tGob = 0.28, tImpact = 0.4, speed = 14 * em;  // the splat spreads at this speed from the impact

    // build the splat from circles: a lumpy body behind the name, arms that taper into drips, a spray of droplets
    const parts = [];
    const add = (x, y, r, t) => { const c = el('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 0 }, goo); parts.push({ c, r, t }); };
    const at = (x, y) => tImpact + Math.hypot(x - C[0], y - C[1]) / speed;
    const fits = (x, y, r) => y + r < eduTop && y - r > navY && x - r > leftX && x + r < rightX;
    for (let gy = -1; gy <= 1.001; gy += 0.28) for (let gx = -1; gx <= 1.001; gx += 0.11) {
      if (Math.hypot(gx, gy) > .84 * wob(Math.atan2(gy, gx))) continue;
      const x = E.x + gx * E.rx, y = E.y + gy * E.ry;
      add(x, y, 0.3 * em, at(x, y));
    }
    for (let k = 0; k < 52; k++) {                    // an uneven rim
      const a = (k / 52) * Math.PI * 2 + rnd(-.04, .04), w = wob(a) * .9, x = E.x + Math.cos(a) * E.rx * w, y = E.y + Math.sin(a) * E.ry * w;
      add(x, y, rnd(.13, .27) * em, at(x, y) + .02);
    }
    // a stray fleck of paint, flung in direction ang: a teardrop with a tail back toward the splat, a lumpy blob, or a smear
    const fleck = (x, y, r, ang, t) => {
      if (!fits(x, y, r * 1.4)) return;
      const kind = Math.random(), ca = Math.cos(ang), sa = Math.sin(ang);
      if (kind < .45) {
        add(x, y, r, t);
        for (let j = 1; j <= 4; j++) add(x - ca * r * (.7 * j + .15), y - sa * r * (.7 * j + .15), r * (1 - j * .19), t + .012 * j);
      } else if (kind < .78) {
        add(x, y, r * .85, t);
        for (let j = 0; j < 2 + (Math.random() < .5); j++) { const a = rnd(0, 6.3), d = r * rnd(.45, .8); add(x + Math.cos(a) * d, y + Math.sin(a) * d, r * rnd(.5, .75), t + .01); }
      } else {
        const px = -sa, py = ca, sk = rnd(-.4, .4);
        for (let j = -1; j <= 1; j++) add(x + (ca * j + px * sk * j * j) * r * .9, y + (sa * j + py * sk * j * j) * r * .9, r * (j ? .62 : .8), t + .01 * (j + 1));
      }
    };
    const arm = (x0, y0, ang, len, r0, bulb, spray) => {
      const steps = Math.max(8, Math.round(len / (0.045 * em))), bend = rnd(-.35, .35);
      let x = x0, y = y0, a = ang;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps; a = ang + bend * u; x = x0 + Math.cos(a) * len * u; y = y0 + Math.sin(a) * len * u;
        // thick where it leaves the body, pinched in the middle, swelling a little before the drip
        const r = r0 * (1 - 0.62 * Math.sin(Math.min(1, u * 1.15) * Math.PI * .85));
        add(x, y, r, at(x0, y0) + u * len / speed * 1.6);
      }
      const tEnd = at(x0, y0) + len / speed * 1.6;
      add(x + Math.cos(a) * bulb * .6, y + Math.sin(a) * bulb * .6, bulb, tEnd + .02);
      // a line of droplets flung on past the end, getting smaller
      for (let j = 1; j <= spray; j++) {
        const d = bulb * (1.6 + j * 1.35) + rnd(-.02, .02) * em, aa = a + rnd(-.12, .12);
        fleck(x + Math.cos(aa) * d, y + Math.sin(aa) * d, Math.max(.075 * em, bulb * (.8 - j * .14)), aa, tEnd + .03 + j * .025);
      }
    };
    // arms radiating all the way round, uneven: long thin tendrils, short stubby drips, the odd fat splash
    const ARMS = 19;
    for (let k = 0; k < ARMS; k++) {
      const a = (k / ARMS) * Math.PI * 2 + rnd(-.13, .13) - Math.PI / 2;
      if (Math.cos(a) < -.45 && Math.sin(a) < .1) continue;             // the bucket pours in up there
      const w = wob(a) * .86, x0 = E.x + Math.cos(a) * E.rx * w, y0 = E.y + Math.sin(a) * E.ry * w;
      const out = Math.atan2(Math.sin(a) * E.rx, Math.cos(a) * E.ry);  // the rim's outward direction
      const kind = Math.random();
      let len = (kind < .35 ? rnd(.6, .95) : kind < .75 ? rnd(.3, .5) : rnd(.14, .24)) * em;
      if (Math.sin(out) < -.3) len *= .75;                                // shorter arms up top, so it isn't top-heavy
      if (Math.sin(out) > 0) len = Math.min(len, (floorAt(x0 + Math.cos(out) * len) - 0.18 * em - y0) / Math.sin(out));
      if (Math.sin(out) < 0) len = Math.min(len, (y0 - navY - 0.2 * em) / -Math.sin(out));
      if (Math.cos(out) < 0) len = Math.min(len, (x0 - leftX - 0.2 * em) / -Math.cos(out));
      if (Math.cos(out) > 0) len = Math.min(len, (rightX - x0 - 0.2 * em) / Math.cos(out));
      if (len < 0.1 * em) continue;
      const fat = kind >= .75;
      arm(x0, y0, out, len, (fat ? rnd(.14, .18) : rnd(.08, .13)) * em, (fat ? rnd(.15, .19) : rnd(.09, .14)) * em, Math.floor(rnd(0, 3.6)));
    }
    // the pour: a thick stream from the bucket's mouth down into the splat, frozen in place
    for (let i = 0; i <= 12; i++) { const u = i / 12; add(lerp(mouth[0], C[0], u * u * .9 + u * .1), lerp(mouth[1], C[1], u), lerp(.17, .14, u) * em, tGob + u * (tImpact - tGob)); }
    // a spray of loose droplets all round, flung clear of the body
    for (let k = 0; k < 30; k++) {
      const a = rnd(0, Math.PI * 2), d = rnd(1.08, Math.sin(a) < 0 ? 1.42 : 1.55) * wob(a);
      const x = E.x + Math.cos(a) * E.rx * d, y = E.y + Math.sin(a) * E.ry * d;
      if (y > floorAt(x) - 0.1 * em) continue;
      fleck(x, y, lerp(.15, .075, (d - 1.08) / .55) * em * rnd(.8, 1.15), Math.atan2((y - E.y) / E.ry, (x - E.x) / E.rx) + rnd(-.25, .25), at(x, y) + .04);
    }

    chars.forEach((s) => { s.pop = at(s.cx, C[1]) + 0.02; });
    // "Hi, I'm" pours out of the bucket, just ahead of the splat
    const words = hiWords.map((n, i) => { const r = n.getBoundingClientRect(); return { n, t: tGob + i * 0.07, ox: nr.left + mouth[0] - (r.left + r.width / 2), oy: nr.top + mouth[1] - (r.top + r.height / 2), spin: rnd(-200, 200) }; });
    const wordDur = 0.5;
    typeOut(Math.max(0, tImpact + 0.3 - (performance.now() - T0) / 1000));
    const tDone = Math.max(...parts.map((p) => p.t + 0.3), tTip + 0.6, ...words.map((w) => w.t + wordDur + 0.35));

    // a bucket, drawn around its own centre
    const o = { stroke: LINE, 'stroke-width': sw, 'stroke-linejoin': 'round' };
    const makeBucket = (bw, bh, lip) => {
      const bucket = el('g', { filter: 'url(#brushy)' }, front), body = el('g', {}, bucket), shapeG = el('g', { transform: `translate(${-bw / 2} ${bh / 2})` }, body);
      el('path', { d: `M${bw * .5} ${-bh - lip * 1.2} Q${bw * .45} ${-bh - bw * .7} ${bw * 1.04} ${-bh * .7}`, fill: 'none', ...o, 'stroke-linecap': 'round' }, shapeG);
      el('path', { d: `M${bw * .06} 0 L${bw * .94} 0 L${bw * 1.02} ${-bh} L${-bw * .02} ${-bh} Z`, fill: '#e8edf4', ...o }, shapeG);
      el('path', { d: `M${bw * .7} ${-bh * .05} L${bw * .86} ${-bh * .05} L${bw * .93} ${-bh * .93} L${bw * .77} ${-bh * .93} Z`, fill: '#cdd5e2' }, shapeG);
      el('path', { d: `M${bw * .025} ${-bh * .36} L${bw * .975} ${-bh * .36} L${bw * .99} ${-bh * .7} L${bw * .01} ${-bh * .7} Z`, fill: PAINT, ...o }, shapeG);
      el('circle', { cx: bw * .5, cy: -bh * .53, r: bw * .1, fill: '#fff', ...o }, shapeG);
      el('rect', { x: -bw * .06, y: -bh - lip, width: bw * 1.12, height: lip * 1.6, rx: lip * .8, fill: '#f6f8fb', ...o }, shapeG);
      el('ellipse', { cx: bw * .5, cy: -bh - lip * .2, rx: bw * .5, ry: lip * .9, fill: PAINT, ...o, 'stroke-width': sw * .7 }, shapeG);
      el('circle', { cx: bw * 1.04, cy: -bh * .7, r: sw * 1.4, fill: LINE }, shapeG);
      return [bucket, body];
    };
    const [bucket, body] = makeBucket(bw, bh, lip);
    const gob = el('path', { fill: PAINT, filter: 'url(#brushy)' }, front);

    const frame = (now) => {
      const t = (now - T0) / 1000;

      // bucket: swings in from off the left edge, upright, then tips over to pour and stays there
      let x = REST.x, y = REST.y, ang = REST.a, sx = 1, sy = 1;
      const startX = -nr.left - 1.2 * em;
      if (t < tIn) { const u = easeOut(clamp((t - 0.05) / (tIn - 0.05))); x = lerp(startX, REST.x, u); y = REST.y + 0.9 * em * (1 - u) * (1 - u) - 0.3 * em * Math.sin(u * Math.PI); ang = lerp(-0.5, -0.15, u); sx = 1.08; sy = 0.92; }
      else if (t < tTip) ang = lerp(-0.15, REST.a + 0.18, easeIn((t - tIn) / (tTip - tIn)));
      else { ang = REST.a + 0.18 * wobble(t - tTip, 22, 7); const e = wobble(t - tTip, 30, 10); sx = 1 + 0.08 * e; sy = 1 - 0.08 * e; }
      bucket.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(ang * 180 / Math.PI).toFixed(2)})`);
      body.setAttribute('transform', `scale(${sx.toFixed(3)} ${sy.toFixed(3)})`);

      // the gob: out of the mouth and across to the impact point, stretched by its speed
      if (t >= tGob && t < tImpact) {
        const u = (t - tGob) / (tImpact - tGob), x = lerp(mouth[0], C[0], u), y2 = lerp(mouth[1], C[1], easeIn(u));
        const r = lerp(.14, .22, u) * em, len = .5 * em;
        gob.setAttribute('d', `M${(x - r).toFixed(1)} ${y2.toFixed(1)} C${(x - r).toFixed(1)} ${(y2 - r * 1.3).toFixed(1)} ${(x + r).toFixed(1)} ${(y2 - r * 1.1).toFixed(1)} ${(x + len).toFixed(1)} ${(y2 - r * .1).toFixed(1)} C${(x + r).toFixed(1)} ${(y2 + r * 1.1).toFixed(1)} ${(x - r).toFixed(1)} ${(y2 + r * 1.3).toFixed(1)} ${(x - r).toFixed(1)} ${y2.toFixed(1)} Z`);
      } else gob.setAttribute('d', '');

      // the splat spreads out from the impact
      parts.forEach((p) => {
        const s = t >= p.t ? backOut(clamp((t - p.t) / 0.16)) : 0;
        if (s !== p.s) { p.s = s; p.c.setAttribute('r', (p.r * s).toFixed(1)); }
      });

      // words fly out of the mouth in an arc, tumbling, and land with a little squash
      words.forEach((w) => {
        if (t < w.t) return;
        if (!w.out) { w.out = true; w.n.classList.add('out'); }
        const u = clamp((t - w.t) / wordDur), e = u >= 1 ? wobble(t - w.t - wordDur, 30, 10) : 0;
        const x = w.ox * (1 - u), y = w.oy * (1 - u) * (1 - u) - 0.5 * em * Math.sin(u * Math.PI) * (1 - u * .4);
        const sc = lerp(0.3, 1, easeOut(Math.min(1, u * 1.3)));
        w.n.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
        w.n.style.rotate = `${(w.spin * (1 - easeOut(u))).toFixed(1)}deg`;
        w.n.style.scale = `${(sc * (1 + .12 * e)).toFixed(3)} ${(sc * (1 - .12 * e)).toFixed(3)}`;
      });

      // letters pop up as it reaches them
      chars.forEach((s) => {
        if (t < s.pop) return;
        if (!s.out) { s.out = true; s.c.classList.add('out'); }
        const k = t - s.pop, u = clamp(k / 0.28), sc = backOut(u), e = wobble(k, 28, 9);
        s.c.style.translate = `0 ${((1 - easeOut(u)) * 0.12 * em).toFixed(2)}px`;
        s.c.style.rotate = `${(s.tilt * e).toFixed(2)}deg`;
        s.c.style.scale = `${(sc * (1 + 0.08 * e)).toFixed(3)} ${(sc * (1 - 0.08 * e)).toFixed(3)}`;
      });

      if (t < tDone) return requestAnimationFrame(frame);
      // the splat and the bucket stay; only the letters' animation styles are cleared
      chars.forEach((s) => { s.c.style.translate = s.c.style.rotate = s.c.style.scale = s.c.style.transformOrigin = ''; });
      words.forEach((w) => { w.n.style.translate = w.n.style.rotate = w.n.style.scale = ''; });
      clearTimeout(failsafe); root.classList.add('spill-done');
      jelly();
    };
    requestAnimationFrame(frame);

    // afterwards the splat is jelly: paint near the cursor bulges and shoves away from it, then springs back
    function jelly() {
      parts.forEach((p) => { p.x0 = +p.c.getAttribute('cx'); p.y0 = +p.c.getAttribute('cy'); p.dx = p.dy = p.vx = p.vy = 0; p.g = 1; p.vg = 0; });
      let mx = -1e9, my = -1e9, raf = 0, still = 0;
      const R = 0.95 * em, k = 240, c = 13;
      const step = () => {
        raf = 0; let moving = false;
        parts.forEach((p) => {
          const ddx = p.x0 - mx, ddy = p.y0 - my, d = Math.hypot(ddx, ddy) || 1;
          const f = Math.max(0, 1 - d / R) ** 2;
          const tx = (ddx / d) * f * 0.24 * em, ty = (ddy / d) * f * 0.24 * em, tg = 1 + f * 0.28;
          p.vx += (k * (tx - p.dx) - c * p.vx) / 60; p.dx += p.vx / 60;
          p.vy += (k * (ty - p.dy) - c * p.vy) / 60; p.dy += p.vy / 60;
          p.vg += (k * (tg - p.g) - c * p.vg) / 60; p.g += p.vg / 60;
          if (Math.abs(p.vx) + Math.abs(p.vy) > 0.5 || Math.abs(p.vg) > 0.005 || Math.abs(tx - p.dx) > 0.3) moving = true;
          p.c.setAttribute('cx', (p.x0 + p.dx).toFixed(1)); p.c.setAttribute('cy', (p.y0 + p.dy).toFixed(1)); p.c.setAttribute('r', (p.r * p.g).toFixed(1));
        });
        if (moving) raf = requestAnimationFrame(step);
      };
      addEventListener('pointermove', (e) => {
        if (root.classList.contains('project-open')) return;
        const r = nm.getBoundingClientRect(), sc = r.width / W;      // the name shrinks on scroll; map the cursor into the art's space
        mx = (e.clientX - r.left) / sc; my = (e.clientY - r.top) / sc;
        if (!raf) raf = requestAnimationFrame(step);
      }, { passive: true });
      document.addEventListener('pointerleave', () => { mx = my = -1e9; if (!raf) raf = requestAnimationFrame(step); });
    }
  };
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => {
    const late = performance.now() - T0 - 100;
    if (late > 0) T0 += late;                     // slow fonts: start from now rather than mid-way
    start();
  });
})();

/* ---------- Paint drip: a glossy drop of the splat's paint is flung onto the typewriter's paper, then slides down
   the typewriter and through the gaps between the project tiles as you scroll. It stretches into a long drop when it moves fast and wobbles back
   into a bead when it stops ---------- */
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || innerWidth <= 760) return;
  const tiles = document.querySelector('.tiles');
  if (!tiles) return;
  const NS = 'http://www.w3.org/2000/svg', PAINT = '#b3c6ae', root = document.documentElement, M = 40;
  const el = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent && parent.appendChild(n); return n; };
  const svg = el('svg', { class: 'drip', 'aria-hidden': 'true' }, document.body);
  const defs = el('defs', {}, svg);
  const f = el('filter', { id: 'drip-goo', filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, defs);
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 4, result: 'b' }, f);
  el('feColorMatrix', { in: 'b', mode: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10', result: 'goo' }, f);
  el('feGaussianBlur', { in: 'goo', stdDeviation: 2.5, result: 'gb' }, f);
  const dl = el('feDiffuseLighting', { in: 'gb', surfaceScale: 2, diffuseConstant: 1.12, 'lighting-color': '#fff', result: 'diff' }, f);
  el('feDistantLight', { azimuth: 235, elevation: 55 }, dl);
  el('feComposite', { in: 'goo', in2: 'diff', operator: 'arithmetic', k1: 1, k2: 0, k3: 0, k4: 0, result: 'lit' }, f);
  const sl = el('feSpecularLighting', { in: 'gb', surfaceScale: 2.4, specularConstant: 0.35, specularExponent: 10, 'lighting-color': '#fff', result: 'spec' }, f);
  el('feDistantLight', { azimuth: 235, elevation: 50 }, sl);
  el('feComposite', { in: 'spec', in2: 'goo', operator: 'in', result: 'specIn' }, f);
  el('feComposite', { in: 'lit', in2: 'specIn', operator: 'arithmetic', k1: 0, k2: 1, k3: 0.6, k4: 0, result: 'wet' }, f);
  const mist = el('feComponentTransfer', { in: 'wet' }, f); el('feFuncA', { type: 'linear', slope: 0.9 }, mist);
  const goo = el('g', { filter: 'url(#drip-goo)', fill: PAINT }, svg);
  const R = 12, N = 9;
  const beads = Array.from({ length: N }, (_, i) => el('circle', { r: (R * (1 - i / N * .78)).toFixed(1) }, goo));
  // at the bottom it lands on the green footer with a splat: a puddle along its top edge and a few flung drops
  let puddle = [], drops = [], end = [0, 0], splatAt = -1, pv = 0;
  const backOut = (u) => { const c = 1.9; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };

  let pts = [], lens = [], total = 1, ox = 0, oy = 0;
  // with the typewriter, a drop is first flung off the splat onto the top of its paper, and rides the paper up as it feeds
  const paperEl = document.querySelector('.tw-paper');
  const paperPt = () => { const r = paperEl.getBoundingClientRect(); return [r.left + r.width * 0.3 + scrollX, r.top + scrollY - R * 0.8]; };
  let fling = !!(paperEl && root.classList.contains('spill')), fl = null, landT = -1;
  // the route: down the gap between the two tiles of each row, then along the gap under the row to the next one
  const pageOf = (n) => { let x = 0, y = 0; for (let e = n; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return [x, y]; };   // ignores the scroll scene's transforms
  const measure = () => {
    const tr = tiles.getBoundingClientRect(), tl = tr.left + scrollX, tt = tr.top + scrollY;
    const rects = [...tiles.children].map((li) => li.getBoundingClientRect()).filter((r) => r.height > 40)     // skip the row-break spacers
      .map((r) => ({ l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY }));
    if (!rects.length) return;
    const rows = [];
    rects.forEach((r) => { const row = rows.find((w) => Math.abs(w.t - r.t) < 20); if (row) { row.items.push(r); row.b = Math.max(row.b, r.b); } else rows.push({ t: r.t, b: r.b, items: [r] }); });
    rows.sort((a, b) => a.t - b.t);
    const raw = [];
    rows.forEach((row, i) => {
      row.items.sort((a, b) => a.l - b.l);
      // a row of one wide tile: run down whichever side of it is nearer
      const prev = raw.length ? raw[raw.length - 1][0] : 0, one = row.items[0];
      const gx = row.items.length > 1 ? (row.items[0].r + row.items[1].l) / 2 : (Math.abs(prev - one.l) < Math.abs(prev - one.r) ? one.l - 9 : one.r + 9);
      const top = i ? (rows[i - 1].b + row.t) / 2 : row.t - 14, bot = rows[i + 1] ? (row.b + rows[i + 1].t) / 2 : row.b + 14;
      raw.push([gx, top], [gx, bot]);
    });
    const foot = document.querySelector('.foot-panel'), footY = foot ? foot.getBoundingClientRect().top + scrollY + 14 : 0;
    if (foot) raw.push([raw[raw.length - 1][0], footY]);   // straight down out of the last gap onto the footer
    // it starts at the splat behind the name: across into the typewriter, out underneath it and down to the gallery
    const nm = document.querySelector('.nm'), machine = document.querySelector('.tw-machine');
    if (root.classList.contains('spill') && !(nm && nm.dripSide)) return;   // the intro hasn't made the splat yet
    if (nm && nm.dripSide && machine) {
      const [nx, ny] = pageOf(nm), [x, y, fs] = nm.dripSide(), k = parseFloat(getComputedStyle(nm).fontSize) / fs;
      flFrom = [nx + x * k, ny + y * k];
      // off the top of the paper, down its left edge and down the typewriter's left side to the gallery
      const mty = parseFloat((machine.style.translate || '0 0').split(' ')[1]) || 0;
      const mr = machine.getBoundingClientRect(), pr = paperEl.getBoundingClientRect(), [px, py] = paperPt();
      const sx = mr.left + scrollX - 14 - 10 * (mr.width / 360), pl = pr.left + scrollX - R * 0.7, mBot = mr.bottom - mty + scrollY;
      raw.unshift([px, py - mty], [pl, py - mty + R * 1.2], [pl, pr.bottom - mty + scrollY - 10], [sx, pr.bottom - mty + scrollY + 14], [sx, mBot], [sx, Math.max(mBot + 30, raw[0][1])]);
    } else if (nm && nm.dripFrom) {
      const [nx, ny] = pageOf(nm), [, , em0] = nm.dripFrom(0), k = parseFloat(getComputedStyle(nm).fontSize) / em0;
      const [x, y] = nm.dripFrom((raw[0][0] - nx) / k), ax = nx + x * k, ay = ny + y * k - 8;
      raw.unshift([ax, ay], [ax, raw[0][1]]);
    }
    ox = Math.min(tl, ...raw.map((q) => q[0])) - M, oyy = Math.min(tt, ...raw.map((q) => q[1])) - M;
    const wpx = Math.max(tl + tr.width, ...raw.map((q) => q[0])) + M - ox, hpx = Math.max(tt + tr.height, footY) + 2 * M - oyy;
    oy = oyy;
    Object.assign(svg.style, { left: ox + 'px', top: oy + 'px', width: wpx + 'px', height: hpx + 'px' });
    raw.forEach((q) => { q[0] -= ox; q[1] -= oy; });
    // densify, then round the corners off so it flows instead of turning sharply
    let p = [];
    for (let i = 0; i < raw.length - 1; i++) {
      const [x0, y0] = raw[i], [x1, y1] = raw[i + 1], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
      for (let j = 0; j < n; j++) p.push([x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n]);
    }
    p.push(raw[raw.length - 1]);
    for (let it = 0; it < 4; it++) p = p.map((q, i) => (i === 0 || i === p.length - 1) ? q : [(p[i - 1][0] + 2 * q[0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * q[1] + p[i + 1][1]) / 4]);
    pts = p; lens = [0];
    for (let i = 1; i < p.length; i++) lens.push(lens[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    total = lens[lens.length - 1] || 1;
    f.setAttribute('x', -300); f.setAttribute('y', -600); f.setAttribute('width', wpx + 600); f.setAttribute('height', hpx + 900);   // room for the fling's arc
    end = p[p.length - 1];
    [...puddle, ...drops].forEach((q) => q.c.remove());
    puddle = Array.from({ length: 15 }, (_, k) => { const m = 1 - Math.abs(k - 7) / 7; return { c: el('circle', { r: 0 }, goo), x: end[0] + (k - 7) * 9 + (Math.random() - .5) * 5, y: end[1] - m * 5, r: 5 + m * 11 + Math.random() * 3 }; });
    drops = Array.from({ length: 7 }, (_, k) => { const a = -Math.PI * (.12 + .76 * (k + Math.random() * .6) / 7), sp = 260 + Math.random() * 220; return { c: el('circle', { r: 0 }, goo), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 5 + Math.random() * 4 }; });
    kick();
  };
  let flFrom = null;
  const atRoute = (s) => {
    s = Math.max(0, Math.min(total, s));
    let lo = 0, hi = lens.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (lens[m] < s) lo = m; else hi = m; }
    const u = (s - lens[lo]) / ((lens[hi] - lens[lo]) || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * u, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * u];
  };
  // near the start the drop sticks to the paper where it is now (it feeds up, and fades away with the scroll)
  const at = (s) => {
    const q = atRoute(s);
    if (!fling || !pts.length) return q;
    const w = Math.max(0, 1 - s / 160), [lx, ly] = paperPt();
    return [q[0] + (lx - ox - pts[0][0]) * w, q[1] + (ly - oy - pts[0][1]) * w];
  };
  // where the paint wants to be: the first point on the route level with a line 60% down the screen
  const target = () => {
    const nearEnd = Math.max(0, 1 - (document.documentElement.scrollHeight - innerHeight - scrollY) / 400);   // reach the footer by the bottom of the page
    const y = scrollY + innerHeight * (0.6 + 0.3 * nearEnd) - oy;   // until that line passes the paper, it waits on top of it
    if (fling) return 0;   // with the typewriter, the drop stays on its paper
    let i = 0; while (i < pts.length - 1 && pts[i][1] < y) i++;
    return lens[i] || 0;
  };

  let s = 0, v = 0, raf = 0, last = 0, wob = 0;
  const easeOut = (u) => 1 - Math.pow(1 - u, 3);
  // the blob on the paper's top edge: [dx, dy from the edge, r], uneven lumps along the edge and a drip down the front
  const BLOB = [[0, -4, 9.5], [-11, -2, 7], [12, -3, 8], [-20, 0, 4.5], [21, -1, 5.5], [3, 3, 6], [3, 7, 4.4], [3.5, 10, 3.8], [3.5, 13, 4.3]];
  const step = (now) => {
    raf = 0;
    const dt = Math.min(0.033, (now - last) / 1000 || 0.016); last = now;
    if (!pts.length) return;
    const hidden = !!document.querySelector('.top.open');
    svg.style.visibility = hidden ? 'hidden' : '';
    if (fling) { const m = /opacity\(([\d.]+)\)/.exec(paperEl.closest('.tw-machine').style.filter); svg.style.opacity = m ? m[1] : ''; }   // fades with the typewriter
    // the fling: off the splat's right side in a high arc, stretched along its flight, landing with a squash on the paper
    if (fling && landT < 0) {
      if (!fl || !flFrom) { beads.forEach((b) => b.setAttribute('r', 0)); return; }
      const DUR = 0.62, u = (now - fl) / 1000 / DUR, [lx, ly] = paperPt();
      const x0 = flFrom[0] - ox, y0 = flFrom[1] - oy, x1 = lx - ox, y1 = ly - oy, h = 110 + Math.abs(x1 - x0) * 0.18;
      const arc = (t) => { t = Math.max(0, Math.min(1, t)); return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - h * 4 * t * (1 - t)]; };
      beads.forEach((b, i) => {
        const [x, y] = arc(u - i * 0.022);
        b.setAttribute('cx', x.toFixed(1)); b.setAttribute('cy', y.toFixed(1));
        b.setAttribute('r', (u - i * 0.022 <= 0 ? 0 : R * (1 - i / N * .78) * (i ? 1 : 1.05)).toFixed(2));
      });
      if (u >= 1) { landT = now; s = 0; v = 0; wob = 1; }
      raf = requestAnimationFrame(step); return;
    }
    const sT = target();
    const a = 38 * (sT - s) - 10 * v;
    v += a * dt; v = Math.max(-1800, Math.min(1800, v)); s += v * dt;
    s = Math.max(0, Math.min(total, s));
    if (Math.abs(v) > 260) wob = 1;                       // it'll wobble when it comes to rest
    wob = Math.max(0, wob - dt * 1.2);
    // the head, and a tail of shrinking beads behind it that stretches out with speed
    const gap = 3 + Math.min(16, Math.abs(v) * 0.018), dir = v >= 0 ? 1 : -1;
    const jig = 1 + 0.12 * wob * Math.sin(now / 45) * (Math.abs(v) < 200 ? 1 : 0);
    const riding = fling && (root.classList.contains('typing') || now - landT < 1500);   // keep up with the paper as it feeds
    // the splat: when the drop reaches the footer it bursts into a puddle and flings a few drops; going back up undoes it
    if (s > total - 3 && splatAt < 0) splatAt = now;
    if (s < total - 40) splatAt = -1;
    const k = splatAt < 0 ? 0 : (now - splatAt) / 1000;
    pv = splatAt < 0 ? Math.max(0, pv - dt * 4) : backOut(Math.min(1, k / 0.22));
    puddle.forEach((q) => { q.c.setAttribute('cx', q.x.toFixed(1)); q.c.setAttribute('cy', q.y.toFixed(1)); q.c.setAttribute('r', (q.r * pv).toFixed(2)); });
    drops.forEach((q) => {
      if (splatAt >= 0 && !q.land) { const t = k; let x = end[0] + q.vx * t, y = end[1] + q.vy * t + 650 * t * t; if (t > .05 && y >= end[1]) { q.land = [x, end[1] - 1]; } q.pos = q.land || [x, y]; }
      if (splatAt < 0) q.land = null;
      const [x, y] = q.pos || end;
      q.c.setAttribute('cx', x.toFixed(1)); q.c.setAttribute('cy', y.toFixed(1)); q.c.setAttribute('r', (q.r * (splatAt < 0 ? pv : Math.min(1, k / .05)) * (q.land ? .8 : 1)).toFixed(2));
    });
    // on the paper it isn't a bead: it slumps into a lumpy blob over the top edge with a drip running down the front,
    // and gathers back into a drop as it slides off
    const pf = fling && landT >= 0 ? Math.max(0, 1 - s / 45) * easeOut(Math.min(1, (now - landT) / 260)) : 0;
    const run = fling && landT >= 0 ? easeOut(Math.min(1, (now - landT) / 1100)) : 0;
    const [px, py] = pf > 0 ? paperPt() : [0, 0], ptop = py + R * 0.8;
    beads.forEach((b, i) => {
      let [x, y] = at(s - dir * i * gap), r = R * (1 - i / N * .78) * (i ? 1 : jig) * (i ? 1 : 1 - .45 * Math.min(1, pv));
      if (pf > 0) {
        const [dx, dy, br] = BLOB[i], d = i >= 6 ? run : 1;
        x += (px - ox + dx - x) * pf; y += (ptop - oy + dy * d - y) * pf; r += (br * (i >= 6 ? .4 + .6 * run : 1) - r) * pf;
      }
      b.setAttribute('cx', x.toFixed(1)); b.setAttribute('cy', y.toFixed(1)); b.setAttribute('r', r.toFixed(2));
    });
    if (Math.abs(sT - s) > 0.3 || Math.abs(v) > 1 || wob > 0 || (splatAt >= 0 && k < 0.8) || (splatAt < 0 && pv > 0) || riding) raf = requestAnimationFrame(step);
  };
  const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); } };
  addEventListener('scroll', kick, { passive: true });
  addEventListener('resize', measure);
  new ResizeObserver(measure).observe(tiles);
  let mq = 0;   // tiles grow on hover, which moves the gaps: re-route once they settle
  tiles.addEventListener('transitionend', () => { if (!mq) mq = requestAnimationFrame(() => { mq = 0; measure(); }); });
  new MutationObserver(kick).observe(document.querySelector('.top') || tiles, { attributes: true, attributeFilter: ['class'] });
  addEventListener('load', measure);
  // as the paint hits and splats, a drop flies off it onto the typewriter's paper
  addEventListener('splat-ready', () => setTimeout(() => { s = 0; v = 0; measure(); fl = performance.now(); kick(); }, 400));   // flung off as the splat hits
  if (paperEl) paperEl.addEventListener('transitionend', () => { if (!mq) mq = requestAnimationFrame(() => { mq = 0; measure(); }); });
  measure();
})();

/* "Back to projects" scrolls to the top of the projects grid, just under the sticky header */
document.querySelectorAll('.foot-top').forEach((a) => a.addEventListener('click', (e) => {
  const wall = document.getElementById('projects');
  if (!wall) return;
  e.preventDefault();
  const navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h')) || 0;
  scrollTo({ top: wall.getBoundingClientRect().top + scrollY - navH, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  history.replaceState(null, '', location.pathname + location.search);
}));

/* ---------- Footer: a little serve on a side-view court. Hold the ball: a power bar fills and drains; release to
   hit it toward the other side of the net. Too soft finds the net, too hard slams the far wall. The ball stays where
   it lands, and you serve again from there. It never rolls under the contact links. ---------- */
(() => {
  const panel = document.querySelector('.foot-panel');
  const ball = panel && panel.querySelector('.foot-ball');
  if (!ball) return;
  const $ = (c) => panel.querySelector(c);
  const label = $('.foot-click'), net = $('.foot-net'), power = $('.foot-power');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const G = 2300, BOUNCE = 0.62, ROLL = 0.95;
  let W = 0, H = 0, F = 0, R = 15, x = 0, y = 0, vx = 0, vy = 0, rot = 0, raf = 0, prev = 0;
  let netX = -1, netTop = 0, restX = 0, rightWall = 0;
  let point = null, charging = null;

  const size = () => {
    const pr = panel.getBoundingClientRect();
    W = pr.width; H = pr.height; R = ball.offsetWidth / 2;
    F = H - (parseFloat(getComputedStyle(panel).getPropertyValue('--floor')) || 46);
    const shown = (el) => el && el.offsetParent !== null;
    if (shown(net)) { const r = net.getBoundingClientRect(); netX = r.left - pr.left + r.width / 2; netTop = r.top - pr.top; } else netX = -1;
    restX = W * (innerWidth <= 760 ? 0.62 : 0.6);
    // the right wall stops short of the contact links (desktop), so the ball never sits on top of them
    const links = panel.querySelector('.foot-links');
    rightWall = W;
    if (links && innerWidth > 760) rightWall = Math.min(W, links.getBoundingClientRect().left - pr.left - 24);
  };
  const place = (el, px, py) => { if (el) el.style.transform = `translate(${(px - el.offsetWidth / 2).toFixed(0)}px, ${py.toFixed(0)}px)`; };
  const draw = () => {
    ball.style.transform = `translate(${(x - R).toFixed(1)}px, ${(y - R).toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
    place(label, x, y - R - 22); place(power, x, y - R - 16);
  };
  const settle = () => { if (point) point.done = true; };
  const dropIn = () => { point = null; size(); x = restX; y = F - R - 90; vx = 0; vy = 0; draw(); run(); };

  const step = (now) => {
    const dt = Math.min(0.032, (now - prev) / 1000 || 0.016); prev = now;
    const px = x;
    vy += G * dt; x += vx * dt; y += vy * dt; rot += (vx * dt / R) * 57.3;
    if (x < R) { x = R; vx = -vx * BOUNCE; settle(); }
    if (x > rightWall - R) { x = rightWall - R; vx = -vx * BOUNCE; settle(); }
    if (y < R) { y = R; vy = Math.abs(vy) * 0.5; }
    if (netX > 0 && (px - netX) * (x - netX) <= 0 && y + R * 0.6 > netTop) { x = px; vx = -vx * 0.3; settle(); }
    if (y > F - R) {
      y = F - R;
      settle();
      vy = Math.abs(vy) < 90 ? 0 : -vy * BOUNCE; vx *= ROLL;
    }
    draw();
    const resting = y >= F - R - 0.5 && vy === 0 && Math.abs(vx) < 4;
    if (resting) point = null; // once it settles, it can be played again from where it lies
    if (label) label.classList.toggle('away', !resting || !!charging);
    raf = resting ? 0 : requestAnimationFrame(step);
  };
  const run = () => { if (!raf) { prev = performance.now(); raf = requestAnimationFrame(step); } };

  size(); x = restX; y = F - R; draw();
  let dropped = false;
  new IntersectionObserver((entries, io) => {
    if (!entries[0].isIntersecting || dropped) return;
    dropped = true; io.disconnect();
    if (!reduce) dropIn();
  }, { threshold: 0.45 }).observe(panel);

  // hold to charge: power goes 0 -> 1 -> 0 ... ; release to serve
  const PERIOD = 1300;
  const level = (t) => { const k = ((t - charging.t0) % PERIOD) / PERIOD; return k < 0.5 ? k * 2 : 2 - k * 2; };
  const tickPower = (t) => { if (!charging) return; const p = level(t); power.style.setProperty('--p', p.toFixed(3)); charging.raf = requestAnimationFrame(tickPower); };
  const serve = (p) => {
    size();
    if (netX < 0) { vy = -900 - p * 400; vx = (Math.random() - 0.5) * 400; point = null; return run(); } // phones: just a hop
    // serve toward the other side of the net; power picks where it would land, from well short of the net (p = 0)
    // to past the far wall (p = 1)
    const dir = x > netX ? -1 : 1, far = dir < 0 ? -340 : rightWall + 340;
    const landX = netX - dir * 400 + (far - (netX - dir * 400)) * p;
    // arc: start from the usual height; if the shot is meant to cross the net, steepen it until it clears the tape
    // (up to what the panel's ceiling allows)
    const crosses = (landX - netX) * (x - netX) < 0, need = (F - netTop) + R + 8, top = Math.sqrt(2 * G * (F - 3 * R));
    let up = 820 + p * 150;
    for (; up <= top; up += 20) {
      const t = (2 * up) / G, sx = (landX - x) / t;
      if (!crosses) break;
      const tn = Math.abs((netX - x) / sx), rise = up * tn - (G * tn * tn) / 2;
      if (rise >= need) break;
    }
    up = Math.min(up, top);
    let sx = (landX - x) / ((2 * up) / G);
    if (crosses) {
      // right up against the net even the steepest arc is too flat: slow it down so it pops up and over
      const disc = up * up - 2 * G * need;
      if (disc > 0) { const tn = (up - Math.sqrt(disc)) / G, maxS = Math.abs(netX - x) / tn; if (Math.abs(sx) > maxS) sx = Math.sign(sx) * maxS; }
    }
    vy = -up; vx = sx;
    point = { done: false }; run();
  };
  ball.addEventListener('pointerdown', (e) => {
    // a ball in flight can't be played; one rolling along the floor can be picked up
    const rolling = y >= F - R - 1 && Math.abs(vy) < 1 && Math.abs(vx) < 160;
    if (e.button || (point && !rolling)) return;
    point = null;
    e.preventDefault();
    if (raf) { cancelAnimationFrame(raf); raf = 0; } // a fresh ball still bouncing in: catch it
    y = F - R; vx = 0; vy = 0;
    ball.setPointerCapture(e.pointerId);
    charging = { t0: performance.now(), raf: 0 };
    power.classList.add('on'); label.classList.add('away'); size(); draw();
    charging.raf = requestAnimationFrame(tickPower);
  });
  const release = () => {
    if (!charging) return;
    const held = performance.now() - charging.t0, p = level(performance.now());
    cancelAnimationFrame(charging.raf); charging = null;
    power.classList.remove('on');
    if (reduce) return;
    // a quick click: a little hop in place; a hold: a serve at the charged power
    if (held < 170) { vy = -760; vx = (Math.random() - 0.5) * 140; point = { done: false }; return run(); }
    serve(Math.max(0.05, p));
  };
  ball.addEventListener('pointerup', release); ball.addEventListener('pointercancel', release);
  // keyboard: Enter or Space serves at a medium-strong pace
  ball.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && (!point || y >= F - R - 1)) { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; y = F - R; serve(0.55); } });

  addEventListener('resize', () => { size(); x = Math.max(R, Math.min(W - R, x)); y = Math.min(y, F - R); if (!raf) y = F - R; draw(); });
})();
