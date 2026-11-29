-- A member's own settings (the menu under their name), as JSON. Null = the defaults.
ALTER TABLE "User" ADD COLUMN "prefs" TEXT;
