import test from "node:test";
import assert from "node:assert/strict";
import { profileNav, sectionKeys } from "./profileNav.mjs";

const COCKPIT = [{ key: "achievements", label: "Achievements" }];

test("sections are the panels the page swaps in place", () => {
  const { sections } = profileNav({ cockpitTabs: COCKPIT });
  assert.deepEqual(
    sections.map((s) => s.key),
    ["profile", "achievements", "rating", "career", "tools", "settings"]
  );
  assert.ok(sections.every((s) => s.kind === "section"));
});

test("Settings is a panel of the page, not a drawer over it or a page away", () => {
  const { sections, elsewhere } = profileNav({});
  const settings = sections.find((s) => s.key === "settings");
  assert.equal(settings.kind, "section");
  // A section swaps in place, so it has no address to leave for.
  assert.equal(settings.to, undefined);
  assert.ok(!elsewhere.some((i) => i.key === "settings"));
});

test("NABS Tokens appears only while the trial is on, and carries the balance", () => {
  const off = profileNav({ tokens: null });
  assert.ok(!off.sections.some((s) => s.key === "tokens"));

  const on = profileNav({ tokens: 340 });
  const points = on.sections.find((s) => s.key === "tokens");
  assert.equal(points.count, 340);

  // A zero balance is a balance, not an absent one.
  const zero = profileNav({ tokens: 0 });
  assert.equal(zero.sections.find((s) => s.key === "tokens").count, 0);
});

test("Widgets appears only for those it is open to, next to Telemetry", () => {
  const off = profileNav({ widgets: false });
  assert.ok(!off.sections.some((s) => s.key === "widgets"));

  const on = profileNav({ widgets: true });
  const keys = on.sections.map((s) => s.key);
  assert.equal(on.sections.find((s) => s.key === "widgets").kind, "section");
  assert.equal(keys.indexOf("widgets"), keys.indexOf("tools") + 1);

  // A link to ?tab=widgets is valid even while the answer is still on its way.
  assert.ok(sectionKeys().includes("widgets"));
});

test("everything that is not a section says what it really does", () => {
  const { elsewhere } = profileNav({ isAdmin: true, reportsOpen: true });
  assert.deepEqual(
    elsewhere.map((i) => [i.key, i.kind]),
    [
      ["feedback", "panel"],
      ["reports", "page"],
      ["admin", "page"],
    ]
  );
  // Every entry that leaves the page carries a destination, so it can be a link.
  for (const item of elsewhere.filter((i) => i.kind === "page")) assert.ok(item.to);
});

test("Admin and My reports are hidden from those who cannot use them", () => {
  const { elsewhere } = profileNav({ isAdmin: false, reportsOpen: false });
  assert.deepEqual(elsewhere.map((i) => i.key), ["feedback"]);
});

test("no two entries share a key", () => {
  const nav = profileNav({ isAdmin: true, tokens: 5, reportsOpen: true, cockpitTabs: COCKPIT });
  const keys = [...nav.sections, ...nav.elsewhere].map((i) => i.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("?tab= stays valid while the token balance is still loading", () => {
  // The gated nav has no tokens row yet; the URL vocabulary still knows it, so
  // a bell link to ?tab=tokens does not flash the editor on the way in.
  assert.ok(!profileNav({ tokens: null }).sections.some((s) => s.key === "tokens"));
  assert.ok(sectionKeys(COCKPIT).includes("tokens"));
  assert.deepEqual(sectionKeys(COCKPIT), ["profile", "achievements", "rating", "career", "tokens", "tools", "widgets", "settings"]);
});

test("race control members get a way to their page, admins already have theirs", () => {
  const rc = profileNav({ raceControl: true, cockpitTabs: COCKPIT });
  assert.ok(rc.elsewhere.some((e) => e.key === "racecontrol" && e.to === "/admin"));
  const admin = profileNav({ raceControl: true, isAdmin: true, cockpitTabs: COCKPIT });
  assert.ok(!admin.elsewhere.some((e) => e.key === "racecontrol"));
  assert.ok(admin.elsewhere.some((e) => e.key === "admin"));
});

test("the graphics role gets a way to its page, nobody else does", () => {
  const has = (o) => profileNav({ cockpitTabs: COCKPIT, ...o }).elsewhere.some((e) => e.key === "graphics");
  assert.ok(has({ graphics: true }));
  assert.ok(!has({}));
  assert.ok(!has({ graphics: true, isAdmin: true }));
});
