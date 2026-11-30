import test from "node:test";
import assert from "node:assert/strict";
import {
  joinNewsBody,
  linkDriverNames,
  movePictureBeside,
  movePictureToGap,
  newsPictures,
  newsSections,
  paragraphGaps,
  pictureRowsOfSegs,
  removePictureSeg,
  setNewsPicture,
  splitNewsBody,
  parseInline,
  parseNewsText,
  safeHref,
  safeImageSrc,
} from "./newsText.mjs";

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

test("a picture's width and place come from the braces after it", () => {
  const img = (text) => parseNewsText(text)[0];
  const at = (opts) => {
    const { type, src, alt, ...rest } = img(`![](/api/uploads/news/a.jpg)${opts}`);
    return rest;
  };
  assert.deepEqual(img("![Start](/api/uploads/news/a.jpg)"), { type: "img", src: "/api/uploads/news/a.jpg", alt: "Start" });
  assert.deepEqual(at("{small left}"), { width: 40, x: 0 });
  assert.deepEqual(at(" {Right, MEDIUM}"), { width: 60, x: 100 });
  assert.deepEqual(at("{large}"), { width: 80 });
  // Any width and place as numbers, kept inside what makes sense.
  assert.deepEqual(at("{55% x30}"), { width: 55, x: 30 });
  assert.deepEqual(at("{3% x400}"), { width: 15, x: 100 });
  // Full width has no side, and words nobody knows change nothing.
  assert.deepEqual(at("{full left huge}"), {});
});

test("the editor finds the pictures and rewrites one line", () => {
  const text = "Intro\n\n![One](/api/uploads/news/a.jpg)\n\ntext\n\n![Two](/api/uploads/news/b.jpg){medium right}";
  const line = (t, n) => t.split("\n")[n];
  assert.deepEqual(newsPictures(text), [
    { line: 2, src: "/api/uploads/news/a.jpg", alt: "One", width: 100, x: 50, frame: true, wrap: false },
    { line: 6, src: "/api/uploads/news/b.jpg", alt: "Two", width: 60, x: 100, frame: true, wrap: false },
  ]);
  // Round numbers are written as their word, anything else as the number.
  assert.equal(line(setNewsPicture(text, 2, { width: 40 }), 2), "![One](/api/uploads/news/a.jpg){small}");
  assert.equal(line(setNewsPicture(text, 2, { width: 47.6, x: 22 }), 2), "![One](/api/uploads/news/a.jpg){48% x22}");
  assert.equal(line(setNewsPicture(text, 6, { x: 0 }), 6), "![Two](/api/uploads/news/b.jpg){medium left}");
  assert.equal(line(setNewsPicture(text, 6, { width: 100 }), 6), "![Two](/api/uploads/news/b.jpg)");
  assert.equal(line(setNewsPicture(text, 6, { width: 5 }), 6), "![Two](/api/uploads/news/b.jpg){15% right}");
  assert.equal(line(setNewsPicture(text, 2, { alt: "The [start]" }), 2), "![The start](/api/uploads/news/a.jpg)");
  assert.equal(setNewsPicture(text, 0, { width: 40 }), text);
  // The frame is on unless the picture says {noframe}, and it survives the other changes.
  assert.equal(parseNewsText("![](/api/uploads/news/a.jpg){noframe}")[0].frame, false);
  assert.equal(parseNewsText("![](/api/uploads/news/a.jpg){small}")[0].frame, undefined);
  const off = setNewsPicture(text, 2, { frame: false });
  assert.equal(line(off, 2), "![One](/api/uploads/news/a.jpg){noframe}");
  assert.equal(line(setNewsPicture(off, 2, { width: 40, x: 0 }), 2), "![One](/api/uploads/news/a.jpg){small left noframe}");
  assert.equal(line(setNewsPicture(off, 2, { frame: true }), 2), "![One](/api/uploads/news/a.jpg)");
});

test("the editor cuts a text at its pictures and puts it back together", () => {
  const text = "Intro\nsecond line\n\n![One](/api/uploads/news/a.jpg){small}\n![Two](/api/uploads/news/b.jpg)\n\n## After\n\ntext";
  const segs = splitNewsBody(text);
  assert.deepEqual(segs, [
    { type: "text", text: "Intro\nsecond line" },
    { type: "img", line: "![One](/api/uploads/news/a.jpg){small}" },
    { type: "text", text: "" },
    { type: "img", line: "![Two](/api/uploads/news/b.jpg)" },
    { type: "text", text: "## After\n\ntext" },
  ]);
  assert.equal(joinNewsBody(segs), "Intro\nsecond line\n\n![One](/api/uploads/news/a.jpg){small}\n\n![Two](/api/uploads/news/b.jpg)\n\n## After\n\ntext");
  // No pictures: one piece. A picture address the site would not show stays writing.
  assert.deepEqual(splitNewsBody("just text"), [{ type: "text", text: "just text" }]);
  assert.equal(splitNewsBody("![x](javascript:alert(1))").length, 1);
  assert.deepEqual(splitNewsBody(""), [{ type: "text", text: "" }]);
  assert.equal(joinNewsBody([{ type: "text", text: "  \n" }, { type: "img", line: "![](/api/uploads/news/a.jpg)" }, { type: "text", text: "" }]), "![](/api/uploads/news/a.jpg)");
});

test("pictures one after the other stand side by side while they fit", () => {
  const u = (n) => `![${n}](/api/uploads/news/${n}.jpg)`;
  const types = (text) => parseNewsText(text).map((b) => (b.type === "row" ? `row${b.items.length}` : b.type));
  assert.deepEqual(types(`${u("a")}{50%}\n\n${u("b")}{50%}`), ["row2"]);
  assert.deepEqual(types(`${u("a")}{30%}\n${u("b")}{30%}\n${u("c")}{30%}`), ["row3"]);
  // Too wide together, full width, or writing between them: each on its own.
  assert.deepEqual(types(`${u("a")}{medium}\n${u("b")}{medium}`), ["img", "img"]);
  assert.deepEqual(types(`${u("a")}{50%}\n${u("b")}`), ["img", "img"]);
  assert.deepEqual(types(`${u("a")}{50%}\n\ntext\n\n${u("b")}{50%}`), ["img", "p", "img"]);
  // Three that do not fit one line: the first two share one, the third starts the next.
  assert.deepEqual(types(`${u("a")}{50%}\n${u("b")}{50%}\n${u("c")}{50%}\n${u("d")}{50%}`), ["row2", "row2"]);
  // A picture with text beside it stays out of rows.
  assert.deepEqual(types(`${u("a")}{small left wrap}\n${u("b")}{small}`), ["img", "img"]);
});

test("text beside a picture: the picture goes to one side", () => {
  const img = (opts) => {
    const { type, src, alt, ...rest } = parseNewsText(`![](/api/uploads/news/a.jpg)${opts}`)[0];
    return rest;
  };
  assert.deepEqual(img("{small left wrap}"), { width: 40, x: 0, wrap: true });
  assert.deepEqual(img("{small wrap}"), { width: 40, x: 0, wrap: true });
  assert.deepEqual(img("{45% x80 wrap}"), { width: 45, x: 100, wrap: true });
  // Full width leaves no room for text.
  assert.deepEqual(img("{wrap}"), {});
  const line = "![](/api/uploads/news/a.jpg){small}";
  assert.equal(setNewsPicture(line, 0, { wrap: true }), "![](/api/uploads/news/a.jpg){small left wrap}");
  assert.equal(setNewsPicture("![](/api/uploads/news/a.jpg){small x70}", 0, { wrap: true }), "![](/api/uploads/news/a.jpg){small right wrap}");
  assert.equal(setNewsPicture("![](/api/uploads/news/a.jpg){small right wrap noframe}", 0, { wrap: false }), "![](/api/uploads/news/a.jpg){small right noframe}");
  assert.equal(setNewsPicture("![](/api/uploads/news/a.jpg){small left wrap}", 0, { width: 100 }), "![](/api/uploads/news/a.jpg)");
  assert.equal(newsPictures("![](/api/uploads/news/a.jpg){small right wrap}")[0].wrap, true);
});

test("the editor moves a picture beside another one", () => {
  const u = (n, opts = "") => `![${n}](/api/uploads/news/${n}.jpg)${opts}`;
  const lines = (segs) => joinNewsBody(segs).split("\n\n");
  const segs = splitNewsBody(`intro\n\n${u("a")}\n\nmiddle\n\n${u("b", "{small left wrap}")}\n\nend`);
  // Two full-width pictures: each gets half, the one with text beside it stops wrapping.
  const beside = movePictureBeside(segs, 1, 3, "after");
  assert.deepEqual(lines(beside), ["intro", "middle", u("b", "{50%}"), u("a", "{50%}"), "end"]);
  assert.deepEqual(pictureRowsOfSegs(beside), [[1, 3]]);
  assert.deepEqual(lines(movePictureBeside(segs, 1, 3, "before")), ["intro", "middle", u("a", "{50%}"), u("b", "{50%}"), "end"]);
  // A third one joins the row: a third each. Small ones that fit keep their size.
  const three = movePictureBeside(splitNewsBody(`${u("a", "{50%}")}\n\n${u("b", "{50%}")}\n\ntext\n\n${u("c")}`), 5, 1, "before");
  assert.deepEqual(lines(three), [u("c", "{33%}"), u("a", "{33%}"), u("b", "{33%}"), "text"]);
  const small = movePictureBeside(splitNewsBody(`${u("a", "{30%}")}\n\ntext\n\n${u("b", "{small}")}`), 3, 1, "after");
  assert.deepEqual(lines(small), [u("a", "{30%}"), u("b", "{small}"), "text"]);
  // Swapping places inside a row.
  assert.deepEqual(lines(movePictureBeside(three, 1, 5, "after")), [u("a", "{33%}"), u("b", "{33%}"), u("c", "{33%}"), "text"]);
  assert.equal(movePictureBeside(segs, 1, 1, "after"), segs);
});

test("the editor moves a picture between two paragraphs", () => {
  const u = (n, opts = "") => `![${n}](/api/uploads/news/${n}.jpg)${opts}`;
  const text = "one\n\ntwo\n\nthree";
  assert.deepEqual(paragraphGaps(text), [
    { offset: 0, mark: 0, kind: "start" },
    { offset: 5, mark: 4, kind: "between" },
    { offset: 10, mark: 9, kind: "between" },
    { offset: 15, mark: 15, kind: "end" },
  ]);
  assert.deepEqual(paragraphGaps("  \n"), [{ offset: 0, mark: 0, kind: "only" }]);
  const segs = splitNewsBody(`${text}\n\n${u("a", "{small}")}\n\nend`);
  assert.equal(joinNewsBody(movePictureToGap(segs, 1, 0, 5)), `one\n\n${u("a", "{small}")}\n\ntwo\n\nthree\n\nend`);
  assert.equal(joinNewsBody(movePictureToGap(segs, 1, 0, 0)), `${u("a", "{small}")}\n\none\n\ntwo\n\nthree\n\nend`);
  assert.equal(joinNewsBody(movePictureToGap(segs, 1, 2, 3)), `one\n\ntwo\n\nthree\n\nend\n\n${u("a", "{small}")}`);
  // Right where it stands: nothing changes.
  assert.equal(movePictureToGap(segs, 1, 0, 15), segs);
  assert.equal(movePictureToGap(segs, 1, 2, 0), segs);
  // Taking a picture out keeps the writing around it.
  assert.equal(joinNewsBody(removePictureSeg(segs, 1)), "one\n\ntwo\n\nthree\n\nend");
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
