/**
 * Channel Post Scheduler hub: one place to publish to groups and channels.
 *
 * Two modes, side by side:
 * - **Message sequence** (default) — drip-sequencing style campaigns: paste a
 *   JSON sequence or add messages one by one, pick multiple groups/channels,
 *   start now or at a future time, then track every delivery.
 * - **Single post** — the classic one-post-at-a-time scheduler (CrudPage).
 *
 * Both modes mount the existing components unchanged; this page only hosts
 * the tab switch, so the original scheduler behaviour is fully preserved.
 * @module pages/modules/SchedulerPage
 */

import React, { useState } from 'react';
import { Box, Tab, Tabs } from '@mui/material';

import type { ModuleEntry } from '../../registry/modules';
import { useLocalizedModule } from '../../registry/localize';
import CrudPage from '../../components/CrudPage';
import GroupDripPage from './GroupDripPage';

/** Which publishing mode the hub shows. */
type SchedulerTab = 'single' | 'sequence';

/**
 * Renders the Channel Post Scheduler hub.
 * @param {object} props - Component props.
 * @param {string} props.botId - Active bot id.
 * @param {ModuleEntry} props.module - The `scheduler` registry entry (single-post config).
 * @returns {React.ReactElement} The page.
 */
export default function SchedulerPage({
  botId,
  module,
}: {
  botId: string;
  module: ModuleEntry;
}): React.ReactElement {
  const [tab, setTab] = useState<SchedulerTab>('sequence');
  const groupDripModule = useLocalizedModule('group-drip');

  return (
    <Box>
      <Tabs
        value={tab}
        onChange={(_event, value: SchedulerTab) => setTab(value)}
        sx={{ mb: 2 }}
        aria-label="Scheduler mode"
      >
        <Tab value="sequence" label="Message sequence" />
        <Tab value="single" label="Single post" />
      </Tabs>

      {tab === 'single' && (
        <CrudPage key={`${botId}-single`} botId={botId} module={module} />
      )}
      {tab === 'sequence' && (
        <GroupDripPage
          key={`${botId}-sequence`}
          botId={botId}
          module={groupDripModule ?? module}
        />
      )}
    </Box>
  );
}