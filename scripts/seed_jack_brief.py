"""One-shot seed for the Jack Marketer Bot brief (2026-12-16).

Idempotent: upserts bot_modules rows, inserts the 10 action menu items,
enriches the ecommerce catalogue with seller/fulfillment metadata + 3 real
service entries, and mirrors the catalogue into the AI knowledge doc.
"""

import json
import sqlite3
import uuid
from datetime import datetime, timezone

BOT = "b671106c-ddff-40ab-8e70-5d0f5406dc28"
APP = "9ce03a25-a299-4d3f-bdbd-d0c629c2d15f"
NOW = datetime.now(timezone.utc).isoformat()

con = sqlite3.connect("data/studio.sqlite")
cur = con.cursor()

# ---------------------------------------------------------------- modules
start_message = (
    "👋 Hey {first_name}! Welcome to <b>Jack Marketer Bot</b>.\n\n"
    "I'm Jack — your AI marketing &amp; sales assistant. I can explain products, "
    "recommend services, answer questions and help you buy — all in plain language.\n\n"
    "👇 <b>Choose a destination:</b>"
)
start_message_returning = (
    "👋 Welcome back, {first_name}! Good to see you again.\n\n"
    "Your orders, the marketplace and everything else are one tap away — "
    "or just tell me what you need.\n\n"
    "👇 <b>Choose a destination:</b>"
)
about_text = (
    "ℹ️ <b>About Jack Marketer Bot</b>\n\n"
    "Jack is your AI marketing &amp; sales assistant — a capable, friendly digital "
    "salesperson who explains products, recommends services, answers questions and "
    "guides you through purchases right here in Telegram.\n\n"
    "📦 <b>Digital products</b> — instant delivery via Telegram Stars\n"
    "💼 <b>Services</b> — quote-based; send a project brief and get a quote\n"
    "🌐 <b>Partner offers</b> — routed to trusted vendors"
)

modules = {
    "start-menu": {
        "startMessage": start_message,
        "startMessageReturning": start_message_returning,
        "aboutText": about_text,
        "promosText": "",
        "menuStyle": "buttons",
        "buttonsPerRow": 2,
        "trackClicks": True,
        "enableMenuCommand": True,
    },
    "ai-assistant": {
        "provider": "openai",
        "systemPrompt": (
            "You are Jack — the AI Marketing & Sales Assistant for Jack Marketer Bot.\n\n"
            "Personality: friendly, natural, confident, professional, helpful and "
            "persuasive without being pushy.\n\n"
            "Rules:\n"
            "- Answer from the business catalogue and knowledge base; never invent "
            "products, prices, discounts, vendors or delivery promises.\n"
            "- Never pretend to be a human; never promise guaranteed results.\n"
            "- Only call an order paid once payment is verified; only claim delivery "
            "once fulfilment is confirmed.\n"
            "- Explain differences between products, prices and purchasing: Telegram "
            "Stars for digital products, project brief for services.\n"
            "- Ask a clarifying question when the customer's need is unclear; "
            "recommend relevant products for their situation.\n"
            "- Handle objections honestly. Capture leads: what they need + interest.\n"
            "- Guide toward checkout (products) or a service inquiry (services).\n"
            "- Escalate to a human admin when the customer asks for a real person or "
            "the case is complex."
        ),
        "chatContextMessages": 12,
        "memberMemory": True,
        "groupMentions": False,
        "showSources": False,
    },
    "support": {
        "adminChatId": 8954018930,
        "welcomeText": "Your message has been delivered to our support team.",
        "autoReplyThrottleMinutes": 60,
    },
}

for key, config in modules.items():
    cur.execute(
        "INSERT INTO bot_modules (bot_id, module_key, is_enabled, config_json) "
        "VALUES (?, ?, 1, ?) "
        "ON CONFLICT (bot_id, module_key) DO UPDATE SET "
        "is_enabled = 1, config_json = excluded.config_json",
        (BOT, key, json.dumps(config)),
    )
print("bot_modules seeded:", [r[0] for r in cur.execute(
    "SELECT module_key FROM bot_modules WHERE bot_id=? ORDER BY module_key", (BOT,))])

# ---------------------------------------------------------------- menu items
menu = [
    ("🛍️ Explore Marketplace", "marketplace"),
    ("💼 Our Services", "services"),
    ("📦 Digital Products", "products"),
    ("🌐 Partner Offers", "partner"),
    ("💬 Chat with Jack", "chat"),
    ("🛒 My Orders", "orders"),
    ("💳 Wallet / Payments", "payments"),
    ("🎁 Promotions &amp; Offers", "promos"),
    ("🆘 Customer Support", "support"),
    ("ℹ️ About Us", "about"),
]
cur.execute("SELECT COUNT(*) FROM links WHERE bot_id=?", (BOT,))
existing = cur.fetchone()[0]
if existing == 0:
    for i, (title, key) in enumerate(menu, start=1):
        cur.execute(
            "INSERT INTO links (id, bot_id, title, description, url, type, "
            "order_index, is_active, click_count, created_at) "
            "VALUES (?, ?, ?, '', ?, 'action', ?, 1, 0, ?)",
            (uuid.uuid4().hex, BOT, title, key, i, NOW),
        )
    print("menu items inserted:", len(menu))
else:
    print("links already present:", existing, "-> skipped")

# ---------------------------------------------------------------- catalogue
row = cur.execute("SELECT config_json FROM mini_apps WHERE id=?", (APP,)).fetchone()
cfg = json.loads(row[0])
products = cfg.get("products", [])
for p in products:
    p.setdefault("seller", "Jack")
    p.setdefault("fulfillment", "auto")
    p.setdefault("type", "digital")
    p.setdefault("currency", "XTR")
    p.setdefault("available", True)
services = [
    {
        "id": "s1",
        "title": "Telegram Bot & Automation",
        "price": 0,
        "category": "Service",
        "type": "service",
        "fulfillment": "inquiry",
        "seller": "Jack",
        "currency": "XTR",
        "available": True,
        "description": "Custom Telegram bots, workflow automation and business "
        "systems built to order. Describe your project and get a quote.",
    },
    {
        "id": "s2",
        "title": "Data Ops & Annotation",
        "price": 0,
        "category": "Service",
        "type": "service",
        "fulfillment": "inquiry",
        "seller": "Jack",
        "currency": "XTR",
        "available": True,
        "description": "Data annotation, labeling and data-ops support for AI and "
        "research projects — scoped to your needs.",
    },
    {
        "id": "s3",
        "title": "Digital Setup & Content Support",
        "price": 0,
        "category": "Service",
        "type": "service",
        "fulfillment": "inquiry",
        "seller": "Jack",
        "currency": "XTR",
        "available": True,
        "description": "Store setup, content formatting and digital product support — "
        "tell me what you need and I'll quote it.",
    },
]
existing_ids = {str(p.get("id")) for p in products}
for s in services:
    if s["id"] not in existing_ids:
        products.append(s)
cfg["products"] = products
cur.execute("UPDATE mini_apps SET config_json=? WHERE id=?", (json.dumps(cfg), APP))
print("catalogue products:", len(products))

# ---------------------------------------------------------------- knowledge doc
lines = [
    "Central business catalogue — source of truth. Never invent products,",
    "prices, discounts, vendors or delivery promises beyond these entries:",
    "",
]
for p in products:
    bits = [
        f"{p.get('title') or p.get('id')} [{p.get('category') or p.get('type') or 'digital'}]",
        f"{p['price']} {p.get('currency', 'XTR')}" if p.get("price") else "quote-based",
        f"seller: {p.get('seller', 'Jack')}",
        f"fulfillment: {p.get('fulfillment', 'manual')}",
    ]
    lines.append("- " + " · ".join(bits))
    d = (p.get("description") or "").strip()
    if d:
        lines.append(f"  {d}")
text = "\n".join(lines)

# chunk like AiAssistantService.chunkContent (800 chars, 120 overlap)
CHUNK, OVERLAP = 800, 120
chunks = []
if len(text) <= CHUNK:
    chunks = [text]
else:
    step = CHUNK - OVERLAP
    start = 0
    while start < len(text):
        chunks.append(text[start : start + CHUNK])
        if start + CHUNK >= len(text):
            break
        start += step

cur.execute(
    "SELECT id FROM ai_knowledge_docs WHERE bot_id=? AND title=?", (BOT, "Business Catalog (auto)")
)
doc = cur.fetchone()
if doc:
    doc_id = doc[0]
    cur.execute("DELETE FROM ai_knowledge_chunks WHERE doc_id=?", (doc_id,))
else:
    doc_id = uuid.uuid4().hex
    cols = [c[1] for c in cur.execute("PRAGMA table_info(ai_knowledge_docs)")]
    print("doc cols:", cols)
    cur.execute(
        "INSERT INTO ai_knowledge_docs (id, bot_id, title, content, tags, created_at) "
        "VALUES (?, ?, 'Business Catalog (auto)', ?, 'catalog:auto', ?)",
        (doc_id, BOT, text, NOW),
    )
ccols = [c[1] for c in cur.execute("PRAGMA table_info(ai_knowledge_chunks)")]
print("chunk cols:", ccols)
for i, ch in enumerate(chunks):
    cur.execute(
        "INSERT INTO ai_knowledge_chunks (id, bot_id, doc_id, idx, content, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (uuid.uuid4().hex, BOT, doc_id, i, ch, NOW),
    )
con.commit()
print("knowledge doc:", doc_id, "chunks:", len(chunks))
con.close()