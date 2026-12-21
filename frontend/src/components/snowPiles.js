// Snow that settles on the tops of the cards (and of the phone's tab bar).
// Used by Snowfall.jsx.
//
// Every card on screen gets a strip of snow depths, one per 3 px along its
// top edge. A falling flake that comes down onto it stays there: its snow is
// added around where it landed and slides sideways until the pile is no
// steeper than settled snow. So it builds up the longer the page is open.
// Cards met later in the visit start with a light dusting that grows with how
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

const between = (a, b) => a + Math.random() * (b - a);

// What snow can lie on: the cards, the phone's tab bar, and boxes drawn like
// a card without the class (the season strip and news list on the home page).
const SURFACES = ".card, .bottom-nav, .bg-card.border";

// A phone has far fewer flakes falling (see flakeCount), so each one that
// lands leaves more snow, and the dusting builds up sooner.
const onPhone = () => window.innerWidth < 640;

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
    // As wide as the page and cut off at its sides: snow must never stick out
    // past the screen's edge, or a phone makes the page wider and zooms out.
    width: "100%",
    height: "0",
    overflowX: "clip",
    overflowY: "visible",
    pointerEvents: "none",
    zIndex: "20", // like the falling snow: under the menu bar and every dialog
  });
  document.body.appendChild(el);
  return el;
}

// look: colours (see Snowfall.jsx); getDpr: the screen's pixel ratio now.
export function createPiles(look, getDpr) {
  const depths = new WeakMap(); // card -> Float32Array, kept between measures
  const pictures = new WeakMap(); // card -> its canvas
  const onPage = layer("absolute"); // cards: scroll with the page
  const onScreen = layer("fixed"); // the tab bar: fixed like it
  let surfaces = [];
  let chunks = [];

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
    let any = false;
    for (let i = 0; i < s.n; i++) if (s.h[i] > 0.25) { any = true; break; }
    if (!any) return;
    // Snow rounds off at the ends of a card instead of stopping square.
    ctx.beginPath();
    ctx.moveTo(0, base);
    for (let i = 0; i < s.n; i++) {
      const end = Math.min(i, s.n - 1 - i);
      const taper = end >= 4 ? 1 : (end + 1) / 5;
      ctx.lineTo(i * COL + COL / 2, base - s.h[i] * taper);
    }
    ctx.lineTo(s.width, base);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, PAD, 0, base);
    grad.addColorStop(0, look.top);
    grad.addColorStop(1, look.bottom);
    ctx.fillStyle = grad;
    ctx.fill();
    if (look.edge) {
      ctx.strokeStyle = look.edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // Which cards are on or near the screen, and where on the page. Twice a
  // second and when the page changes size: cards don't move on the page while
  // it scrolls, only when something above them grows or a new page opens.
  function measure() {
    const vh = window.innerHeight;
    const scrollY = window.scrollY;
    const scrollX = window.scrollX;
    const vw = document.documentElement.clientWidth;
    // A light dusting from the start, up to 3 px after a few minutes (sooner
    // on a phone).
    const dusting = Math.min(3, 1 + snowingFor() / (onPhone() ? 60 : 150));
    const next = [];
    for (const el of document.querySelectorAll(SURFACES)) {
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 24 || r.bottom < -400 || r.top > vh + 400) continue;
      if (el.closest('[role="dialog"], .nav-sheet')) continue;
      const fixed = el.classList.contains("bottom-nav");
      // Not on boxes that don't fit on the screen side to side (in a row that
      // scrolls sideways): their snow would stick out past the edge.
      if (!fixed && (r.left < -1 || r.right > vw + 1)) continue;
      // Not on pop-ups, tooltips or bars that stay put while the page scrolls.
      if (!fixed && /fixed|sticky|absolute/.test(getComputedStyle(el).position)) continue;
      // Off the rounded corners (the tab bar is a pill: well in from its ends).
      const inset = fixed ? 30 : 8;
      const width = Math.floor(r.width - 2 * inset);
      const n = Math.max(2, Math.floor(width / COL));
      let h = depths.get(el);
      if (!h || h.length !== n) {
        const old = h;
        h = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          h[i] = old ? old[Math.floor((i / n) * old.length)] : dusting * between(0.6, 1);
        }
        depths.set(el, h);
      }
      const prev = surfaces.find((s) => s.el === el);
      // A section that slides and fades in as it scrolls into view (.reveal,
      // see useScrollReveal) or with the page: its snow follows it.
      const moving = el.closest(".reveal, .cascade > *, .page-in, .content-in");
      const s = {
        el,
        fixed,
        // Page position for cards, screen position for the tab bar.
        top: fixed ? r.top : r.top + scrollY,
        left: fixed ? r.left + inset : r.left + scrollX + inset,
        width,
        n,
        h,
        busy: prev ? prev.busy : true,
        dirty: !prev,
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
    for (const s of surfaces) if (!next.some((t) => t.el === s.el)) s.canvas?.remove();
    surfaces = next;
  }

  // Every frame, for the cards on screen: if a card has moved on the page
  // (it is sliding in, or something above it changed), its snow goes with it
  // in the same frame, and fades in with it. Reading their places first and
  // moving the snow after keeps it to one layout per frame. A card's place on
  // the page doesn't change while the page scrolls, so this costs nothing then.
  function track(scrollY, vh) {
    const scrollX = window.scrollX;
    const vw = document.documentElement.clientWidth;
    const seen = [];
    for (const s of surfaces) {
      if (s.fixed || !s.canvas) continue;
      const y0 = s.top - scrollY;
      if (y0 < -60 || y0 > vh + 60) continue;
      const r = s.el.getBoundingClientRect();
      // Scrolled sideways off the screen since the last measure: hide its
      // snow until then.
      if (r.left < -1 || r.right > vw + 1) {
        s.canvas.style.display = "none";
        continue;
      }
      if (s.canvas.style.display) s.canvas.style.display = "";
      const fade = s.moving ? Number(getComputedStyle(s.moving).opacity) : 1;
      seen.push([s, r.top + scrollY, r.left + scrollX + s.inset, fade]);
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
  const edgeY = (s, scrollY) => (s.fixed ? s.top : s.top - scrollY);
  const edgeX = (s) => (s.fixed ? s.left : s.left - window.scrollX);

  // A flake moved from prevY to y this frame. Did it come down on a card?
  function land(f, prevY, scrollY, navH) {
    for (const s of surfaces) {
      const x = f.x - edgeX(s);
      if (x < 0 || x >= s.width) continue;
      const y0 = edgeY(s, scrollY);
      if (y0 < navH) continue; // under the menu bar: out of sight
      const i = Math.min(s.n - 1, Math.floor(x / COL));
      const top = y0 - s.h[i];
      if (prevY > top || f.y < top) continue;
      // Its snow goes in a little heap around where it landed.
      const amount = f.size * (onPhone() ? 1.4 : 0.6);
      const spread = Math.max(1, Math.round((f.size * 0.9) / COL));
      for (let k = -spread; k <= spread; k++) {
        const j = i + k;
        if (j < 0 || j >= s.n) continue;
        s.h[j] = Math.min(MAX, s.h[j] + (amount * (1 - Math.abs(k) / (spread + 1))) / spread);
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
          if (d > SLOPE || d < -SLOPE) {
            const m = (Math.abs(d) - SLOPE) * 0.25 * Math.sign(d);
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
  function sweep(x, y, vx, vy, scrollY) {
    for (const s of surfaces) {
      const y0 = edgeY(s, scrollY);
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

  return { measure, track, land, settle, sweep, drawChunks, destroy };
}
