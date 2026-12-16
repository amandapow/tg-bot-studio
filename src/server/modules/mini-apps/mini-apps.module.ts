import { Module } from '@nestjs/common';
import { MiniAppsController } from './mini-apps.controller';
import { TmaController } from './tma.controller';
import { MiniAppsService } from './mini-apps.service';
import { StarsFulfilmentService } from './stars-fulfilment.service';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { AiAssistantModule } from '../ai-assistant/ai-assistant.module';

/**
 * Telegram Mini App Studio feature module: dashboard CRUD, the public TMA
 * runtime API with initData validation, Stars payment fulfilment, and menu
 * button publishing. Imports AiAssistantModule so catalogue edits keep the
 * AI salesperson's knowledge doc in sync.
 */
@Module({
  imports: [WebhooksModule, AiAssistantModule],
  controllers: [MiniAppsController, TmaController],
  providers: [MiniAppsService, StarsFulfilmentService],
  exports: [MiniAppsService],
})
export class MiniAppsModule {}
