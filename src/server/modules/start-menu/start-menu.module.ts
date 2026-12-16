import { Module } from '@nestjs/common';
import { StartMenuController } from './start-menu.controller';
import { StartMenuService } from './start-menu.service';
import { StartMenuRuntime } from './start-menu.runtime';
import { MiniAppsModule } from '../mini-apps/mini-apps.module';

/**
 * Start Menu feature module: consolidated /start menu for chat folders
 * (addlist), channels, groups, web links, and in-bot action buttons backed
 * by the central catalogue (Mini Apps module).
 */
@Module({
  imports: [MiniAppsModule],
  controllers: [StartMenuController],
  providers: [StartMenuService, StartMenuRuntime],
  exports: [StartMenuService],
})
export class StartMenuModule {}
