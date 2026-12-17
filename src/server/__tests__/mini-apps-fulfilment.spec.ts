/**
 * Instant-delivery fulfilment: Stars payment -> file delivery -> receipt ->
 * `delivered` status, plus the inquiry (zero-total) path that stays with the
 * admin, and the StarsFulfilmentService payment bus wiring.
 */
import { describe, expect, it } from 'bun:test';
import { MiniAppsService } from '../modules/mini-apps/mini-apps.service';
import { StarsFulfilmentService } from '../modules/mini-apps/stars-fulfilment.service';
import type { StarsPaymentEvent } from '../bot-engine/payment-events.service';

const BOT = 'bot-1';
const ORDER = 'order-1';

interface Harness {
  service: MiniAppsService;
  sentDocs: Array<{ chatId: number; fileId: string; caption?: string }>;
  sentMsgs: Array<{ chatId: number; text: string }>;
  statuses: Array<[string, string]>;
  tagged: string[];
}

function build(orderRow: Record<string, unknown>): Harness {
  const sentDocs: Harness['sentDocs'] = [];
  const sentMsgs: Harness['sentMsgs'] = [];
  const statuses: Harness['statuses'] = [];
  const tagged: string[] = [];

  const prisma = {
    miniAppOrder: { findFirst: async () => orderRow },
    botUser: {
      findUnique: async () => null,
      create: async ({ data }: { data: { tagsJson?: string } }) => {
        tagged.push(data.tagsJson ?? '');
        return {};
      },
      update: async () => ({}),
    },
  };
  const miniAppModel = {
    updateOrderStatus: async (id: string, status: string) => {
      statuses.push([id, status]);
    },
  };
  const pool = {
    getBot: () => ({
      api: {
        sendDocument: async (
          chatId: number,
          fileId: string,
          extra?: { caption?: string },
        ) => {
          sentDocs.push({ chatId, fileId, caption: extra?.caption });
          return {};
        },
        sendMessage: async (chatId: number, text: string) => {
          sentMsgs.push({ chatId, text });
          return {};
        },
      },
    }),
  };
  const webhooks = {
    dispatch: async () => undefined,
  };
  const service = new MiniAppsService(
    miniAppModel as never,
    prisma as never,
    {} as never,
    pool as never,
    webhooks as never,
    {} as never,
    {} as never,
  );
  return { service, sentDocs, sentMsgs, statuses, tagged };
}

function orderRow(itemsJson: string, totalAmount = 5): Record<string, unknown> {
  return {
    id: ORDER,
    botId: BOT,
    telegramId: 42n,
    totalAmount,
    currency: 'XTR',
    itemsJson,
    status: 'pending_payment',
  };
}

describe('instant delivery after Stars payment', () => {
  it('sends the stored file, a receipt, and flips the order to delivered', async () => {
    const items = [
      {
        id: 'p1',
        title: 'Online Gigs Starter Guide',
        price: 5,
        quantity: 1,
        fulfillment: 'auto',
        currency: 'XTR',
        fileId: 'file-abc',
        deliveryText: '📥 Here is your copy — enjoy!',
      },
    ];
    const h = build(orderRow(JSON.stringify(items)));
    await h.service.markOrderPaid(ORDER, 'charge-1');

    expect(h.sentDocs).toHaveLength(1);
    expect(h.sentDocs[0]).toMatchObject({ chatId: 42, fileId: 'file-abc' });
    expect(h.sentMsgs.some((m) => m.text.includes('Order receipt'))).toBe(true);
    expect(h.sentMsgs.some((m) => m.text.includes('Here is your copy'))).toBe(true);
    expect(h.statuses).toEqual([[ORDER, 'paid'], [ORDER, 'delivered']]);
    expect(h.tagged.some((t) => t.includes('customer'))).toBe(true);
  });

  it('delivers a hosted link when the product has a fileUrl instead of a file', async () => {
    const items = [
      {
        id: 'p2',
        title: 'Template Pack',
        price: 8,
        quantity: 1,
        fulfillment: 'auto',
        currency: 'XTR',
        fileUrl: 'https://example.com/pack',
      },
    ];
    const h = build(orderRow(JSON.stringify(items)));
    await h.service.markOrderPaid(ORDER, 'charge-2');

    expect(h.sentDocs).toHaveLength(0);
    expect(h.sentMsgs.some((m) => m.text.includes('https://example.com/pack'))).toBe(true);
    expect(h.statuses.some(([, s]) => s === 'delivered')).toBe(true);
  });

  it('leaves inquiry-only carts with the admin (no delivery, no flip)', async () => {
    const items = [
      {
        id: 's1',
        title: 'Telegram Bot & Automation',
        price: 0,
        quantity: 1,
        fulfillment: 'inquiry',
        currency: 'XTR',
      },
    ];
    const h = build(orderRow(JSON.stringify(items), 0));
    await h.service.markOrderPaid(ORDER, 'charge-3');

    expect(h.sentDocs).toHaveLength(0);
    expect(h.statuses).toEqual([[ORDER, 'paid']]);
  });

  it('keeps the paid status when the document send fails', async () => {
    const items = [
      {
        id: 'p1',
        title: 'Guide',
        price: 5,
        quantity: 1,
        fulfillment: 'auto',
        currency: 'XTR',
        fileId: 'bad-file',
      },
    ];
    const h = build(orderRow(JSON.stringify(items)));
    // Override the bot to fail on sendDocument.
    const service = h.service as unknown as {
      pool: { getBot: () => unknown };
    };
    service.pool.getBot = () => ({
      api: {
        sendDocument: async () => {
          throw new Error('file expired');
        },
        sendMessage: async (chatId: number, text: string) => {
          h.sentMsgs.push({ chatId, text });
          return {};
        },
      },
    });
    await h.service.markOrderPaid(ORDER, 'charge-4');

    expect(h.statuses).toEqual([[ORDER, 'paid']]);
    expect(h.sentMsgs.some((m) => m.text.includes('Order receipt'))).toBe(true);
  });

  it('routes only order:<id> payloads to markOrderPaid', async () => {
    const calls: Array<[string, string]> = [];
    const miniApps = {
      markOrderPaid: async (orderId: string, chargeId: string) => {
        calls.push([orderId, chargeId]);
      },
    };
    const fulfilment = new StarsFulfilmentService(
      {
        onPayment: (handler: (e: StarsPaymentEvent) => void | Promise<void>) => {
          busHandler = handler;
          return () => undefined;
        },
      } as never,
      miniApps as never,
    );
    let busHandler: ((e: StarsPaymentEvent) => void | Promise<void>) | undefined;
    await fulfilment.onModuleInit();
    const event = (payload: string): StarsPaymentEvent => ({
      botId: BOT,
      telegramId: 42,
      invoicePayload: payload,
      telegramPaymentChargeId: 'charge-9',
      totalAmount: 1,
      currency: 'XTR',
    });
    await busHandler?.(event('order:order-9'));
    await busHandler?.(event('vip:monthly'));
    expect(calls).toEqual([['order-9', 'charge-9']]);
  });
});