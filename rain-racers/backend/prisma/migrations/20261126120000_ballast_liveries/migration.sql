-- AlterTable
ALTER TABLE "Season" ADD COLUMN "ballastMode" TEXT NOT NULL DEFAULT 'OFF';
ALTER TABLE "Season" ADD COLUMN "ballastTable" TEXT;
ALTER TABLE "Season" ADD COLUMN "restrictorTable" TEXT;

-- CreateTable
CREATE TABLE "Livery" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "seasonId" INTEGER NOT NULL,
    "driverId" INTEGER NOT NULL,
    "userId" INTEGER,
    "fileName" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "previewUrl" TEXT NOT NULL,
    "car" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Livery_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Livery_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Livery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Livery_seasonId_driverId_key" ON "Livery"("seasonId", "driverId");
