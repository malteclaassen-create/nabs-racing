import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { ChessBishop, ChessKing, ChessKnight, ChessPawn, ChessQueen, ChessRook } from "./icons/filled.jsx";

// ---------------------------------------------------------------------------
// A chess board. A piece is moved by tapping it and then the square, or by
// dragging it there. Which moves are allowed is worked out here for the dots;
// the server checks every one again.
//
// `fen` is the position, `side` whose pieces are at the bottom, `last` the move
// that led here ("e2e4"), `onMove` gets "e2e4" or "e7e8q".
// ---------------------------------------------------------------------------

const PIECES = { p: ChessPawn, n: ChessKnight, b: ChessBishop, r: ChessRook, q: ChessQueen, k: ChessKing };
const NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const FILES = "abcdefgh";

export function Piece({ type, color, className = "h-[82%] w-[82%]" }) {
  const Icon = PIECES[type];
  // The outline goes behind the filling, or it would eat into the thin parts.
  const [fill, edge] = color === "w" ? ["#ffffff", "#1a2233"] : ["#1a2233", "#f4f6fb"];
  return <Icon className={className} style={{ color: fill, stroke: edge, strokeWidth: color === "w" ? 1.7 : 1.1, strokeLinejoin: "round", paintOrder: "stroke", overflow: "visible" }} />;
}

export default function ChessBoard({ fen, side = "white", last, canMove = false, onMove, label = "Chess board" }) {
  const game = useMemo(() => new Chess(fen), [fen]);
  const [from, setFrom] = useState(null);
  const [asking, setAsking] = useState(null); // a pawn that reached the end
  const [drag, setDrag] = useState(null); // { from, x, y }
  const grid = useRef(null);
  const press = useRef(null);
  const dropped = useRef(null); // the move just made by hand needs no slide
  const swallow = useRef(false);
  useEffect(() => {
    setFrom(null);
    setAsking(null);
    setDrag(null);
  }, [fen, canMove]);

  const targets = useMemo(() => new Map((from && canMove ? game.moves({ square: from, verbose: true }) : []).map((m) => [m.to, m])), [game, from, canMove]);
  const files = side === "white" ? [...FILES] : [...FILES].reverse();
  const ranks = side === "white" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const inCheck = game.isCheck() ? game.findPiece({ type: "k", color: game.turn() })[0] : null;
  const own = (sq) => canMove && game.get(sq)?.color === game.turn();

  const send = (move, byHand) => {
    dropped.current = byHand ? move.slice(0, 4) : null;
    setFrom(null);
    setAsking(null);
    onMove(move);
  };
  const go = (a, b, byHand) => {
    const m = game.moves({ square: a, verbose: true }).find((x) => x.to === b);
    if (!m) return false;
    if (m.promotion) setAsking({ from: a, to: b, byHand });
    else send(a + b, byHand);
    return true;
  };
  const tap = (sq) => {
    if (swallow.current) {
      swallow.current = false;
      return;
    }
    if (!canMove || asking) return;
    if (from && from !== sq && go(from, sq, false)) return;
    setFrom(own(sq) && from !== sq ? sq : null);
  };

  const squareAt = (e) => {
    const r = grid.current.getBoundingClientRect();
    const c = Math.floor(((e.clientX - r.left) / r.width) * 8);
    const w = Math.floor(((e.clientY - r.top) / r.height) * 8);
    return files[c] && ranks[w] ? files[c] + ranks[w] : null;
  };
  const down = (e, sq) => {
    swallow.current = false;
    if (e.button || asking || !own(sq)) return;
    press.current = { sq, x: e.clientX, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    const x = e.clientX - p.x;
    const y = e.clientY - p.y;
    if (!drag && Math.hypot(x, y) < 6) return;
    if (from !== p.sq) setFrom(p.sq);
    setDrag({ from: p.sq, x, y });
  };
  const up = (e) => {
    const p = press.current;
    press.current = null;
    if (!drag || !p) return;
    swallow.current = true; // the click that follows is not a tap
    setTimeout(() => (swallow.current = false), 0);
    setDrag(null);
    const to = squareAt(e);
    if (to && to !== p.sq) go(p.sq, to, true);
  };
  const cancel = () => {
    press.current = null;
    setDrag(null);
  };

  const slide = (sq) => {
    if (!last || last.slice(2, 4) !== sq || dropped.current === last.slice(0, 4)) return null;
    const dx = files.indexOf(last[0]) - files.indexOf(last[2]);
    const dy = ranks.indexOf(+last[1]) - ranks.indexOf(+last[3]);
    return { "--dx": `${dx * 100}%`, "--dy": `${dy * 100}%` };
  };

  return (
    <div className="relative mx-auto w-full max-w-[34rem] select-none">
      <div ref={grid} role="group" aria-label={label} className="grid aspect-square grid-cols-8 grid-rows-8 overflow-hidden rounded-lg">
        {ranks.map((r, y) =>
          files.map((f, x) => {
            const sq = f + r;
            const piece = game.get(sq);
            const dark = (FILES.indexOf(f) + r) % 2 === 1;
            const target = targets.get(sq);
            const lit = last && (last.slice(0, 2) === sq || last.slice(2, 4) === sq);
            const lifted = drag?.from === sq;
            const from_ = slide(sq);
            return (
              <button
                key={sq}
                type="button"
                tabIndex={canMove ? 0 : -1}
                aria-label={`${sq}${piece ? `, ${piece.color === "w" ? "white" : "black"} ${NAMES[piece.type]}` : ""}${target ? ", possible move" : ""}`}
                aria-pressed={from === sq || undefined}
                onClick={() => tap(sq)}
                onPointerDown={(e) => down(e, sq)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={cancel}
                style={{ backgroundColor: dark ? "#6f7fa3" : "#dde3ee", touchAction: own(sq) ? "none" : undefined }}
                className={`relative flex items-center justify-center focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1a2233] ${own(sq) || target ? "cursor-pointer" : "cursor-default"} ${lifted ? "z-20" : ""}`}
              >
                {(lit || from === sq) && <span className={`absolute inset-0 ${from === sq ? "bg-[#ec5f98]/70" : "bg-[#ec5f98]/35"}`} />}
                {inCheck === sq && <span className="absolute inset-0 bg-[radial-gradient(circle,#e0263a_20%,transparent_72%)]" />}
                {x === 0 && <Coord at="left-0.5 top-0" dark={dark}>{r}</Coord>}
                {y === 7 && <Coord at="bottom-0 right-0.5" dark={dark}>{f}</Coord>}
                {piece && (
                  <span
                    key={from_ ? fen : sq}
                    className={`relative flex h-full w-full items-center justify-center ${from_ && !lifted ? "chess-slide" : ""}`}
                    style={lifted ? { transform: `translate(${drag.x}px, ${drag.y}px) scale(1.15)` } : from_ || undefined}
                  >
                    <Piece type={piece.type} color={piece.color} />
                  </span>
                )}
                {target && (piece ? <span className="absolute inset-[4%] rounded-full border-4 border-[#1a2233]/45" /> : <span className="absolute h-[28%] w-[28%] rounded-full bg-[#1a2233]/40" />)}
              </button>
            );
          })
        )}
      </div>
      {asking && (
        <div className="absolute inset-0 z-30 flex items-center justify-center rounded-lg bg-black/50" onClick={() => setAsking(null)}>
          <div className="card p-3 text-center" role="dialog" aria-label="What does the pawn become?" onClick={(e) => e.stopPropagation()}>
            <p className="mb-2 text-sm font-bold text-dark">The pawn becomes a</p>
            <div className="flex gap-2">
              {["q", "r", "b", "n"].map((t) => (
                <button key={t} type="button" autoFocus={t === "q"} aria-label={NAMES[t]} onClick={() => send(asking.from + asking.to + t, asking.byHand)} className="flex h-14 w-14 items-center justify-center rounded-lg bg-[#8d9bbb] hover:bg-[#ec5f98]">
                  <Piece type={t} color={game.turn()} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Coord({ at, dark, children }) {
  return (
    <span aria-hidden="true" className={`pointer-events-none absolute ${at} font-mono text-[9px] font-bold leading-none sm:text-[10px] ${dark ? "text-[#e8ecf5]" : "text-[#53628a]"}`}>
      {children}
    </span>
  );
}
