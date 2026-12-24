-- What the race server's entry_list.ini needs to know: the car's folder name,
-- the skins to hand out, the number of places, and a driver's own skin.
ALTER TABLE "Season" ADD COLUMN "acCar" TEXT;
ALTER TABLE "Season" ADD COLUMN "acSkins" TEXT;
ALTER TABLE "Season" ADD COLUMN "acSlots" INTEGER;
ALTER TABLE "Race" ADD COLUMN "acCar" TEXT;
ALTER TABLE "Race" ADD COLUMN "acSkins" TEXT;
ALTER TABLE "Entry" ADD COLUMN "acSkin" TEXT;
