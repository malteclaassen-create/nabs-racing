-- Whether the driver names in a news article's text are links to their pages
-- (lib/news.js). On unless the writer switches it off for that article.
ALTER TABLE "NewsArticle" ADD COLUMN "linkDrivers" INTEGER NOT NULL DEFAULT 1;
