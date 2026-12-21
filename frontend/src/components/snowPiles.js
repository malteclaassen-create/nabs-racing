// Snow that settles on the tops of the cards (and of the phone's tab bar),
// drawn on the snowfall's canvas (see Snowfall.jsx).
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

const COL = 3; // px of card edge per depth value
const MAX = 14; // px: the deepest a pile gets
const SLOPE = 0.8; // px per column: steeper than this and it slides
const REACH = 18; // px either side of the finger or mouse that it clears

const between = (a, b) => a + Math.random() * (b - a);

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

export function createPiles() {
  const depths = new WeakMap(); // element -> Float32Array, kept between measures
  let surfaces = [];
  let chunks = [];

  // Which cards are on or near the screen, and where. Done twice a second,
  // not every frame: positions in between follow from the scroll position.
  function measure() {
    const vh = window.innerHeight;
    const scrollY = window.scrollY;
    const dusting = Math.min(3, snowingFor() / 100); // 3 px after five minutes
    const next = [];
    for (const el of document.querySelectorAll(".card, .bottom-nav")) {
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 24 || r.bottom < -100 || r.top > vh + 300) continue;
      if (el.closest('[role="dialog"], .nav-sheet')) continue;
      const fixed = el.classList.contains("bottom-nav");
      // Off the rounded corners (the tab bar is a pill: well in from its ends).
      const inset = fixed ? 30 : 8;
      const width = r.width - 2 * inset;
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
      next.push({ el, fixed, top: fixed ? r.top : r.top + scrollY, left: r.left + inset, width, n, h, busy: true });
      if (next.length >= 40) break;
    }
    surfaces = next;
  }

  const edgeY = (s, scrollY) => (s.fixed ? s.top : s.top - scrollY);

  // A flake moved from prevY to y this frame. Did it come down on a card?
  function land(f, prevY, scrollY, navH) {
    for (const s of surfaces) {
      const x = f.x - s.left;
      if (x < 0 || x >= s.width) continue;
      const y0 = edgeY(s, scrollY);
      if (y0 < navH) continue; // under the menu bar: out of sight
      const i = Math.min(s.n - 1, Math.floor(x / COL));
      const top = y0 - s.h[i];
      if (prevY > top || f.y < top) continue;
      // Its snow goes in a little heap around where it landed.
      const amount = f.size * 0.6;
      const spread = Math.max(1, Math.round((f.size * 0.9) / COL));
      for (let k = -spread; k <= spread; k++) {
        const j = i + k;
        if (j < 0 || j >= s.n) continue;
        s.h[j] = Math.min(MAX, s.h[j] + amount * (1 - Math.abs(k) / (spread + 1)) / spread);
      }
      s.busy = true;
      return true;
    }
    return false;
  }

  // Let steep piles slide until they rest, like settled snow.
  function settle() {
    for (const s of surfaces) {
      if (!s.busy) continue;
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
    }
  }

  // A finger or the mouse at (x, y), moving by (vx, vy) px per second.
  function sweep(x, y, vx, vy, scrollY) {
    for (const s of surfaces) {
      const y0 = edgeY(s, scrollY);
      if (y < y0 - MAX - 22 || y > y0 + 16) continue;
      const from = Math.max(0, Math.floor((x - REACH - s.left) / COL));
      const to = Math.min(s.n - 1, Math.floor((x + REACH - s.left) / COL));
      for (let i = from; i <= to; i++) {
        const gone = s.h[i] * 0.9;
        if (gone < 0.3) continue;
        s.h[i] -= gone;
        s.busy = true;
        // Every bit knocked off flies a little way and drops.
        if (chunks.length < 240 && Math.random() < 0.35 + gone / 8) {
          chunks.push({
            x: s.left + i * COL,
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

  function draw(ctx, dt, scrollY, vh, look, stamp) {
    for (const s of surfaces) {
      if (!s.el.isConnected) continue;
      const y0 = edgeY(s, scrollY);
      if (y0 < -MAX || y0 > vh + MAX) continue;
      let any = false;
      for (let i = 0; i < s.n; i++) if (s.h[i] > 0.25) { any = true; break; }
      if (!any) continue;
      // Snow rounds off at the ends of a card instead of stopping square.
      ctx.beginPath();
      ctx.moveTo(s.left, y0 + 0.5);
      for (let i = 0; i < s.n; i++) {
        const end = Math.min(i, s.n - 1 - i);
        const taper = end >= 4 ? 1 : (end + 1) / 5;
        ctx.lineTo(s.left + i * COL + COL / 2, y0 + 0.5 - s.h[i] * taper);
      }
      ctx.lineTo(s.left + s.width, y0 + 0.5);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, y0 - MAX, 0, y0);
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

    // Knocked-off clumps: up, over and down, fading as they go.
    if (chunks.length) {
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
  }

  return { measure, land, settle, sweep, draw };
}
