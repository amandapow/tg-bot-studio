import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/** A campaign message as accepted by the create/update API. */
export type GroupDripMessageInput = {
  delayMinutes: number;
  text: string;
  mediaUrl?: string | null;
  buttonsJson?: string | null;
};

const campaignDetailInclude = {
  messages: { orderBy: { position: 'asc' as const } },
  deliveries: true,
} satisfies Prisma.GroupDripCampaignInclude;

/**
 * Prisma data access for Group Drip Campaigns: campaign CRUD, message
 * replacement, and per-(message, chat) delivery tracking.
 */
@Injectable()
export class GroupDripModel {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lists campaigns with their messages and deliveries.
   * @param {string} botId - Owning bot id.
   * @returns {Promise<Array<Prisma.GroupDripCampaignGetPayload<{include: typeof campaignDetailInclude}>>>} Campaign rows.
   */
  async listCampaigns(botId: string) {
    return this.prisma.groupDripCampaign.findMany({
      where: { botId },
      orderBy: { createdAt: 'desc' },
      include: campaignDetailInclude,
    });
  }

  /**
   * Finds one campaign with messages and deliveries.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object | null>} Campaign or null.
   */
  async findCampaign(botId: string, id: string) {
    return this.prisma.groupDripCampaign.findFirst({
      where: { botId, id },
      include: campaignDetailInclude,
    });
  }

  /**
   * Creates a campaign row.
   * @param {string} botId - Owning bot id.
   * @param {string} name - Campaign name.
   * @returns {Promise<object>} Created campaign.
   */
  async createCampaign(botId: string, name: string) {
    const now = new Date().toISOString();
    return this.prisma.groupDripCampaign.create({
      data: { botId, name, status: 'draft', createdAt: now, updatedAt: now },
    });
  }

  /**
   * Replaces every message of a campaign (order preserved via `position`).
   * @param {string} campaignId - Campaign id.
   * @param {GroupDripMessageInput[]} messages - New message sequence.
   * @returns {Promise<object[]>} Stored messages.
   */
  async replaceMessages(campaignId: string, messages: GroupDripMessageInput[]) {
    return this.prisma.$transaction(async (tx) => {
      await tx.groupDripMessage.deleteMany({ where: { campaignId } });
      const created = [];
      for (const [index, message] of messages.entries()) {
        created.push(
          await tx.groupDripMessage.create({
            data: {
              campaignId,
              position: index,
              delayMinutes: message.delayMinutes,
              text: message.text,
              mediaUrl: message.mediaUrl ?? null,
              buttonsJson: message.buttonsJson ?? null,
            },
          }),
        );
      }
      return created;
    });
  }

  /**
   * Ensures a delivery row exists for every (message, chat) pair without
   * touching existing rows, so adding chats/messages never loses progress.
   * @param {string} campaignId - Campaign id.
   * @param {Array<{id: string; delayMinutes: number}>} messages - Campaign messages.
   * @param {string[]} chats - Target chat ids.
   * @param {string} startAtIso - Campaign start instant.
   * @returns {Promise<number>} Count of newly created delivery rows.
   */
  async ensureDeliveries(
    campaignId: string,
    messages: Array<{ id: string; delayMinutes: number }>,
    chats: string[],
    startAtIso: string,
  ): Promise<number> {
    const startMs = Date.parse(startAtIso);
    const existing = await this.prisma.groupDripDelivery.findMany({
      where: { campaignId },
      select: { messageId: true, chatId: true },
    });
    const seen = new Set(existing.map((row) => `${row.messageId}:${row.chatId}`));
    const rows = [] as Array<{
      campaignId: string;
      messageId: string;
      chatId: string;
      dueAt: string;
      status: string;
    }>;
    for (const message of messages) {
      const dueAt = new Date(startMs + message.delayMinutes * 60_000).toISOString();
      for (const chatId of chats) {
        if (seen.has(`${message.id}:${chatId}`)) continue;
        rows.push({ campaignId, messageId: message.id, chatId, dueAt, status: 'pending' });
      }
    }
    if (!rows.length) return 0;
    const result = await this.prisma.groupDripDelivery.createMany({ data: rows });
    return result.count;
  }

  /**
   * Removes every delivery of a campaign (fresh restart).
   * @param {string} campaignId - Campaign id.
   * @returns {Promise<void>} Completion.
   */
  async clearDeliveries(campaignId: string): Promise<void> {
    await this.prisma.groupDripDelivery.deleteMany({ where: { campaignId } });
  }

  /**
   * Updates campaign scalar fields.
   * @param {string} id - Campaign id.
   * @param {Record<string, unknown>} data - Patch fields.
   * @returns {Promise<object>} Updated campaign.
   */
  async updateCampaign(id: string, data: Record<string, unknown>) {
    return this.prisma.groupDripCampaign.update({
      where: { id },
      data: { ...data, updatedAt: new Date().toISOString() },
      include: campaignDetailInclude,
    });
  }

  /**
   * Deletes a campaign (messages and deliveries cascade).
   * @param {string} id - Campaign id.
   * @returns {Promise<void>} Completion.
   */
  async deleteCampaign(id: string): Promise<void> {
    await this.prisma.groupDripCampaign.delete({ where: { id } });
  }

  /**
   * Finds pending deliveries of active campaigns whose time has arrived.
   * @param {string} nowIso - Current instant.
   * @returns {Promise<Array<{id: string; chatId: string; botId: string; campaignId: string; attempts: number; message: {id: string; position: number; text: string; mediaUrl: string | null; buttonsJson: string | null}}>>} Due deliveries.
   */
  async dueDeliveries(nowIso: string) {
    return this.prisma.groupDripDelivery.findMany({
      where: {
        status: 'pending',
        campaign: { status: 'active' },
        OR: [
          { retryAt: { lte: nowIso } },
          { retryAt: null, dueAt: { lte: nowIso } },
        ],
      },
      include: { message: true, campaign: { select: { botId: true, name: true } } },
      orderBy: [{ dueAt: 'asc' }],
    });
  }

  /**
   * Marks a delivery as sent.
   * @param {string} id - Delivery id.
   * @param {string} sentAtIso - Delivery instant.
   * @returns {Promise<void>} Completion.
   */
  async markSent(id: string, sentAtIso: string): Promise<void> {
    await this.prisma.groupDripDelivery.update({
      where: { id },
      data: { status: 'sent', sentAt: sentAtIso, error: null, retryAt: null },
    });
  }

  /**
   * Records a failed attempt: backoff retry or terminal failure.
   * @param {string} id - Delivery id.
   * @param {number} attempts - Attempt count after this failure.
   * @param {number} maxAttempts - Attempts allowed before giving up.
   * @param {string} retryAtIso - Backoff retry instant (or null when terminal).
   * @param {string} error - Error message.
   * @returns {Promise<void>} Completion.
   */
  async markAttempt(id: string, attempts: number, maxAttempts: number, retryAtIso: string | null, error: string): Promise<void> {
    await this.prisma.groupDripDelivery.update({
      where: { id },
      data: {
        attempts,
        retryAt: retryAtIso,
        error,
        ...(attempts >= maxAttempts ? { status: 'failed' } : {}),
      },
    });
  }

  /**
   * Shifts every pending delivery's due/retry times by `deltaMs` (resume).
   * @param {string} campaignId - Campaign id.
   * @param {number} deltaMs - Elapsed paused duration in milliseconds.
   * @returns {Promise<void>} Completion.
   */
  async shiftPending(campaignId: string, deltaMs: number): Promise<void> {
    const pending = await this.prisma.groupDripDelivery.findMany({
      where: { campaignId, status: 'pending' },
      select: { id: true, dueAt: true, retryAt: true },
    });
    await this.prisma.$transaction(
      pending.map((row) =>
        this.prisma.groupDripDelivery.update({
          where: { id: row.id },
          data: {
            dueAt: new Date(Date.parse(row.dueAt) + deltaMs).toISOString(),
            ...(row.retryAt
              ? { retryAt: new Date(Date.parse(row.retryAt) + deltaMs).toISOString() }
              : {}),
          },
        }),
      ),
    );
  }

  /**
   * Skips every pending delivery (cancel).
   * @param {string} campaignId - Campaign id.
   * @returns {Promise<void>} Completion.
   */
  async skipPending(campaignId: string): Promise<void> {
    await this.prisma.groupDripDelivery.updateMany({
      where: { campaignId, status: 'pending' },
      data: { status: 'skipped' },
    });
  }

  /**
   * Finds pending deliveries (with message previews) for campaigns.
   * @param {string[]} campaignIds - Campaign ids.
   * @returns {Promise<Array<object>>} Pending delivery rows with messages.
   */
  async pendingDeliveries(campaignIds: string[]) {
    if (!campaignIds.length) return [];
    return this.prisma.groupDripDelivery.findMany({
      where: { campaignId: { in: campaignIds }, status: 'pending' },
      include: { message: { select: { position: true, text: true } } },
      take: 2000,
    });
  }

  /**
   * Counts deliveries per status for campaigns.
   * @param {string[]} campaignIds - Campaign ids.
   * @returns {Promise<Array<{campaignId: string; status: string; count: number}>>} Count rows.
   */
  async deliveryCounts(campaignIds: string[]) {
    if (!campaignIds.length) return [];
    return this.prisma.groupDripDelivery.groupBy({
      by: ['campaignId', 'status'],
      where: { campaignId: { in: campaignIds } },
      _count: { _all: true },
    });
  }

  /**
   * Maps chat ids to titles via the connections address book.
   * @param {string} botId - Owning bot id.
   * @returns {Promise<Record<string, string>>} chatId → title map.
   */
  async chatTitles(botId: string): Promise<Record<string, string>> {
    const rows = await this.prisma.chatConnection.findMany({
      where: { botId },
      select: { chatId: true, title: true },
    });
    return Object.fromEntries(rows.map((row) => [row.chatId, row.title]));
  }
}