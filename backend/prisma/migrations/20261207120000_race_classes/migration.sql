-- Car classes of a multi-class race (a special event like Le Mans with GTP and
-- GT3 on track together). "carClasses" is the race's list of classes as JSON
-- (null = one field, every race before this), "carClass" the class a result's
-- car ran in. Positions, points and honours are counted per class.
-- Mirrored by ensureAppSchema (lib/raceClasses.js).
ALTER TABLE "Race" ADD COLUMN "carClasses" TEXT;
ALTER TABLE "RaceResult" ADD COLUMN "carClass" TEXT;
