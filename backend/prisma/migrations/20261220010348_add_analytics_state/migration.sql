-- CreateTable
CREATE TABLE "AnalyticsState" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "instanceId" TEXT,
    "consentVersion" INTEGER NOT NULL DEFAULT 0,
    "decidedAt" DATETIME,
    "sendOffsetMinutes" INTEGER,
    "lastSentAt" DATETIME,
    "lastPayload" TEXT
);
