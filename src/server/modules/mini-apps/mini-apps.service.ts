import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MiniApp } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { MiniAppModel } from './mini-app.model';
import { SystemSettingsService } from '../../database/system-settings.service';
import { BotPoolService } from '../../bot-engine/bot-pool.service';
import { BotModel } from '../../bots/bot.model';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AiAssistantService, type AiConfig } from '../ai-assistant/ai-assistant.service';
import { calculatePrizeWeights, drawPrizeByRoll } from '../../common/utils/spin.util';
import { escapeHtml } from '../../common/utils/telegram-text.util';
import { safeJsonObjectParse } from '../../common/utils/json.util';
import { verifyCatalogOrder, type VerifiedCartItem } from './catalog-order.util';
import { StudioException } from '../../common/errors/studio-error';

/**
 * Mini App row shape.
 */
export type MiniAppRow = MiniApp;

// Assign deterministic IDs to legacy questions on read. The editor carries
// them through reordering and renaming and persists them on the next save.
function formConfig(template: string, config: unknown): unknown {
  if (
    template !== 'forms' ||
    !config ||
    typeof config !== 'object' ||
    !('fields' in config) ||
    !Array.isArray(config.fields)
  )
    return config;
  const used = new Set<string>();
  const reserved = new Set(config.fields.map((field) => field?.id));
  const fields = config.fields.map((field, index) => {
    let id = field?.id;
    if (typeof id !== 'string' || !id || used.has(id)) {
      id = 'field-' + (index + 1);
      while (used.has(id) || reserved.has(id)) id += '-';
    }
    used.add(id);
    return { ...field, id };
  });
  return { ...config, fields };
}

/** Allowed Mini App template types. */
const TEMPLATE_TYPES = [
  'ecommerce',
  'loyalty',
  'forms',
  'spin',
  'webview',
  'profile',
  'achievements',
  'leaderboard',
  'support',
] as const;

/**
 * Mini App studio service: CRUD, one-click chat menu button publishing,
 * orders, loyalty points with daily check-in, and form submissions.
 * Powered by MiniAppModel and Prisma.
 */
@Injectable()
export class MiniAppsService {
  private readonly logger = new Logger(MiniAppsService.name);
  /** Title of the auto-generated catalogue knowledge doc (one per bot). */
  static readonly CATALOG_DOC_TITLE = 'Business Catalog (auto)';

  /**
   * @param {MiniAppModel} miniAppModel - Domain model for mini apps and orders.
   * @param {PrismaService} prisma - Prisma ORM access service.
   * @param {SystemSettingsService} settings - Bot settings key-value store.
   * @param {BotPoolService} pool - Multi-bot runtime pool.
   * @param {WebhooksService} webhooks - Outgoing event dispatch.
   * @param {BotModel} botModel - Bot/module rows (module config for AI + support).
   * @param {AiAssistantService} ai - AI knowledge sync for catalogue grounding.
   */
  constructor(
    private readonly miniAppModel: MiniAppModel,
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly pool: BotPoolService,
    private readonly webhooks: WebhooksService,
    private readonly botModel: BotModel,
    private readonly ai: AiAssistantService,
  ) {}

  /**
   * Lists Mini Apps for a bot with decoded config.
   */
  async list(botId: string): Promise<Array<Record<string, unknown>>> {
    const rows = await this.miniAppModel.list(botId);
    return rows.map((row) => ({
      ...row,
      config: formConfig(
        row.templateType,
        safeJsonObjectParse(row.configJson, {}, 'mini-app:config'),
      ),
      theme: safeJsonObjectParse(row.themeJson, {}, 'mini-app:theme'),
    }));
  }

  /**
   * Creates a Mini App.
   */
  async create(botId: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
    const templateType = String(data.templateType ?? '');
    if (!TEMPLATE_TYPES.includes(templateType as (typeof TEMPLATE_TYPES)[number])) {
      throw new BadRequestException(`templateType must be one of: ${TEMPLATE_TYPES.join(', ')}`);
    }
    const slug = String(data.slug ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-');
    if (!slug) throw new StudioException('SLUG_REQUIRED', 'slug is required');

    const existing = await this.miniAppModel.findBySlug(slug);
    if (existing) {
      throw new StudioException('SLUG_IN_USE', 'slug is already in use');
    }

    if (templateType === 'profile' || templateType === 'achievements') {
      await this.validateProfileChat(botId, data.config);
    }
    const name = String(data.name ?? '').trim();
    if (!name) throw new StudioException('APP_NAME_REQUIRED', 'Enter an app name');
    const config = formConfig(templateType, data.config ?? {});
    const created = await this.miniAppModel.create({
      botId,
      name,
      slug,
      templateType,
      title: String(data.title ?? data.name ?? 'Mini App'),
      description: (data.description as string) ?? null,
      iconUrl: (data.iconUrl as string) ?? null,
      configJson: JSON.stringify(config),
      themeJson: JSON.stringify(data.theme ?? {}),
    });

    if (templateType === 'ecommerce') {
      // Keep the AI salesperson grounded: mirror the catalogue into knowledge.
      void this.syncCatalogKnowledge(botId, created.id).catch(() => undefined);
    }

    return {
      ...created,
      config,
      theme: data.theme ?? {},
    };
  }

  /**
   * Updates a Mini App.
   */
  async update(
    botId: string,
    id: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const existing = await this.miniAppModel.findById(id);
    if (!existing || existing.botId !== botId) {
      throw new NotFoundException(`Mini app ${id} not found`);
    }

    if (
      data.config &&
      (existing.templateType === 'profile' || existing.templateType === 'achievements')
    ) {
      await this.validateProfileChat(botId, data.config);
    }
    if (data.name !== undefined && !String(data.name).trim())
      throw new StudioException('APP_NAME_REQUIRED', 'Enter an app name');
    const updated = await this.miniAppModel.update(botId, id, {
      name: data.name !== undefined ? String(data.name).trim() : undefined,
      title: data.title !== undefined ? String(data.title) : undefined,
      description: data.description !== undefined ? (data.description as string) : undefined,
      iconUrl: data.iconUrl !== undefined ? (data.iconUrl as string) : undefined,
      configJson: data.config
        ? JSON.stringify(formConfig(existing.templateType, data.config))
        : undefined,
      expectedConfigJson:
        typeof data.expectedConfigJson === 'string' || data.expectedConfigJson === null
          ? data.expectedConfigJson
          : undefined,
      themeJson: data.theme ? JSON.stringify(data.theme) : undefined,
      isActive: data.isActive === undefined ? undefined : data.isActive ? 1 : 0,
    });

    if (data.config !== undefined && updated.templateType === 'ecommerce') {
      // Catalogue edited — re-sync the AI knowledge doc so Jack never
      // quotes stale products, prices or promises.
      void this.syncCatalogKnowledge(botId, updated.id).catch(() => undefined);
    }

    return {
      ...updated,
      config: updated.configJson ? JSON.parse(updated.configJson) : {},
      theme: updated.themeJson ? JSON.parse(updated.themeJson) : {},
    };
  }

  /**
   * Deletes a Mini App.
   */
  private async validateProfileChat(botId: string, config: unknown): Promise<void> {
    const chatId =
      config && typeof config === 'object' && 'chatId' in config ? config.chatId : null;
    if (typeof chatId !== 'string' || !/^-[1-9]\d*$/.test(chatId)) {
      throw new BadRequestException('Select an active group for this profile');
    }
    const connection = await this.prisma.chatConnection.findFirst({
      where: { botId, chatId, type: { in: ['group', 'supergroup'] }, isActive: 1 },
    });
    if (!connection) throw new BadRequestException('Select an active group for this profile');
  }

  async remove(botId: string, id: string): Promise<void> {
    const existing = await this.miniAppModel.findById(id);
    if (!existing || existing.botId !== botId) {
      throw new NotFoundException(`Mini app ${id} not found`);
    }
    await this.miniAppModel.delete(id);
  }

  /**
   * Publishes a Mini App by pointing the chat bottom-left menu button at
   * its public URL via `setChatMenuButton`.
   */
  async publish(botId: string, id: string, publicBaseUrl: string): Promise<{ menuUrl: string }> {
    const app = await this.miniAppModel.findById(id);
    if (!app || app.botId !== botId) throw new NotFoundException(`Mini app ${id} not found`);
    const bot = this.pool.getBot(botId);
    if (!bot) throw new StudioException('BOT_NOT_RUNNING', 'Bot is not running');
    const rawBase =
      publicBaseUrl ||
      process.env.APP_URL ||
      process.env.COOLIFY_URL ||
      process.env.SERVICE_FQDN_STUDIO ||
      '';
    const base = rawBase.replace(/\/+$/, '');
    if (!base) {
      throw new BadRequestException(
        'Public base URL is required to publish Mini App. Provide publicBaseUrl or set APP_URL / COOLIFY_URL in environment.',
      );
    }
    const menuUrl = `${base}/tma/${app.slug}`;
    try {
      await bot.api.setChatMenuButton({
        menu_button: { type: 'web_app', text: app.title.slice(0, 64), web_app: { url: menuUrl } },
      });
    } catch (error) {
      throw new BadRequestException(
        `setChatMenuButton failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return { menuUrl };
  }

  /**
   * Fetches the public runtime config for the TMA shell (no secrets).
   */
  async getPublicConfig(slug: string): Promise<Record<string, unknown>> {
    const app = await this.miniAppModel.findBySlug(slug);
    if (!app || app.isActive !== 1)
      throw new StudioException('MINI_APP_NOT_FOUND', 'Mini App not found');
    return {
      slug: app.slug,
      templateType: app.templateType,
      title: app.title,
      description: app.description,
      config: formConfig(app.templateType, app.configJson ? JSON.parse(app.configJson) : {}),
      theme: app.themeJson ? JSON.parse(app.themeJson) : {},
    };
  }

  /**
   * Reads loyalty points for a Mini App user (bot-scoped).
   */
  async getLoyalty(botId: string, telegramId: number): Promise<Record<string, unknown>> {
    const user = await this.prisma.botUser.findUnique({
      where: {
        botId_telegramId: {
          botId,
          telegramId: BigInt(telegramId),
        },
      },
      select: { points: true },
    });
    const today = new Date().toISOString().slice(0, 10);
    const lastCheckin = this.settings.getBotJson<string>(botId, `checkin_${telegramId}`);
    return {
      points: user?.points ?? 0,
      checkedInToday: lastCheckin === today,
    };
  }

  /**
   * Points leaderboard for the `leaderboard` Mini App template: top members
   * by points plus the requesting user's own rank when outside the top list.
   */
  async getLeaderboard(
    botId: string,
    telegramId: number,
    limit = 20,
  ): Promise<Record<string, unknown>> {
    const take = Math.max(3, Math.min(50, limit));
    const top = await this.prisma.botUser.findMany({
      where: { botId, isSimulated: false, points: { gt: 0 } },
      orderBy: [{ points: 'desc' }, { lastSeenAt: 'desc' }],
      take,
    });
    const total = await this.prisma.botUser.count({
      where: { botId, isSimulated: false, points: { gt: 0 } },
    });
    const entries = top.map((user, index) => ({
      rank: index + 1,
      name: user.firstName ?? user.username ?? `#${user.telegramId}`,
      username: user.username,
      points: user.points,
      isMe: Number(user.telegramId) === telegramId,
    }));
    let myRank: number | null = null;
    let myPoints = entries.find((e) => e.isMe)?.points ?? 0;
    if (!entries.some((entry) => entry.isMe)) {
      const mine = await this.prisma.botUser.findUnique({
        where: { botId_telegramId: { botId, telegramId: BigInt(telegramId) } },
        select: { points: true },
      });
      if (mine && mine.points > 0) {
        myPoints = mine.points;
        myRank = await this.prisma.botUser.count({
          where: { botId, isSimulated: false, points: { gt: mine.points } },
        });
        myRank += 1;
      }
    }
    return { entries, myRank, total, myPoints };
  }

  /**
   * Stores a support request from the `support` Mini App template and, when
   * the support module is configured, relays it to the admin chat.
   */
  async submitSupport(
    botId: string,
    telegramId: number,
    message: string,
    senderName?: string,
  ): Promise<Record<string, unknown>> {
    const clean = message.trim().slice(0, 3_500);
    if (!clean) throw new BadRequestException('Message text is required');

    await this.prisma.supportMessage.create({
      data: {
        botId,
        telegramId: BigInt(telegramId),
        direction: 'user',
        senderName: senderName ?? null,
        messageText: clean,
        createdAt: new Date().toISOString(),
      },
    });

    let relayed = false;
    const supportModule = await this.prisma.botModule.findUnique({
      where: { botId_moduleKey: { botId, moduleKey: 'support' } },
    });
    if (supportModule?.isEnabled === 1 && supportModule.configJson) {
      try {
        const config = safeJsonObjectParse(
          supportModule.configJson,
          {},
          `mini-apps:support:${botId}`,
        );
        const adminChatId = Number(config.adminChatId ?? 0);
        if (adminChatId) {
          const bot = this.pool.getBot(botId);
          if (bot) {
            await bot.api.sendMessage(
              adminChatId,
              `🆘 <b>Mini App support request</b>\nFrom: ${escapeHtml(senderName ?? String(telegramId))} (<code>${telegramId}</code>)\n\n${escapeHtml(clean)}`,
              { parse_mode: 'HTML' },
            );
            relayed = true;
          }
        }
      } catch {
        // Relay is best-effort; the request is already stored.
      }
    }
    return { success: true, relayed };
  }

  /**
   * Performs the daily check-in, awarding the configured points.
   */
  async checkin(botId: string, telegramId: number): Promise<Record<string, unknown>> {
    const today = new Date().toISOString().slice(0, 10);
    const key = `checkin_${telegramId}`;
    if (this.settings.getBotJson<string>(botId, key) === today) {
      throw new StudioException('ALREADY_CHECKED_IN', 'Already checked in today');
    }
    this.settings.setBotJson(botId, key, today);
    const award = 5;

    await this.prisma.botUser.upsert({
      where: {
        botId_telegramId: {
          botId,
          telegramId: BigInt(telegramId),
        },
      },
      update: {
        points: { increment: award },
      },
      create: {
        botId,
        telegramId: BigInt(telegramId),
        points: award,
        firstSeenAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      },
    });

    const loyalty = await this.getLoyalty(botId, telegramId);
    return { awarded: award, ...loyalty };
  }

  /**
   * Performs the daily spin for the gamification wheel using server-side prizes and weights.
   */
  async spin(botId: string, appId: string, telegramId: number): Promise<Record<string, unknown>> {
    const app = await this.miniAppModel.findById(appId);
    if (!app || app.botId !== botId || app.isActive !== 1) {
      throw new StudioException('MINI_APP_NOT_FOUND', 'Mini App not found or inactive');
    }

    let prizes: Array<{ label: string; points: number; weight?: number }> = [];
    if (app.configJson) {
      try {
        const parsed = JSON.parse(app.configJson);
        if (Array.isArray(parsed.prizes)) {
          prizes = parsed.prizes;
        }
      } catch {}
    }

    if (prizes.length === 0) throw new StudioException('NO_PRIZES', 'No prizes configured');
    const today = new Date().toISOString().slice(0, 10);
    const key = `spin_${appId}_${telegramId}`;
    if (this.settings.getBotJson<string>(botId, key) === today) {
      throw new StudioException('ALREADY_SPUN', 'Already spun today');
    }
    this.settings.setBotJson(botId, key, today);

    // Calculate weight: higher points = lower odds (inverse weight), or explicit weight if configured
    const prizeWeights = calculatePrizeWeights(prizes);
    const totalWeight = prizeWeights.reduce((sum, w) => sum + w, 0);
    const roll = Math.random() * totalWeight;
    const drawn = drawPrizeByRoll(prizes, prizeWeights, roll);

    const pointsAward = Math.max(0, drawn.points);
    await this.prisma.botUser.upsert({
      where: {
        botId_telegramId: {
          botId,
          telegramId: BigInt(telegramId),
        },
      },
      update: {
        points: { increment: pointsAward },
      },
      create: {
        botId,
        telegramId: BigInt(telegramId),
        points: pointsAward,
        firstSeenAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      },
    });

    const loyalty = await this.getLoyalty(botId, telegramId);
    return { prize: drawn, points: loyalty.points, ...loyalty };
  }

  /**
   * Verifies client-submitted order items against the server-side catalog.
   * @param {Record<string, unknown>} app - Mini App row (configJson parsed here).
   * @param {Array<{id: string; quantity: number}>} clientItems - Client cart.
   * @returns {{verifiedItems: Array<{id: string; title: string; price: number; quantity: number}>, total: number}} Verified cart.
   * @throws {StudioException} When nothing in the cart matches the catalog.
   */
  private verifyCatalogOrder(
    app: { configJson: string | null },
    clientItems: Array<{ id: string; quantity: number }>,
  ): { verifiedItems: VerifiedCartItem[]; total: number } {
    try {
      return verifyCatalogOrder(app.configJson, clientItems);
    } catch {
      throw new StudioException('ORDER_NO_PRODUCTS', 'No valid products found in order');
    }
  }

  /**
   * Records a Mini App order with total calculated securely from server-side catalog.
   */
  async createOrder(
    botId: string,
    appId: string,
    telegramId: number,
    clientItems: Array<{ id: string; title?: string; price?: number; quantity: number }>,
  ): Promise<Record<string, unknown>> {
    const app = await this.miniAppModel.findById(appId);
    if (!app || app.botId !== botId || app.isActive !== 1) {
      throw new StudioException('MINI_APP_NOT_FOUND', 'Mini App not found or inactive');
    }

    const { verifiedItems, total } = this.verifyCatalogOrder(app, clientItems);

    const order = await this.miniAppModel.createOrder({
      botId,
      appId,
      telegramId,
      totalAmount: total,
      currency: 'XTR',
      itemsJson: JSON.stringify(verifiedItems),
    });

    void this.webhooks.dispatch(botId, 'order_created', {
      orderId: order.id,
      telegramId,
      total,
      items: verifiedItems,
    });
    return { orderId: order.id, total, currency: 'XTR' };
  }

  /**
   * Creates a Telegram Stars invoice for a verified cart and stores the
   * order as `pending_payment`. The engine's pre-checkout handler validates
   * the payload (`order:<id>`) before Telegram collects the payment.
   * Zero-total carts (service inquiries, quote requests) skip the invoice and
   * land directly with the administrator as `awaiting_admin`.
   * @returns {Promise<{orderId: string, invoiceLink: string, total: number, status: string}>} Checkout payload.
   */
  async createStarsCheckout(
    botId: string,
    appId: string,
    telegramId: number,
    clientItems: Array<{ id: string; quantity: number }>,
  ): Promise<{ orderId: string; invoiceLink: string; total: number; status: string }> {
    const bot = this.pool.getBot(botId);
    if (!bot) {
      throw new StudioException('BOT_NOT_RUNNING', 'Bot is not running');
    }
    const app = await this.miniAppModel.findById(appId);
    if (!app || app.botId !== botId || app.isActive !== 1) {
      throw new StudioException('MINI_APP_NOT_FOUND', 'Mini App not found or inactive');
    }
    const { verifiedItems, total } = this.verifyCatalogOrder(app, clientItems);

    // Service inquiries and quote requests carry no Stars price: record the
    // order for the administrator instead of opening an invoice.
    if (total === 0) {
      const inquiry = await this.miniAppModel.createOrder({
        botId,
        appId,
        telegramId,
        totalAmount: 0,
        currency: 'XTR',
        itemsJson: JSON.stringify(verifiedItems),
      });
      await this.miniAppModel.updateOrderStatus(inquiry.id, 'awaiting_admin');
      void this.webhooks.dispatch(botId, 'service_inquiry', {
        orderId: inquiry.id,
        telegramId,
        items: verifiedItems,
      });
      await this.notifyAdminChat(
        botId,
        `🧾 <b>New service inquiry</b>\n` +
          `Customer: <code>${telegramId}</code>\n` +
          verifiedItems.map((item) => `• ${escapeHtml(item.title)}`).join('\n') +
          `\nStatus: awaiting your follow-up.`,
      );
      return { orderId: inquiry.id, invoiceLink: '', total: 0, status: 'awaiting_admin' };
    }

    const order = await this.miniAppModel.createOrder({
      botId,
      appId,
      telegramId,
      totalAmount: total,
      currency: 'XTR',
      itemsJson: JSON.stringify(verifiedItems),
    });
    await this.miniAppModel.updateOrderStatus(order.id, 'pending_payment');

    const invoiceLink = await (
      bot.api.raw as unknown as {
        createInvoiceLink: (args: Record<string, unknown>) => Promise<string>;
      }
    ).createInvoiceLink({
      title: `${app.title} — Order #${order.id}`.slice(0, 32),
      description: verifiedItems
        .map((item) => `${item.quantity}× ${item.title}`)
        .join(', ')
        .slice(0, 255),
      payload: `order:${order.id}`,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: 'Total', amount: total }],
    });

    void this.webhooks.dispatch(botId, 'order_created', {
      orderId: order.id,
      telegramId,
      total,
      items: verifiedItems,
      status: 'pending_payment',
    });

    return { orderId: order.id, invoiceLink, total, status: 'pending_payment' };
  }

  /**
   * Marks a paid order and records the charge id (Stars fulfilment).
   * @param {number} orderId - Order id from the invoice payload.
   * @param {string} chargeId - Telegram payment charge id.
   * @returns {Promise<void>}
   */
  async markOrderPaid(orderId: string, chargeId: string): Promise<void> {
    const order = await this.prisma.miniAppOrder.findFirst({
      where: { id: orderId, status: 'pending_payment' },
    });
    if (!order) return;
    await this.miniAppModel.updateOrderStatus(orderId, 'paid');
    // Audience CRM: verified payment turns the contact into a customer.
    await this.tagCustomer(order.botId, order.telegramId);
    void this.webhooks.dispatch(order.botId, 'order_paid', {
      orderId,
      telegramId: Number(order.telegramId),
      chargeId,
      total: order.totalAmount,
      currency: order.currency,
    });
    // Instant fulfilment: auto items with a stored file/link are delivered
    // right away and the order flips to `delivered`. A delivery failure keeps
    // the paid status — the payment is never lost.
    await this.deliverPaidOrder(order).catch(() => undefined);
  }

  /**
   * Delivers auto-fulfilment items (stored Telegram files or hosted links)
   * plus a receipt to the buyer, then marks the order `delivered`. Items with
   * `fulfillment: 'inquiry'` and orders without deliverable items are left
   * alone so admin/vendor flows keep working.
   * @param {object} order - Paid order row.
   * @param {string} order.id - Order identifier.
   * @param {string} order.botId - Owning bot.
   * @param {bigint} order.telegramId - Buyer.
   * @param {string | null} order.itemsJson - Verified cart items.
   */
  private async deliverPaidOrder(order: {
    id: string;
    botId: string;
    telegramId: bigint;
    itemsJson: string | null;
  }): Promise<void> {
    let items: VerifiedCartItem[];
    try {
      const parsed: unknown = JSON.parse(order.itemsJson ?? '[]');
      items = Array.isArray(parsed) ? (parsed as VerifiedCartItem[]) : [];
    } catch {
      return;
    }
    const deliverable = items.filter(
      (item) => item.fulfillment !== 'inquiry' && (item.fileId || item.fileUrl),
    );
    const notes = items
      .filter((item) => item.fulfillment !== 'inquiry')
      .map((item) => item.deliveryText)
      .filter((text): text is string => typeof text === 'string' && text.length > 0);
    if (deliverable.length === 0 && notes.length === 0) return;

    const bot = this.pool.getBot(order.botId);
    if (!bot) return;
    const chatId = Number(order.telegramId);
    let delivered = false;
    for (const item of deliverable) {
      try {
        if (item.fileId) {
          await bot.api.sendDocument(chatId, item.fileId, {
            caption: `📦 ${item.title}`,
          });
        } else if (item.fileUrl) {
          await bot.api.sendMessage(
            chatId,
            `📦 <b>${escapeHtml(item.title)}</b>\n${item.fileUrl}`,
            { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
          );
        }
        delivered = true;
      } catch (error) {
        this.logger.warn(
          `Delivery failed for order ${order.id} item ${item.id}: ${String(error)}`,
        );
      }
    }
    const lines = [
      '🧾 <b>Order receipt</b>',
      '',
      ...items.map(
        (item) =>
          `• ${escapeHtml(item.title)} — ${item.quantity} × ${item.price} ${item.currency ?? 'XTR'}`,
      ),
      '',
      ...notes,
      '',
      'Thanks for buying with Jack Marketer Bot. 💼',
    ];
    try {
      await bot.api.sendMessage(chatId, lines.join('\n'), { parse_mode: 'HTML' });
    } catch (error) {
      this.logger.warn(
        `Receipt send failed for order ${order.id}: ${String(error)}`,
      );
    }
    if (deliverable.length > 0 && delivered) {
      await this.miniAppModel.updateOrderStatus(order.id, 'delivered');
    }
  }

  /**
   * Public order status for the TMA shell after an invoice is opened.
   * Only visible to the owning Telegram user.
   */
  async getOrderStatus(
    botId: string,
    appId: string,
    orderId: string,
    telegramId: number,
  ): Promise<{ id: string; status: string; totalAmount: number } | null> {
    const order = await this.prisma.miniAppOrder.findFirst({
      where: { id: orderId, botId, appId, telegramId: BigInt(telegramId) },
      select: { id: true, status: true, totalAmount: true },
    });
    return order;
  }

  /**
   * Lists orders for a Mini App.
   */
  async listOrders(botId: string, appId: string) {
    return this.miniAppModel.listOrders(botId, appId);
  }

  /**
   * Stores a form submission.
   */
  submitForm(
    botId: string,
    appId: string,
    telegramId: number,
    answers: Record<string, unknown>,
    fields?: Array<{ id: string; label: string; value: string }>,
  ): { received: true } {
    const key = `forms_${appId}`;
    const submissions = this.settings.getBotJson<Array<Record<string, unknown>>>(botId, key) ?? [];
    submissions.unshift({
      telegramId,
      ...(fields ? { fields } : {}),
      answers,
      at: new Date().toISOString(),
    });
    this.settings.setBotJson(botId, key, submissions.slice(0, 1000));
    void this.webhooks.dispatch(botId, 'form_submitted', {
      appId,
      telegramId,
      answers,
      ...(fields ? { fields } : {}),
    });
    return { received: true };
  }

  /**
   * Lists form submissions for an app.
   */
  listFormSubmissions(botId: string, appId: string): Array<Record<string, unknown>> {
    return this.settings.getBotJson<Array<Record<string, unknown>>>(botId, `forms_${appId}`) ?? [];
  }

  // ---------------------------------------------------------------------------
  // Catalogue ↔ AI salesperson + CRM + admin notifications
  // ---------------------------------------------------------------------------

  /**
   * Builds the catalogue knowledge text from an ecommerce app config. Only
   * real config values are emitted — never invented products or promises.
   * @param {string | null} configJson - Mini App config JSON.
   * @returns {string} Knowledge text, empty when the catalogue is empty.
   */
  private buildCatalogKnowledge(configJson: string | null): string {
    const parsed = safeJsonObjectParse<Record<string, unknown>>(configJson, {});
    const products = Array.isArray(parsed.products) ? parsed.products : [];
    if (products.length === 0) return '';
    const lines: string[] = [
      'Central business catalogue — source of truth. Never invent products,',
      'prices, discounts, vendors or delivery promises beyond these entries:',
      '',
    ];
    for (const raw of products) {
      if (!raw || typeof raw !== 'object') continue;
      const p = raw as Record<string, unknown>;
      const title = String(p.title ?? p.id ?? 'Item');
      const category = String(p.category ?? p.type ?? 'digital');
      const price = Number(p.price) || 0;
      const currency = String(p.currency ?? 'XTR');
      const seller = String(p.seller ?? 'Jack');
      const fulfillment = String(p.fulfillment ?? 'manual');
      const bits = [
        `${title} [${category}]`,
        price > 0 ? `${price} ${currency}` : 'quote-based',
        `seller: ${seller}`,
        `fulfillment: ${fulfillment}`,
      ];
      if (p.available === false) bits.push('OUT OF STOCK');
      if (p.fileId || p.fileUrl) bits.push('delivery: instant (file/link)');
      lines.push(`- ${bits.join(' · ')}`);
      const description = typeof p.description === 'string' ? p.description.trim() : '';
      if (description) lines.push(`  ${description}`);
    }
    return lines.join('\n');
  }

  /**
   * Upserts the per-bot "Business Catalog (auto)" knowledge doc so the AI
   * assistant answers from real catalogue data. Best effort — catalogue saves
   * must never fail because of AI sync.
   * @param {string} botId - Bot id.
   * @param {string} appId - Mini App id.
   * @returns {Promise<void>} Resolves when synced (or skipped).
   */
  private async syncCatalogKnowledge(botId: string, appId: string): Promise<void> {
    const app = await this.prisma.miniApp.findFirst({ where: { id: appId, botId } });
    if (!app || app.templateType !== 'ecommerce') return;
    const text = this.buildCatalogKnowledge(app.configJson);
    if (!text) return;
    const config = await this.aiConfigFor(botId);
    const existing = await this.prisma.aiKnowledgeDoc.findFirst({
      where: { botId, title: MiniAppsService.CATALOG_DOC_TITLE },
    });
    if (existing) {
      await this.ai.updateDoc(
        botId,
        existing.id,
        MiniAppsService.CATALOG_DOC_TITLE,
        text,
        'catalog:auto',
        config,
      );
    } else {
      await this.ai.addDoc(botId, MiniAppsService.CATALOG_DOC_TITLE, text, 'catalog:auto', config);
    }
  }

  /**
   * Reads the AI assistant module config for a bot (may be undefined).
   * @param {string} botId - Bot id.
   * @returns {Promise<AiConfig | undefined>} Stored AI config when present.
   */
  private async aiConfigFor(botId: string): Promise<AiConfig | undefined> {
    const mod = await this.botModel.getModule(botId, 'ai-assistant');
    if (!mod?.configJson) return undefined;
    try {
      return JSON.parse(mod.configJson) as AiConfig;
    } catch {
      return undefined;
    }
  }

  /**
   * Sends an HTML notice to the configured administrator chat (support desk
   * adminChatId). Silent when no admin chat is configured or the bot is down.
   * @param {string} botId - Bot id.
   * @param {string} html - Message body (Telegram HTML).
   * @returns {Promise<void>} Resolves after the attempt.
   */
  private async notifyAdminChat(botId: string, html: string): Promise<void> {
    try {
      const mod = await this.botModel.getModule(botId, 'support');
      const cfg = mod?.configJson
        ? (JSON.parse(mod.configJson) as { adminChatId?: number | string })
        : {};
      const adminChatId = Number(cfg.adminChatId ?? 0);
      const bot = this.pool.getBot(botId);
      if (!adminChatId || !bot) return;
      await bot.api.sendMessage(adminChatId, html, { parse_mode: 'HTML' });
    } catch (err) {
      this.logger.warn(
        `Admin notification failed for bot ${botId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Ensures the buyer carries the `customer` tag in Audience CRM.
   * @param {string} botId - Bot id.
   * @param {bigint} telegramId - Buyer's Telegram id.
   * @returns {Promise<void>} Resolves once tagged (or already tagged).
   */
  private async tagCustomer(botId: string, telegramId: bigint): Promise<void> {
    try {
      const now = new Date().toISOString();
      const user = await this.prisma.botUser.findUnique({
        where: { botId_telegramId: { botId, telegramId } },
      });
      let tags: string[] = [];
      if (user?.tagsJson) {
        try {
          const parsed = JSON.parse(user.tagsJson);
          if (Array.isArray(parsed)) {
            tags = parsed.filter((tag): tag is string => typeof tag === 'string');
          }
        } catch {
          tags = [];
        }
      }
      if (tags.includes('customer')) return;
      tags.push('customer');
      const tagsJson = JSON.stringify(tags);
      if (user) {
        await this.prisma.botUser.update({
          where: { botId_telegramId: { botId, telegramId } },
          data: { tagsJson },
        });
      } else {
        await this.prisma.botUser.create({
          data: {
            botId,
            telegramId,
            points: 0,
            tagsJson,
            firstSeenAt: now,
            lastSeenAt: now,
          },
        });
      }
    } catch (err) {
      this.logger.warn(
        `Customer tagging failed for bot ${botId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
