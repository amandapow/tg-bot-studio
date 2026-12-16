-- CreateTable
CREATE TABLE "group_drip_campaigns" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bot_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "chat_ids_json" TEXT,
    "start_at" TEXT,
    "paused_at" TEXT,
    "created_at" TEXT NOT NULL,
    "updated_at" TEXT NOT NULL,
    CONSTRAINT "group_drip_campaigns_bot_id_fkey" FOREIGN KEY ("bot_id") REFERENCES "bots" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "group_drip_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaign_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "delay_minutes" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "media_url" TEXT,
    "buttons_json" TEXT,
    CONSTRAINT "group_drip_messages_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "group_drip_campaigns" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "group_drip_deliveries" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaign_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "due_at" TEXT NOT NULL,
    "retry_at" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TEXT,
    "error" TEXT,
    CONSTRAINT "group_drip_deliveries_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "group_drip_campaigns" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "group_drip_deliveries_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "group_drip_messages" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "group_drip_campaigns_bot_id_idx" ON "group_drip_campaigns"("bot_id");

-- CreateIndex
CREATE UNIQUE INDEX "group_drip_messages_campaign_id_position_key" ON "group_drip_messages"("campaign_id", "position");

-- CreateIndex
CREATE INDEX "group_drip_deliveries_campaign_id_status_idx" ON "group_drip_deliveries"("campaign_id", "status");

-- CreateIndex
CREATE INDEX "group_drip_deliveries_status_due_at_idx" ON "group_drip_deliveries"("status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "group_drip_deliveries_campaign_id_message_id_chat_id_key" ON "group_drip_deliveries"("campaign_id", "message_id", "chat_id");
