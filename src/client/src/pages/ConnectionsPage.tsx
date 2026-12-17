import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Menu,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  Chip,
  Tab,
  Tabs,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import SyncIcon from '@mui/icons-material/Sync';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import SettingsIcon from '@mui/icons-material/Settings';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useBots } from '../context/BotContext';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { apiFetch } from '../services/api';
import PageHeader from '../components/PageHeader';
import ConfirmDialog from '../components/ConfirmDialog';
import { LiveTelegramProfile } from '../components/TelegramProfileSummary';
import ScanAccountsSection from '../components/ScanAccountsSection';
import { LoadingState } from '../components/Feedback';
import { useConnections } from '../context/ConnectionsContext';
import { useModuleDocs } from '../context/ModuleDocsContext';
import type { ChatConnection } from '../context/ConnectionsContext';
import type { ModuleEntry } from '../registry/modules';
import { localizedErrorMessage } from '../utils/errors';

/** Blank dialog form for a new connection. */
const BLANK_FORM = { title: '', type: 'channel', chatId: '', username: '' };

/**
 * Maps a connection type onto its chip color.
 * @param {string} type - Connection type.
 * @returns {'primary'|'success'|'secondary'} Chip color.
 */
function chipColor(type: string): 'primary' | 'success' | 'secondary' {
  if (type === 'channel') return 'primary';
  if (type === 'supergroup') return 'secondary';
  return 'success';
}

/**
 * Localized display label for a connection type.
 * @param {string} type - Raw connection type.
 * @param {TFunction} t - i18next translator.
 * @returns {string} Translated type label.
 */
function typeLabel(type: string, t: TFunction): string {
  if (type === 'channel') return t('connections.typeChannel');
  if (type === 'supergroup') return t('connections.typeSupergroup');
  return t('connections.typeGroup');
}

/**
 * Chat Connections page: the shared group/channel address book. Connections
 * added here power every target-chat dropdown across the studio; the Sync
 * action imports chats the bot runtime already discovered.
 * @param {object} props - Component props.
 * @param {number} props.botId - Active bot id.
 * @param {ModuleEntry} props.module - Connections catalog entry.
 * @returns {React.ReactElement} The page.
 */
export default function ConnectionsPage({
  botId,
  module,
}: {
  botId: string;
  module: ModuleEntry;
}): React.ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { bots } = useBots();
  const username = bots.find((bot) => bot.id === botId)?.username;
  const [groupRestriction, setGroupRestriction] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    apiFetch<{ allowedGroupId?: string }>(`/api/bots/${botId}/settings`, { signal: abort.signal })
      .then((settings) => {
        if (!abort.signal.aborted) setGroupRestriction(settings.allowedGroupId ?? '');
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [botId]);

  async function updateGroupRestriction(groupId: string) {
    const settings = await apiFetch<{ allowedGroupId?: string }>(`/api/bots/${botId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ allowedGroupId: groupId || null }),
    });
    setGroupRestriction(settings.allowedGroupId ?? '');
  }

  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'scan-accounts' ? 'scan-accounts' : 'chats';
  const { connections, loading, refresh, loadError } = useConnections();
  const { openDocs } = useModuleDocs();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ChatConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [autoSync, setAutoSync] = useState(true);
  const [moduleEnabled, setModuleEnabled] = useState(false);
  const [moduleConfig, setModuleConfig] = useState<Record<string, unknown>>({});
  const theme = useTheme();
  const [mobileActions, setMobileActions] = useState<{
    anchor: HTMLElement;
    row: ChatConnection;
  } | null>(null);
  const compactDialogs = useMediaQuery(theme.breakpoints.down('sm'));

  useEffect(() => {
    apiFetch<Array<{ key: string; isEnabled: boolean; config: Record<string, unknown> }>>(
      `/api/bots/${botId}/modules`,
    )
      .then((modules) => {
        const found = modules.find((entry) => entry.key === 'connections');
        setModuleEnabled(found?.isEnabled ?? false);
        setModuleConfig(found?.config ?? {});
        if (found && found.config.autoSync !== undefined) {
          setAutoSync(Boolean(found.config.autoSync));
        }
      })
      .catch(() => undefined);
  }, [botId, refresh]);

  /**
   * Persists the auto-sync preference in the connections module config.
   * @param {boolean} next - Next auto-sync state.
   * @returns {void}
   */
  function toggleAutoSync(next: boolean): void {
    setAutoSync(next);
    apiFetch(`/api/bots/${botId}/modules/connections`, {
      method: 'PUT',
      body: JSON.stringify({
        isEnabled: moduleEnabled,
        config: { ...moduleConfig, autoSync: next },
      }),
    }).catch((err: Error) => setError(localizedErrorMessage(err)));
  }

  /**
   * Opens the create dialog.
   * @returns {void}
   */
  function openCreate(): void {
    setEditingId(null);
    setForm({ ...BLANK_FORM });
  }

  /**
   * Opens the edit dialog seeded from a row.
   * @param {ChatConnection} row - Row being edited.
   * @returns {void}
   */
  function openEdit(row: ChatConnection): void {
    setEditingId(row.id);
    setForm({
      title: row.title ?? '',
      type: row.type ?? 'channel',
      chatId: row.chat_id ?? row.chatId ?? '',
      username: row.username ?? '',
    });
  }

  /**
   * Submits the create/edit dialog.
   * @returns {void}
   */
  function submit(): void {
    if (!form) return;
    setError(null);
    const payload = {
      title: form.title,
      type: form.type,
      chatId: form.chatId,
      username: form.username.trim() || null,
    };
    const url = editingId
      ? `/api/bots/${botId}/connections/${editingId}`
      : `/api/bots/${botId}/connections`;
    apiFetch(url, { method: editingId ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      .then(() => {
        setForm(null);
        refresh(botId);
      })
      .catch((err: Error) => setError(localizedErrorMessage(err)));
  }

  /**
   * Confirms deletion of a connection.
   * @returns {void}
   */
  function confirmDelete(): void {
    if (!deleting) return;
    apiFetch(`/api/bots/${botId}/connections/${deleting.id}`, { method: 'DELETE' })
      .then(() => {
        setDeleting(null);
        refresh(botId);
      })
      .catch((err: Error) => setError(localizedErrorMessage(err)));
  }

  /**
   * Imports chats the bot runtime auto-discovered.
   * @returns {void}
   */
  function sync(): void {
    setError(null);
    setStatus(null);
    apiFetch<{ synced: number }>(`/api/bots/${botId}/connections/sync`, { method: 'POST' })
      .then((result) => {
        setStatus(
          result.synced > 0
            ? t('connections.syncedCount', { count: result.synced })
            : t('connections.nothingToSync'),
        );
        refresh(botId);
      })
      .catch((err: Error) => setError(localizedErrorMessage(err)));
  }

  /**
   * Toggles a connection's active flag in place.
   * @param {ChatConnection} row - Row being toggled.
   * @returns {void}
   */
  function toggleActive(row: ChatConnection): void {
    const currentActive = row.is_active ?? row.isActive ?? 0;
    apiFetch(`/api/bots/${botId}/connections/${row.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !currentActive }),
    })
      .then(() => refresh(botId))
      .catch((err: Error) => setError(localizedErrorMessage(err)));
  }

  /**
   * Switches the page tab, reflected in the URL for deep links.
   * @param {string} next - Tab key ('chats' | 'scan-accounts').
   * @returns {void}
   */
  function switchTab(next: string): void {
    setSearchParams(next === 'chats' ? {} : { tab: next }, { replace: true });
  }

  return (
    <Box>
      <PageHeader
        title={module.name}
        subtitle={module.description}
        onDocs={() => openDocs(module)}
        actions={
          tab === 'chats' ? (
            <Stack
              direction="row"
              spacing={1}
              sx={{
                alignItems: 'center',
              }}
            >
              <Tooltip title={t('connections.autoSyncTooltip')}>
                <Stack
                  direction="row"
                  spacing={0.5}
                  sx={{
                    alignItems: 'center',
                  }}
                >
                  <Typography
                    variant="body2"
                    sx={{
                      color: 'text.secondary',
                    }}
                  >
                    {t('connections.autoSync')}
                  </Typography>
                  <Switch
                    size="small"
                    checked={autoSync}
                    onChange={(event) => toggleAutoSync(event.target.checked)}
                    slotProps={{
                      input: { 'aria-label': t('connections.autoSyncAria') },
                    }}
                  />
                </Stack>
              </Tooltip>
              <Button variant="contained" startIcon={<SyncIcon />} onClick={sync}>
                {t('guide.findGroups')}
              </Button>
            </Stack>
          ) : undefined
        }
      />

      {tab === 'chats' &&
        connections.some(
          (row) =>
            (row.type === 'group' || row.type === 'supergroup') && (row.is_active ?? row.isActive),
        ) && (
          <Button sx={{ mb: 2 }} onClick={() => navigate(`/bots/${botId}/m/welcome`)}>
            {t('guide.welcome')}
          </Button>
        )}
      {tab === 'chats' && (
        <Box component="details" sx={{ mb: 2, '& summary': { cursor: 'pointer' } }}>
          <summary>{t('features.permissions')}</summary>
          <Typography variant="body2" sx={{ my: 1 }}>
            {t('features.permissionsHint')}
          </Typography>
          {username && (
            <Button
              href={`https://t.me/${username}?startgroup=true`}
              target="_blank"
              rel="noreferrer"
            >
              {t('guide.addInTelegram')}
            </Button>
          )}
          <Button startIcon={<AddIcon />} onClick={openCreate}>
            {t('features.manual')}
          </Button>
        </Box>
      )}
      {status && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setStatus(null)}>
          {status}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <Tabs
        value={tab}
        onChange={(_event, next: string) => switchTab(next)}
        sx={{ mb: 2 }}
        slotProps={{ indicator: {} }}
      >
        <Tab value="chats" label={t('scanAccounts.tabChats')} />
        <Tab value="scan-accounts" label={t('scanAccounts.tabScan')} />
      </Tabs>

      {tab === 'scan-accounts' && <ScanAccountsSection botId={botId} />}

      {tab === 'chats' && (
        <Card>
          {loading ? (
            <LoadingState label={t('common.loading')} />
          ) : loadError ? (
            <Alert
              severity="error"
              action={<Button onClick={() => void refresh(botId)}>{t('actions.refresh')}</Button>}
            >
              {t('ux.groupsFailed')}
            </Alert>
          ) : (
            <>
              <TextField
                select
                size="small"
                label={t('connections.groupRestriction')}
                value={groupRestriction}
                onChange={(event) =>
                  void updateGroupRestriction(event.target.value).catch((error) => {
                    setError(localizedErrorMessage(error));
                  })
                }
              >
                <MenuItem value="">{t('connections.noGroupRestriction')}</MenuItem>
                {connections
                  .filter((row) => row.type === 'supergroup' && (row.is_active ?? row.isActive))
                  .map((row) => (
                    <MenuItem value={row.chat_id ?? row.chatId} key={row.id}>
                      {row.title}
                    </MenuItem>
                  ))}
              </TextField>
              <TableContainer
                sx={{
                  '@media (max-width:599px)': {
                    '& th:nth-of-type(2), & th:nth-of-type(3), & th:nth-of-type(4), & td:nth-of-type(2), & td:nth-of-type(3), & td:nth-of-type(4)':
                      { display: 'none' },
                    '& table': { tableLayout: 'fixed' },
                    '& th:last-child': { width: 90 },
                  },
                  overflowX: 'auto',
                }}
              >
                <Table
                  size="small"
                  aria-label={t('connections.recordsAria', { name: module.name })}
                >
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('common.title')}</TableCell>
                      <TableCell>{t('connections.type')}</TableCell>
                      <TableCell>{t('connections.chatId')}</TableCell>
                      <TableCell>{t('status.active')}</TableCell>
                      <TableCell align="right">{t('common.actions')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {connections.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>
                          <LiveTelegramProfile
                            key={`${botId}:${row.id}:${row.chat_id ?? row.chatId}`}
                            endpoint={`/api/bots/${botId}/connections/${row.id}/profile`}
                            title={row.title}
                            username={row.username}
                            kind={row.type}
                          />
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={chipColor(row.type)}
                            label={typeLabel(row.type, t)}
                            onClick={() => openEdit(row)}
                            sx={{ cursor: 'pointer' }}
                          />
                        </TableCell>
                        <TableCell>
                          <Typography
                            variant="body2"
                            noWrap
                            sx={{
                              fontFamily: 'monospace',
                            }}
                          >
                            {row.chat_id ?? row.chatId}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Switch
                            size="small"
                            checked={Boolean(row.is_active ?? row.isActive)}
                            onChange={() => toggleActive(row)}
                            slotProps={{
                              input: { 'aria-label': `${row.title} ${t('status.active')}` },
                            }}
                          />
                        </TableCell>
                        <TableCell align="right">
                          {compactDialogs ? (
                            <Button
                              aria-label={row.title + ' · ' + t('common.actions')}
                              onClick={(e) => setMobileActions({ anchor: e.currentTarget, row })}
                            >
                              {t('common.actions')}
                            </Button>
                          ) : (
                            <>
                              <Tooltip title={t('nav.chatOverview')}>
                                <IconButton
                                  size="small"
                                  aria-label={t('nav.chatOverview')}
                                  onClick={() => navigate(`/bots/${botId}/chats/${row.id}`)}
                                >
                                  <ForumOutlinedIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title={t('connectionSettings.title', { title: row.title })}>
                                <IconButton
                                  size="small"
                                  onClick={() =>
                                    navigate(`/bots/${botId}/connections/${row.id}/settings`)
                                  }
                                  aria-label={`${t('connectionSettings.title', { title: row.title })}`}
                                >
                                  <SettingsIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title={t('actions.edit')}>
                                <IconButton
                                  size="small"
                                  onClick={() => openEdit(row)}
                                  aria-label={`${t('actions.edit')} ${row.title}`}
                                >
                                  <EditIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title={t('actions.delete')}>
                                <IconButton
                                  size="small"
                                  onClick={() => setDeleting(row)}
                                  aria-label={`${t('actions.delete')} ${row.title}`}
                                >
                                  <DeleteIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {connections.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5}>
                          <Stack
                            spacing={1}
                            sx={{
                              alignItems: 'center',
                              py: 3,
                            }}
                          >
                            <Typography
                              align="center"
                              sx={{
                                color: 'text.secondary',
                              }}
                            >
                              {t('connections.empty')}
                            </Typography>
                            <Typography
                              variant="caption"
                              align="center"
                              sx={{
                                color: 'text.secondary',
                              }}
                            >
                              {t('guide.groupSteps')}
                              {username && (
                                <Button
                                  href={`https://t.me/${username}?startgroup=true`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {t('guide.addInTelegram')}
                                </Button>
                              )}
                            </Typography>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
              <Menu
                open={Boolean(mobileActions)}
                anchorEl={mobileActions?.anchor}
                onClose={() => setMobileActions(null)}
              >
                {mobileActions &&
                  [
                    [
                      t('nav.chatOverview'),
                      () => navigate('/bots/' + botId + '/chats/' + mobileActions.row.id),
                    ],
                    [
                      t('connectionSettings.title', { title: mobileActions.row.title }),
                      () =>
                        navigate(
                          '/bots/' + botId + '/connections/' + mobileActions.row.id + '/settings',
                        ),
                    ],
                    [t('actions.edit'), () => openEdit(mobileActions.row)],
                    [
                      t(mobileActions.row.is_active ? 'status.disabled' : 'status.enabled'),
                      () => toggleActive(mobileActions.row),
                    ],
                    [t('actions.delete'), () => setDeleting(mobileActions.row)],
                  ].map(([name, fn]) => (
                    <MenuItem
                      key={String(name)}
                      onClick={() => {
                        if (typeof fn === 'function') fn();
                        setMobileActions(null);
                      }}
                    >
                      {String(name)}
                    </MenuItem>
                  ))}
              </Menu>
            </>
          )}
        </Card>
      )}

      <Dialog
        open={Boolean(form)}
        onClose={() => setForm(null)}
        maxWidth="sm"
        fullWidth
        fullScreen={compactDialogs}
        aria-labelledby="connections-form-dialog-title"
      >
        <DialogTitle id="connections-form-dialog-title">
          {editingId ? t('actions.edit') : t('actions.create')} - {module.name}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label={t('common.title')}
              size="small"
              fullWidth
              value={form?.title ?? ''}
              onChange={(event) =>
                setForm((current) =>
                  current ? { ...current, title: event.target.value } : current,
                )
              }
            />
            <TextField
              select
              label={t('connections.type')}
              size="small"
              fullWidth
              value={form?.type ?? 'channel'}
              onChange={(event) =>
                setForm((current) => (current ? { ...current, type: event.target.value } : current))
              }
              helperText={t('connections.typeHelp')}
            >
              <MenuItem value="channel">{t('connections.typeChannel')}</MenuItem>
              <MenuItem value="group">{t('connections.typeGroup')}</MenuItem>
              <MenuItem value="supergroup">{t('connections.typeSupergroup')}</MenuItem>
              <MenuItem value="private">{t('connections.typePrivate')}</MenuItem>
            </TextField>
            <TextField
              label={t('connections.chatId')}
              size="small"
              fullWidth
              required
              placeholder={t('connections.chatIdPlaceholder')}
              value={form?.chatId ?? ''}
              onChange={(event) =>
                setForm((current) =>
                  current ? { ...current, chatId: event.target.value } : current,
                )
              }
              helperText={t('connections.chatIdHelp')}
            />
            <TextField
              label={t('connections.usernameOptional')}
              size="small"
              fullWidth
              placeholder={t('connections.usernamePlaceholder')}
              value={form?.username ?? ''}
              onChange={(event) =>
                setForm((current) =>
                  current ? { ...current, username: event.target.value } : current,
                )
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setForm(null)}>{t('actions.cancel')}</Button>
          <Button variant="contained" onClick={submit} disabled={!form?.chatId?.trim()}>
            {t('actions.save')}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={t('actions.delete')}
        message={t('connections.deleteConfirm', { title: deleting?.title ?? '' })}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </Box>
  );
}
