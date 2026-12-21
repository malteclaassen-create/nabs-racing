// The pictures the snow is drawn with (see Snowfall.jsx). Each is painted once
// onto a small off-screen canvas, then stamped for every flake on every frame,
// which is far cheaper than drawing gradients and crystal arms over and over.
//
// Painted at the size they are shown, in screen pixels, not shrunk from one
// big picture: shrinking a 64 px picture to a 2 px flake makes its brightness
// jump by up to three quarters from one frame to the next as it moves, and the
// far flakes flickered on ordinary (1x) screens.
//
//   soft    a round flake with a soft edge, for far and middle flakes
//   bokeh   a big out-of-focus blur, for the few that pass right in front
//   crystal a six-armed snow crystal, for the near flakes; a few designs

function canvas(SIZE) {
  const c = document.createElement("canvas");
  c.width = SIZE;
  c.height = SIZE;
  return c;
}

export function softSprite(rgb, SIZE) {
  const c = canvas(SIZE);
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(SIZE / 2, SIZE / 2, 0, SIZE / 2, SIZE / 2, SIZE / 2);
  grad.addColorStop(0, `rgba(${rgb}, 1)`);
  grad.addColorStop(0.35, `rgba(${rgb}, 0.85)`);
  grad.addColorStop(0.7, `rgba(${rgb}, 0.25)`);
  grad.addColorStop(1, `rgba(${rgb}, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);
  return c;
}

export function bokehSprite(rgb, SIZE) {
  const c = canvas(SIZE);
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(SIZE / 2, SIZE / 2, 0, SIZE / 2, SIZE / 2, SIZE / 2);
  grad.addColorStop(0, `rgba(${rgb}, 0.7)`);
  grad.addColorStop(0.55, `rgba(${rgb}, 0.5)`);
  grad.addColorStop(0.8, `rgba(${rgb}, 0.18)`);
  grad.addColorStop(1, `rgba(${rgb}, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);
  return c;
}

// A six-armed crystal. `design` picks how the arms branch: plain plates with
// short side branches, ferny ones with many, or stubby ones with a wide
// middle. Real flakes are all different, but at a few pixels across three
// designs turned every which way are plenty.
// Painted at twice the size it is shown: it turns every frame, and a picture
// turned and halved stays clean where one turned at its own size goes soft.
export function crystalSprite(rgb, design, SIZE) {
  const c = canvas(SIZE);
  const g = c.getContext("2d");
  const mid = SIZE / 2;
  const arm = SIZE * 0.42;
  g.translate(mid, mid);
  g.strokeStyle = `rgba(${rgb}, 0.95)`;
  g.fillStyle = `rgba(${rgb}, 0.9)`;
  g.lineCap = "round";
  g.shadowColor = `rgba(${rgb}, 0.8)`;
  g.shadowBlur = Math.max(0.5, SIZE / 21);

  const branches = [
    [[0.45, 0.28], [0.72, 0.18]], // plate: two pairs, short
    [[0.3, 0.3], [0.5, 0.26], [0.68, 0.2], [0.84, 0.12]], // fern: four pairs
    [[0.38, 0.36], [0.66, 0.24]], // stubby: two pairs, long
  ][design % 3];

  for (let k = 0; k < 6; k++) {
    g.save();
    g.rotate((k * Math.PI) / 3);
    g.lineWidth = SIZE / 18;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -arm);
    g.stroke();
    g.lineWidth = SIZE / 26;
    for (const [at, len] of branches) {
      const y = -arm * at;
      const l = arm * len;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(-l * Math.sin(Math.PI / 3), y - l * Math.cos(Math.PI / 3));
      g.moveTo(0, y);
      g.lineTo(l * Math.sin(Math.PI / 3), y - l * Math.cos(Math.PI / 3));
      g.stroke();
    }
    g.restore();
  }
  // The little hexagonal plate in the middle.
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + Math.PI / 6;
    const r = design === 2 ? SIZE * 0.13 : SIZE * 0.08;
    g[k ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  return c;
}
