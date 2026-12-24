// Snow that settles on the tops of the cards (and of the phone's tab bar).
// Used by Snowfall.jsx.
//
// Every card on screen gets a strip of snow depths, one per 3 px along its
// top edge. Snow builds up on it the way it does on a ledge outside:
// - far more snow falls than the flakes drawn on screen, so every card gains
//   a thin layer all the time, a little more in some places than others
//   (long, gentle waves, the same each time for a card);
// - a drawn flake that comes down onto it adds a soft mound around where it
//   landed, which slumps and smooths into the layer;
// - fresh snow is loose and packs down, so a deep layer grows more slowly.
// Cards met later in the visit start with a dusting that grows with how
// long it has been snowing, so moving to another page doesn't start bare.
//
// Sweeping across a pile (a finger, or the mouse along the edge) knocks that
// part off in little clumps that fall away.
//
// Each pile is drawn on a small canvas of its own that sits ON THE PAGE, at
// the card's place in the document, not on the falling snow's canvas, which is
// fixed to the screen. A phone scrolls the page ahead of the page's scripts:
// piles redrawn on the screen each frame at "card top minus scroll" trailed
// behind their cards while scrolling. Sitting on the page, the browser moves
// them with the cards itself. They are redrawn only when the snow on them
// changes.

const COL = 3; // px of card edge per depth value
const MAX = 14; // px: the deepest a pile gets
const SLOPE = 0.8; // px per column: steeper than this and it slides
const REACH = 18; // px either side of the finger or mouse that it clears
const PAD = 2; // px of canvas above the deepest pile
const KEEP = 3000; // ms: how long the snow of a card that went away waits for the next one

const between = (a, b) => a + Math.random() * (b - a);

// How much faster snow builds up where it lands: 1 on a bare card, falling
// off as the layer gets deep and packs down.
const room = (h) => Math.max(0, 1 - h / MAX) ** 0.7;

// The gentle waves in a card's layer: a few long, overlapping swells, between
// 0.6 and 1.4 times the average.
function waves(n) {
  const parts = [0, 1, 2].map((k) => ({
    len: between(20, 60) / (k + 1), // columns
    phase: between(0, Math.PI * 2),
    size: 0.34 / (k + 1),
  }));
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 1;
    for (const p of parts) v += p.size * Math.sin((i / p.len) * Math.PI * 2 + p.phase);
    w[i] = Math.min(1.5, Math.max(0.5, v));
  }
  return w;
}

// What snow can lie on: the cards, the phone's tab bar, and boxes drawn like
// a card without the class (the season strip and news list on the home page).
const SURFACES = ".card, .bottom-nav, .bg-card.border";

// A phone has far fewer flakes falling (see flakeCount), so each one that
// lands leaves more snow, and the dusting builds up sooner.
// (The page's own width: innerWidth shrinks while an iPhone is zoomed in.)
const onPhone = () => document.documentElement.clientWidth < 640;

// How long it has been snowing in this tab, so the dusting can grow with it.
const STARTED_KEY = "nabs_snow_since";
function snowingFor() {
  try {
    let since = Number(sessionStorage.getItem(STARTED_KEY));
    if (!since) {
      since = Date.now();
      sessionStorage.setItem(STARTED_KEY, String(since));
    }
    return (Date.now() - since) / 1000;
  } catch {
    return 0;
  }
}

function layer(position) {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.className = "snow-piles";
  Object.assign(el.style, {
    position,
    left: "0",
    top: "0",
    // No size of its own, and nothing cut off: Safari on the iPhone clips
    // both ways when only the sides are set to clip, which hid all the snow.
    // Snow that would stick out past the screen's side (and make a phone
    // widen the page) is kept off in measure() and track() instead.
    width: "0",
    height: "0",
    overflow: "visible",
    pointerEvents: "none",
    zIndex: "20", // like the falling snow: under the menu bar and every dialog
  });
  document.body.appendChild(el);
  return el;
}

// look: colours (see Snowfall.jsx); getDpr: the screen's pixel ratio now.
export function createPiles(look, getDpr) {
  const depths = new WeakMap(); // card -> Float32Array, kept between measures
  const swells = new WeakMap(); // card -> its waves, kept between measures
  let lastMeasure = 0;
  const pictures = new WeakMap(); // card -> its canvas
  const onPage = layer("absolute"); // cards: scroll with the page
  const onScreen = layer("fixed"); // the tab bar: fixed like it
  let surfaces = [];
  let chunks = [];
  let lost = []; // surfaces whose card went away a moment ago

  // Switching a tab often puts a new card exactly where the old one was. To
  // whoever looks at it that is the same card, so it takes over the snow (and
  // its picture, which never leaves the page then). Not on another page.
  function heir(el, fixed, top, left, width) {
    // The nearest one: a list below the game moves a little with its height.
    const off = (s) => Math.abs(s.top - top);
    const s = lost
      .filter((s) =>
        s.fixed === fixed && s.path === window.location.pathname && off(s) < 160 && Math.abs(s.left - left) < 12 &&
        Math.min(s.width, width) > Math.max(s.width, width) * 0.4)
      .sort((a, b) => off(a) - off(b))[0];
    if (!s) return null;
    lost.splice(lost.indexOf(s), 1);
    depths.set(el, s.h);
    swells.set(el, s.wave);
    pictures.set(el, s.canvas);
    return s;
  }

  // Where the page's top left corner is on the screen right now. Taken from the
  // layer the snow lies on, not from window.scrollY: zoomed in with two fingers
  // an iPhone counts the scroll from the zoomed part and the cards' places from
  // the whole screen, and snow placed with both lands beside its card.
  let page = { x: 0, y: 0 };
  function locate() {
    const r = onPage.getBoundingClientRect();
    page = { x: r.left, y: r.top };
    return page;
  }

  function place(s) {
    let c = pictures.get(s.el);
    if (!c) {
      c = document.createElement("canvas");
      c.style.position = "absolute";
      pictures.set(s.el, c);
    }
    const parent = s.fixed ? onScreen : onPage;
    if (c.parentNode !== parent) parent.appendChild(c);
    const dpr = getDpr();
    const w = Math.round(s.width * dpr);
    const h = Math.round((MAX + PAD + 1) * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      c.style.width = `${s.width}px`;
      c.style.height = `${MAX + PAD + 1}px`;
      s.dirty = true;
    }
    s.canvas = c;
    move(s);
  }

  // The canvas's bottom edge is the card's top edge (plus the 1 px the snow
  // tucks over its border).
  function move(s) {
    s.canvas.style.transform = `translate(${s.left}px, ${s.top - MAX - PAD}px)`;
  }

  function paint(s) {
    const c = s.canvas;
    const ctx = c.getContext("2d");
    const dpr = getDpr();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, s.width, MAX + PAD + 1);
    const base = MAX + PAD + 0.5;
    const n = s.n;
    let deepest = 0;
    for (let i = 0; i < n; i++) deepest = Math.max(deepest, s.h[i]);
    if (deepest < 0.25) return;

    // The layer's surface, one point per column. At the ends of a card the
    // snow rounds off like a cushion: the deeper it is, the wider the curve.
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const end = Math.min(i, n - 1 - i) + 0.5;
      const reach = Math.min(n / 2, 1.5 + s.h[i] / COL + 1);
      const t = Math.min(1, end / reach);
      ys[i] = base - s.h[i] * Math.sqrt(1 - (1 - t) * (1 - t));
    }
    const xAt = (i) => i * COL + COL / 2;
    // A smooth curve through the points (each column's point is a control
    // point, the curve passes halfway between neighbours).
    const surface = () => {
      ctx.moveTo(0, base);
      ctx.lineTo(xAt(0), ys[0]);
      for (let i = 1; i < n; i++) {
        ctx.quadraticCurveTo(xAt(i - 1), ys[i - 1], (xAt(i - 1) + xAt(i)) / 2, (ys[i - 1] + ys[i]) / 2);
      }
      ctx.lineTo(xAt(n - 1), ys[n - 1]);
      ctx.lineTo(s.width, base);
    };

    ctx.beginPath();
    surface();
    ctx.closePath();
    // Bright on top where the light falls, a cool shadow low down where the
    // snow meets the card.
    const grad = ctx.createLinearGradient(0, base - deepest, 0, base);
    grad.addColorStop(0, look.top);
    grad.addColorStop(0.55, look.middle);
    grad.addColorStop(1, look.bottom);
    ctx.fillStyle = grad;
    ctx.fill();

    // A fine grain of small shadows in the snow, so it doesn't read as a
    // flat white shape. The same for a card every time it is drawn.
    if (deepest > 2) {
      ctx.save();
      ctx.clip();
      ctx.fillStyle = look.grain;
      let seed = n * 9301 + 49297;
      const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
      for (let k = 0; k < n * 0.3; k++) {
        const i = Math.floor(rnd() * n);
        const depth = base - ys[i];
        if (depth < 2) continue;
        ctx.fillRect(xAt(i) + rnd() * COL - COL / 2, ys[i] + 1 + rnd() * (depth - 1), 0.8, 0.8);
      }
      ctx.restore();
    }

    // The light catching the top of the snow.
    ctx.beginPath();
    ctx.moveTo(xAt(0), ys[0]);
    for (let i = 1; i < n; i++) {
      ctx.quadraticCurveTo(xAt(i - 1), ys[i - 1], (xAt(i - 1) + xAt(i)) / 2, (ys[i - 1] + ys[i]) / 2);
    }
    ctx.strokeStyle = look.edge || look.shine;
    ctx.lineWidth = look.edge ? 1 : 0.8;
    ctx.stroke();
  }

  // Sticking out past the side of the page.
  const offSide = (r, vw) => r.left - page.x < -1 || r.right - page.x > vw + 1;

  // Which cards are on or near the screen, and where on the page. Twice a
  // second and when the page changes size: cards don't move on the page while
  // it scrolls, only when something above them grows or a new page opens.
  function measure() {
    const { clientWidth: vw, clientHeight: vh } = document.documentElement;
    locate();
    const screen = onScreen.getBoundingClientRect();
    // A light dusting from the start, up to 3 px after a few minutes (sooner
    // on a phone).
    const dusting = Math.min(3, 1 + snowingFor() / (onPhone() ? 60 : 150));
    // The snow that falls between two measures: about 5 px in ten minutes on
    // a bare card (twice that on a phone, where fewer flakes are drawn).
    const now = performance.now();
    const dt = lastMeasure ? Math.min(1, (now - lastMeasure) / 1000) : 0;
    lastMeasure = now;
    const fall = dt * (onPhone() ? 0.017 : 0.0085);
    const next = [];
    lost = lost.filter((s) => now - s.lostAt < KEEP);
    for (const s of surfaces) {
      if (s.el.isConnected || !s.canvas) continue;
      s.lostAt = now;
      lost.push(s);
    }
    for (const el of document.querySelectorAll(SURFACES)) {
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 24 || r.bottom < -400 || r.top > vh + 400) continue;
      if (el.closest('[role="dialog"], .nav-sheet')) continue;
      const fixed = el.classList.contains("bottom-nav");
      // Not on boxes that don't fit on the screen side to side (in a row that
      // scrolls sideways): their snow would stick out past the edge.
      if (!fixed && offSide(r, vw)) continue;
      // Not on pop-ups, tooltips or bars that stay put while the page scrolls.
      if (!fixed && /fixed|sticky|absolute/.test(getComputedStyle(el).position)) continue;
      // Off the rounded corners (the tab bar is a pill: well in from its ends).
      const inset = fixed ? 30 : 8;
      const width = Math.floor(r.width - 2 * inset);
      const n = Math.max(2, Math.floor(width / COL));
      const top = r.top - (fixed ? screen.top : page.y);
      const left = r.left - (fixed ? screen.left : page.x) + inset;
      const from = depths.has(el) ? null : heir(el, fixed, top, left, width);
      let h = depths.get(el);
      let wave = swells.get(el);
      if (!h || h.length !== n) {
        const old = h;
        wave = waves(n);
        swells.set(el, wave);
        h = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          // Another width: as much as fits of the snow, not squeezed or stretched.
          h[i] = old && i < old.length ? old[i] : dusting * wave[i];
        }
        depths.set(el, h);
      }
      if (fall > 0 && !fixed) {
        for (let i = 0; i < n; i++) h[i] = Math.min(MAX, h[i] + fall * wave[i] * room(h[i]));
      }
      const prev = surfaces.find((s) => s.el === el) || from;
      // A section that slides and fades in as it scrolls into view (.reveal,
      // see useScrollReveal) or with the page: its snow follows it.
      const moving = el.closest(".reveal, .cascade > *, .page-in, .content-in");
      const s = {
        el,
        fixed,
        // Page position for cards, screen position for the tab bar.
        top,
        left,
        width,
        n,
        h,
        wave,
        path: window.location.pathname,
        busy: prev ? prev.busy : true,
        dirty: !prev || !!from || fall > 0,
        inset,
        moving,
        fade: prev ? prev.fade : 1,
      };
      place(s);
      s.canvas.style.opacity = String(s.fade);
      next.push(s);
      if (next.length >= 40) break;
    }
    // Cards no longer around take their snow off the page with them.
    for (const s of surfaces) if (!next.some((t) => t.canvas === s.canvas)) s.canvas?.remove();
    surfaces = next;
  }

  // Every frame, for the cards on screen: if a card has moved on the page
  // (it is sliding in, or something above it changed), its snow goes with it
  // in the same frame, and fades in with it. Reading their places first and
  // moving the snow after keeps it to one layout per frame. A card's place on
  // the page doesn't change while the page scrolls, so this costs nothing then.
  function track(vh) {
    // A card or a row of buttons went away: look again now, not at the next
    // measure, or its snow would hang in the air for up to half a second.
    if (surfaces.some((s) => !s.el.isConnected)) measure();
    const vw = document.documentElement.clientWidth;
    const seen = [];
    for (const s of surfaces) {
      if (s.fixed || !s.canvas) continue;
      const y0 = s.top + page.y;
      if (y0 < -60 || y0 > vh + 60) continue;
      const r = s.el.getBoundingClientRect();
      // Scrolled sideways off the screen since the last measure: hide its
      // snow until then.
      if (offSide(r, vw)) {
        s.canvas.style.display = "none";
        continue;
      }
      if (s.canvas.style.display) s.canvas.style.display = "";
      const fade = s.moving ? Number(getComputedStyle(s.moving).opacity) : 1;
      seen.push([s, r.top - page.y, r.left - page.x + s.inset, fade]);
    }
    for (const [s, top, left, fade] of seen) {
      if (Math.abs(top - s.top) > 0.1 || Math.abs(left - s.left) > 0.1) {
        s.top = top;
        s.left = left;
        move(s);
      }
      if (Math.abs(fade - s.fade) > 0.01) {
        s.fade = fade;
        s.canvas.style.opacity = String(fade);
      }
    }
  }

  // Where a card's top edge is on the screen right now.
  const edgeY = (s) => (s.fixed ? s.top : s.top + page.y);
  const edgeX = (s) => (s.fixed ? s.left : s.left + page.x);

  // A flake moved from prevY to y this frame. Did it come down on a card?
  function land(f, prevY, navH) {
    for (const s of surfaces) {
      const x = f.x - edgeX(s);
      if (x < 0 || x >= s.width) continue;
      const y0 = edgeY(s);
      if (y0 < navH) continue; // under the menu bar: out of sight
      const i = Math.min(s.n - 1, Math.floor(x / COL));
      const top = y0 - s.h[i];
      if (prevY > top || f.y < top) continue;
      // Its snow goes in a soft, rounded mound around where it landed.
      const amount = f.size * (onPhone() ? 1.4 : 0.6);
      const spread = Math.max(2, Math.round((f.size * 2) / COL));
      let total = 0;
      for (let k = -spread; k <= spread; k++) total += 1 + Math.cos((Math.PI * k) / (spread + 1));
      for (let k = -spread; k <= spread; k++) {
        const j = i + k;
        if (j < 0 || j >= s.n) continue;
        const share = (1 + Math.cos((Math.PI * k) / (spread + 1))) / total;
        s.h[j] = Math.min(MAX, s.h[j] + amount * share * room(s.h[j]));
      }
      s.busy = true;
      s.dirty = true;
      return true;
    }
    return false;
  }

  // Let steep piles slide until they rest, like settled snow, and redraw the
  // piles that changed.
  function settle() {
    for (const s of surfaces) {
      if (s.busy) {
        let moved = false;
        const h = s.h;
        for (let i = 0; i < s.n - 1; i++) {
          const d = h[i] - h[i + 1];
          // Steeper than snow can stand: it slides down.
          let m = d > SLOPE || d < -SLOPE ? (Math.abs(d) - SLOPE) * 0.25 * Math.sign(d) : 0;
          // And loose snow slumps a little, so fresh mounds soften into the
          // layer instead of staying as bumps.
          m += d * 0.035;
          if (Math.abs(m) > 0.004) {
            h[i] -= m;
            h[i + 1] += m;
            moved = true;
          }
        }
        s.busy = moved;
        if (moved) s.dirty = true;
      }
      if (s.dirty && s.canvas) {
        paint(s);
        s.dirty = false;
      }
    }
  }

  // A finger or the mouse at (x, y) on the screen, moving by (vx, vy) px/s.
  function sweep(x, y, vx, vy) {
    for (const s of surfaces) {
      const y0 = edgeY(s);
      if (y < y0 - MAX - 22 || y > y0 + 16) continue;
      const left = edgeX(s);
      const from = Math.max(0, Math.floor((x - REACH - left) / COL));
      const to = Math.min(s.n - 1, Math.floor((x + REACH - left) / COL));
      for (let i = from; i <= to; i++) {
        const gone = s.h[i] * 0.9;
        if (gone < 0.3) continue;
        s.h[i] -= gone;
        s.busy = true;
        s.dirty = true;
        // Every bit knocked off flies a little way and drops.
        if (chunks.length < 240 && Math.random() < 0.35 + gone / 8) {
          chunks.push({
            x: left + i * COL,
            y: y0 - s.h[i] - gone / 2,
            vx: vx * 0.35 + between(-40, 40),
            vy: Math.min(0, vy * 0.2) - between(40, 140),
            size: between(2.5, 3 + gone * 0.6),
            life: 0,
          });
        }
      }
    }
  }

  // Knocked-off clumps: up, over and down, fading as they go. These are on the
  // falling snow's canvas: they are in the air, not on the page.
  function drawChunks(ctx, dt, vh, stamp) {
    if (!chunks.length) return;
    const keep = [];
    for (const c of chunks) {
      c.life += dt;
      c.vy += 700 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      if (c.life > 1.6 || c.y > vh + 10) continue;
      ctx.globalAlpha = Math.max(0, 1 - c.life / 1.6) * look.chunk;
      stamp(c.x, c.y, c.size);
      keep.push(c);
    }
    ctx.globalAlpha = 1;
    chunks = keep;
  }

  function destroy() {
    onPage.remove();
    onScreen.remove();
  }

  return { locate, measure, track, land, settle, sweep, drawChunks, destroy };
}
