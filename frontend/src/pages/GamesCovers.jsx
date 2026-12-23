import { ChessKing, ChessKnight, ChessPawn, ChessQueen, ChessRook } from "../components/icons/filled.jsx";
import { CIRCUITS } from "../data/circuits.js";

// ---------------------------------------------------------------------------
// The pictures on the cards of /games, drawn here but for the helmet.
// They never change and say nothing about today's answers: always Suzuka on
// Guess the Track and always Interlagos on Draw the Track.
//
// Each one plays its game while the mouse is on the card, and all the time on a
// phone, which has no mouse: every part that moves is a "cv" with its animation
// in index.css ("the pictures on the game cards"). Without it the picture as
// written here is what stands.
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

// A helmet with its visor shut, and nobody's name on it: the shop's picture
// (public/shop/helmet.webp) without the writing, painted in four colours.
function DriverCover() {
  return (
    <Frame>
      <g fill="#16213a">
        <path d="M0,0 H70 L20,180 H0 Z" />
        <path d="M250,0 H320 V180 H200 Z" />
      </g>
      <ellipse cx="156" cy="167" rx="66" ry="6" fill="#050a14" opacity="0.7" />
      <g transform="translate(160 90)">
        <g className="cv cv-nod">
          {["pink", "red", "blue", "orange"].map((colour, i) => (
            <image
              key={colour}
              href={`/games/helmet-${colour}.webp`}
              x="-79"
              y="-78"
              width="158"
              height="156"
              opacity={i ? 0 : 1}
              className={i ? `cv cv-helmet-${i}` : undefined}
            />
          ))}
          <text x="-26" y="15" textAnchor="middle" fontSize="42" fontWeight="800" fill="#ffffff" className="font-display">
            ?
          </text>
        </g>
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
        <path d={path} pathLength="100" stroke="#f4f6fa" strokeWidth="2.4" strokeDasharray="42 58" className="cv cv-lap" />
      </g>
    </Frame>
  );
}

// The panel of the game itself, as it stands there before a start.
function LightsCover() {
  return (
    <Frame back="#0b0f18">
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i} transform={`translate(${27.5 + i * 55} 24)`}>
          <rect width="45" height="85" rx="5" fill="#000000" stroke="#ffffff" strokeOpacity="0.1" />
          {[22.5, 62.5].map((y) => (
            <circle key={y} cx="22.5" cy={y} r="17.5" fill="#242a36" />
          ))}
          <g className={`cv cv-light cv-light-${i + 1}`} opacity="0">
            {[22.5, 62.5].map((y) => (
              <g key={y}>
                <circle cx="22.5" cy={y} r="24" fill="#ff1e1e" opacity="0.22" />
                <circle cx="22.5" cy={y} r="17.5" fill="#ff1e1e" />
              </g>
            ))}
          </g>
        </g>
      ))}
      <g textAnchor="middle" fontSize="19" fontWeight="800" fill="#ffffff" className="font-display">
        <text x="160" y="148" className="cv cv-press">
          PRESS TO START
        </text>
        <text x="160" y="148" opacity="0" className="cv cv-go">
          GO!
        </text>
      </g>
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
        <path d={`M${TRY.join(" L")} Z`} pathLength="100" stroke={PINK} strokeWidth="2" className="cv cv-pen" />
      </g>
    </Frame>
  );
}

// The harbour of the game (BillionScene.jsx draws the real one): the car waits
// on the quay, then in it goes, down to the golden line.
function BillionCover() {
  return (
    <Frame back="#0b305a">
      <defs>
        <linearGradient id="billion-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7cc2ea" />
          <stop offset="1" stopColor="#d4ecf7" />
        </linearGradient>
        <linearGradient id="billion-sea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2680b2" />
          <stop offset="0.5" stopColor="#0f4478" />
          <stop offset="1" stopColor="#051026" />
        </linearGradient>
      </defs>
      <rect width="320" height="74" fill="url(#billion-sky)" />
      <path d="M0,72 V44 Q70,18 140,48 Q220,34 320,52 V72 Z" fill="#a9c6d3" />
      <g fill="#dcc3aa">
        {[104, 124, 146, 168, 188, 210, 234, 258, 280, 302].map((x, i) => (
          <rect key={x} x={x} y={74 - 16 - ((i * 7) % 12)} width="18" height="30" />
        ))}
      </g>
      <path d="M222,64 h72 l-8,11 h-58 Z M244,57 h32 v7 h-36 Z" fill="#ffffff" />
      <rect x="248" y="59" width="22" height="3" fill="#2b4a6b" />
      <rect y="72" width="320" height="108" fill="url(#billion-sea)" />
      <rect y="58" width="98" height="78" fill="#4b5872" />
      <path d="M0,59 H98" stroke="#f4f6fa" strokeWidth="5" />
      <path d="M0,59 H98" stroke="#e0263a" strokeWidth="5" strokeDasharray="10 10" />
      <path d="M0,152 H320" stroke="#ffd24a" strokeWidth="2.5" strokeDasharray="7 6" opacity="0.55" className="cv cv-line" />
      <g fill="#0a2a4c">
        <path d="M262,112 q8,-6 16,0 l6,-4 v8 l-6,-4 q-8,6 -16,0 Z" />
        <path d="M286,124 q7,-5 14,0 l5,-3 v6 l-5,-3 q-7,5 -14,0 Z" />
      </g>
      <g fill="#ffffff" opacity="0" className="cv cv-splash">
        <circle cx="-16" cy="-8" r="3" />
        <circle cx="-7" cy="-18" r="2.4" />
        <circle cx="4" cy="-22" r="3" />
        <circle cx="14" cy="-14" r="2.2" />
        <circle cx="22" cy="-6" r="2.8" />
      </g>
      <g className="cv cv-dive">
        <g fill="none" stroke="#d6ecff" opacity="0" className="cv cv-bubbles">
          <circle cx="-22" cy="-28" r="4" />
          <circle cx="-14" cy="-40" r="3" />
          <circle cx="-25" cy="-50" r="2" />
        </g>
        <g transform="scale(0.8)">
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
      </g>
    </Frame>
  );
}

// A knight that gives mate: h6 to f7, with the king shut in by his own pieces.
const SQ = 45;
function ChessCover() {
  const piece = (Icon, x, y, white) => (
    <Icon x={x * SQ + 5} y={y * SQ + 5} width={35} height={35} style={{ color: white ? "#ffffff" : "#1a2233", stroke: white ? "#1a2233" : "#f4f6fb", strokeWidth: 1.4, strokeLinejoin: "round", paintOrder: "stroke", overflow: "visible" }} />
  );
  return (
    <Frame back="#dde3ee">
      <g transform="translate(-40 0)">
        {Array.from({ length: 32 }, (_, i) => [i % 8, Math.floor(i / 8)]).map(([x, y]) => (x + y) % 2 === 1 && <rect key={`${x}-${y}`} x={x * SQ} y={y * SQ} width={SQ} height={SQ} fill="#6f7fa3" />)}
        <rect x={5 * SQ} y={SQ} width={SQ} height={SQ} fill={CAR} opacity="0" className="cv cv-mate" />
        <rect x={7 * SQ} y="0" width={SQ} height={SQ} fill="#e0263a" opacity="0" className="cv cv-mate" />
        {piece(ChessKing, 7, 0)}
        {piece(ChessRook, 6, 0)}
        {piece(ChessPawn, 6, 1)}
        {piece(ChessPawn, 7, 1)}
        {piece(ChessPawn, 2, 1)}
        {piece(ChessQueen, 2, 3, true)}
        {piece(ChessPawn, 4, 3, true)}
        <g className="cv cv-knight">{piece(ChessKnight, 7, 2, true)}</g>
      </g>
    </Frame>
  );
}

// Kart, junior car, Formula 1: three steps, and the car goes up them.
function RoadCover() {
  return (
    <Frame>
      <path d="M210,0 H320 V120 Z" fill="#16213a" />
      {[[18, 132, "KART"], [114, 104, "F2"], [210, 76, "F1"]].map(([x, y, label], i) => (
        <g key={label}>
          <rect x={x} y={y} width="92" height={180 - y} fill={i === 2 ? CAR : ["#23304f", "#34456e"][i]} />
          <text x={x + 46} y={y + 32} textAnchor="middle" fontSize="20" fontWeight="800" fill="#ffffff">{label}</text>
        </g>
      ))}
      <g transform="translate(286 22)">
        <rect x="-1.5" y="0" width="3" height="54" fill="#cfd8ea" />
        {[0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((q) => <rect key={`${r}${q}`} x={-1.5 - 7 * (q + 1)} y={r * 7} width="7" height="7" fill={(r + q) % 2 ? "#0b0f18" : "#ffffff"} />))}
      </g>
      <g className="cv cv-climb">
        <g transform="scale(0.72)">
          <path d="M-51,-19 h5 v20 h-5 Z M-54,-21 h17 v4 h-17 Z M38,9 h17 v3 h-17 Z M-26,9 h52 v3 h-52 Z" fill="#6b7688" />
          <path d="M-46,0 Q-28,-16 -9,-18 L-4,-18 L-1,-8 L13,-7 Q36,-3 53,6 L50,9 L-44,9 Z" fill="#ffffff" />
          <circle cx="5" cy="-10" r="5.5" fill="#ffd24a" />
          {[-32, 31].map((x) => (
            <g key={x}>
              <circle cx={x} cy="6" r="10.5" fill="#05080f" stroke="#6b7688" strokeWidth="1.5" />
              <circle cx={x} cy="6" r="4.6" fill="#6b7688" />
            </g>
          ))}
        </g>
      </g>
    </Frame>
  );
}

export const COVERS = { road: RoadCover, chess: ChessCover, driver: DriverCover, track: TrackCover, lights: LightsCover, draw: DrawCover, billion: BillionCover };
