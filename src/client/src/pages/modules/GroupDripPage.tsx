import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import ReplayIcon from '@mui/icons-material/Replay';
import StopCircleIcon from '@mui/icons-material/StopCircle';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import DataObjectIcon from '@mui/icons-material/DataObject';
import InsightsIcon from '@mui/icons-material/Insights';
import RefreshIcon from '@mui/icons-material/Refresh';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../services/api';
import { useApi } from '../../hooks/useApi';
import { ConnectionMultiSelect } from '../../components/ConnectionSelect';
import type { ModuleEntry } from '../../registry/modules';

/** Campaign history row returned by the group-drip list endpoint. */
interface CampaignRow {
  id: string;
  name: string;
  status: string;
  startAt: string | null;
  createdAt: string;
  chats: Array<{ chatId: string; title: string }>;
  totalMessages: number;
  delivered: number;
  failed: number;
  pending: number;
  skipped: number;
  nextMessage: {
    position: number | null;
    text: string | null;
    dueAt: string;
    chatId: string;
    chatTitle: string;
  } | null;
}

/** Editable message row inside the campaign editor. */
interface MessageRow {
  delayMinutes: string;
  text: string;
  mediaUrl: string;
}

/** Per-chat delivery cell inside the progress matrix. */
interface ProgressCell {
  chatId: string;
  chatTitle: string;
  status: string;
  dueAt: string | null;
  retryAt: string | null;
  sentAt: string | null;
  attempts: number;
  error: string | null;
}

/** Progress matrix row returned by the progress endpoint. */
interface ProgressRow {
  messageId: string;
  position: number;
  delayMinutes: number;
  text: string;
  mediaUrl: string | null;
  plannedAt: string | null;
  chats: ProgressCell[];
}

/** Progress payload returned by the progress endpoint. */
interface ProgressPayload {
  campaign: { id: string; name: string; status: string; startAt: string | null };
  chats: Array<{ chatId: string; title: string }>;
  rows: ProgressRow[];
  totals: { messages: number; delivered: number; failed: number; pending: number; skipped: number };
}

/** Statuses accepted by the status chip colors. */
type StatusColor = 'default' | 'info' | 'warning' | 'success' | 'error';

const STATUS_COLORS: Record<string, StatusColor> = {
  draft: 'default',
  active: 'info',
  paused: 'warning',
  completed: 'success',
  cancelled: 'error',
};

/**
 * Group Drip Campaigns page: builds a message sequence (individually or via
 * JSON import), targets several connected groups/channels, and tracks every
 * (message, chat) delivery independently.
 * @param {object} props - Component props.
 * @param {string} props.botId - Active bot id.
 * @param {ModuleEntry} props.module - Registry entry (docs only here).
 * @returns {React.ReactElement} The page.
 */
export default function GroupDripPage({
  botId,
  module,
}: {
  botId: string;
  module: ModuleEntry;
}): React.ReactElement {
  const { t: _t } = useTranslation();
  const base = `/api/bots/${botId}/group-drip/campaigns`;

  const list = useApi<CampaignRow[]>(base, [botId]);

  // Keep live campaigns fresh without manual refresh.
  useEffect(() => {
    const id = setInterval(() => list.reload(), 30_000);
    return () => clearInterval(id);
  }, [list]);

  // ── Editor state ─────────────────────────────────────────────────────────
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formChats, setFormChats] = useState<string[]>([]);
  const [formMessages, setFormMessages] = useState<MessageRow[]>([
    { delayMinutes: '0', text: '', mediaUrl: '' },
  ]);
  const [startNow, setStartNow] = useState(true);
  const [startAt, setStartAt] = useState('');
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // ── Progress state ───────────────────────────────────────────────────────
  const [progressId, setProgressId] = useState<string | null>(null);
  const progress = useApi<ProgressPayload>(
    progressId ? `${base}/${progressId}/progress` : null,
    [progressId],
  );
  useEffect(() => {
    if (!progressId) return;
    const id = setInterval(() => progress.reload(), 15_000);
    return () => clearInterval(id);
  }, [progressId, progress]);

  /** Wall-clock anchor for time previews; refreshed each time the editor opens. */
  const [nowAnchorMs, setNowAnchorMs] = useState(() => Date.now());

  /** Effective campaign start instant (ms), for per-message time previews. */
  const effectiveStartMs = startNow || !startAt ? nowAnchorMs : Date.parse(startAt);

  /** Computed wall time of one message given the campaign start. */
  function messageTime(row: MessageRow, index: number): string {
    const delay = Number(row.delayMinutes);
    if (!Number.isFinite(delay)) return `#${index + 1}: ?`;
    const when = new Date(effectiveStartMs + delay * 60_000);
    return `#${index + 1}: ${when.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }

  function openCreate(): void {
    setNowAnchorMs(Date.now());
    setEditingId(null);
    setFormName('');
    setFormChats([]);
    setFormMessages([{ delayMinutes: '0', text: '', mediaUrl: '' }]);
    setStartNow(true);
    setStartAt('');
    setFormError(null);
    setEditorOpen(true);
  }

  async function openEdit(row: CampaignRow): Promise<void> {
    setNowAnchorMs(Date.now());
    const detail = await apiFetch<{
      name: string;
      messages: Array<{ delayMinutes: number; text: string; mediaUrl: string | null }>;
      chats: Array<{ chatId: string }>;
      status: string;
    }>(`${base}/${row.id}`);
    setEditingId(row.id);
    setFormName(detail.name);
    setFormChats(detail.chats.map((chat) => chat.chatId));
    setFormMessages(
      detail.messages.length
        ? detail.messages.map((message) => ({
            delayMinutes: String(message.delayMinutes),
            text: message.text,
            mediaUrl: message.mediaUrl ?? '',
          }))
        : [{ delayMinutes: '0', text: '', mediaUrl: '' }],
    );
    setStartNow(true);
    setStartAt('');
    setFormError(null);
    setEditorOpen(true);
  }

  /** Parses the pasted JSON and replaces the message list with it. */
  function importJson(): void {
    try {
      const parsed = JSON.parse(jsonText) as unknown;
      if (!Array.isArray(parsed)) throw new Error('JSON must be an array of {delayMinutes, text}');
      const rows: MessageRow[] = parsed.map((raw, index) => {
        const row = raw as Record<string, unknown>;
        const delay = Number(row.delayMinutes ?? row.delay_minutes ?? 0);
        if (!Number.isFinite(delay) || delay < 0 || !Number.isInteger(delay)) {
          throw new Error(`Message ${index + 1}: delayMinutes must be a whole number >= 0`);
        }
        const text = String(row.text ?? '').trim();
        if (!text) throw new Error(`Message ${index + 1}: text is required`);
        const mediaUrl = row.mediaUrl ? String(row.mediaUrl) : '';
        return { delayMinutes: String(delay), text, mediaUrl };
      });
      if (!rows.length) throw new Error('JSON array is empty');
      setFormMessages(rows);
      setFormError(null);
      setJsonOpen(false);
      setJsonText('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error));
    }
  }

  function updateMessage(index: number, patch: Partial<MessageRow>): void {
    setFormMessages((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function moveMessage(index: number, direction: -1 | 1): void {
    setFormMessages((rows) => {
      const target = index + direction;
      if (target < 0 || target >= rows.length) return rows;
      const next = [...rows];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function save(): Promise<void> {
    setFormError(null);
    if (!formName.trim()) return setFormError('Campaign name is required');
    if (!formChats.length) return setFormError('Select at least one target group or channel');
    for (const [index, row] of formMessages.entries()) {
      const delay = Number(row.delayMinutes);
      if (!Number.isFinite(delay) || delay < 0 || !Number.isInteger(delay)) {
        return setFormError(`Message ${index + 1}: delayMinutes must be a whole number >= 0`);
      }
      if (!row.text.trim()) return setFormError(`Message ${index + 1}: text is required`);
    }
    const payload: Record<string, unknown> = {
      name: formName.trim(),
      targetChatIds: formChats,
      messages: formMessages.map((row) => ({
        delayMinutes: Number(row.delayMinutes),
        text: row.text.trim(),
        ...(row.mediaUrl.trim() ? { mediaUrl: row.mediaUrl.trim() } : {}),
      })),
    };
    if (editingId === null) {
      if (startNow) payload.startNow = true;
      else if (startAt) payload.startAt = startAt;
    }
    setSaving(true);
    try {
      if (editingId) await apiFetch(`${base}/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await apiFetch(base, { method: 'POST', body: JSON.stringify(payload) });
      setEditorOpen(false);
      list.reload();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  async function act(id: string, action: 'start' | 'pause' | 'resume' | 'cancel'): Promise<void> {
    await apiFetch(`${base}/${id}/${action}`, { method: 'POST' });
    list.reload();
  }

  async function remove(row: CampaignRow): Promise<void> {
    if (!window.confirm(`Delete campaign "${row.name}"?`)) return;
    await apiFetch(`${base}/${row.id}`, { method: 'DELETE' });
    list.reload();
  }

  const statusChip = (status: string) => (
    <Chip size="small" color={STATUS_COLORS[status] ?? 'default'} label={status} />
  );

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 2, alignItems: 'center' }}>
        <Typography variant="h5" sx={{ flexGrow: 1 }}>
          {module.name}
        </Typography>
        <Button size="small" startIcon={<RefreshIcon />} onClick={() => list.reload()}>
          Refresh
        </Button>
        <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
          New campaign
        </Button>
      </Stack>

      {list.error && <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert>}

      <Card>
        <CardContent sx={{ p: 0 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Campaign</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Groups</TableCell>
                <TableCell align="right">Delivered</TableCell>
                <TableCell align="right">Failed</TableCell>
                <TableCell>Next message</TableCell>
                <TableCell>Start date</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.loading && (
                <TableRow>
                  <TableCell colSpan={8}>
                    <Typography color="text.secondary">Loading campaigns…</Typography>
                  </TableCell>
                </TableRow>
              )}
              {!list.loading && !list.data?.length && (
                <TableRow>
                  <TableCell colSpan={8}>
                    <Typography color="text.secondary">
                      No campaigns yet — create one to publish a message sequence to your groups.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
              {list.data?.map((row) => (
                <TableRow key={row.id} hover>
                  <TableCell>
                    <Typography sx={{ fontWeight: 600 }}>{row.name}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {row.totalMessages} messages
                    </Typography>
                  </TableCell>
                  <TableCell>{statusChip(row.status)}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
                      {row.chats.map((chat) => (
                        <Chip key={chat.chatId} size="small" variant="outlined" label={chat.title} />
                      ))}
                    </Stack>
                  </TableCell>
                  <TableCell align="right">
                    {row.delivered}
                    <Typography variant="caption" color="text.secondary">
                      {' '}/ {row.totalMessages}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">{row.failed}</TableCell>
                  <TableCell>
                    {row.nextMessage ? (
                      <Tooltip title={row.nextMessage.text ?? ''}>
                        <Typography variant="caption">
                          #{(row.nextMessage.position ?? 0) + 1} → {row.nextMessage.chatTitle}
                          <br />
                          {new Date(row.nextMessage.dueAt).toLocaleString()}
                        </Typography>
                      </Tooltip>
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        —
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    {row.startAt ? new Date(row.startAt).toLocaleString() : <span>—</span>}
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end' }}>
                      {row.status === 'draft' && (
                        <Tooltip title="Start">
                          <IconButton size="small" onClick={() => void act(row.id, 'start')}>
                            <PlayArrowIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {row.status === 'active' && (
                        <Tooltip title="Pause">
                          <IconButton size="small" onClick={() => void act(row.id, 'pause')}>
                            <PauseIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {row.status === 'paused' && (
                        <Tooltip title="Resume">
                          <IconButton size="small" onClick={() => void act(row.id, 'resume')}>
                            <ReplayIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {(row.status === 'active' || row.status === 'paused') && (
                        <Tooltip title="Cancel">
                          <IconButton size="small" onClick={() => void act(row.id, 'cancel')}>
                            <StopCircleIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      <Tooltip title="Progress">
                        <IconButton size="small" onClick={() => setProgressId(row.id)}>
                          <InsightsIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      {(row.status === 'draft' || row.status === 'cancelled') && (
                        <Tooltip title="Edit">
                          <IconButton size="small" onClick={() => void openEdit(row)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      <Tooltip title="Delete">
                        <IconButton size="small" onClick={() => void remove(row)}>
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ── Campaign editor ─────────────────────────────────────────────── */}
      <Dialog open={editorOpen} onClose={() => setEditorOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>
          {editingId ? 'Edit campaign' : 'New group drip campaign'}
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Campaign name"
              value={formName}
              onChange={(event) => setFormName(event.target.value)}
              fullWidth
            />
            <ConnectionMultiSelect
              label="Target groups & channels"
              value={formChats}
              onChange={setFormChats}
              botId={botId}
            />

            <Divider>
              <Typography variant="overline">
                Message sequence · {formMessages.length} message{formMessages.length === 1 ? '' : 's'}
              </Typography>
            </Divider>

            {formMessages.map((row, index) => (
              <Stack key={index} direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                <TextField
                  label="Delay (min)"
                  type="number"
                  value={row.delayMinutes}
                  onChange={(event) => updateMessage(index, { delayMinutes: event.target.value })}
                  sx={{ width: 120 }}
                  slotProps={{ htmlInput: { min: 0, step: 1 } }}
                />
                <TextField
                  label={`Message ${index + 1}`}
                  value={row.text}
                  onChange={(event) => updateMessage(index, { text: event.target.value })}
                  multiline
                  minRows={2}
                  fullWidth
                  helperText={messageTime(row, index)}
                />
                <TextField
                  label="Media URL (optional)"
                  value={row.mediaUrl}
                  onChange={(event) => updateMessage(index, { mediaUrl: event.target.value })}
                  sx={{ width: 200 }}
                />
                <Stack>
                  <Tooltip title="Move up">
                    <span>
                      <IconButton size="small" disabled={index === 0} onClick={() => moveMessage(index, -1)}>
                        <ArrowUpwardIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Move down">
                    <span>
                      <IconButton
                        size="small"
                        disabled={index === formMessages.length - 1}
                        onClick={() => moveMessage(index, 1)}
                      >
                        <ArrowDownwardIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Delete message">
                    <span>
                      <IconButton
                        size="small"
                        disabled={formMessages.length === 1}
                        onClick={() => setFormMessages((rows) => rows.filter((_, i) => i !== index))}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </span>
                  </Tooltip>
                </Stack>
              </Stack>
            ))}

            <Stack direction="row" spacing={1}>
              <Button
                size="small"
                startIcon={<AddIcon />}
                onClick={() =>
                  setFormMessages((rows) => [
                    ...rows,
                    { delayMinutes: String((Number(rows[rows.length - 1]?.delayMinutes) || 0) + 30), text: '', mediaUrl: '' },
                  ])
                }
              >
                Add message
              </Button>
              <Button size="small" startIcon={<DataObjectIcon />} onClick={() => setJsonOpen(true)}>
                Import JSON
              </Button>
            </Stack>

            <Divider>
              <Typography variant="overline">Scheduling</Typography>
            </Divider>
            <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
              <Switch checked={startNow} onChange={(event) => setStartNow(event.target.checked)} />
              <Typography>Start immediately</Typography>
              {!startNow && (
                <TextField
                  label="Start date & time (bot timezone)"
                  type="datetime-local"
                  value={startAt}
                  onChange={(event) => setStartAt(event.target.value)}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
              )}
            </Stack>

            {formError && <Alert severity="error">{formError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditorOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={saving} onClick={() => void save()}>
            {editingId ? 'Save changes' : startNow ? 'Create & start' : 'Save campaign'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── JSON import ─────────────────────────────────────────────────── */}
      <Dialog open={jsonOpen} onClose={() => setJsonOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Import message JSON</DialogTitle>
        <DialogContent>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            Array of {'{ "delayMinutes": number, "text": string }'} — delays are cumulative from the
            campaign start.
          </Typography>
          <TextField
            value={jsonText}
            onChange={(event) => setJsonText(event.target.value)}
            multiline
            minRows={10}
            fullWidth
            placeholder={'[\n  { "delayMinutes": 0, "text": "🔥 Welcome!" },\n  { "delayMinutes": 30, "text": "💻 Tip of the day" }\n]'}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setJsonOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={importJson} disabled={!jsonText.trim()}>
            Validate & import
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── Progress ────────────────────────────────────────────────────── */}
      <Dialog open={progressId !== null} onClose={() => setProgressId(null)} maxWidth="md" fullWidth>
        <DialogTitle>
          {progress.data?.campaign.name ?? 'Campaign progress'} {progress.data && statusChip(progress.data.campaign.status)}
        </DialogTitle>
        <DialogContent dividers>
          {progress.data && (
            <>
              <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
                <Chip size="small" color="success" label={`${progress.data.totals.delivered} delivered`} />
                <Chip size="small" color="warning" label={`${progress.data.totals.pending} pending`} />
                <Chip size="small" color="error" label={`${progress.data.totals.failed} failed`} />
                {progress.data.totals.skipped > 0 && (
                  <Chip size="small" label={`${progress.data.totals.skipped} skipped`} />
                )}
              </Stack>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>#</TableCell>
                    <TableCell align="right">Delay</TableCell>
                    <TableCell>Scheduled</TableCell>
                    <TableCell>Message</TableCell>
                    {progress.data.chats.map((chat) => (
                      <TableCell key={chat.chatId}>{chat.title}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {progress.data.rows.map((row) => (
                    <TableRow key={row.messageId}>
                      <TableCell>{row.position + 1}</TableCell>
                      <TableCell align="right">{row.delayMinutes} min</TableCell>
                      <TableCell>
                        {row.plannedAt ? new Date(row.plannedAt).toLocaleString() : '—'}
                      </TableCell>
                      <TableCell sx={{ maxWidth: 280 }}>
                        <Typography variant="body2" noWrap title={row.text}>
                          {row.text}
                        </Typography>
                      </TableCell>
                      {row.chats.map((cell) => (
                        <TableCell key={cell.chatId}>
                          <Chip
                            size="small"
                            color={
                              cell.status === 'sent'
                                ? 'success'
                                : cell.status === 'failed'
                                  ? 'error'
                                  : cell.status === 'skipped'
                                    ? 'default'
                                    : 'warning'
                            }
                            label={
                              cell.status === 'sent'
                                ? '✓'
                                : cell.status === 'failed'
                                  ? `✗ ${cell.attempts}/5`
                                  : cell.status === 'skipped'
                                    ? '—'
                                    : '…'
                            }
                            title={cell.error ?? cell.sentAt ?? undefined}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setProgressId(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}