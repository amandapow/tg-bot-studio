import { Injectable, Logger } from '@nestjs/common';
import { InlineKeyboard, type Context } from 'grammy';
import { BotModuleHandler, type ModuleRuntimeContext } from '../../bot-engine/bot-module-handler';
import { ModuleHandlerRegistry } from '../../bot-engine/module-handler-registry';
import { renderTemplate, type TemplateContext } from '../../common/utils/template.util';
import { escapeHtml } from '../../common/utils/telegram-text.util';
import { PrismaService } from '../../database/prisma.service';
import { StartMenuService, type MenuItemRow } from './start-menu.service';
import { MiniAppsService } from '../mini-apps/mini-apps.service';

/** Callback-data prefix used by every start-menu action button. */
const ACTION_PREFIX = 'smi:';

/** One catalogue product as stored in an ecommerce Mini App config. */
interface CatalogProduct {
  id?: string;
  title?: string;
  description?: string;
  price?: number;
  currency?: string;
  category?: string;
  type?: string;
  seller?: string;
  fulfillment?: string;
  available?: boolean;
  url?: string;
  [key: string]: unknown;
}

/** Human labels for order statuses shown in My Orders. */
const ORDER_STATUS_LABEL: Record<string, string> = {
  pending_payment: '⏳ Pending payment',
  paid: '✅ Paid',
  processing: '⚙️ Processing',
  awaiting_admin: '🧾 Awaiting admin',
  awaiting_vendor: '🤝 Awaiting vendor',
  delivered: '📦 Delivered',
  completed: '🏁 Completed',
  cancelled: '✖️ Cancelled',
  disputed: '⚠️ Disputed',
};

/**
 * Runtime for the consolidated Start Menu module. Renders the /start menu
 * (and an optional /menu re-open command) from active items — chat folder
 * (addlist) links, channels, groups, web destinations, and in-bot `action`
 * buttons backed by the central catalogue, orders, support and AI chat.
 * Action buttons answer via callback queries; catalogue actions re-price
 * through the ecommerce Mini App service so the AI/menu and checkout always
 * see the same products, prices and fulfilment rules.
 */
@Injectable()
export class StartMenuRuntime extends BotModuleHandler {
  private readonly logger = new Logger(StartMenuRuntime.name);
  /** Registry key of the module. */
  readonly moduleKey = 'start-menu';

  /**
   * @param {StartMenuService} menuService - Menu item CRUD service.
   * @param {ModuleHandlerRegistry} registry - Handler registry (self sign-up).
   * @param {PrismaService} prisma - Order/support/CRM reads for actions.
   * @param {MiniAppsService} miniApps - Catalogue + Stars checkout access.
   */
  constructor(
    private readonly menuService: StartMenuService,
    registry: ModuleHandlerRegistry,
    private readonly prisma: PrismaService,
    private readonly miniApps: MiniAppsService,
  ) {
    super();
    registry.register(this);
  }

  /**
   * Attaches the start menu commands and action callbacks to the bot.
   * @param {ModuleRuntimeContext} ctx - Runtime context with bot and config.
   * @returns {void}
   */
  register(ctx: ModuleRuntimeContext): void {
    const { bot } = ctx;

    bot.command('start', async (update: Context, next) => {
      try {
        if (update.chat?.type !== 'private') return;
        await this.sendMenu(ctx, update);
      } catch (err) {
        this.logger.warn(
          `Start-menu /start handling error for bot ${ctx.botId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        await next();
      }
    });

    if (ctx.config.enableMenuCommand) {
      bot.command('menu', async (update: Context, next) => {
        try {
          await this.sendMenu(ctx, update);
        } catch (err) {
          this.logger.warn(
            `Start-menu /menu handling error for bot ${ctx.botId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        } finally {
          await next();
        }
      });
    }

    // In-bot action buttons (menu items with type "action").
    bot.on('callback_query:data', async (update, next) => {
      const data = update.callbackQuery.data ?? '';
      if (!data.startsWith(ACTION_PREFIX)) return next();
      try {
        await update.answerCallbackQuery();
        await this.handleAction(ctx, update, data.slice(ACTION_PREFIX.length));
      } catch (err) {
        this.logger.warn(
          `Start-menu action error for bot ${ctx.botId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
  }

  /**
   * Renders and sends the menu for a triggering update. Returning customers
   * (an existing Audience CRM record with a last-seen timestamp) can get a
   * dedicated `startMessageReturning` header instead of the new-customer one.
   * @param {ModuleRuntimeContext} ctx - Runtime context with bot and config.
   * @param {Context} update - grammY context of the triggering command.
   * @returns {Promise<void>} Resolves once the menu is delivered.
   */
  private async sendMenu(ctx: ModuleRuntimeContext, update: Context): Promise<void> {
    const from = update.from;
    let headerRaw = String(ctx.config.startMessage ?? 'Welcome. Choose a destination:');

    if (from) {
      const user = await this.prisma.botUser.findUnique({
        where: { botId_telegramId: { botId: ctx.botId, telegramId: BigInt(from.id) } },
      });
      if (user?.lastSeenAt) {
        const returning = ctx.config.startMessageReturning;
        if (typeof returning === 'string' && returning.trim().length > 0) {
          headerRaw = returning;
        }
      }
    }

    const header = renderTemplate(headerRaw, this.templateContextFor(update, from, ctx));

    const items = (await this.menuService.list(ctx.botId)).filter((item) => item.is_active);
    if (items.length === 0) {
      await update.reply(header, { parse_mode: 'HTML' });
      return;
    }

    const publicBaseUrl = String(ctx.config.publicBaseUrl ?? '').replace(/\/+$/, '');
    const track = Boolean(ctx.config.trackClicks) && publicBaseUrl.length > 0;
    const buildUrl = (item: MenuItemRow): string =>
      track ? `${publicBaseUrl}/api/go/${item.id}` : item.url;
    const perRow = Math.min(4, Math.max(1, Number(ctx.config.buttonsPerRow ?? 1) || 1));

    const row = (index: number, total: number): boolean =>
      (index + 1) % perRow === 0 || index === total - 1;

    if (String(ctx.config.menuStyle) === 'categorized') {
      const groups = new Map<string, MenuItemRow[]>();
      for (const item of items) {
        const bucket = groups.get(item.type) ?? [];
        bucket.push(item);
        groups.set(item.type, bucket);
      }
      let text = `${header}\n`;
      for (const [type, groupItems] of groups) {
        text += `\n<b>${this.labelForType(type)}</b>\n`;
        text += groupItems.map((item) => `- ${item.title}`).join('\n');
      }
      const keyboard = new InlineKeyboard();
      for (const groupItems of groups.values()) {
        groupItems.forEach((item, index) => {
          if (item.type === 'action') {
            keyboard.text(item.title, `${ACTION_PREFIX}item:${item.id}`);
          } else {
            keyboard.url(item.title, buildUrl(item));
          }
          if (row(index, groupItems.length)) keyboard.row();
        });
      }
      await update.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
      return;
    }

    const keyboard = new InlineKeyboard();
    items.forEach((item, index) => {
      if (item.type === 'action') {
        keyboard.text(item.title, `${ACTION_PREFIX}item:${item.id}`);
      } else {
        keyboard.url(item.title, buildUrl(item));
      }
      if (row(index, items.length)) keyboard.row();
    });
    await update.reply(header, { parse_mode: 'HTML', reply_markup: keyboard });
  }

  // ---------------------------------------------------------------------------
  // Action dispatch
  // ---------------------------------------------------------------------------

  /**
   * Dispatches one callback action. Payload grammar: `item:<menuItemId>`,
   * `buy:<productId>`, `inquiry:<productId>`, or a bare action key
   * (menu items of type "action" store the key in their `url` field).
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Callback-query context.
   * @param {string} payload - Text after the `smi:` prefix.
   * @returns {Promise<void>} Resolves once the action answered.
   */
  private async handleAction(
    ctx: ModuleRuntimeContext,
    update: Context,
    payload: string,
  ): Promise<void> {
    const [kind, arg] = payload.split(':');

    if (kind === 'item') {
      const items = (await this.menuService.list(ctx.botId)).filter((item) => item.is_active);
      const item = items.find((candidate) => candidate.id === arg);
      if (!item) {
        await update.reply('⚠️ That button is no longer available. Press /menu to reopen.', {
          parse_mode: 'HTML',
        });
        return;
      }
      const key = String(item.url ?? '').trim();
      if (key) await this.dispatchByKey(ctx, update, key);
      else await this.sendMenu(ctx, update);
      return;
    }

    switch (kind) {
      case 'menu':
        await this.sendMenu(ctx, update);
        break;
      case 'buy':
        await this.handleBuy(ctx, update, arg);
        break;
      case 'inquiry':
        await this.handleInquiry(ctx, update, arg);
        break;
      case 'products':
        await this.renderCatalog(ctx, update, 'digital');
        break;
      case 'services':
        await this.renderCatalog(ctx, update, 'service');
        break;
      case 'partner':
        await this.renderCatalog(ctx, update, 'partner');
        break;
      case 'marketplace':
        await this.renderCatalog(ctx, update, 'all');
        break;
      case 'orders':
        await this.renderOrders(ctx, update);
        break;
      case 'payments':
        await this.answerStatic(
          update,
          '💳 <b>Wallet & Payments</b>\n\n' +
            'Payments run on Telegram Stars ⭐ — tap any 🛒 Buy button and ' +
            'Telegram opens the Stars invoice for you. No card setup, no ' +
            'wallet balance to manage.\n\n' +
            'Service inquiries are quote-based and need no payment upfront.',
        );
        break;
      case 'promos': {
        const promos = String(ctx.config.promosText ?? '').trim();
        await this.answerStatic(
          update,
          promos ||
            '🎁 <b>Promotions & Offers</b>\n\nNo promotions running right now — ' +
              'check back soon, or press /menu to browse the current catalogue.',
        );
        break;
      }
      case 'about': {
        const about = String(ctx.config.aboutText ?? '').trim();
        await this.answerStatic(
          update,
          about ||
            'ℹ️ <b>About Jack Marketer Bot</b>\n\n' +
              'Jack is your AI marketing & sales assistant: a capable, friendly ' +
              'digital salesperson that explains products, recommends services, ' +
              'answers questions and guides you through purchases — in the bot, ' +
              'anytime.',
        );
        break;
      }
      case 'chat':
        await this.answerStatic(
          update,
          '💬 <b>Chat with Jack</b>\n\n' +
            'Just send me a message — ask about products, prices, services or ' +
            'your order status in plain language. I answer as Jack, your AI ' +
            'marketing & sales assistant, and escalate to a human when needed.',
        );
        break;
      case 'support':
        await this.handleSupport(ctx, update);
        break;
      default:
        await update.reply('⚠️ Unknown action — press /menu to reopen the menu.', {
          parse_mode: 'HTML',
        });
    }
  }

  /**
   * Runs the action key stored on a type-"action" menu item.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Callback-query context.
   * @param {string} key - Action key from the menu item url field.
   * @returns {Promise<void>} Resolves once handled.
   */
  private async dispatchByKey(
    ctx: ModuleRuntimeContext,
    update: Context,
    key: string,
  ): Promise<void> {
    await this.handleAction(ctx, update, key);
  }

  /**
   * Stars checkout for one catalogue product. Zero-total products route to
   * the administrator as a service inquiry instead of an invoice.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Callback-query context.
   * @param {string} productId - Catalogue product id.
   * @returns {Promise<void>} Resolves once answered.
   */
  private async handleBuy(
    ctx: ModuleRuntimeContext,
    update: Context,
    productId: string,
  ): Promise<void> {
    const product = await this.findProduct(ctx, productId);
    if (!product) {
      await update.reply('⚠️ That product is no longer available. Press /menu to browse again.', {
        parse_mode: 'HTML',
      });
      return;
    }
    const title = String(product.title ?? 'Item');
    const app = await this.findEcommerceApp(ctx);
    if (!app) {
      await update.reply('🛍️ The marketplace is being restocked — try again shortly.', {
        parse_mode: 'HTML',
      });
      return;
    }
    const result = await this.miniApps.createStarsCheckout(
      ctx.botId,
      app.id,
      update.from?.id ?? 0,
      [{ id: String(product.id ?? productId), quantity: 1 }],
    );
    const short = `#${result.orderId.slice(0, 8)}`;
    if (result.invoiceLink) {
      const keyboard = new InlineKeyboard().url('⭐ Pay with Stars', result.invoiceLink);
      await update.reply(
        `🧾 Order <code>${short}</code> created for <b>${escapeHtml(title)}</b>.\n` +
          `Tap below to pay with Telegram Stars — I'll confirm once payment verifies.`,
        { parse_mode: 'HTML', reply_markup: keyboard },
      );
    } else {
      await update.reply(
        `🧾 Inquiry recorded for <b>${escapeHtml(title)}</b> (${short}). ` +
          `Jack will follow up with a quote here shortly.`,
        { parse_mode: 'HTML' },
      );
    }
  }

  /**
   * Records a service-inquiry message for the support desk and prompts the
   * customer for project details.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Callback-query context.
   * @param {string} productId - Catalogue product id.
   * @returns {Promise<void>} Resolves once answered.
   */
  private async handleInquiry(
    ctx: ModuleRuntimeContext,
    update: Context,
    productId: string,
  ): Promise<void> {
    const product = await this.findProduct(ctx, productId);
    const from = update.from;
    const title = product ? String(product.title ?? 'Service') : 'Service';
    if (from) {
      const adminChatId = await this.supportAdminChatId(ctx.botId);
      await this.prisma.supportMessage.create({
        data: {
          botId: ctx.botId,
          telegramId: BigInt(from.id),
          adminChatId: adminChatId ? BigInt(adminChatId) : null,
          direction: 'in',
          senderName: from.first_name ?? null,
          messageText: `[Service Inquiry] ${title} — ${from.first_name ?? from.id} requested a quote.`,
          createdAt: new Date().toISOString(),
        },
      });
      await this.notifyAdmin(
        ctx,
        `🧾 <b>Service inquiry</b>\n${escapeHtml(title)} — from ` +
          `${escapeHtml(from.first_name ?? String(from.id))}`,
      );
    }
    await update.reply(
      `📩 <b>${escapeHtml(title)}</b> — service inquiry.\n\n` +
        'Tell me about your project: what you need, your budget range and any ' +
        "deadline. I'll pass it straight to Jack.",
      { parse_mode: 'HTML' },
    );
  }

  /**
   * Sends the support-desk request created from the menu's Support button.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Callback-query context.
   * @returns {Promise<void>} Resolves once answered.
   */
  private async handleSupport(
    ctx: ModuleRuntimeContext,
    update: Context,
  ): Promise<void> {
    const from = update.from;
    if (!from) return;
    const adminChatId = await this.supportAdminChatId(ctx.botId);
    await this.prisma.supportMessage.create({
      data: {
        botId: ctx.botId,
        telegramId: BigInt(from.id),
        adminChatId: adminChatId ? BigInt(adminChatId) : null,
        direction: 'in',
        senderName: from.first_name ?? null,
        messageText: '🆘 Customer support request from the start menu.',
        createdAt: new Date().toISOString(),
      },
    });
    await this.notifyAdmin(
      ctx,
      `🆘 <b>Support request</b> from ${escapeHtml(from.first_name ?? String(from.id))}.`,
    );
    await update.reply(
      '🆘 <b>Customer Support</b>\n\nYour request reached the team. A human ' +
        'will follow up here shortly — meanwhile, ask me anything and I will ' +
        'try to answer right away.',
      { parse_mode: 'HTML' },
    );
  }

  // ---------------------------------------------------------------------------
  // Catalogue rendering
  // ---------------------------------------------------------------------------

  /**
   * Renders one catalogue section (digital products, services, partner
   * offers or everything) with buy/inquiry/vendor buttons.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Context to answer into.
   * @param {'digital' | 'service' | 'partner' | 'all'} section - Section key.
   * @returns {Promise<void>} Resolves once the section is delivered.
   */
  private async renderCatalog(
    ctx: ModuleRuntimeContext,
    update: Context,
    section: 'digital' | 'service' | 'partner' | 'all',
  ): Promise<void> {
    const products = (await this.catalogProducts(ctx)).filter((product) =>
      this.matchSection(product, section),
    );
    const headings: Record<string, string> = {
      digital: '📦 <b>Digital Products</b>',
      service: '💼 <b>Our Services</b>',
      partner: '🌐 <b>Partner Offers</b>',
      all: '🛍️ <b>Explore Marketplace</b>',
    };
    if (products.length === 0) {
      await update.reply(
        `${headings[section]}\n\nNothing here yet — check back soon, or press ` +
          '/menu for the full menu.',
        { parse_mode: 'HTML' },
      );
      return;
    }

    const lines: string[] = [headings[section], ''];
    const keyboard = new InlineKeyboard();
    let rowSlots = 0;
    const perRow = 2;

    for (const product of products) {
      const title = String(product.title ?? 'Item');
      const price = Number(product.price) || 0;
      const currency = String(product.currency ?? 'XTR');
      const kind = this.productKind(product);
      lines.push(`• <b>${escapeHtml(title)}</b>${price > 0 ? ` — ${price} ${currency} ⭐` : ' — quote-based'}`);
      if (typeof product.description === 'string' && product.description.trim()) {
        lines.push(`  ${escapeHtml(product.description.trim().slice(0, 140))}`);
      }
      if (typeof product.seller === 'string' && product.seller.trim()) {
        lines.push(`  <i>Seller: ${escapeHtml(product.seller.trim())}</i>`);
      }
      if (product.available === false) lines.push('  <i>Out of stock</i>');
      lines.push('');

      const label = title.length > 22 ? `${title.slice(0, 21)}…` : title;
      if (kind === 'affiliate' && typeof product.url === 'string' && product.url) {
        keyboard.url(`🔗 ${label}`, product.url);
      } else if (kind === 'service') {
        keyboard.text(`📩 ${label}`, `${ACTION_PREFIX}inquiry:${String(product.id ?? '')}`);
      } else {
        keyboard.text(`🛒 ${label}`, `${ACTION_PREFIX}buy:${String(product.id ?? '')}`);
      }
      rowSlots += 1;
      if (rowSlots % perRow === 0) keyboard.row();
    }
    keyboard.text('⬅️ Main menu', `${ACTION_PREFIX}menu`).row();

    await update.reply(lines.join('\n').trimEnd(), {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  }

  /**
   * Classifies a catalogue product as affiliate / reseller / service / digital.
   * @param {CatalogProduct} product - Catalogue product.
   * @returns {'affiliate' | 'reseller' | 'service' | 'digital'} Kind key.
   */
  private productKind(product: CatalogProduct): 'affiliate' | 'reseller' | 'service' | 'digital' {
    const category = String(product.category ?? product.type ?? '').toLowerCase();
    if (category === 'affiliate') return 'affiliate';
    if (category === 'reseller') return 'reseller';
    if (category === 'service' || (Number(product.price) || 0) === 0) return 'service';
    return 'digital';
  }

  /**
   * Tests whether a product belongs to a rendered catalogue section.
   * @param {CatalogProduct} product - Catalogue product.
   * @param {'digital' | 'service' | 'partner' | 'all'} section - Section key.
   * @returns {boolean} True when the product matches.
   */
  private matchSection(product: CatalogProduct, section: 'digital' | 'service' | 'partner' | 'all'): boolean {
    if (section === 'all') return true;
    const kind = this.productKind(product);
    if (section === 'partner') return kind === 'affiliate' || kind === 'reseller';
    if (section === 'service') return kind === 'service';
    return kind === 'digital' || kind === 'reseller';
  }

  /**
   * Loads catalogue products from the bot's active ecommerce Mini App.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @returns {Promise<CatalogProduct[]>} Products, empty when none.
   */
  private async catalogProducts(ctx: ModuleRuntimeContext): Promise<CatalogProduct[]> {
    const app = await this.findEcommerceApp(ctx);
    if (!app) return [];
    const products = (app.config as { products?: unknown } | undefined)?.products;
    return Array.isArray(products) ? (products as CatalogProduct[]) : [];
  }

  /**
   * Finds the bot's active ecommerce Mini App (single store per bot).
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @returns {Promise<{id: string; config: unknown} | undefined>} The app.
   */
  private async findEcommerceApp(
    ctx: ModuleRuntimeContext,
  ): Promise<{ id: string; config: unknown } | undefined> {
    const apps = (await this.miniApps.list(ctx.botId)) as Array<{
      id: string;
      templateType?: string;
      isActive?: number;
      config?: unknown;
    }>;
    const app = apps.find(
      (candidate) => candidate.templateType === 'ecommerce' && candidate.isActive === 1,
    );
    if (!app) return undefined;
    return { id: app.id, config: app.config };
  }

  /**
   * Finds one catalogue product by id.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {string} productId - Product id.
   * @returns {Promise<CatalogProduct | undefined>} The product when present.
   */
  private async findProduct(
    ctx: ModuleRuntimeContext,
    productId: string,
  ): Promise<CatalogProduct | undefined> {
    const products = await this.catalogProducts(ctx);
    return products.find((product) => String(product.id ?? '') === productId);
  }

  // ---------------------------------------------------------------------------
  // Orders + shared helpers
  // ---------------------------------------------------------------------------

  /**
   * Lists the customer's recent orders with status labels.
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {Context} update - Callback-query context.
   * @returns {Promise<void>} Resolves once the list is delivered.
   */
  private async renderOrders(ctx: ModuleRuntimeContext, update: Context): Promise<void> {
    const from = update.from;
    if (!from) return;
    const orders = await this.prisma.miniAppOrder.findMany({
      where: { botId: ctx.botId, telegramId: BigInt(from.id) },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
    if (orders.length === 0) {
      await update.reply(
        '🛒 <b>My Orders</b>\n\nNo orders yet — browse the marketplace from ' +
          'the main menu and your orders will appear here.',
        { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('⬅️ Main menu', `${ACTION_PREFIX}menu`).row() },
      );
      return;
    }
    const lines = ['🛒 <b>My Orders</b>', ''];
    for (const order of orders) {
      const label = ORDER_STATUS_LABEL[order.status] ?? order.status;
      lines.push(`• <code>#${order.id.slice(0, 8)}</code> — ${label} — ${order.totalAmount} ${order.currency}`);
    }
    lines.push('', 'Payments verify automatically via Telegram Stars.');
    await update.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('⬅️ Main menu', `${ACTION_PREFIX}menu`).row(),
    });
  }

  /**
   * Sends a static HTML answer with a back-to-menu button.
   * @param {Context} update - Context to answer into.
   * @param {string} html - Message body.
   * @returns {Promise<void>} Resolves once delivered.
   */
  private async answerStatic(update: Context, html: string): Promise<void> {
    await update.reply(html, {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('⬅️ Main menu', `${ACTION_PREFIX}menu`).row(),
    });
  }

  /**
   * Reads the support desk admin chat id from the support module config.
   * @param {string} botId - Bot id.
   * @returns {Promise<number | undefined>} Admin chat id when configured.
   */
  private async supportAdminChatId(botId: string): Promise<number | undefined> {
    try {
      const mod = await this.prisma.botModule.findUnique({
        where: { botId_moduleKey: { botId, moduleKey: 'support' } },
      });
      if (!mod?.configJson) return undefined;
      const cfg = JSON.parse(mod.configJson) as { adminChatId?: number | string };
      const id = Number(cfg.adminChatId ?? 0);
      return id > 0 ? id : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Notifies the support admin chat (best effort, silent on failure).
   * @param {ModuleRuntimeContext} ctx - Runtime context.
   * @param {string} html - Message body (Telegram HTML).
   * @returns {Promise<void>} Resolves after the attempt.
   */
  private async notifyAdmin(ctx: ModuleRuntimeContext, html: string): Promise<void> {
    const adminChatId = await this.supportAdminChatId(ctx.botId);
    if (!adminChatId) return;
    try {
      await ctx.bot.api.sendMessage(adminChatId, html, { parse_mode: 'HTML' });
    } catch (err) {
      this.logger.warn(
        `Start-menu admin notify failed for bot ${ctx.botId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Builds placeholder values for the header template.
   * @param {Context} update - Triggering update.
   * @param {Context['from'] | undefined} from - Author of the update, when present.
   * @param {ModuleRuntimeContext} ctx - Runtime context (bot identity).
   * @returns {TemplateContext} Placeholder values.
   */
  private templateContextFor(
    update: Context,
    from: Context['from'] | undefined,
    ctx: ModuleRuntimeContext,
  ): TemplateContext {
    const now = new Date().toISOString();
    const rawFirst = from?.first_name ?? '';
    const rawLast = from?.last_name ?? '';
    return {
      first_name: rawFirst ? escapeHtml(rawFirst) : undefined,
      last_name: rawLast ? escapeHtml(rawLast) : undefined,
      username: from?.username,
      user_id: from?.id,
      mention: from
        ? from.username
          ? `@${from.username}`
          : `<a href="tg://user?id=${from.id}">${escapeHtml(from.first_name)}</a>`
        : undefined,
      group_name: update.chat?.title ? escapeHtml(update.chat.title) : undefined,
      bot_name: ctx.bot.botInfo?.first_name ? escapeHtml(ctx.bot.botInfo.first_name) : '',
      date: now.slice(0, 10),
      time: now.slice(11, 16),
    };
  }

  /**
   * Maps an item type to a human-readable section label.
   * @param {string} type - Raw item type.
   * @returns {string} Display label.
   */
  private labelForType(type: string): string {
    switch (type) {
      case 'folder':
        return 'Chat Folders';
      case 'channel':
        return 'Channels';
      case 'group':
        return 'Groups';
      default:
        return 'Links';
    }
  }
}