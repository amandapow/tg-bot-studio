import { StudioAgentAccess } from '../../common/decorators/agent-access.decorator';
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { GroupDripService } from './group-drip.service';

/**
 * Group Drip Campaign endpoints: sequence-based drip publishing for
 * multiple groups/channels with independent per-chat delivery tracking.
 */
@Controller('bots/:botId/group-drip/campaigns')
export class GroupDripController {
  /**
   * @param {GroupDripService} service - Group drip service.
   */
  constructor(private readonly service: GroupDripService) {}

  /**
   * Lists campaigns with delivery counts and next-due info.
   * @param {string} botId - Owning bot id.
   * @returns {Promise<object[]>} Campaign history rows.
   */
  @StudioAgentAccess('read')
  @Get()
  list(@Param('botId') botId: string) {
    return this.service.list(botId);
  }

  /**
   * Creates a campaign (draft, or started when `startNow`/`startAt` given).
   * @param {string} botId - Owning bot id.
   * @param {Record<string, unknown>} body - Campaign payload.
   * @returns {Promise<object>} Created campaign detail.
   */
  @StudioAgentAccess('write')
  @Post()
  create(@Param('botId') botId: string, @Body() body: Record<string, unknown>) {
    return this.service.create(botId, body);
  }

  /**
   * Returns one campaign with messages and deliveries.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Campaign detail.
   */
  @StudioAgentAccess('read')
  @Get(':id')
  detail(@Param('botId') botId: string, @Param('id') id: string) {
    return this.service.detail(botId, id);
  }

  /**
   * Renames a campaign and/or replaces messages and target chats.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @param {Record<string, unknown>} body - Patch payload.
   * @returns {Promise<object>} Updated campaign detail.
   */
  @StudioAgentAccess('write')
  @Patch(':id')
  update(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.update(botId, id, body);
  }

  /**
   * Deletes a campaign with its messages and deliveries.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<void>} Completion.
   */
  @StudioAgentAccess('write')
  @Delete(':id')
  remove(@Param('botId') botId: string, @Param('id') id: string) {
    return this.service.remove(botId, id);
  }

  /**
   * Starts or restarts a campaign (optionally at a future instant).
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @param {{ startAt?: string }} [body] - Optional future start instant.
   * @returns {Promise<object>} Updated campaign detail.
   */
  @StudioAgentAccess('write')
  @Post(':id/start')
  start(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Body() body: { startAt?: string } = {},
  ) {
    return this.service.start(botId, id, body ?? {});
  }

  /**
   * Pauses an active campaign.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Updated campaign detail.
   */
  @StudioAgentAccess('write')
  @Post(':id/pause')
  pause(@Param('botId') botId: string, @Param('id') id: string) {
    return this.service.pause(botId, id);
  }

  /**
   * Resumes a paused campaign, shifting pending due times.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Updated campaign detail.
   */
  @StudioAgentAccess('write')
  @Post(':id/resume')
  resume(@Param('botId') botId: string, @Param('id') id: string) {
    return this.service.resume(botId, id);
  }

  /**
   * Cancels a campaign (pending deliveries are skipped).
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Updated campaign detail.
   */
  @StudioAgentAccess('write')
  @Post(':id/cancel')
  cancel(@Param('botId') botId: string, @Param('id') id: string) {
    return this.service.cancel(botId, id);
  }

  /**
   * Per-message progress matrix with per-chat statuses.
   * @param {string} botId - Owning bot id.
   * @param {string} id - Campaign id.
   * @returns {Promise<object>} Progress payload.
   */
  @StudioAgentAccess('read')
  @Get(':id/progress')
  progress(@Param('botId') botId: string, @Param('id') id: string) {
    return this.service.progress(botId, id);
  }
}