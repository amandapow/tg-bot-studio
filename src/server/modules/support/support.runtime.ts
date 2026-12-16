import { Injectable, Logger } from '@nestjs/common';
import type { Bot } from 'grammy';
import { BotModuleHandler, type ModuleRuntimeContext } from '../../bot-engine/bot-module-handler';
import { ModuleHandlerRegistry } from '../../bot-engine/module-handler-registry';
import { EngineHelpersService } from '../../bot-engine/engine-helpers.service';
import { BotModel } from '../../bots/bot.model';
import { SupportModel } from './support.model';
import { SystemSettingsService } from '../../database/system-settings.service';

/**
 * Runtime for the Forum Topics Support Desk (Livegram pattern). Every user
 * gets a dedicated forum topic inside the admin supergroup; user messages
 * are copied into the topic and admin replies are copied back. Quick
 * commands `/ban`, `/unban`, `/info` operate on the topic's user, and a
 * throttled auto-reply confirms receipt to the user.
 */
@Injectable()
export class SupportRuntime extends BotModuleHandler {
  private readonly logger = new Logger(SupportRuntime.name);
  /** Registry key of the module. */
  readonly moduleKey = 'support';

  constructor(
    private readonly helpers: EngineHelpersService,
    private readonly supportModel: SupportModel,
    private readonly settings: SystemSettingsService,
    private readonly botModel: BotModel,
    registry: ModuleHandlerRegistry,
  ) {
    super();
    registry.register(this);
  }

  /**
   * Checks whether a module is enabled for the bot.
   * @param {string} botId - Bot id.
   * @param {string} moduleKey - Module key to test.
   * @returns {Promise<boolean>} True when the module row is enabled.
   */
  private async moduleEnabled(botId: string, moduleKey: string): Promise<boolean> {
    const mod = await this.botModel.getModule(botId, moduleKey);
    return Boolean(mod?.isEnabled);
  }

  /**
   * Attaches the two-way support relay middleware to the bot.
   */
  register(ctx: ModuleRuntimeContext): void {
    const { bot } = ctx;
    const adminChatId = Number(ctx.config.adminChatId ?? 0);
    const welcomeText = String(
      ctx.config.welcomeText ?? 'Your message has been delivered to our support team.',
    );
    const throttleMinutes = Number(ctx.config.autoReplyThrottleMinutes ?? 60);

    // ----- User -> Admin relay -------------------------------------------------
    bot.on('message', async (update, next) => {
      let handled = false;
      try {
        if (update.chat?.type !== 'private') {
          await next();
          return;
        }
        if ((update.msg as { business_connection_id?: string }).business_connection_id) {
          await next();
          return;
        }
        if (update.msg.text?.startsWith('/')) {
          await next();
          return;
        }
        if (!update.from) {
          await next();
          return;
        }

        handled = true;
        const telegramId = update.from.id;
        let topicId: number | null = null;
        if (adminChatId) {
          topicId = await this.ensureTopic(
            bot,
            ctx.botId,
            adminChatId,
            telegramId,
            update.from.first_name,
            update.from.username ?? null,
          ).catch(() => null);

          if (topicId !== null) {
            await update.copyMessage(adminChatId, { message_thread_id: topicId }).catch(() =>
              bot.api
                .sendMessage(adminChatId, `#${telegramId} ${update.msg.text ?? '[media]'}`, {
                  message_thread_id: topicId ?? undefined,
                })
                .catch(() => undefined),
            );
          }
        }

        await this.supportModel.createMessage({
          botId: ctx.botId,
          telegramId,
          userMessageId: update.msg.message_id,
          adminChatId: adminChatId || null,
          forumTopicId: topicId,
          direction: 'in',
          senderName: `${update.from.first_name} ${update.from.last_name ?? ''}`.trim(),
          messageText: update.msg.text ?? update.msg.caption ?? null,
          mediaType: update.msg.photo
            ? 'photo'
            : update.msg.video
              ? 'video'
              : update.msg.voice
                ? 'voice'
                : update.msg.document
                  ? 'document'
                  : 'text',
        });

        // Throttled receipt auto-reply (always responds in sandbox mode).
        // Skipped while the AI salesperson owns DMs so Jack's reply is the
        // only conversational answer the customer receives.
        const aiActive = await this.moduleEnabled(ctx.botId, 'ai-assistant');
        const lastKey = `support_last_auto_${telegramId}`;
        const last = this.settings.getBotSetting(ctx.botId, lastKey);
        const expired =
          Boolean(ctx.sandbox) ||
          !last ||
          Date.now() - new Date(last).getTime() > throttleMinutes * 60_000;
        if (expired && welcomeText.trim() && !aiActive) {
          await bot.api.sendMessage(telegramId, welcomeText).catch(() => undefined);
          if (!ctx.sandbox) {
            await this.settings.setBotSetting(ctx.botId, lastKey, new Date().toISOString());
          }
        }
      } catch (err) {
        this.logger.warn(
          `Support user->admin relay error for bot ${ctx.botId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (!handled) {
          await next();
        }
      }
    });

    if (!adminChatId) return;

    // ----- Admin -> User relay -------------------------------------------------
    bot.on('message', async (update, next) => {
      let handled = false;
      try {
        if (update.chat?.id !== adminChatId) {
          await next();
          return;
        }
        if (!update.msg.is_topic_message) {
          await next();
          return;
        }
        if (!update.from || update.from.id === bot.botInfo?.id) {
          await next();
          return;
        }

        const threadId = update.msg.message_thread_id;
        if (!threadId) {
          await next();
          return;
        }
        const mapping = this.settings.getBotSetting(ctx.botId, `support_topic_user_${threadId}`);
        if (!mapping) {
          await next();
          return;
        }
        const telegramId = Number(mapping);
        handled = true;

        const commandText = update.msg.text?.trim() ?? '';
        if (commandText.startsWith('/ban')) {
          const targetUser = await this.helpers.getUser(ctx.botId, telegramId);
          await this.helpers.blockUser(
            ctx.botId,
            {
              id: telegramId,
              username: targetUser?.username ?? undefined,
              first_name: targetUser?.first_name ?? 'User',
            } as any,
            `Support ban by admin ${update.from.id}`,
          );
          await update.reply('User banned from contacting the bot.');
          return;
        }
        if (commandText.startsWith('/unban')) {
          await this.helpers.unblockUser(ctx.botId, telegramId);
          await update.reply('User ban lifted.');
          return;
        }
        if (commandText.startsWith('/info')) {
          const user = await this.helpers.getUser(ctx.botId, telegramId);
          await update.reply(
            user
              ? `Id: ${user.telegram_id}\nName: ${user.first_name ?? '-'}\nUsername: ${user.username ?? '-'}\nLanguage: ${user.language_code ?? '-'}\nPoints: ${user.points}\nFirst seen: ${user.first_seen_at ?? '-'}`
              : 'No profile recorded.',
          );
          return;
        }
        if (commandText.startsWith('/')) return;

        await update
          .copyMessage(telegramId)
          .catch(() => bot.api.sendMessage(telegramId, update.msg.text ?? '[media]'));

        await this.supportModel.createMessage({
          botId: ctx.botId,
          telegramId,
          userMessageId: update.msg.message_id,
          adminChatId,
          forumTopicId: threadId,
          direction: 'out',
          senderName: update.from.first_name,
          messageText: update.msg.text ?? update.msg.caption ?? null,
          mediaType: 'text',
        });
      } catch (err) {
        this.logger.warn(
          `Support admin->user relay error for bot ${ctx.botId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (!handled) {
          await next();
        }
      }
    });
  }

  /**
   * Resolves (or creates) the per-user forum topic in the admin supergroup.
   */
  private async ensureTopic(
    bot: Bot,
    botId: string,
    adminChatId: number,
    telegramId: number,
    firstName: string,
    username: string | null,
  ): Promise<number> {
    const key = `support_topic_${telegramId}`;
    const existing = this.settings.getBotSetting(botId, key);
    if (existing) return Number(existing);

    const title = username ? `@${username} (${telegramId})` : `${firstName} (${telegramId})`;
    const topic = await bot.api.createForumTopic(adminChatId, title.slice(0, 120));
    this.settings.setBotSetting(botId, key, String(topic.message_thread_id));
    this.settings.setBotSetting(
      botId,
      `support_topic_user_${topic.message_thread_id}`,
      String(telegramId),
    );
    return topic.message_thread_id;
  }
}
