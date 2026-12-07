-- Second driver of a shared car (driver-swap endurance race): one result
-- row per car, the co-driver rides on it. Mirrored by ensureAppSchema.
ALTER TABLE "RaceResult" ADD COLUMN "coDriverId" TEXT;
