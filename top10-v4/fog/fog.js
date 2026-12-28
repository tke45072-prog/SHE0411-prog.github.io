(() => {
  const fog = document.getElementById('t10-fog');
  if (!fog) return;

  const page = fog.dataset.page;
  const entry = page === 'entry';
  const minimum = entry ? 4000 : 2800;
  const maximum = entry ? 4800 : 6000;
  const fade = 550;
  let active;
  let painted = false;
  let pageReady = false;

  function remove() {
    if (!active) return;
    active.controller.abort();
    clearTimeout(active.hold);
    clearTimeout(active.deadline);
    clearTimeout(active.removal);
    fog.remove();
    active = null;
  }

  function leave(run) {
    if (active !== run || run.leaving) return;
    run.leaving = true;
    clearTimeout(run.deadline);
    fog.classList.replace('fog-covering', 'fog-leaving');
    run.removal = setTimeout(remove, fade);
  }

  function maybeLeave(run) {
    if (active === run && run?.held && pageReady) leave(run);
  }

  function holdAfterPaint(run) {
    if (!run || run.hold || run.leaving) return;
    // Give the overlay a rendered frame before starting the visible hold.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (active !== run || run.hold || run.leaving) return;
      run.hold = setTimeout(() => {
        run.held = true;
        maybeLeave(run);
      }, entry ? Math.max(0, minimum - (performance.now() - run.started)) : minimum);
    }));
  }

  function start() {
    if (active) return;
    const run = { controller: new AbortController(), started: performance.now() };
    active = run;
    fog.className = 'fog-covering' + (painted ? ' fog-painted' : '');
    fog.hidden = false;
    if (!fog.isConnected) document.body.prepend(fog);

    // A failed decode, stalled page load or suspended frame cannot hold the UI.
    run.deadline = setTimeout(() => leave(run), entry ? minimum : maximum - fade);
    if (entry || painted) holdAfterPaint(run);
    waitForPage(run.controller.signal);
  }

  let pending = true;
  function startWhenVisible() {
    if (!pending || document.hidden) return;
    pending = false;
    start();
  }
  document.addEventListener('visibilitychange', startWhenVisible);
  window.addEventListener('pagehide', () => {
    pending = false;
    fog.querySelectorAll('.fog-spot').forEach(spot => spot.remove());
    remove();
  });
  window.addEventListener('pageshow', event => {
    if (!entry && event.persisted) pending = true;
    startWhenVisible();
  });

  const variant = new URLSearchParams(location.search).get('fog');
  const palette = variant === 'a' || variant === 'c' ? variant : 'b';
  fog.dataset.palette = palette;
  const atlas = new Image();
  atlas.addEventListener('load', () => {
    try { paintPrints(); } catch (_) { /* The overlay and its deadline still run. */ }
  }, { once: true });
  // Begin generated glow atlas (fog-work/render-prints.py)
  const fingers = [
    [-118, 26, 44, 62, -14],
    [-72, -56, 46, 72, -8],
    [-14, -96, 50, 88, -3],
    [54, -72, 50, 84, 7],
    [116, 74, 54, 92, 24]
  ];
  atlas.src = 'data:image/webp;base64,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';
  // End generated glow atlas
  fog.innerHTML = '<div class="fog-spread"><div class="fog-hand"></div></div>' +
    '<div class="fog-palm"><span class="fog-mark">8AM</span><span class="fog-caption">TOP 10</span></div>';

  // The central flow is a recurving loop or a spiral. Slant, pitch, off-center
  // core and pressure vary per finger, in the same local axes as its glow.
  const flows = [
    { whorl: false, slant: -.92, coreX: .14, coreY: -.21, pitch: 2.32 },
    { whorl: true,  slant: -.38, coreX: -.12, coreY: -.08, pitch: 2.46 },
    { whorl: false, slant: 1.02, coreX: -.16, coreY: -.24, pitch: 2.55 },
    { whorl: false, slant: -.74, coreX: .18, coreY: -.11, pitch: 2.40 },
    { whorl: true,  slant: .57, coreX: .09, coreY: -.15, pitch: 2.57 }
  ];

  function smooth(lo, hi, value) {
    const t = Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
  }

  function paintRidges(index, color) {
    const [x, y, width, height, degrees] = fingers[index];
    const { whorl, slant, coreX, coreY, pitch } = flows[index];
    const density = Math.min(3, window.devicePixelRatio || 1);
    const pad = document.createElement('canvas');
    pad.className = 'fog-pad';
    pad.width = Math.ceil(width * density);
    pad.height = Math.ceil(height * density);
    pad.style.width = width + 'px';
    pad.style.height = height + 'px';
    pad.style.left = (288 + x - width / 2) + 'px';
    pad.style.top = (288 + y - height / 2) + 'px';
    pad.style.transform = 'rotate(' + degrees + 'deg)';

    const ctx = pad.getContext('2d');
    const pixels = ctx.createImageData(pad.width, pad.height);
    const tau = 2 * Math.PI;
    const side = Math.sign(slant);
    for (let row = 0; row < pad.height; row++) {
      const v = (row + .5) * 2 / pad.height - 1;
      const dy = v - coreY;
      const heel = Math.max(dy, 0);
      const bend = slant * (.16 * dy + (whorl ? .20 : .74) * heel * heel);
      const arch = whorl ? dy * (1.04 - .24 * heel) : dy - .90 * heel;
      for (let col = 0; col < pad.width; col++) {
        const u = (col + .5) * 2 / pad.width - 1;
        const edge = Math.hypot(u * (1 + .09 * v), v);
        if (edge >= 1) continue;
        const dx = u - coreX - bend + .073 * Math.sin(4.8 * v + 1.7 * u + index);
        const ry = arch + .067 * Math.sin(3.9 * u + 1.5 * v + index);
        let phase = Math.hypot(dx, ry) * width / (2 * pitch);
        if (whorl) phase += side * Math.atan2(ry, dx) / tau;

        // A ridge splits and rejoins near one shoulder, forming a small island.
        const ax = u - side * (.42 + index * .025);
        phase += (Math.atan2(v + .39, ax) - Math.atan2(v + .16, ax)) / tau;
        const ridge = smooth(-.13, .78, Math.cos(phase * tau));
        const rim = edge + .025 * Math.sin(12 * v + 5 * u + index);
        const pressure = (1 - smooth(.60, 1, rim)) *
          (.78 + .16 * Math.sin(4 * u + 2.8 * v + index) + .05 * Math.cos(10 * v - 5 * u));
        pixels.data[(row * pad.width + col) * 4 + 3] = 255 * pressure * ridge;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    // Dry pinholes and a shallow skin crease interrupt the contact with the glass.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.save();
    ctx.scale(pad.width / width, pad.height / height);
    let seed = index + 1;
    function sample() {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    ctx.fillStyle = 'rgba(0,0,0,.42)';
    ctx.beginPath();
    for (let i = 0; i < 180; i++) {
      const px = sample() * width, py = sample() * height;
      const radius = .18 + sample() * .48;
      ctx.moveTo(px + radius, py);
      ctx.ellipse(px, py, radius, radius * .72, 0, 0, tau);
    }
    ctx.fill();
    const creaseY = height * (.62 + .12 * Math.sin(index));
    ctx.strokeStyle = 'rgba(0,0,0,.53)';
    ctx.lineWidth = .62;
    ctx.beginPath();
    ctx.moveTo(width * .02, creaseY);
    ctx.quadraticCurveTo(width * .35, creaseY - 5, width * .72, creaseY - 2 - index);
    ctx.stroke();
    ctx.restore();
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, pad.width, pad.height);
    return pad;
  }

  // These small low-frequency masks carry the colored fog. Only the five
  // contact areas above need device-resolution detail. Both are painted once.
  function paintPrints() {
    if (painted) return;
    const size = atlas.naturalWidth;
    const tile = document.createElement('canvas');
    tile.width = tile.height = size;
    const ink = tile.getContext('2d');
    const style = getComputedStyle(fog);
    const colors = ['--fog-halo', '--fog-core'].map(key => style.getPropertyValue(key).trim());
    const poses = [
      ['soft', .42, palette === 'a' ? .60 : .25],
      ['bright', palette === 'a' ? .47 : .64, palette === 'a' ? .44 : .49],
      ['clear', .36, .56]
    ];
    const [soft, bright, clear] = poses.map(([name, outer, inner], row) => {
      const frame = document.createElement('canvas');
      frame.width = frame.height = size;
      frame.className = 'fog-' + name;
      const ctx = frame.getContext('2d');
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'lighter';
      colors.forEach((color, layer) => {
        ink.globalCompositeOperation = 'copy';
        ink.drawImage(atlas, 0, (row + 3 * layer) * size, size, size, 0, 0, size, size);
        ink.globalCompositeOperation = 'source-in';
        ink.fillStyle = color;
        ink.fillRect(0, 0, size, size);
        ctx.globalAlpha = layer === 0 ? outer : inner;
        ctx.drawImage(tile, 0, 0);
      });
      return frame;
    });

    const hand = fog.querySelector('.fog-hand');
    hand.append(bright, clear);
    const haze = soft.getContext('2d');
    haze.setTransform(size / 576, 0, 0, size / 576, size / 2, size / 2);
    haze.globalAlpha = .12;
    haze.imageSmoothingQuality = 'high';
    fingers.forEach(([x, y, width, height, degrees], i) => {
      const pad = paintRidges(i, colors[1]);
      hand.append(pad);
      // Downsampling integrates adjacent ridges into a faint, unfocused trace.
      haze.save();
      haze.translate(x, y);
      haze.rotate(degrees * Math.PI / 180);
      haze.drawImage(pad, -width / 2, -height / 2, width, height);
      haze.restore();
    });
    const lift = document.createElement('div');
    lift.className = 'fog-lift';
    lift.append(soft);
    hand.append(lift);
    painted = true;
    fog.classList.add('fog-painted');
    holdAfterPaint(active);
  }

  function noiseTile() {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 96;
    const ctx = tile.getContext('2d');
    const pixels = ctx.createImageData(96, 96);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const gray = Math.floor(Math.random() * 256);
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = gray;
      pixels.data[i+3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return 'url(' + tile.toDataURL() + ')';
  }
  startWhenVisible();
  try { fog.style.setProperty('--fog-noise', noiseTile()); } catch (_) { /* Optional grain. */ }
  const touches = document.createElement('div');
  touches.className = 'fog-touch-layer';
  if (entry) fog.append(touches);
  fog.addEventListener('pointerdown', e => {
    const spot = document.createElement('div');
    spot.className = 'fog-spot';
    spot.style.left = e.clientX + 'px';
    spot.style.top = e.clientY + 'px';
    (entry ? touches : fog).append(spot);
    setTimeout(() => spot.remove(), 1200);
  });

  function waitForPage(signal) {
    const ready = () => {
      if (signal.aborted) return;
      pageReady = true;
      maybeLeave(active);
    };
    if (pageReady || (entry && document.readyState === 'complete')) {
      ready();
      return;
    }
    if (entry) {
      window.addEventListener('load', ready, { once: true, signal });
      return;
    }
    function watch() {
      if (signal.aborted) return;
      const shelf = page === 'shelf';
      const container = document.getElementById(shelf ? 'shelf' : 'vwrap');
      if (!container) return;
      const observer = new MutationObserver(check);
      observer.observe(container, { childList: true, subtree: !shelf });
      signal.addEventListener('abort', () => observer.disconnect(), { once: true });
      if (!shelf) document.addEventListener('load', check, { capture: true, signal });

      function check(event) {
        if (event?.type === 'load' && event.target.tagName !== 'SCRIPT' &&
            !container.contains(event.target)) return;
        if (shelf) {
          if (!container.querySelector('.slot')) return;
        } else {
          if (!window.CKA || !window.CKL) return;
          const jackets = container.querySelectorAll('.vr .jk > .cv');
          if (jackets.length !== 5 || !Array.from(jackets).every(cover =>
            cover instanceof SVGElement || cover.naturalWidth > 0)) return;
          const discs = container.querySelectorAll('.vr .vdisc img');
          if (discs.length !== 5 || !Array.from(discs).every(disc => disc.naturalWidth > 0)) return;
        }
        observer.disconnect();
        ready();
      }
      check();
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', watch, { once: true, signal });
    } else watch();
  }
})();
