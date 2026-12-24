-- Phones and browsers that get the bell as push messages (lib/push.js).
CREATE TABLE IF NOT EXISTS "PushDevice" (
  "endpoint" TEXT NOT NULL PRIMARY KEY,
  "discordId" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "topics" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "PushDevice_discordId_idx" ON "PushDevice"("discordId");
