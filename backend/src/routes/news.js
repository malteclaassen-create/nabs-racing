// ---------------------------------------------------------------------------
// /api/news — the league's articles (lib/news.js).
//
// Public:
//   GET  /api/news?category=&q=&before=   published articles, newest first
//        &lead=1                          also `lead`, the article the desk put on the home page (or null)
//   GET  /api/news/article/:slug          one published article (+ its round, read next,
//                                         and `drivers`: the names in its text with their pages,
//                                         none when the writer switched the links off)
//   GET  /api/news/desk/access            { canWrite, admin } for the caller
//
// Comments (lib/newsComments.js). Reading is public, writing takes a member:
//   GET    /api/news/comments/:articleId?before=   newest threads first, each with its replies,
//                                                  { comments, more, count, gifSearch }
//   POST   /api/news/comments/:articleId           { body, gif: { url, width, height }, replyTo }
//   DELETE /api/news/comments/:articleId/:id       the writer, or the news desk (a thread goes with its replies)
//
// Reactions and views (lib/newsReactions.js):
//   POST   /api/news/reactions/:articleId          { target: "article"|"comment", id, emoji } toggles, members (any emoji)
//   POST   /api/news/article/:id/view              one more view, signed in or not, answers { views }
// The comments answer carries the reactions: `articleReactions`, each
// comment's `reactions` (each emoji with its count, `mine` and the `names` of
// who put it there), and `reactionSet`, the picker's quick row.
//   GET    /api/news/gifs?q=&kind=                 GIPHY search (trending without q), kind=stickers for stickers, members
//   POST   /api/news/gifs/resolve                  { link } -> { gif } for a pasted Tenor/GIPHY link
//
// The desk (admins and news writers, middleware requireNewsDesk):
//   GET    /api/news/desk                 every article, drafts first, + homeLeadId
//   PUT    /api/news/desk/home-lead       { id } puts a live article at the top of the home page, null takes it off
//   GET    /api/news/desk/:id             one article, draft or not
//   POST   /api/news/desk                 write one
//   PUT    /api/news/desk/:id             change one (publish = status PUBLISHED)
//   DELETE /api/news/desk/:id
//   POST   /api/news/desk/cover           upload a picture -> { url }
//   POST   /api/news/desk/race-report     { raceId } -> a fresh draft of that round's report
//   GET    /api/news/desk/rounds          finished rounds to write a report for
//   GET    /api/news/desk/races           every round, finished or not, to tie an article to
//   GET    /api/news/desk/drivers         every driver name with its page, for the preview
//   GET    /api/news/desk/by-race?ids=a,b the articles already written about those rounds
//   POST   /api/news/desk/race-reports    { raceIds, publish } -> one report per round, in one go
//
// Admins only, on the desk:
//   GET/PUT /api/news/desk/settings       { mode, writers }
// ---------------------------------------------------------------------------
import { Router } from "express";
import multer from "multer";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import prisma from "../lib/prisma.js";
import { requireNewsDesk, newsDeskFor, optionalUser, requireUser } from "../middleware/auth.js";
import { UPLOADS_DIR } from "../lib/dataDirs.js";
import { safeUploadPath } from "../lib/safeUpload.js";
import { sniffImageType, checkImageUpload } from "../lib/imageIntegrity.js";
import { getPrivateSeasonIds } from "../services/seasonService.js";
import { seasonIsPublic, dbCreateNotification, readNotifySettings } from "../lib/notifications.js";
import { discordIdsForDrivers, getLinkedDriverIds } from "../lib/persons.js";
import { mentionedIn } from "../lib/newsMentions.js";
import { readParentIds } from "../lib/sprintRaces.js";
import { readRaceTypes } from "../lib/raceTypes.js";
import { driverNameLinks } from "./search.js";
import {
  NEWS_CATEGORIES,
  isArticleId,
  sanitizeArticleInput,
  shapeArticle,
  listPublished,
  listAll,
  findArticle,
  createArticle,
  linksDrivers,
  updateArticle,
  deleteArticle,
  latestPublishedExcept,
  articlesForRaces,
  readNewsWriters,
  writeNewsWriters,
  readHomeLeadId,
  writeHomeLeadId,
  homeLeadArticle,
} from "../lib/news.js";
import {
  isCommentId,
  readGifLink,
  resolveTenorPage,
  gifSearchEnabled,
  searchGifs,
  sanitizeCommentInput,
  commentRateCheck,
  shapeComment,
  replyPlacement,
  threadComments,
  listComments,
  countComments,
  findComment,
  createComment,
  deleteComment,
} from "../lib/newsComments.js";
import {
  REACTIONS,
  readReaction,
  toggleReaction,
  summarise,
  articleReactionRows,
  targetReactions,
  reactionRateCheck,
  recordView,
  countViews,
} from "../lib/newsReactions.js";
import {
  AUTO_REPORT_MODES,
  autoReportMode,
  setAutoReportMode,
  buildRaceReport,
  announceArticle,
} from "../lib/newsRaceReport.js";

const router = Router();
const NEWS_DIR = join(UPLOADS_DIR, "news");
const PICTURE_MAX_MB = 8;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: PICTURE_MAX_MB * 1024 * 1024 } });
// One picture per upload, and a picture over the limit is told the limit that
// applies here (the site-wide answer names another one).
function onePicture(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: `That picture is too big. The limit is ${PICTURE_MAX_MB} MB.` });
    }
    next(err);
  });
}
// The round an article is tied to, as the article page links it: which
// series' results page, which round. null when there is none, it is gone, or
// its season is not out yet (`showPrivate` for the desk).
async function raceLink(raceId, { showPrivate = false } = {}) {
  if (!raceId) return null;
  const race = await prisma.race.findUnique({
    where: { id: raceId },
    select: {
      id: true,
      number: true,
      track: true,
      date: true,
      seasonId: true,
      season: { select: { number: true, series: { select: { slug: true, name: true } } } },
    },
  });
  if (!race) return null;
  if (!showPrivate && race.seasonId && (await getPrivateSeasonIds(prisma)).has(race.seasonId)) return null;
  return {
    id: race.id,
    number: race.number,
    track: race.track,
    date: race.date,
    season: race.season?.number ?? null,
    seriesSlug: race.season?.series?.slug || null,
    seriesName: race.season?.series?.name || null,
  };
}

const EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };

// --- public ------------------------------------------------------------------

router.get("/", async (req, res, next) => {
  try {
    const category = String(req.query.category || "").toUpperCase() || null;
    const out = await listPublished(prisma, {
      category,
      q: req.query.q,
      before: req.query.before,
      limit: req.query.limit,
    });
    const lead = req.query.lead ? { lead: await homeLeadArticle(prisma) } : {};
    res.json({ ...out, ...lead, categories: NEWS_CATEGORIES });
  } catch (e) {
    next(e);
  }
});

router.get("/article/:slug", async (req, res, next) => {
  try {
    const row = await findArticle(prisma, { slug: String(req.params.slug).slice(0, 120) });
    if (!row || row.status !== "PUBLISHED") return res.status(404).json({ error: "Article not found" });
    res.json({
      article: { ...shapeArticle(row), views: await countViews(prisma, row.id), ...(await authorOf(row)) },
      race: await raceLink(row.raceId),
      drivers: linksDrivers(row) ? await driversNamedIn(row.body) : [],
      more: await latestPublishedExcept(prisma, row.id, 3),
    });
  } catch (e) {
    next(e);
  }
});

// The picture next to a writer's name: the one they have on the site now.
// Their own upload if they made one (on any of their seasons' rows), else
// their Discord picture, else the one their login brought along when they are
// not a driver. Looked up when the article is read, not kept with it, so a
// writer who changes their picture changes it on everything they wrote. An
// article from the league office (the admin PIN) has no person behind it.
// With it comes the writer's own page, when they are a driver the public can
// see: the page a mention of their name in an article leads to.
async function authorOf(row) {
  const discordId = row?.authorDiscordId ? String(row.authorDiscordId) : null;
  const none = { authorPhotoUrl: null, authorHref: null };
  if (!discordId) return none;
  try {
    const own = await prisma.$queryRawUnsafe(`SELECT "id" FROM "Driver" WHERE "discordUserId" = ? LIMIT 1`, discordId);
    if (own.length) {
      const ids = await getLinkedDriverIds(prisma, own[0].id);
      const rows = await prisma.$queryRawUnsafe(
        `SELECT "id", "photoUrl", "discordAvatar" FROM "Driver" WHERE "id" IN (${ids.map(() => "?").join(",")})`,
        ...ids
      );
      // The row the login sits on first, then the person's other rows.
      rows.sort((a, b) => (b.id === own[0].id) - (a.id === own[0].id));
      const picture = rows.find((r) => r.photoUrl)?.photoUrl || rows.find((r) => r.discordAvatar)?.discordAvatar;
      const mine = new Set(ids);
      const page = (await driverNameLinks().catch(() => [])).find((d) => mine.has(d.driverId));
      if (picture || page) return { authorPhotoUrl: picture || (await memberPicture(discordId)), authorHref: page?.href || null };
    }
    return { authorPhotoUrl: await memberPicture(discordId), authorHref: null };
  } catch {
    return none; // the initials do
  }
}

async function memberPicture(discordId) {
  const member = await prisma.$queryRawUnsafe(`SELECT "avatarUrl" FROM "MemberAccount" WHERE "discordId" = ? LIMIT 1`, discordId);
  return member[0]?.avatarUrl || null;
}

// The drivers an article's text names, as [{ name, href }]: the page turns
// those names into links (frontend newsText.mjs decides where a name really
// stands as a word). A miss here only costs the links, never the article.
async function driversNamedIn(body) {
  if (!body) return [];
  const all = await driverNameLinks().catch(() => []);
  return mentionedIn(body, all).map(({ name, href }) => ({ name, href }));
}

// A driver named in an article a writer just put out gets a personal note in
// the bell, once per article, the first time it goes out. Not for the reports
// the site writes by itself (they name the whole grid, and the round's result
// already rang), not for whoever wrote or published it, and only while the
// newsMentions bell is on. Best-effort: the article is out either way.
async function notifyMentions(row, actorDiscordId = null) {
  try {
    if (!row || row.status !== "PUBLISHED" || row.source === "AUTO") return;
    if (!(await readNotifySettings(prisma)).newsMentions) return;
    const named = mentionedIn(`${row.title || ""}\n${row.summary || ""}\n${row.body || ""}`, await driverNameLinks());
    if (!named.length) return;
    const discordIds = await discordIdsForDrivers(prisma, named.map((d) => d.driverId));
    const skip = new Set([row.authorDiscordId, actorDiscordId].filter(Boolean).map(String));
    const told = new Set();
    for (const d of named) {
      const recipientId = discordIds.get(d.driverId);
      if (!recipientId || skip.has(String(recipientId)) || told.has(recipientId)) continue;
      told.add(recipientId);
      await dbCreateNotification(prisma, {
        type: "MENTION",
        title: "You are in the news",
        body: row.title,
        link: `/news/${row.slug}`,
        recipientId,
        dedupeKey: `news-mention:${row.id}:${recipientId}`,
      }).catch(() => {});
    }
  } catch {
    /* the article is out, the note is a bonus */
  }
}

// Whether the caller may write. Never fails: anybody without the right simply
// gets canWrite:false, so the news page can ask on every visit.
router.get("/desk/access", async (req, res) => {
  const { desk } = await newsDeskFor(req).catch(() => ({}));
  res.json({ canWrite: !!desk, admin: !!desk?.admin });
});

// --- comments ----------------------------------------------------------------

// A published article by id, or null: drafts take no comments and show none.
async function publishedArticle(id) {
  if (!isArticleId(id)) return null;
  const row = await findArticle(prisma, { id });
  return row?.status === "PUBLISHED" ? row : null;
}

// Who is reading, for `mine` and `canDelete`. Only asks about the desk when
// the request carries a token at all.
async function commentViewer(req) {
  const hasToken = (req.headers.authorization || "").startsWith("Bearer ");
  const { desk } = hasToken ? await newsDeskFor(req).catch(() => ({})) : {};
  return { discordId: req.user?.discordId ? String(req.user.discordId) : null, moderator: !!desk };
}

router.get("/comments/:articleId", optionalUser, async (req, res, next) => {
  try {
    const article = await publishedArticle(req.params.articleId);
    if (!article) return res.status(404).json({ error: "Article not found" });
    const viewer = await commentViewer(req);
    const { rows, replies, more } = await listComments(prisma, article.id, { before: req.query.before });
    const reactions = summarise(await articleReactionRows(prisma, article.id), viewer.discordId);
    const withReactions = (c) => ({ ...c, reactions: reactions.comment(c.id) });
    res.json({
      comments: threadComments(rows, replies, viewer).map((c) => ({
        ...withReactions(c),
        replies: c.replies.map(withReactions),
      })),
      articleReactions: reactions.article(article.id),
      reactionSet: REACTIONS,
      more,
      count: await countComments(prisma, article.id),
      gifSearch: gifSearchEnabled(),
    });
  } catch (e) {
    next(e);
  }
});

router.post("/comments/:articleId", requireUser, async (req, res, next) => {
  try {
    const article = await publishedArticle(req.params.articleId);
    if (!article) return res.status(404).json({ error: "Article not found" });
    const { comment, error } = sanitizeCommentInput(req.body);
    if (error) return res.status(400).json({ error });
    const discordId = String(req.user.discordId || "");
    if (!discordId) return res.status(401).json({ error: "Sign in with Discord first" });
    // An answer: the comment it answers has to be under this same article.
    let target = null;
    if (req.body?.replyTo) {
      target = isCommentId(req.body.replyTo) ? await findComment(prisma, req.body.replyTo) : null;
      if (!target || target.articleId !== article.id)
        return res.status(404).json({ error: "That comment is gone. Refresh to see the latest" });
    }
    const slow = commentRateCheck(discordId);
    if (slow) return res.status(429).json({ error: slow });
    const name = req.user.driverName || req.user.discordName || "Member";
    const row = await createComment(
      prisma,
      article.id,
      comment,
      { discordId, name, avatarUrl: req.user.avatarUrl || null, driverId: req.user.driverId || null },
      replyPlacement(target)
    );
    // The member who was answered hears about it, unless they answered themselves.
    if (target && target.discordId !== discordId) {
      await dbCreateNotification(prisma, {
        type: "REPLY",
        title: `${name} replied to your comment`,
        body: (comment.body || "sent a GIF").slice(0, 140),
        link: `/news/${article.slug}#comment-${row.id}`,
        recipientId: target.discordId,
        dedupeKey: `news-reply:${row.id}`,
      }).catch(() => {});
    }
    res.json({ comment: { ...shapeComment(row, { discordId, moderator: false }), replies: [], reactions: [] } });
  } catch (e) {
    next(e);
  }
});

// The writer of a comment, or the news desk. The desk check comes first so an
// admin signed in with the PIN (no member token) can tidy up too.
router.delete("/comments/:articleId/:id", optionalUser, async (req, res, next) => {
  try {
    if (!isCommentId(req.params.id)) return res.status(404).json({ error: "Comment not found" });
    const row = await findComment(prisma, req.params.id);
    if (!row || row.articleId !== req.params.articleId) return res.status(404).json({ error: "Comment not found" });
    const viewer = await commentViewer(req);
    if (!viewer.moderator) {
      if (!viewer.discordId) return res.status(401).json({ error: "Sign in with Discord first" });
      if (viewer.discordId !== row.discordId) return res.status(403).json({ error: "That is somebody else's comment" });
    }
    const removed = await deleteComment(prisma, row.id);
    res.json({ ok: true, removed });
  } catch (e) {
    next(e);
  }
});

// A reaction on the article or one of its comments, on or off again.
router.post("/reactions/:articleId", requireUser, async (req, res, next) => {
  try {
    const article = await publishedArticle(req.params.articleId);
    if (!article) return res.status(404).json({ error: "Article not found" });
    const r = readReaction(req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    if (r.targetType === "article") r.targetId = article.id;
    else {
      const comment = isCommentId(r.targetId) ? await findComment(prisma, r.targetId) : null;
      if (!comment || comment.articleId !== article.id)
        return res.status(404).json({ error: "That comment is gone. Refresh to see the latest" });
    }
    const discordId = String(req.user.discordId || "");
    if (!discordId) return res.status(401).json({ error: "Sign in with Discord first" });
    const slow = reactionRateCheck(discordId);
    if (slow) return res.status(429).json({ error: slow });
    const name = req.user.driverName || req.user.discordName || "Member";
    const done = await toggleReaction(prisma, { articleId: article.id, ...r, discordId, name });
    if (done.error) return res.status(409).json({ error: done.error });
    res.json({ reactions: await targetReactions(prisma, r, discordId) });
  } catch (e) {
    next(e);
  }
});

// Every opening of an article counts, signed in or not, and the answer is the
// total so far.
router.post("/article/:id/view", async (req, res, next) => {
  try {
    const article = await publishedArticle(req.params.id);
    if (!article) return res.status(404).json({ error: "Article not found" });
    res.json({ views: await recordView(prisma, article.id, { userAgent: req.headers["user-agent"] }) });
  } catch (e) {
    next(e);
  }
});

// Members only: the search spends the league's GIPHY quota.
router.get("/gifs", requireUser, async (req, res, next) => {
  try {
    if (!gifSearchEnabled()) return res.json({ gifs: [], enabled: false });
    res.json({ gifs: await searchGifs(req.query.q, { kind: req.query.kind === "stickers" ? "stickers" : "gifs" }), enabled: true });
  } catch (e) {
    next(e);
  }
});

router.post("/gifs/resolve", requireUser, async (req, res, next) => {
  try {
    const read = readGifLink(req.body?.link);
    if (read.error) return res.status(400).json({ error: read.error });
    if (read.gif) return res.json({ gif: read.gif });
    const gif = await resolveTenorPage(read.tenorPage);
    if (!gif) return res.status(400).json({ error: "Tenor didn't hand over that GIF. Try copying the GIF's own address" });
    res.json({ gif });
  } catch (e) {
    next(e);
  }
});

// --- the desk ----------------------------------------------------------------

router.use("/desk", requireNewsDesk);

function requireDeskAdmin(req, res, next) {
  if (req.newsDesk?.admin) return next();
  return res.status(403).json({ error: "Only league admins can change that" });
}

router.get("/desk", async (_req, res, next) => {
  try {
    res.json({ articles: await listAll(prisma), homeLeadId: await readHomeLeadId(prisma), categories: NEWS_CATEGORIES });
  } catch (e) {
    next(e);
  }
});

// The main story on the home page. Anybody on the desk may choose it, the
// same people who may publish; only a live article can lead.
router.put("/desk/home-lead", async (req, res, next) => {
  try {
    const id = req.body?.id ?? null;
    if (id == null) return res.json({ homeLeadId: await writeHomeLeadId(prisma, null) });
    if (!isArticleId(id)) return res.status(404).json({ error: "Article not found" });
    const row = await findArticle(prisma, { id });
    if (!row) return res.status(404).json({ error: "Article not found" });
    if (row.status !== "PUBLISHED") return res.status(400).json({ error: "Only a published article can lead the home page" });
    res.json({ homeLeadId: await writeHomeLeadId(prisma, row.id) });
  } catch (e) {
    next(e);
  }
});

router.get("/desk/settings", requireDeskAdmin, async (_req, res, next) => {
  try {
    const writers = await readNewsWriters(prisma);
    const names = writers.length
      ? await prisma.$queryRawUnsafe(
          `SELECT "discordId", "username", "displayName" FROM "MemberAccount" WHERE "discordId" IN (${writers
            .map(() => "?")
            .join(",")})`,
          ...writers
        )
      : [];
    const byId = new Map(names.map((m) => [m.discordId, m.displayName || m.username]));
    res.json({
      mode: await autoReportMode(prisma),
      modes: AUTO_REPORT_MODES,
      writers: writers.map((id) => ({ discordId: id, name: byId.get(id) || null })),
    });
  } catch (e) {
    next(e);
  }
});

router.put("/desk/settings", requireDeskAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    if (body.mode !== undefined) await setAutoReportMode(prisma, String(body.mode));
    if (Array.isArray(body.writers)) await writeNewsWriters(prisma, body.writers);
    res.json({ ok: true, mode: await autoReportMode(prisma), writers: await readNewsWriters(prisma) });
  } catch (e) {
    next(e);
  }
});

// Members an admin can name a writer: everybody who has signed in, by name.
router.get("/desk/members", requireDeskAdmin, async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim().slice(0, 40);
    if (q.length < 2) return res.json({ members: [] });
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "discordId", "username", "displayName" FROM "MemberAccount"
       WHERE "banned" = 0 AND ("username" LIKE ? ESCAPE '\\' OR "displayName" LIKE ? ESCAPE '\\')
       ORDER BY "lastLoginAt" DESC LIMIT 10`,
      like,
      like
    );
    res.json({ members: rows.map((m) => ({ discordId: m.discordId, name: m.displayName || m.username, username: m.username })) });
  } catch (e) {
    next(e);
  }
});

// Finished rounds of public seasons, newest first, for "write a race report".
router.get("/desk/rounds", async (_req, res, next) => {
  try {
    const hidden = await getPrivateSeasonIds(prisma);
    const races = await prisma.race.findMany({
      where: { isCompleted: true },
      orderBy: { date: "desc" },
      take: 40,
      select: { id: true, number: true, track: true, date: true, seasonId: true, season: { select: { number: true } } },
    });
    res.json({
      rounds: races
        .filter((r) => !hidden.has(r.seasonId))
        .map((r) => ({ id: r.id, number: r.number, track: r.track, date: r.date, season: r.season?.number ?? null })),
    });
  } catch (e) {
    next(e);
  }
});

// Every round an article can be about, newest first: finished or still to
// come, training and special events too, but not a sprint's hidden second
// row. A writer who is not an admin never sees a season that is not out yet.
router.get("/desk/races", async (req, res, next) => {
  try {
    const hidden = req.newsDesk?.admin ? new Set() : await getPrivateSeasonIds(prisma);
    const races = (
      await prisma.race.findMany({
        orderBy: [{ date: "desc" }, { number: "desc" }],
        take: 400,
        select: {
          id: true,
          number: true,
          track: true,
          date: true,
          isCompleted: true,
          seasonId: true,
          season: { select: { number: true, series: { select: { name: true } } } },
        },
      })
    ).filter((r) => !hidden.has(r.seasonId));
    const ids = races.map((r) => r.id);
    const [parents, types] = await Promise.all([readParentIds(prisma, ids), readRaceTypes(prisma, ids)]);
    res.json({
      races: races
        .filter((r) => !parents.get(r.id))
        .map((r) => ({
          id: r.id,
          number: r.number,
          track: r.track,
          date: r.date,
          isCompleted: r.isCompleted,
          type: types.get(r.id) || "CHAMPIONSHIP",
          season: r.season?.number ?? null,
          series: r.season?.series?.name || null,
        })),
    });
  } catch (e) {
    next(e);
  }
});

// An article may only point at a round that exists.
async function checkRace(article) {
  if (!article.raceId) return null;
  const race = await prisma.race.findUnique({ where: { id: article.raceId }, select: { id: true } });
  return race ? null : "That round no longer exists";
}

router.post("/desk/race-report", async (req, res, next) => {
  try {
    const raceId = String(req.body?.raceId || "");
    if (!raceId) return res.status(400).json({ error: "Pick a round" });
    const built = await buildRaceReport(prisma, raceId, { draft: true });
    if (!built) return res.status(404).json({ error: "That round has no classified result to write about" });
    const row = await createArticle(
      prisma,
      { ...built.article, status: "DRAFT" },
      { author: req.newsDesk, source: "MANUAL", raceId }
    );
    res.json({ article: shapeArticle(row) });
  } catch (e) {
    next(e);
  }
});

router.get("/desk/by-race", async (req, res, next) => {
  try {
    const ids = String(req.query.ids || "").split(",").map((s) => s.trim()).filter(Boolean);
    res.json({ byRace: Object.fromEntries(await articlesForRaces(prisma, ids)) });
  } catch (e) {
    next(e);
  }
});

// Several rounds at once (Admin, Content, News). A round that already has an
// article is left alone rather than given a second one; a round of a private
// season is only ever written as a draft, so publishing cannot leak a season
// that is not out yet. Answers what was written and what was not, and why.
const MAX_BATCH = 40;
router.post("/desk/race-reports", async (req, res, next) => {
  try {
    const raceIds = [...new Set((Array.isArray(req.body?.raceIds) ? req.body.raceIds : []).map(String))].filter(Boolean);
    if (!raceIds.length) return res.status(400).json({ error: "Pick at least one round" });
    if (raceIds.length > MAX_BATCH) return res.status(400).json({ error: `At most ${MAX_BATCH} rounds at once` });
    const publish = req.body?.publish === true;
    const existing = await articlesForRaces(prisma, raceIds);
    const created = [];
    const skipped = [];
    for (const raceId of raceIds) {
      if (existing.get(raceId)?.length) {
        skipped.push({ raceId, reason: "already has an article" });
        continue;
      }
      const built = await buildRaceReport(prisma, raceId, { draft: !publish });
      if (!built) {
        skipped.push({ raceId, reason: "no classified result" });
        continue;
      }
      const live = publish && (await seasonIsPublic(prisma, built.race.seasonId));
      const row = await createArticle(
        prisma,
        { ...built.article, status: live ? "PUBLISHED" : "DRAFT" },
        { author: req.newsDesk, source: "MANUAL", raceId }
      );
      if (row?.status === "PUBLISHED") await announceArticle(prisma, row);
      created.push(shapeArticle(row));
      if (publish && !live) skipped.push({ raceId, reason: "private season, kept as a draft" });
    }
    res.json({ created, skipped });
  } catch (e) {
    next(e);
  }
});

router.post("/desk/cover", onePicture, async (req, res, next) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: "No file uploaded" });
    const isGif = file.buffer.subarray(0, 4).toString("latin1") === "GIF8";
    const kind = isGif ? "image/gif" : sniffImageType(file.buffer);
    const ext = EXT[kind];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or GIF)" });
    if (!isGif) {
      const check = checkImageUpload(file.buffer, kind);
      if (!check.ok) return res.status(400).json({ error: check.error });
    }
    mkdirSync(NEWS_DIR, { recursive: true });
    const name = `${Date.now().toString(36)}-${randomBytes(5).toString("hex")}${ext}`;
    const dest = safeUploadPath(NEWS_DIR, name);
    if (!dest) return res.status(400).json({ error: "Upload refused" });
    writeFileSync(dest, file.buffer);
    res.json({ url: `/api/uploads/news/${name}` });
  } catch (e) {
    next(e);
  }
});

router.get("/desk/drivers", async (_req, res, next) => {
  try {
    res.json({ drivers: await driverNameLinks() });
  } catch (e) {
    next(e);
  }
});

router.get("/desk/:id", async (req, res, next) => {
  try {
    if (!isArticleId(req.params.id)) return res.status(404).json({ error: "Article not found" });
    const row = await findArticle(prisma, { id: req.params.id });
    if (!row) return res.status(404).json({ error: "Article not found" });
    res.json({ article: shapeArticle(row), race: await raceLink(row.raceId, { showPrivate: true }) });
  } catch (e) {
    next(e);
  }
});

router.post("/desk", async (req, res, next) => {
  try {
    const { article, error } = sanitizeArticleInput(req.body);
    const bad = error || (await checkRace(article));
    if (bad) return res.status(400).json({ error: bad });
    const row = await createArticle(prisma, article, { author: req.newsDesk });
    if (row?.status === "PUBLISHED") {
      await announceArticle(prisma, row);
      await notifyMentions(row, req.newsDesk?.discordId);
    }
    res.json({ article: shapeArticle(row) });
  } catch (e) {
    next(e);
  }
});

router.put("/desk/:id", async (req, res, next) => {
  try {
    if (!isArticleId(req.params.id)) return res.status(404).json({ error: "Article not found" });
    const existing = await findArticle(prisma, { id: req.params.id });
    if (!existing) return res.status(404).json({ error: "Article not found" });
    const { article, error } = sanitizeArticleInput(req.body, { partial: true });
    const bad = error || (await checkRace(article));
    if (bad) return res.status(400).json({ error: bad });
    const row = await updateArticle(prisma, existing, article);
    // The bell rings once per article, the first time it goes out.
    if (row?.status === "PUBLISHED" && existing.status !== "PUBLISHED") {
      await announceArticle(prisma, row);
      await notifyMentions(row, req.newsDesk?.discordId);
    }
    res.json({ article: shapeArticle(row) });
  } catch (e) {
    next(e);
  }
});

router.delete("/desk/:id", async (req, res, next) => {
  try {
    if (!isArticleId(req.params.id)) return res.status(404).json({ error: "Article not found" });
    await deleteArticle(prisma, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

export default router;
