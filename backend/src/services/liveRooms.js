// ---------------------------------------------------------------------------
// The rooms behind the live games (services/liveGamesService.js): a lobby, the
// people in it, and pages that wait for news. The way of services/
// roadPartyService.js, without a database: a restart ends what was on.
//
//  - A page says which version it has, and the answer waits until there is a
//    newer one. What changed when is kept per part ("people", "game" ...), so an
//    answer only holds the parts that are new.
//  - A lobby has no timer at all. Rooms nobody looks at any more are thrown out
//    whenever somebody asks for any room.
//  - A game has one timer, for its next step. With nobody there it is not set
//    again, and the first who comes back sets it going.
//
// room: { code, kind, open, players: [{ id, member, seenAt, waits, left }],
//         game, v, at: { part: version }, timer, asleep, waiting, touchedAt }
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";

const WAIT_MS = 25_000;
export const AWAY_MS = 40_000; // longer than a page waits for an answer
export const LOBBY_MS = 5 * 60_000; // enough to send the link in Discord
export const GONE_MS = 5 * 60_000; // a game without anybody
export const IDLE_MS = 20 * 60_000; // nothing has happened in the lobby
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const BOOT = randomInt(1, 2 ** 31).toString(36); // versions from before a restart are no use

export const fail = (status, message) => Object.assign(new Error(message), { status });

// `onTime(room)`: the time of a step is up.
export function liveRooms({ max, onTime }) {
  const rooms = new Map();
  const running = (room) => !!room.game && room.game.phase !== "over";
  const seenWithin = (p, ms) => p.waits > 0 || Date.now() - p.seenAt < ms;

  // Says that `parts` are new and answers the pages that wait. `wake` picks
  // them by their member's id.
  function changed(room, parts = [], wake = () => true) {
    if (parts.length) {
      room.v += 1;
      for (const part of parts) room.at[part] = room.v;
    }
    for (const w of [...room.waiting]) if (wake(w.id)) w.go();
  }

  function drop(room) {
    clearTimeout(room.timer);
    rooms.delete(room.code);
    changed(room);
  }

  function sweep() {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      if (running(room)) {
        if (!room.players.some((p) => !p.left && seenWithin(p, GONE_MS))) drop(room);
      } else if (now - room.touchedAt > IDLE_MS) drop(room);
      else keepIn(room, (p) => !p.left && seenWithin(p, LOBBY_MS));
    }
  }

  // Lets go of those in a lobby who are not `wanted`. The next in line has it
  // then. After a game the places stay, the result goes by them.
  function keepIn(room, wanted) {
    const here = room.players.filter(wanted);
    if (!here.length) return drop(room);
    if (room.game || here.length === room.players.length) return undefined;
    room.players = here;
    return changed(room, ["people"]);
  }

  const api = {
    running,
    changed,
    all() {
      sweep();
      return [...rooms.values()];
    },
    find(code) {
      sweep();
      const room = rooms.get(String(code || "").toUpperCase());
      if (!room) throw fail(404, "This lobby is closed.");
      return room;
    },
    indexOf: (room, id) => (id ? room.players.findIndex((p) => p.id === id && !p.left) : -1),
    // The lobby or game somebody is in. One that is over holds nobody.
    roomOf(id) {
      return api.all().find((r) => (!r.game || running(r)) && api.indexOf(r, id) >= 0) || null;
    },
    // Who is there to be waited for.
    here: (room) => room.players.flatMap((p, i) => (!p.left && seenWithin(p, AWAY_MS) ? [i] : [])),
    versionOf: (room) => `${BOOT}.${room.v}`,
    // The version a page has, 0 when it knows nothing.
    haveOf(raw) {
      const [boot, v] = String(raw || "").split(".");
      return boot === BOOT && Number(v) > 0 ? Number(v) : 0;
    },

    open(kind, isOpen, player) {
      api.checkFree(player.id);
      if (rooms.size >= max) throw fail(409, "There are too many lobbies right now. Join one of them.");
      let code;
      do code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
      while (rooms.has(code));
      const room = { code, kind, open: isOpen, players: [], game: null, v: 1, at: { people: 1, game: 1 }, timer: null, asleep: false, waiting: new Set(), touchedAt: Date.now() };
      room.players.push({ ...player, seenAt: Date.now(), waits: 0 });
      rooms.set(code, room);
      return room;
    },
    checkFree(id) {
      if (api.roomOf(id)) throw fail(409, "You are in a lobby or a game already. Leave it first.");
    },
    join(room, player, most) {
      if (api.indexOf(room, player.id) >= 0) return;
      api.checkFree(player.id);
      if (!rooms.has(room.code)) throw fail(404, "This lobby is closed.");
      if (room.game) throw fail(409, "They have started without you.");
      if (room.players.length >= most) throw fail(409, "This lobby is full.");
      room.players.push({ ...player, seenAt: Date.now(), waits: 0 });
      api.touch(room);
      changed(room, ["people"]);
    },
    touch: (room) => (room.touchedAt = Date.now()),

    // Somebody is there. If the game stood still for want of players, it goes on.
    seen(room, i) {
      if (i < 0) return;
      room.players[i].seenAt = Date.now();
      if (room.asleep) {
        room.asleep = false;
        onTime(room);
      }
    },

    // Holds a page back until `hasNews()`, for WAIT_MS at most. `onGone` tells
    // when the page itself is gone.
    async wait(room, i, id, hasNews, onGone) {
      if (hasNews()) return;
      const me = room.players[i];
      if (me) me.waits += 1;
      await new Promise((resolve) => {
        const w = {
          id,
          go: () => {
            clearTimeout(timer);
            room.waiting.delete(w);
            resolve();
          },
        };
        const timer = setTimeout(w.go, WAIT_MS);
        timer.unref?.();
        room.waiting.add(w);
        onGone?.(w.go);
      });
      if (me) {
        me.waits -= 1;
        me.seenAt = Date.now();
      }
      if (!rooms.has(room.code)) throw fail(404, "This lobby is closed.");
    },

    // The next step is due at `at`, or never (null).
    alarm(room, at) {
      clearTimeout(room.timer);
      room.timer = null;
      room.asleep = false;
      if (at == null || !rooms.has(room.code)) return;
      room.timer = setTimeout(() => {
        room.timer = null;
        if (api.here(room).length) onTime(room);
        else room.asleep = true;
      }, Math.max(0, at - Date.now()));
      room.timer.unref?.();
    },

    // Out of the lobby, or out of the game for good. True if the room is still
    // there and its game has to go on without them.
    leave(room, i) {
      const p = room.players[i];
      if (!p) return false;
      p.left = true;
      if (room.players.every((x) => x.left)) {
        drop(room);
        return false;
      }
      if (!room.game) room.players.splice(i, 1);
      changed(room, ["people"]);
      return running(room);
    },

    // A room whose game is over is a lobby again, for those who are still there.
    again(room) {
      room.game = null;
      room.players = room.players.filter((p) => !p.left && seenWithin(p, LOBBY_MS));
      api.alarm(room, null);
      api.touch(room);
      changed(room, ["people", "game"]);
    },

    size: () => rooms.size,
    clear() {
      for (const r of rooms.values()) clearTimeout(r.timer);
      rooms.clear();
    },
  };
  return api;
}
