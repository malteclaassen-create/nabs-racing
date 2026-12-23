import { CIRCUITS } from "../data/circuits.js";

// ---------------------------------------------------------------------------
// The pictures on the cards of /games, drawn here so there is nothing to load.
// They never change and say nothing about today's answers: always Suzuka on
// Guess the Track and always Interlagos on Draw the Track.
// ---------------------------------------------------------------------------

const PINK = "#f9a8c9";
const CAR = "#ec5f98";
const NIGHT = "#0c1424";

function Frame({ children, back = NIGHT }) {
  return (
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-hidden="true">
      <rect width="320" height="180" fill={back} />
      {children}
    </svg>
  );
}

// A helmet with its visor shut, and nobody's name on it.
function DriverCover() {
  return (
    <Frame>
      <g fill="#16213a">
        <path d="M0,0 H70 L20,180 H0 Z" />
        <path d="M250,0 H320 V180 H200 Z" />
      </g>
      <g transform="translate(160 92)">
        <path d="M-58,62 Q-62,78 -84,92 H84 Q62,78 58,62 Z" fill="#1d2a45" />
        <path d="M-60,14 C-62,-40 -34,-68 4,-68 C44,-68 66,-38 64,6 L60,44 C58,58 48,64 34,64 H-34 C-50,64 -58,54 -59,40 Z" fill={CAR} />
        <path d="M-52,-26 C-40,-54 -20,-68 4,-68 C30,-68 48,-56 57,-32 C24,-44 -18,-42 -52,-26 Z" fill="#f4f6fa" />
        <path d="M-48,-12 C-18,-26 34,-28 63,-14 L61,20 C36,30 -10,30 -44,20 Z" fill="#0b0f18" />
        <path d="M-40,-8 C-16,-18 10,-21 30,-20 L14,-4 C-6,-5 -24,-2 -41,3 Z" fill="#ffffff" opacity="0.12" />
        <path d="M-30,42 H26" stroke="#0b0f18" strokeWidth="5" strokeLinecap="round" opacity="0.55" />
        <text x="8" y="17" textAnchor="middle" fontSize="38" fontWeight="800" fill={PINK} className="font-display">
          ?
        </text>
      </g>
    </Frame>
  );
}

// The lap as the game shows it at first: a piece from the start line on.
function TrackCover() {
  const { path } = CIRCUITS.Suzuka;
  return (
    <Frame>
      <g transform="translate(35 16) scale(2.5)" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} stroke="#33425f" strokeWidth="1" strokeDasharray="0.1 2.4" />
        <path d={path} pathLength="100" stroke="#f4f6fa" strokeWidth="2.4" strokeDasharray="42 100" />
      </g>
    </Frame>
  );
}

function LightsCover() {
  return (
    <Frame back="#0a0e18">
      <rect y="30" width="320" height="7" fill="#1c2740" />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i} transform={`translate(${44 + i * 58} 0)`}>
          <rect x="-3" y="34" width="6" height="16" fill="#1c2740" />
          <rect x="-23" y="48" width="46" height="96" rx="6" fill="#020409" stroke="#1c2740" />
          {[74, 118].map((y) => (
            <g key={y}>
              <circle cy={y} r="26" fill="#ff2d3f" opacity="0.16" />
              <circle cy={y} r="17" fill="#ff2d3f" />
              <circle cx="-5" cy={y - 6} r="5" fill="#ffffff" opacity="0.35" />
            </g>
          ))}
        </g>
      ))}
    </Frame>
  );
}

// The circuit in grey and somebody's try at it on top.
const TRY = (CIRCUITS.Interlagos.path.match(/-?[\d.]+,-?[\d.]+/g) || [])
  .map((p) => p.split(",").map(Number))
  .map(([x, y]) => `${(x + Math.sin(y / 9) * 2.6 + 1).toFixed(1)},${(y + Math.sin(x / 8) * 2.4).toFixed(1)}`);

function DrawCover() {
  return (
    <Frame>
      <g stroke="#16213a">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
          <path key={i} d={`M${i * 32},0 V180`} />
        ))}
        {[1, 2, 3, 4, 5].map((i) => (
          <path key={i} d={`M0,${i * 32 - 6} H320`} />
        ))}
      </g>
      <g transform="translate(102 6) scale(1.68)" fill="none" strokeLinejoin="round" strokeLinecap="round">
        <path d={CIRCUITS.Interlagos.path} stroke="#4a5b7d" strokeWidth="4.5" />
        <path d={`M${TRY.join(" L")} Z`} stroke={PINK} strokeWidth="2" />
      </g>
    </Frame>
  );
}

// The car from the game on its way down (BillionScene.jsx draws the real one).
function BillionCover() {
  return (
    <Frame back="#0b305a">
      <defs>
        <linearGradient id="billion-sea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2680b2" />
          <stop offset="0.45" stopColor="#0f4478" />
          <stop offset="1" stopColor="#040d20" />
        </linearGradient>
      </defs>
      <rect width="320" height="34" fill="#bfe0f2" />
      <g fill="#dcc3aa">
        {[96, 118, 142, 166, 232, 254, 280, 302].map((x, i) => (
          <rect key={x} x={x} y={34 - 12 - ((i * 7) % 11)} width="18" height="26" />
        ))}
      </g>
      <rect y="32" width="320" height="148" fill="url(#billion-sea)" />
      <rect y="22" width="78" height="76" fill="#4b5872" opacity="0.9" />
      <path d="M0,24 H78" stroke="#f4f6fa" strokeWidth="5" />
      <path d="M0,24 H78" stroke="#e0263a" strokeWidth="5" strokeDasharray="10 10" />
      <g stroke="#ffffff" strokeDasharray="6 5" opacity="0.45">
        <path d="M0,82 H320" />
      </g>
      <path d="M0,154 H320" stroke="#ffd24a" strokeWidth="2" strokeDasharray="6 5" />
      <g fill="none" stroke="#d6ecff" opacity="0.7">
        <circle cx="146" cy="84" r="5" />
        <circle cx="156" cy="66" r="3.5" />
        <circle cx="143" cy="54" r="2.5" />
      </g>
      <g transform="translate(178 116) rotate(22) scale(1.05)">
        <path d="M-51,-19 h5 v20 h-5 Z M-54,-21 h17 v4 h-17 Z M38,9 h17 v3 h-17 Z M-26,9 h52 v3 h-52 Z" fill="#121826" />
        <path d="M-46,0 Q-28,-16 -9,-18 L-4,-18 L-1,-8 L13,-7 Q36,-3 53,6 L50,9 L-44,9 Z" fill={CAR} />
        <path d="M-34,2 L18,0 L44,5 L-34,5 Z" fill="#ffffff" />
        <circle cx="5" cy="-10" r="5.5" fill="#ffd24a" />
        <rect x="6" y="-12" width="5" height="3.4" fill="#121826" />
        {[-32, 31].map((x) => (
          <g key={x}>
            <circle cx={x} cy="6" r="10.5" fill="#0b0f18" />
            <circle cx={x} cy="6" r="4.6" fill="#6b7688" />
          </g>
        ))}
      </g>
    </Frame>
  );
}

export const COVERS = { driver: DriverCover, track: TrackCover, lights: LightsCover, draw: DrawCover, billion: BillionCover };
