import { BadRequestException, Injectable, NotFoundException, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { InlineKeyboard, type Api } from 'grammy';
import { BotPoolService } from '../../bot-engine/bot-pool.service';
import { renderTemplate } from '../../common/utils/template.util';
import { safeTimeZone, wallTimeToUtc } from '../../common/utils/tz.util';
import { safeJsonObjectParse, safeJsonParse } from '../../common/utils/json.util';
import { normalizeChatTargets } from '../../common/utils/chat-targets.util';
import { SystemSettingsService } from '../../database/system-settings.service';
import { GroupDripModel, type GroupDripMessageInput } from './group-drip.model';

/** Dispatch interval for the group drip ticker (30 seconds). */
const TICK_INTERVAL_MS = 30_000;

/** Transient delivery attempts before a (message, chat) pair is failed. */
const MAX_ATTEMPTS = 5;

/** Backoff growth per failed attempt (minutes). */
const RETRY_BACKOFF_MINUTES = 5;

/** Pace between Telegram sends to stay clear of flood limits. */
const SEND_PACE_MS = 50;

/**
 * Group Drip Campaigns: publishes one message sequence to several groups or
 * channels over time. Delays are cumulative from the campaign start instant
 * (`dueAt = startAt + delayMinutes`), every (message, chat) pair is tracked
 * independently, and one group's failure never blocks another's messages.
 * @module modules/group-drip
 */
@Injectable()
export class GroupDripService implements OnModuleInit, OnApplicationShutdown {
  private readonly ticker: ReturnType<typeof setInterval>;
  private isRunning = false;

  constructor(
    private readonly model: GroupDripModel,
    private readonly pool: BotPoolService,
    private readonly settings: SystemSettingsService,
  ) {
    this.ticker = setInterval(() => {
      void this.dispatchDue();
    }, TICK_INTERVAL_MS);
  }

  onModuleInit(): void {
    // The ticker is already armed by the constructor; nothing else to boot.
  }

  onApplicationShutdown(): void {
    clearInterval(this.ticker);
  }

  // ── API surface ──────────────────────────────────────────────────────────

  /**
   * Creates a campaign (draft by default, or starts it immediately when
   * `startNow` is true / `startAt` is provided).
   * @param {string} botId - Owning bot id.
   * @param {Record<string, unknown>} data - Name, target chats, messages, schedule.
   * @returns {Promise<object>} Created campaign detail.
   */
  async create(botId: string, data: Record<string, unknown>) {
    const name = String(data.name ?? '').trim();
    if (!name) throw new BadRequestException('Campaign name is required');
    const chats = normalizeChatTargets(data.targetChatIds ?? data.targetChatId);
    if (!chats.length) throw new BadRequestException('Select at least one target group or channel');
    const messages = normalizeMessages(data.messages);
    if (!messages.length) throw new BadRequestException('Add at least one message to the sequence');

    const campaign = await this.model.createCampaign(botId, name);
    await this.model.updateCampaign(campaign.id, { chatIdsJson: JSON.stringify(chats) });
    await this.model.replaceMessages(campaign.id, messages);

    if (data.startNow === true || data.startAt !== undefined) {
      await this.start(botId, campaign.id, {
        startAt: data.startAt === undefined ? undefined : String(data.startAt),
      });
    }
    return this.detail(botId, campaign.id);
  }

  /**
   * Lists campaigns with per-status delivery counts and the next pending due.
   * @param {string} botId - Owning bot id.
   * @returns {Promise<object[]>} Campaign history rows.
   */
  async list(botId: string) {
    const campaigns = await this.model.listCampaigns(botId);
    if (!campaigns.length) return [];
    const ids = campaigns.map((campaign) => campaign.id);
    const counts = await this.model.deliveryCounts(ids);
    const titles = await this.model.chatTitles(botId);
    const pending = await this.pendingDueRows(ids);

    return campaigns.map((campaign) => {
      const countMap = new Map<string, number>();
      for (const row of counts) {
        if (row.campaignId === campaign.id) {
          countMap.set(row.status, row._count._all);
        }
      }
      const chats = readChatIds(campaign.chatIdsJson);
      const pendingRows = pending.filter((row) => row.campaignId === campaign.id);
      pendingRows.sort((a, b) => effectiveAt(a).localeCompare(effectiveAt(b)));
      const next = pendingRows[0];
      const totalMessages = campaign.messages.length;
      const delivered = countMap.get('sent') ?? 0;
      const failed = countMap.get('failed') ?? 0;
      const pendingCount = countMap.get('pending') ?? 0;
      const skipped = countMap.get('skipped') ?? 0;
      return {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        startAt: campaign.startAt,
        createdAt: campaign.createdAt,
        chats: chats.map((chatId) => ({ chatId, title: titles[chatId] ?? chatId })),
        totalMessages,
        delivered,
        failed,
        pending: pendingCount,
        skipped,
        nextMessage: next
          ? {
              position: next.message?.position ?? null,
              text: next.message?.text?.slice(0, 80) ?? null,
              dueAt: effectiveAt(next),
              chatId: next.chatId,
              chatTitle: titles[next.chatId] ?? next.chatId,
            }
          : null,
      };
    });
  }

  /**
   * Returns one campaign with messages and per-chat deliveries.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Campaign detail.
   */
  async detail(botId: string, id: string) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    const titles = await this.model.chatTitles(botId);
    const chats = readChatIds(campaign.chatIdsJson);
    return {
      ...campaign,
      chats: chats.map((chatId) => ({ chatId, title: titles[chatId] ?? chatId })),
    };
  }

  /**
   * Per-message progress matrix: one row per message with each chat's status.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Progress payload.
   */
  async progress(botId: string, id: string) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    const titles = await this.model.chatTitles(botId);
    const chats = readChatIds(campaign.chatIdsJson);
    const rows = campaign.messages.map((message) => ({
      messageId: message.id,
      position: message.position,
      delayMinutes: message.delayMinutes,
      text: message.text,
      mediaUrl: message.mediaUrl,
      plannedAt: campaign.startAt
        ? new Date(Date.parse(campaign.startAt) + message.delayMinutes * 60_000).toISOString()
        : null,
      chats: chats.map((chatId) => {
        const delivery = campaign.deliveries.find(
          (row) => row.messageId === message.id && row.chatId === chatId,
        );
        return {
          chatId,
          chatTitle: titles[chatId] ?? chatId,
          status: delivery?.status ?? 'pending',
          dueAt: delivery?.dueAt ?? null,
          retryAt: delivery?.retryAt ?? null,
          sentAt: delivery?.sentAt ?? null,
          attempts: delivery?.attempts ?? 0,
          error: delivery?.error ?? null,
        };
      }),
    }));
    const flat = rows.flatMap((row) => row.chats);
    return {
      campaign: { id: campaign.id, name: campaign.name, status: campaign.status, startAt: campaign.startAt },
      chats: chats.map((chatId) => ({ chatId, title: titles[chatId] ?? chatId })),
      rows,
      totals: {
        messages: campaign.messages.length,
        delivered: flat.filter((cell) => cell.status === 'sent').length,
        failed: flat.filter((cell) => cell.status === 'failed').length,
        pending: flat.filter((cell) => cell.status === 'pending').length,
        skipped: flat.filter((cell) => cell.status === 'skipped').length,
      },
    };
  }

  /**
   * Renames a campaign and/or replaces its messages and target chats.
   * Message edits are blocked while the campaign runs; targets can be added
   * mid-flight (new chats receive the still-pending messages).
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @param {Record<string, unknown>} data - Patch fields.
   * @returns {Promise<object>} Updated campaign detail.
   */
  async update(botId: string, id: string, data: Record<string, unknown>) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');

    const patch: Record<string, unknown> = {};
    if (data.name !== undefined) {
      const name = String(data.name).trim();
      if (!name) throw new BadRequestException('Campaign name is required');
      patch.name = name;
    }
    if (data.targetChatIds !== undefined || data.targetChatId !== undefined) {
      const chats = normalizeChatTargets(data.targetChatIds ?? data.targetChatId);
      if (!chats.length) throw new BadRequestException('Select at least one target group or channel');
      patch.chatIdsJson = JSON.stringify(chats);
    }
    let messages: GroupDripMessageInput[] | null = null;
    if (data.messages !== undefined) {
      messages = normalizeMessages(data.messages);
      if (!messages.length) throw new BadRequestException('Add at least one message to the sequence');
    }

    if (messages && campaign.status === 'active') {
      throw new BadRequestException('Pause the campaign before editing its messages');
    }

    await this.model.updateCampaign(id, patch);
    if (messages) {
      await this.model.replaceMessages(id, messages);
      // Keep existing sent history for unchanged (position, delay, text) pairs?
      // Messages are replaced wholesale; deliveries cascade only via message id.
    }
    // Re-sync delivery rows for the (possibly new) message/chat matrix.
    const fresh = await this.model.findCampaign(botId, id);
    if (fresh) {
      const chats = readChatIds(fresh.chatIdsJson);
      if (fresh.startAt && chats.length) {
        await this.model.ensureDeliveries(id, fresh.messages, chats, fresh.startAt);
      }
    }
    return this.detail(botId, id);
  }

  /**
   * Deletes a campaign together with its messages and deliveries.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<void>} Completion.
   */
  async remove(botId: string, id: string) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    await this.model.deleteCampaign(id);
  }

  /**
   * Starts (or restarts) a campaign: every message gets a delivery row per
   * target chat, due `startAt + delayMinutes`.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @param {{ startAt?: string }} [options] - Future start instant (naive → bot timezone).
   * @returns {Promise<object>} Updated campaign detail.
   */
  async start(botId: string, id: string, options: { startAt?: string } = {}) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status === 'active') throw new BadRequestException('Campaign is already active');
    if (campaign.status === 'paused') throw new BadRequestException('Resume the campaign instead of starting it');

    const chats = readChatIds(campaign.chatIdsJson);
    if (!chats.length) throw new BadRequestException('Select at least one target group or channel');
    if (!campaign.messages.length) throw new BadRequestException('Add at least one message to the sequence');

    const startAt = options.startAt
      ? await this.toUtcInstant(botId, options.startAt)
      : new Date().toISOString();
    await this.model.clearDeliveries(id);
    await this.model.ensureDeliveries(id, campaign.messages, chats, startAt);
    await this.model.updateCampaign(id, { status: 'active', startAt, pausedAt: null });
    return this.detail(botId, id);
  }

  /**
   * Pauses an active campaign (pending deliveries freeze at their times).
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Updated campaign detail.
   */
  async pause(botId: string, id: string) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status !== 'active') throw new BadRequestException('Only an active campaign can be paused');
    await this.model.updateCampaign(id, { status: 'paused', pausedAt: new Date().toISOString() });
    return this.detail(botId, id);
  }

  /**
   * Resumes a paused campaign, shifting pending due times by the paused span.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Updated campaign detail.
   */
  async resume(botId: string, id: string) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status !== 'paused') throw new BadRequestException('Only a paused campaign can be resumed');
    const delta = campaign.pausedAt
      ? Date.now() - Date.parse(campaign.pausedAt)
      : 0;
    if (delta > 0) await this.model.shiftPending(id, delta);
    await this.model.updateCampaign(id, { status: 'active', pausedAt: null });
    return this.detail(botId, id);
  }

  /**
   * Cancels a campaign: pending deliveries are skipped, history is kept.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Updated campaign detail.
   */
  async cancel(botId: string, id: string) {
    const campaign = await this.model.findCampaign(botId, id);
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status === 'completed' || campaign.status === 'cancelled') {
      return this.detail(botId, id);
    }
    await this.model.skipPending(id);
    await this.model.updateCampaign(id, { status: 'cancelled', pausedAt: null });
    return this.detail(botId, id);
  }

  // ── Dispatcher ────────────────────────────────────────────────────────────

  /**
   * Ticker tick: sends every due delivery, one chat at a time, and completes
   * campaigns once no pending deliveries remain.
   * @returns {Promise<void>} Completion.
   */
  private async dispatchDue(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const due = await this.model.dueDeliveries(nowIso);
      const titleCache = new Map<string, Record<string, string>>();
      const touched = new Set<string>();

      for (const delivery of due) {
        const botId = delivery.campaign.botId;
        const bot = this.pool.getBot(botId);
        if (!bot) continue; // Bot offline: leave pending, retry next tick.
        let titles = titleCache.get(botId);
        if (!titles) {
          titles = await this.model.chatTitles(botId);
          titleCache.set(botId, titles);
        }
        const message = delivery.message;
        const text = renderTemplate(message.text, {
          bot_name: bot.botInfo?.first_name ?? '',
          date: now.toLocaleDateString('en-CA'),
          time: now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
          group_name: titles[delivery.chatId] ?? '',
        });
        const buttons = parseButtons(message.buttonsJson);
        const keyboard = buttons.length
          ? new InlineKeyboard(buttons.map((button) => [InlineKeyboard.url(button.text, button.url)]))
          : undefined;
        try {
          await sendToChat(bot.api, delivery.chatId, text, message.mediaUrl, keyboard);
          await this.model.markSent(delivery.id, new Date().toISOString());
          touched.add(delivery.campaignId);
        } catch (error) {
          const attempts = delivery.attempts + 1;
          const retryAt =
            attempts >= MAX_ATTEMPTS
              ? null
              : new Date(Date.now() + attempts * RETRY_BACKOFF_MINUTES * 60_000).toISOString();
          await this.model.markAttempt(
            delivery.id,
            attempts,
            MAX_ATTEMPTS,
            retryAt,
            error instanceof Error ? error.message : String(error),
          );
          touched.add(delivery.campaignId);
        }
        await sleep(SEND_PACE_MS);
      }

      for (const campaignId of touched) {
        const counts = await this.model.deliveryCounts([campaignId]);
        const pending = counts.find((row) => row.status === 'pending');
        if (!pending) {
          await this.model.updateCampaign(campaignId, { status: 'completed' });
        }
      }
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * Normalizes a submitted schedule instant to UTC. Naive wall times are
   * interpreted in the bot's IANA timezone (DST-correct).
   * @param {string} botId - Owning bot id.
   * @param {string} submitted - Submitted ISO-ish timestamp.
   * @returns {Promise<string>} UTC ISO instant.
   */
  private async toUtcInstant(botId: string, submitted: string): Promise<string> {
    if (submitted.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(submitted)) {
      return submitted;
    }
    const parsed = new Date(submitted);
    if (Number.isNaN(parsed.getTime())) return submitted;

    const zone = safeTimeZone(this.settings.getBotSetting(botId, 'timezone'));
    const wallMatch = submitted.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (zone !== 'UTC' && wallMatch) {
      return wallTimeToUtc(
        zone,
        Number(wallMatch[1]),
        Number(wallMatch[2]),
        Number(wallMatch[3]),
        Number(wallMatch[4]),
        Number(wallMatch[5]),
      ).toISOString();
    }
    return parsed.toISOString();
  }

  /**
   * Reads pending deliveries (with messages) for the next-due computation.
   * @param {string[]} campaignIds - Campaign ids.
   * @returns {Promise<Array<object>>} Pending delivery rows.
   */
  private async pendingDueRows(campaignIds: string[]) {
    return this.model.pendingDeliveries(campaignIds);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Validates and normalizes a submitted message sequence.
 * @param {unknown} input - Raw messages payload.
 * @returns {GroupDripMessageInput[]} Normalized messages.
 */
function normalizeMessages(input: unknown): GroupDripMessageInput[] {
  if (!Array.isArray(input)) throw new BadRequestException('Messages must be a JSON array');
  if (!input.length) return [];
  const messages: GroupDripMessageInput[] = [];
  for (const [index, raw] of input.entries()) {
    if (typeof raw !== 'object' || raw === null) {
      throw new BadRequestException(`Message ${index + 1} must be an object with delayMinutes and text`);
    }
    const row = raw as Record<string, unknown>;
    const delay = Number(row.delayMinutes ?? row.delay_minutes ?? 0);
    if (!Number.isFinite(delay) || delay < 0 || !Number.isInteger(delay)) {
      throw new BadRequestException(`Message ${index + 1}: delayMinutes must be a whole number of minutes (0 or more)`);
    }
    const text = String(row.text ?? '').trim();
    if (!text) throw new BadRequestException(`Message ${index + 1}: text is required`);
    const mediaUrl = row.mediaUrl === undefined || row.mediaUrl === null || row.mediaUrl === ''
      ? null
      : String(row.mediaUrl);
    const buttons = Array.isArray(row.buttons) ? row.buttons : null;
    messages.push({
      delayMinutes: delay,
      text,
      mediaUrl,
      buttonsJson: buttons?.length ? JSON.stringify(normalizeButtons(buttons)) : null,
    });
  }
  return messages;
}

/**
 * Normalizes an inline keyboard payload into {text, url} rows.
 * @param {unknown[]} buttons - Raw button entries.
 * @returns {Array<{text: string; url: string}>} Normalized buttons.
 */
function normalizeButtons(buttons: unknown[]): Array<{ text: string; url: string }> {
  const out: Array<{ text: string; url: string }> = [];
  for (const raw of buttons) {
    if (typeof raw !== 'object' || raw === null) continue;
    const button = raw as Record<string, unknown>;
    const text = String(button.text ?? '').trim();
    const url = String(button.url ?? '').trim();
    if (text && url) out.push({ text, url });
  }
  return out;
}

/**
 * Parses stored buttons JSON defensively.
 * @param {string | null} buttonsJson - Stored JSON.
 * @returns {Array<{text: string; url: string}>} Button rows.
 */
function parseButtons(buttonsJson: string | null): Array<{ text: string; url: string }> {
  if (!buttonsJson) return [];
  const parsed = safeJsonObjectParse(buttonsJson);
  return Array.isArray(parsed) ? normalizeButtons(parsed) : [];
}

/**
 * Reads stored chat ids defensively.
 * @param {string | null} chatIdsJson - Stored JSON array.
 * @returns {string[]} Chat ids.
 */
function readChatIds(chatIdsJson: string | null): string[] {
  if (!chatIdsJson) return [];
  const parsed = safeJsonParse(chatIdsJson, [] as string[], 'group-drip.chatIdsJson');
  return Array.isArray(parsed) ? normalizeChatTargets(parsed) : [];
}

/**
 * Sends text (and optional media + inline keyboard) to one chat.
 * @param {Api} api - Bot API client.
 * @param {string} chatId - Target chat id.
 * @param {string} text - Rendered text.
 * @param {string | null} mediaUrl - Optional media URL.
 * @param {InlineKeyboard | undefined} keyboard - Optional inline keyboard.
 * @returns {Promise<void>} Completion.
 */
async function sendToChat(
  api: Api,
  chatId: string,
  text: string,
  mediaUrl: string | null,
  keyboard: InlineKeyboard | undefined,
): Promise<void> {
  const options = keyboard
    ? { parse_mode: 'HTML' as const, reply_markup: keyboard }
    : { parse_mode: 'HTML' as const };
  if (!mediaUrl) {
    await api.sendMessage(chatId, text, options);
    return;
  }
  const caption = { ...options, caption: text };
  const lower = mediaUrl.toLowerCase();
  if (lower.includes('.mp4') || lower.includes('.mov') || lower.includes('.webm')) {
    await api.sendVideo(chatId, mediaUrl, caption);
  } else if (lower.includes('.gif')) {
    await api.sendAnimation(chatId, mediaUrl, caption);
  } else if (lower.includes('.pdf') || lower.includes('.zip')) {
    await api.sendDocument(chatId, mediaUrl, caption);
  } else {
    await api.sendPhoto(chatId, mediaUrl, caption);
  }
}

/**
 * Effective time of a delivery (retry overrides the planned due time).
 * @param {{retryAt: string | null; dueAt: string}} row - Delivery row.
 * @returns {string} Effective ISO instant.
 */
function effectiveAt(row: { retryAt: string | null; dueAt: string }): string {
  return row.retryAt ?? row.dueAt;
}

/**
 * Sleeps for the given duration.
 * @param {number} ms - Milliseconds.
 * @returns {Promise<void>} Completion.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export { normalizeMessages };