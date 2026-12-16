import { Module } from '@nestjs/common';
import { GroupDripController } from './group-drip.controller';
import { GroupDripModel } from './group-drip.model';
import { GroupDripService } from './group-drip.service';

/**
 * Group Drip Campaigns feature module.
 */
@Module({
  controllers: [GroupDripController],
  providers: [GroupDripService, GroupDripModel],
  exports: [GroupDripService],
})
export class GroupDripModule {}