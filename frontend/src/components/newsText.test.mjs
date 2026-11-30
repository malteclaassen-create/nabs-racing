import test from "node:test";
import assert from "node:assert/strict";
import { linkDriverNames, newsPictures, newsSections, setNewsPicture, parseInline, parseNewsText, safeHref, safeImageSrc } from "./newsText.mjs";

test("inline bold, italic and links", () => {
  assert.deepEqual(parseInline("A **big** *win* at [Spa](/s/nabs/races)"), [
    { t: "text", v: "A " },
    { t: "b", v: "big" },
    { t: "text", v: " " },
    { t: "i", v: "win" },
    { t: "text", v: " at " },
    { t: "a", v: "Spa", href: "/s/nabs/races" },
  ]);
});

test("links that would run script or leave the site sideways are dropped, words kept", () => {
  assert.deepEqual(parseInline("[click](javascript:alert(1))"), [{ t: "text", v: "click)" }]);
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("//evil.example"), null);
  assert.equal(safeHref("https://nabsracing.com"), "https://nabsracing.com");
  assert.equal(parseInline("[x](data:text/html,hi)")[0].t, "text");
});

test("pictures only from uploads or https", () => {
  assert.equal(safeImageSrc("/api/uploads/news/a.jpg"), "/api/uploads/news/a.jpg");
  assert.equal(safeImageSrc("http://x/a.jpg"), null);
  assert.equal(safeImageSrc("/api/uploads/../x"), null);
});

test("blocks: headings, paragraphs, lists, quotes, pictures", () => {
  const blocks = parseNewsText(
    [
      "Opening line",
      "still the opening",
      "",
      "## The podium",
      "1. Munti",
      "2. Dieguiosk",
      "",
      "- fast",
      "- loud",
      "> quote one",
      "> quote two",
      "",
      "![Spa](/api/uploads/news/spa.jpg)",
      "![bad](javascript:x)",
    ].join("\n")
  );
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["p", "h2", "ol", "ul", "quote", "img"]
  );
  assert.equal(blocks[0].lines.length, 2);
  assert.equal(blocks[2].items.length, 2);
  assert.equal(blocks[4].lines.length, 2);
  assert.equal(blocks[5].alt, "Spa");
});

test("newsSections lists the ## headings to jump to, from two up", () => {
  const blocks = parseNewsText("intro\n\n## Tier 1 **Interviews**\n\ntext\n\n### Porsche\n\n## Div 2 Interviews\n\nmore");
  assert.deepEqual(newsSections(blocks), [
    { index: 1, title: "Tier 1 Interviews" },
    { index: 4, title: "Div 2 Interviews" },
  ]);
  assert.deepEqual(newsSections(parseNewsText("## Only one\n\ntext")), []);
  assert.deepEqual(newsSections(parseNewsText("just text")), []);
});

test("the writer's own [jump: …] buttons take the headings' place", () => {
  const blocks = parseNewsText("intro\n\n## Preview\n\n[jump: Tier 1 interviews]\n**PORSCHE**\n\n## Standings\n\n[Jump:Div 2 ]\n\ntext\n\n[jump: Nothing after]");
  assert.deepEqual(blocks.map((b) => b.type), ["p", "h2", "jump", "p", "h2", "jump", "p", "jump"]);
  assert.deepEqual(newsSections(blocks), [
    { index: 3, title: "Tier 1 interviews" },
    { index: 6, title: "Div 2" },
  ]);
  assert.equal(parseNewsText("see [jump: x] here")[0].type, "p");
});

test("[jump buttons] marks where the row goes", () => {
  const blocks = parseNewsText("intro\n\n[Jump buttons]\n\n[jump: A]\n[jump buttons]\ntext");
  assert.deepEqual(blocks.map((b) => b.type), ["p", "menu", "jump", "menu", "p"]);
  assert.deepEqual(newsSections(blocks), [{ index: 4, title: "A" }]);
});

test("a picture's size and position come from the braces after it", () => {
  const img = (text) => parseNewsText(text)[0];
  assert.deepEqual(img("![Start](/api/uploads/news/a.jpg)"), { type: "img", src: "/api/uploads/news/a.jpg", alt: "Start" });
  assert.deepEqual(img("![Start](/api/uploads/news/a.jpg){small left}"), { type: "img", src: "/api/uploads/news/a.jpg", alt: "Start", size: "small", align: "left" });
  assert.deepEqual(img("![](/api/uploads/news/a.jpg) {Right, MEDIUM}"), { type: "img", src: "/api/uploads/news/a.jpg", alt: "", size: "medium", align: "right" });
  assert.deepEqual(img("![](/api/uploads/news/a.jpg){large}"), { type: "img", src: "/api/uploads/news/a.jpg", alt: "", size: "large" });
  // Full width has no side, and words nobody knows change nothing.
  assert.deepEqual(img("![](/api/uploads/news/a.jpg){full left huge}"), { type: "img", src: "/api/uploads/news/a.jpg", alt: "" });
});

test("the editor finds the pictures and rewrites one line", () => {
  const text = "Intro\n\n![One](/api/uploads/news/a.jpg)\n\ntext\n\n![Two](/api/uploads/news/b.jpg){medium right}";
  assert.deepEqual(newsPictures(text), [
    { line: 2, src: "/api/uploads/news/a.jpg", alt: "One", size: "full", align: "center", frame: true },
    { line: 6, src: "/api/uploads/news/b.jpg", alt: "Two", size: "medium", align: "right", frame: true },
  ]);
  // The frame is on unless the picture says {noframe}, and it survives the other switches.
  assert.equal(parseNewsText("![](/api/uploads/news/a.jpg){noframe}")[0].frame, false);
  assert.equal(parseNewsText("![](/api/uploads/news/a.jpg){small}")[0].frame, undefined);
  const off = setNewsPicture(text, 2, { frame: false });
  assert.equal(off.split("\n")[2], "![One](/api/uploads/news/a.jpg){noframe}");
  assert.equal(setNewsPicture(off, 2, { size: "small", align: "left" }).split("\n")[2], "![One](/api/uploads/news/a.jpg){small left noframe}");
  assert.equal(setNewsPicture(off, 2, { frame: true }).split("\n")[2], "![One](/api/uploads/news/a.jpg)");
  assert.equal(setNewsPicture(text, 2, { size: "small" }).split("\n")[2], "![One](/api/uploads/news/a.jpg){small}");
  assert.equal(setNewsPicture(text, 6, { align: "left" }).split("\n")[6], "![Two](/api/uploads/news/b.jpg){medium left}");
  assert.equal(setNewsPicture(text, 6, { size: "full" }).split("\n")[6], "![Two](/api/uploads/news/b.jpg)");
  assert.equal(setNewsPicture(text, 2, { alt: "The [start]" }).split("\n")[2], "![The start](/api/uploads/news/a.jpg)");
  assert.equal(setNewsPicture(text, 0, { size: "small" }), text);
});

const DRIVERS = [
  { name: "Takoda", href: "/s/nabs/drivers/d1?season=8" },
  { name: "Will", href: "/s/nabs/drivers/d2" },
  { name: "Max Power", href: "/s/nabs/drivers/d3" },
  { name: "Max", href: "/s/nabs/drivers/d4" },
  { name: "J.Doe [NABS]", href: "/s/nabs/drivers/d5" },
  { name: "13bot", href: "/s/nabs/drivers/d6" },
  { name: "SDH-M ~ Adamike99", href: "/s/nabs/drivers/d7" },
  { name: "{HAPPY} VHP", href: "/s/nabs/drivers/d8" },
  { name: "James Quinn || 12 ||", href: "/s/nabs/drivers/d9" },
  { name: "#14-Kaffol", href: "/s/nabs/drivers/d10" },
  { name: "a/b", href: "/s/nabs/drivers/d11" },
];

test("names with dashes, slashes, braces and bars work", () => {
  const hrefs = (text) => linked(text)[0].lines[0].filter((r) => r.t === "driver").map((r) => r.href.split("/").pop());
  assert.deepEqual(hrefs("SDH-M ~ Adamike99 and {HAPPY} VHP"), ["d7", "d8"]);
  assert.deepEqual(hrefs("then James Quinn || 12 || passed #14-Kaffol and a/b"), ["d9", "d10", "d11"]);
});
const linked = (text) => linkDriverNames(parseNewsText(text), DRIVERS);

test("a driver's name becomes a link to their page, whatever the capitals", () => {
  assert.deepEqual(linked("Pole for TAKODA, again.")[0].lines[0], [
    { t: "text", v: "Pole for " },
    { t: "driver", v: "TAKODA", href: "/s/nabs/drivers/d1?season=8" },
    { t: "text", v: ", again." },
  ]);
  assert.equal(linked("13BOT on pole")[0].lines[0][0].href, "/s/nabs/drivers/d6");
  assert.equal(linked("13bot on pole")[0].lines[0][0].href, "/s/nabs/drivers/d6");
});

test("a bold name stays bold, lists and quotes link too", () => {
  assert.deepEqual(linked("**Takoda** won")[0].lines[0], [
    { t: "driver", v: "Takoda", href: "/s/nabs/drivers/d1?season=8", w: "b" },
    { t: "text", v: " won" },
  ]);
  assert.equal(linked("- Takoda")[0].items[0][0].t, "driver");
  assert.equal(linked("> Takoda")[0].lines[0][0].t, "driver");
});

test("only whole words, and a lowercase everyday word is no name", () => {
  assert.deepEqual(linked("Takodas car will hold")[0].lines[0], [{ t: "text", v: "Takodas car will hold" }]);
  assert.equal(linked("Then Will took the lead")[0].lines[0][1].t, "driver");
});

test("the longest name wins, odd characters in a name are fine", () => {
  const runs = linked("Max Power beat Max and J.Doe [NABS]")[0].lines[0];
  assert.deepEqual(
    runs.filter((r) => r.t === "driver").map((r) => r.href),
    ["/s/nabs/drivers/d3", "/s/nabs/drivers/d4", "/s/nabs/drivers/d5"]
  );
});

test("headings and the writer's own links are left alone", () => {
  assert.deepEqual(linked("## Takoda on top")[0].inline, [{ t: "text", v: "Takoda on top" }]);
  assert.deepEqual(linked("[Takoda](/news)")[0].lines[0], [{ t: "a", v: "Takoda", href: "/news" }]);
});

test("without drivers the blocks come back untouched", () => {
  const blocks = parseNewsText("Takoda won");
  assert.equal(linkDriverNames(blocks, []), blocks);
  assert.equal(linkDriverNames(blocks, undefined), blocks);
});
