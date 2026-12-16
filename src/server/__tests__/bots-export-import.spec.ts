import { DeliveryReceiptsService } from '../database/delivery-receipts.service';
import { ChatConnectionModel } from '../modules/connections/chat-connection.model';
import { BroadcastModel } from '../modules/broadcast/broadcast.model';
import { BotUserModel } from '../modules/users-crm/bot-user.model';
import { SIMULATOR_TELEGRAM_ID } from '../common/utils/chat-targets.util';
import { UploadsService, UPLOAD_CHUNK_SIZE } from '../uploads/uploads.service';
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BotModel } from '../bots/bot.model';
import { BotsService } from '../bots/bots.service';
import { PrismaService } from '../database/prisma.service';
import { AutoresponderController } from '../modules/autoresponder/autoresponder.controller';
import { AutoresponderModel } from '../modules/autoresponder/autoresponder.model';
import { AutoresponderService } from '../modules/autoresponder/autoresponder.service';
import { createFakeBot } from './helpers/fake-bot';

/**
 * Export → import round-trip against a real temporary SQLite database,
 * verifying the P0 fix: Mini Apps survive import, and re-importing the same
 * bundle does not duplicate autoresponder/drip rows (idempotent upserts).
 */
describe('bot export/import round-trip', () => {
  let prisma: PrismaService;
  let bots: BotsService;
  let dbDir: string;
  let sourceBotId: string;

  const stubs = {
    pool: {
      restartBot: async () => undefined,
      stopBot: async () => undefined,
      destroyBot: () => undefined,
      getStatus: () => 'inactive' as const,
      getDailyVolume: () => 0,
      getRuntimeInfo: () => ({ status: 'stopped' as const, retryCount: 0 }),
    },
    chatSettings: { invalidate: () => undefined },
    noop: undefined,
  };

  beforeAll(async () => {
    dbDir = mkdtempSync(join(tmpdir(), 'studio-roundtrip-'));
    const dbPath = join(dbDir, 'roundtrip.sqlite');
    // Point the PrismaService at the scratch database before constructing it.
    process.env.DB_PATH = dbPath;
    prisma = new PrismaService();
    await prisma.$connect();
    // Apply the versioned migrations to the scratch database.
    // `bun x` rather than `bunx`: Windows installs ship only the bun.exe shim,
    // so the standalone `bunx` command is not always on PATH.
    execSync('bun x prisma migrate deploy', {
      cwd: resolve(__dirname, '../../..'),
      env: { ...process.env, DATABASE_URL: `file:${dbPath.replace(/\\/g, '/')}` },
      stdio: 'ignore',
    });

    const botModel = new BotModel(prisma);
    bots = new BotsService(
      botModel,
      prisma,
      new UploadsService(prisma),
      stubs.pool as never,
      {} as never,
      {} as never,
      {} as never,
      { log: () => undefined } as never,
      stubs.chatSettings as never,
      { getDiagnostics: async () => ({}) } as never,
    );

    const source = await prisma.bot.create({
      data: {
        name: 'Source Bot',
        token: '111111:source-token-a',
        username: 'source_bot',
        firstName: 'Source',
        isActive: 0,
      },
    });
    sourceBotId = source.id;

    await prisma.botModule.create({
      data: {
        botId: sourceBotId,
        moduleKey: 'welcome',
        isEnabled: 1,
        configJson: JSON.stringify({ template: 'Hi {first_name}!' }),
      },
    });
    await prisma.autoresponder.create({
      data: { botId: sourceBotId, command: '/help', responseText: 'Help text' },
    });
    await prisma.dripCampaign.create({
      data: {
        botId: sourceBotId,
        name: 'Onboarding',
        stepsJson: JSON.stringify([{ delayMinutes: 10, text: 'Step 1' }]),
      },
    });
    await prisma.miniApp.create({
      data: {
        botId: sourceBotId,
        name: 'Shop',
        slug: `shop-${sourceBotId}`,
        templateType: 'ecommerce',
        title: 'Shop',
        configJson: JSON.stringify({ products: [{ id: 'p1', title: 'Mug', price: 5 }] }),
      },
    });
  }, 30_000);

  afterAll(async () => {
    await prisma.$disconnect().catch(() => undefined);
    delete process.env.DB_PATH;
    try {
      rmSync(dbDir, { recursive: true, force: true });
    } catch {
      // Windows may keep the file briefly locked; the temp dir is disposable.
    }
  });

  it('keeps concurrent and replayed deliveries idempotent across service instances', async () => {
    const bot = await prisma.bot.create({
      data: { name: 'Receipts', token: 'offline-delivery', isActive: 0 },
    });
    const receipts = new DeliveryReceiptsService(prisma);
    const restarted = new DeliveryReceiptsService(prisma);
    let started = () => {},
      release = () => {},
      count = 0;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deliver = async () => {
      count++;
      started();
      await pending;
      return { messageId: 42 };
    };
    const first = receipts.send(bot.id, 'support', 'retry-key', ['hello'], deliver);
    await entered;
    try {
      expect((await restarted.status(bot.id, 'support', 'retry-key')).state).toBe('pending');
      await expect(
        restarted.send(bot.id, 'support', 'retry-key', ['hello'], deliver),
      ).rejects.toThrow('Check delivery');
    } finally {
      release();
    }
    expect(await first).toEqual({ messageId: 42 });
    expect(await restarted.send(bot.id, 'support', 'retry-key', ['hello'], deliver)).toEqual({
      messageId: 42,
    });
    await expect(
      restarted.send(bot.id, 'support', 'retry-key', ['other text'], deliver),
    ).rejects.toThrow('different message');
    expect(count).toBe(1);
    expect((await restarted.status(bot.id, 'support', 'retry-key')).state).toBe('sent');
  });

  it('snapshots reviewed recipients and only enqueues once when the same request is retried', async () => {
    const bot = await prisma.bot.create({
      data: { name: 'Reviewed audience', token: 'offline-review', isActive: 0 },
    });
    const users = new BotUserModel(prisma);
    const model = new BroadcastModel(prisma, {} as never);
    await users.upsertUser(bot.id, { telegramId: 501, languageCode: 'tr' });
    const { reviewId, count } = await model.review(bot.id, {
      targetType: 'language',
      language: 'tr',
    });
    expect(count).toBe(1);
    await users.upsertUser(bot.id, { telegramId: 502, languageCode: 'tr' });
    const recipients = [];
    for await (const member of model.iterateAudience(bot.id, { reviewId }))
      recipients.push(member.telegram_id);
    expect(recipients).toEqual([501]);
    const rows = [
      { botId: bot.id, targetType: 'language', messageText: 'Hello', status: 'queued' },
    ];
    const first = await model.enqueueReviewed(bot.id, reviewId, 'same', rows);
    const retry = await model.enqueueReviewed(bot.id, reviewId, 'same', rows);
    expect(first.fresh).toBe(true);
    expect(retry.fresh).toBe(false);
    expect(retry.items[0].id).toBe(first.items[0].id);
    expect((await model.receipt(bot.id, reviewId)).queued).toBe(true);
    await expect(model.enqueueReviewed(bot.id, reviewId, 'changed', rows)).rejects.toThrow();
    const unused = await model.review(bot.id, {});
    expect((await model.receipt(bot.id, unused.reviewId)).queued).toBe(false);
    await expect(model.enqueueReviewed(bot.id, unused.reviewId, 'late', rows)).rejects.toThrow();
  });

  it('keeps simulator profiles out of counts, CRM pages and paginated broadcast recipients', async () => {
    const bot = await prisma.bot.create({
      data: { name: 'Audience', token: 'offline-audience-fixture', isActive: 0 },
    });
    const users = new BotUserModel(prisma);
    const broadcast = new BroadcastModel(prisma, {} as never);
    // Positive legacy tester IDs exercise the cursor filter as well as COUNT.
    for (const id of [SIMULATOR_TELEGRAM_ID, 2_000_000_000]) {
      await users.upsertUser(bot.id, { telegramId: id, isSimulated: true, languageCode: 'tr' });
    }
    await users.upsertUser(bot.id, { telegramId: 123, languageCode: 'tr' });
    expect((await users.listUsersPage(bot.id, {})).total).toBe(1);
    expect((await bots.findOne(bot.id)).subscribers).toBe(1);
    expect((await bots.findAll()).find((row) => row.id === bot.id)?.subscribers).toBe(1);
    for (const filters of [
      { targetType: 'all' },
      { targetType: 'recent', recentDays: 7 },
      { targetType: 'language', language: 'tr' },
    ]) {
      expect(await broadcast.countAudience(bot.id, filters)).toBe(1);
      const recipients = [];
      for await (const user of broadcast.iterateAudience(bot.id, filters))
        recipients.push(user.telegram_id);
      expect(recipients).toEqual([123]);
    }
  });

  it('preserves one customized connection when group discovery and sync overlap', async () => {
    const model = new ChatConnectionModel(prisma);
    const group = {
      botId: sourceBotId,
      chatId: '-100111',
      title: 'Reading group',
      type: 'supergroup',
    };
    await Promise.all([model.upsertGroup(group), model.addDiscoveredConnection(group)]);
    const row = await model.findConnectionByChatId(sourceBotId, group.chatId);
    expect(row).not.toBeNull();
    await model.updateConnection(row!.id, { title: 'Club', isActive: 0 });
    await Promise.all([model.upsertGroup(group), model.addDiscoveredConnection(group)]);
    expect(await model.findConnectionByChatId(sourceBotId, group.chatId)).toMatchObject({
      id: row!.id,
      title: 'Club',
      isActive: 0,
    });
  });

  it('restores mini apps and stays idempotent on re-import', async () => {
    const bundle = await bots.exportConfig(sourceBotId);
    expect(Array.isArray(bundle.miniApps)).toBe(true);
    expect((bundle.miniApps as unknown[]).length).toBe(1);

    const target = await prisma.bot.create({
      data: {
        name: 'Target Bot',
        token: '222222:target-token-b',
        username: 'target_bot',
        firstName: 'Target',
        isActive: 0,
      },
    });

    const first = await bots.importConfig(target.id, bundle);
    expect(first.success).toBe(true);
    expect(first.importedModules).toBe(1);
    expect(first.importedMiniApps).toBe(1);

    // THE P0 assertion: the Mini App must exist after import.
    const importedApp = await prisma.miniApp.findFirst({ where: { botId: target.id } });
    expect(importedApp).not.toBeNull();
    expect(importedApp?.templateType).toBe('ecommerce');

    // Idempotency: importing the same bundle twice must not duplicate rows.
    const second = await bots.importConfig(target.id, bundle);
    expect(second.importedMiniApps).toBe(1);
    expect(await prisma.autoresponder.count({ where: { botId: target.id } })).toBe(1);
    expect(await prisma.dripCampaign.count({ where: { botId: target.id } })).toBe(1);
    expect(await prisma.botModule.count({ where: { botId: target.id } })).toBe(1);
  });

  it('rejects bundles without a known version', async () => {
    const target = await prisma.bot.create({
      data: {
        name: 'Version Bot',
        token: '333333:target-token-c',
        isActive: 0,
      },
    });
    await expect(bots.importConfig(target.id, { modules: [] })).rejects.toThrow(
      /Unsupported export bundle version/,
    );
  });

  it('validates staged uploads and reads byte ranges across chunk boundaries', async () => {
    const uploads = new UploadsService(prisma);
    const file = await uploads.create({ fileName: 'Örnek.pdf', size: UPLOAD_CHUNK_SIZE + 2 });
    async function* bytes(data: Buffer) {
      yield data;
    }
    await expect(uploads.requireComplete(file.id)).rejects.toThrow('still in progress');
    await expect(uploads.acceptChunk(file.id, 0, bytes(Buffer.from('short')))).rejects.toThrow(
      'incomplete',
    );
    await uploads.acceptChunk(file.id, 0, bytes(Buffer.alloc(UPLOAD_CHUNK_SIZE, 1)));
    await expect(uploads.acceptChunk(file.id, 0, bytes(Buffer.from('old')))).rejects.toThrow(
      'offset',
    );
    await uploads.acceptChunk(file.id, UPLOAD_CHUNK_SIZE, bytes(Buffer.from([2, 3])));
    const claimed = await uploads.claimAttachment(file.id);
    const pieces = [];
    for await (const piece of uploads.read(claimed, UPLOAD_CHUNK_SIZE - 2, UPLOAD_CHUNK_SIZE + 1)) {
      pieces.push(piece);
    }
    expect([...Buffer.concat(pieces)]).toEqual([1, 1, 2, 3]);
    await uploads.cancel(file.id);
    expect((await uploads.get(file.id)).retained).toBe(true);
  });

  it('streams bot config imports and rolls back a bundle with malformed trailing JSON', async () => {
    const uploads = new UploadsService(prisma);
    const target = await prisma.bot.create({
      data: { name: 'Upload target', token: '444444:import-upload', isActive: 0 },
    });
    const stage = async (json: string) => {
      const data = Buffer.from(json);
      const file = await uploads.create({
        fileName: 'bot.json',
        size: data.length,
        purpose: 'import',
      });
      async function* body(offset: number) {
        yield data.subarray(offset, offset + UPLOAD_CHUNK_SIZE);
      }
      for (let offset = 0; offset < data.length; offset += UPLOAD_CHUNK_SIZE) {
        await uploads.acceptChunk(file.id, offset, body(offset));
      }
      return file;
    };
    const valid = await stage(
      `{"autoresponders":[{"command":"/uploaded","responseText":"İyi günler"}],${' '.repeat(UPLOAD_CHUNK_SIZE)}"version":"1.2"}`,
    );
    const result = await bots.importConfig(target.id, { importUploadId: valid.id });
    expect(result.importedAutoresponders).toBe(1);
    await expect(uploads.get(valid.id)).rejects.toThrow('Upload not found');

    const invalid = await stage('{"version":"1.2","autoresponders":[{"command":"/incomplete"}]');
    await expect(bots.importConfig(target.id, { importUploadId: invalid.id })).rejects.toThrow(
      'Malformed bot configuration JSON',
    );
    const rules = await prisma.autoresponder.findMany({ where: { botId: target.id } });
    expect(rules.map(({ command, responseText }) => [command, responseText])).toEqual([
      ['/uploaded', 'İyi günler'],
    ]);
  });

  it('persists album files, replaces whole albums, and preserves them on re-import', async () => {
    const model = new AutoresponderModel(prisma);
    const service = new AutoresponderService(model, new UploadsService(prisma));
    const source = await prisma.bot.create({
      data: { name: 'Album source', token: '555555:album-source', isActive: 0 },
    });
    const target = await prisma.bot.create({
      data: { name: 'Album target', token: '666666:album-target', isActive: 0 },
    });
    const payload = [
      { fileName: 'Örnek.pdf', data: 'data:application/pdf;base64,QQ==' },
      { fileName: 'Rapor.docx', data: 'Qg==' },
    ];
    await expect(
      service.create(source.id, { command: '/invalid', albumFiles: payload.slice(0, 1) }),
    ).rejects.toThrow('2 to 10 files');
    const rule = await service.create(source.id, { command: '/album', albumFiles: payload });
    expect(rule.albumFileNames).toEqual(['Örnek.pdf', 'Rapor.docx']);
    const updated = await service.update(source.id, rule.id, {
      albumFiles: [...payload].reverse(),
    });
    expect(updated.albumFileNames).toEqual(['Rapor.docx', 'Örnek.pdf']);
    await service.update(source.id, rule.id, { responseText: 'New caption' });
    expect(await service.getAlbumFiles(target.id, rule.id)).toEqual([]);
    const bundle = await bots.exportConfig(source.id);
    expect(bundle.version).toBe('1.2');

    await bots.importConfig(target.id, bundle);
    await bots.importConfig(target.id, bundle);
    const [imported] = await service.list(target.id);
    expect(imported.albumFileNames).toEqual(['Rapor.docx', 'Örnek.pdf']);
    const files = await service.getAlbumFiles(target.id, imported.id);
    expect(files.map(({ data }) => Buffer.from(data).toString())).toEqual(['B', 'A']);

    const single = await service.update(target.id, imported.id, {
      mediaData: 'data:application/pdf;base64,QQ==',
      mediaFileName: 'Tek.pdf',
    });
    expect(single.albumFileNames).toEqual([]);
    expect(single.media_file_name).toBe('Tek.pdf');
    expect(await service.getAlbumFiles(target.id, imported.id)).toEqual([]);
  });

  it('serves saved album images inline and scopes the preview to the owning bot', async () => {
    const service = new AutoresponderService(
      new AutoresponderModel(prisma),
      new UploadsService(prisma),
    );
    const controller = new AutoresponderController(service);
    const rule = await service.create(sourceBotId, {
      command: '/preview',
      albumFiles: [
        { fileName: 'Example.PNG', data: 'iVBORw0KGgo=' },
        { fileName: 'Example.pdf', data: 'JVBERg==' },
      ],
    });
    const headers = new Map<string, string>();
    const send = mock((_bytes: Buffer) => undefined);
    const response = {
      setHeader: (header: string, value: string) => headers.set(header, value),
      send,
    } as never;
    await controller.getAlbumPreview(sourceBotId, rule.id, 0, response);
    expect(send).toHaveBeenCalledWith(Buffer.from('iVBORw0KGgo=', 'base64'));
    expect(headers.get('Content-Type')).toBe('image/png');
    await expect(controller.getAlbumPreview(sourceBotId, rule.id, 1, response)).rejects.toThrow(
      'Preview not found',
    );
    await expect(controller.getAlbumPreview('another-bot', rule.id, 0, response)).rejects.toThrow(
      'Preview not found',
    );
    await service.remove(sourceBotId, rule.id);
  });

  it('masks credential-shaped config values on module reads', async () => {
    const bot = await prisma.bot.create({
      data: {
        name: 'Mask Bot',
        token: '444444:target-token-d',
        isActive: 0,
      },
    });
    await prisma.botModule.create({
      data: {
        botId: bot.id,
        moduleKey: 'ai-assistant',
        isEnabled: 1,
        configJson: JSON.stringify({ apiKey: 'sk-super-secret', model: 'gpt-4o-mini' }),
      },
    });
    const modules = await bots.listModules(bot.id);
    const ai = modules.find((m) => m.key === 'ai-assistant') as {
      config: Record<string, unknown>;
    };
    expect(ai.config.apiKey).toBe('__MASKED__');
    expect(ai.config.model).toBe('gpt-4o-mini');
  });

  it('creates a working fake bot for runtime-module tests', async () => {
    const { bot, calls } = createFakeBot();
    await bot.api.sendMessage(123, 'hello', { parse_mode: 'HTML' });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('sendMessage');
    expect(calls[0].payload.text).toBe('hello');
    expect(bot.botInfo.username).toBe('test_bot');
  });
});
