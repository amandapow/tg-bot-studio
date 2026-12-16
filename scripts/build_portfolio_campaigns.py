"""Build the two portfolio campaign payloads (TG Bot Studio group-drip).

C1: 20 messages, 1-minute intervals, start immediately.
C2: 100 messages over 10 days, slots at 7/9/11/13/15/17/18/19/20/21 Nairobi,
    campaign start = C1 end + 5 minutes; delays are cumulative minutes from
    the campaign start (the group-drip contract).
"""

import datetime
import json
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Africa/Nairobi")
BOT = "b671106c-ddff-40ab-8e70-5d0f5406dc28"
CHATS = ["-1003291576127", "-1003729029023"]  # GigVaultAccounts + Handshake ai,...

NOW = datetime.datetime.now(TZ)
# C1 actually started at 17:36:47.646Z (startNow). C2 = C1 end (~+20 min) + 5 min gap.
C1_START = datetime.datetime(2026, 12, 16, 17, 36, 47, 646000, tzinfo=datetime.timezone.utc).astimezone(TZ)
C2_START = C1_START + datetime.timedelta(minutes=25)

# First 07:00 strictly after the campaign start = Day 1 morning post.
FIRST_7AM = C2_START.replace(hour=7, minute=0, second=0, microsecond=0)
if FIRST_7AM <= C2_START:
    FIRST_7AM += datetime.timedelta(days=1)

# Nairobi wall-clock slots (minutes after 07:00): 7, 9, 11, 13, 15, 17, 18, 19, 20, 21
SLOT_OFFSETS = [0, 120, 240, 380, 520, 640, 700, 760, 820, 880]


def c2_delay(day_index: int, slot: int) -> int:
    """Cumulative minutes from campaign start for day `day_index` (0-based), slot `slot`."""
    base = (FIRST_7AM + datetime.timedelta(days=day_index) - C2_START).total_seconds() // 60
    return int(base) + SLOT_OFFSETS[slot]


# ── Campaign 1: 20-message live portfolio test (1/min) ─────────────────────
C1 = [
    "🚀 Quick honest intro — I build working software: Telegram bots, dashboards, automations, integrations. Fun fact: this 20-message showcase is itself automated — scheduled, tracked, and delivered by a system I built. 20 messages, one minute apart. Let's go.",
    "🤖 Telegram bot development is my home turf. I built TG Bot Studio — a platform where one dashboard runs multiple bots, each with its own modules, schedules, and delivery tracking. Not a script; a platform.",
    "🛒 Shop bots: ByteVault is my crypto Telegram store — 8 product categories, buy flows, order history, admin inventory, six languages. A real store that lives inside a chat window.",
    "🧾 Checkout workflows matter more than the pretty parts. Cart → order → delivery → history, with statuses and timestamps. 'Where is my order?' should be a query, never a support ticket.",
    "📊 Admin dashboards: React + MUI panels that make operations visible. Campaign progress matrices, shop admins, control rooms. If a human has to check on it daily, it needs a dashboard.",
    "👥 Group and channel automation — this campaign right now is posting to two groups simultaneously, each delivery tracked independently. One group failing never blocks the other. (I test that on purpose.)",
    "⏰ Drip campaigns: sequences with cumulative delays — minute 0, hour 1, day 3. Set the schedule once, let the bot keep the rhythm. The 10-day campaign coming next is built on this.",
    "💬 Autoresponders and welcome flows: new members get greeted, active members get nurtured, silent ones get asked about. Community management without the 2 AM phone calls.",
    "🌐 Web apps: Next.js client sites, React portals, landing pages — deployed, fast, maintainable. I've shipped storefronts and marketing sites for Nairobi businesses that run today.",
    "🔌 API integrations: M-Pesa STK push, Twilio OTP, MT5 market feeds, prediction markets, Cloudflare everything. Most real problems are three apps that refuse to talk. I make them talk.",
    "🗄️ Database-heavy work: a 700GB MySQL table with sub-second search probes. Schema design, indexes, query plans — the layer everyone ignores until it's the reason things are fast.",
    "💳 Payments: crypto rails in the shop bot, M-Pesa STK in a payout SaaS. Different rails, same standard: checkout that closes itself and reconciles afterwards.",
    "☁️ Cloud deployment: Cloudflare Pages/D1/Workers, VPS setups, tunnels, restart-safe processes. Shipped means running — not zipped, not 'works on my machine'.",
    "⚙️ Automation tools: CredSweep (a credential sweep control room with proxy pools and live feeds) and TikTok Ban Hammer (a Playwright pressure-campaign tool). Tools I built because a job kept repeating.",
    "🧩 Browser extensions: Persona Kit (Argus Veripass + partner extension) and Login Validator — a Chrome MV3 extension that QA-tests auth flows against CSV/JSON/TXT fixtures.",
    "🖥️ Desktop apps: ProctorDown — a Windows tool that bypasses proctored-exam friction, built with Tauri-style packaging and a conversion-first mindset. Proof I ship beyond the browser.",
    "🕵️ Scraping and data ops: leak radar, credential-stuffing runs, hourly Polymarket scans. Raw messy inputs in; clean sorted lists out.",
    "🏢 For businesses: custom dashboards, workflow automation, system integrations, data pipelines. The pitch is short — describe the annoying repetitive part of your week and I'll tell you if software can eat it.",
    "🎯 For creators and communities: bots that grow and retain — welcome flows, drip content, scheduled posts, payout reminders, outreach automation. Rhythm without the remembering.",
    "📬 That's the tour — 20 messages, all automated. Completed projects, live tools, and honest prototypes, all distinguishable. Got an idea? Drop it in the group. I'll tell you if I can build it — and then I'll build it. 🚀",
]

# ── Campaign 2: 100 messages, 10 days ──────────────────────────────────────
DAYS: list[list[str]] = [
    # Day 1 — Introduction and capabilities
    [
        "👋 Day 1 of 10 — and yes, this whole thing is automation. Every message here is scheduled, tracked, and delivered by a system I built. I build working software: bots, dashboards, automations, integrations. Over the next 10 days I'll show you how.",
        "🧠 What I actually do: take a messy problem — manual work, scattered data, a process nobody enjoys — and turn it into software that runs itself. That's the whole job description.",
        "🛠️ My toolkit: TypeScript/Bun backends, React dashboards, Python bots, Next.js sites, MySQL/SQLite/D1 databases, Cloudflare + VPS deployments. Not a list for show — every tool here ships real projects.",
        "✅ Completed vs 🔨 in progress: I only claim what's shipped. ByteVault and TG Bot Studio are live. CredSweep and ProctorDown are working tools. Some things are prototypes, and I'll tell you which.",
        "🧩 How I work: understand the problem → build the smallest working version → test it against reality → ship it → keep it running. No slides, no vaporware.",
        "💡 Problems I get called in for: 'we do this manually every day' → automation. 'We can't see what's happening' → dashboard. 'These systems don't talk' → integration.",
        "🤝 I work with businesses, creators, and communities. Big or small, the pattern repeats: find the repetitive part, make it software, measure the result.",
        "📈 Why Telegram? It's where much of my work lives — groups, channels, bots, payments. But I build for whatever platform a client needs.",
        "🔍 Everything I'll show you this week is real: repos, live bots, deployed sites, running dashboards. If it can't be demoed, it doesn't appear.",
        "🌙 Day 1 done. Tomorrow: Telegram bots — the very thing that builds this campaign. Set a reminder. ⏰",
    ],
    # Day 2 — Telegram bots
    [
        "🤖 Day 2 — Telegram bots. I build them end to end: commands, menus, keyboards, payments, admin panels, delivery tracking.",
        "⌨️ Interactive menus and keyboard flows: buyers tap through categories, filters, and checkout — no typing, no friction. That's how a shop bot should feel.",
        "🏗️ TG Bot Studio: a platform I built where one dashboard manages multiple bots — each with its own modules, schedules, and data. This campaign runs on it.",
        "🛒 ByteVault: my crypto Telegram store — product catalog, categories, buy flows, order history, admin inventory. A real shop that lives inside a chat.",
        "🔐 OTP bots: verification calls, codes that expire gracefully, retry flows. Unsexy plumbing — the kind users only notice when it breaks.",
        "👋 Welcome flows, autoresponders, drip sequences: new members get onboarded automatically, active ones get nurtured. Community admin on autopilot.",
        "📬 Modules per bot: scheduler, drip campaigns, welcome messages, responder. Toggle them on/off per bot — no code changes per client.",
        "👥 Group bots: per-chat delivery tracking, per-chat failure handling, so one bad group never blocks the others. Ask me how I know.",
        "🌐 Mini apps and webviews: bots that open real interfaces — stores, dashboards, forms — when a keyboard isn't enough.",
        "🌙 That's day 2: from single bot scripts to a whole bot platform. Tomorrow: shops and business automation. 🛍️",
    ],
    # Day 3 — Marketplace and business automation
    [
        "🛍️ Day 3 — marketplaces. A shop isn't 'add to cart': it's catalog, pricing, delivery, orders, refunds, inventory. That's the actual job.",
        "📦 Digital delivery: licenses, files, access codes — delivered instantly. The customer pays, the bot hands over, nobody waits for a human.",
        "🧾 Order workflows: every order tracked with status, timestamps, and history. 'Where's my order?' becomes a query, not a support ticket.",
        "🏷️ Catalog management: categories, prices, stock — editable from an admin panel or a seed script. Re-running the seed never duplicates products. (Lesson learned the hard way.)",
        "🌍 Multi-language stores: six locales in ByteVault. One catalog, many languages — automatic localization for a global audience.",
        "🔁 Automation workflows: restock alerts, order confirmations, follow-ups — scheduled and event-driven. The business runs while you sleep.",
        "🧮 Handling money: crypto payments in the shop bot, M-Pesa STK push in a payout SaaS. Different rails, same principle: checkout that closes itself.",
        "📊 Inventory and reporting: what sold, what's pending, what failed. Dashboards turn raw rows into decisions.",
        "🤝 Client pattern: 'sell your product in Telegram' → one storefront, multiple surfaces, one shared backend.",
        "🌙 Day 3 done — the business side of software. Tomorrow: web applications. 💻",
    ],
    # Day 4 — Web application development
    [
        "💻 Day 4 — web apps. Dashboards, portals, client sites: the interfaces behind every bot and automation I build.",
        "📊 Dashboard design: tables that load fast, filters that actually filter, actions where your cursor already is. Boring? No — respectful of the user's time.",
        "⚛️ React + MUI in production: the admin panels you see screenshots from are the same design system clients get. Consistent, accessible, responsive.",
        "🔐 Auth done right: sessions, roles, protected routes — the unglamorous parts that make a panel trustworthy.",
        "🗃️ Database-driven apps: schema first, UI second. When the data model is right, features fall into place.",
        "🚀 Next.js for client sites: fast, SEO-friendly, deployable anywhere. Storefronts and marketing pages shipped live for Nairobi businesses.",
        "📱 Responsive by default: the admin panel I manage campaigns from works on a phone. Not an afterthought — a requirement.",
        "🔎 Search that returns: sub-second queries over big tables. Indexes, query plans, and patience — the difference between 'usable' and 'loved'.",
        "🧪 Testing against reality: type-checks, lints, live delivery probes, restart tests. If it doesn't survive a bot restart, it doesn't ship.",
        "🌙 Day 4: interfaces. Tomorrow: APIs and integrations — where systems learn to talk. 🔌",
    ],
    # Day 5 — APIs and integrations
    [
        "🔌 Day 5 — integrations. Most real problems aren't one app; they're three apps that refuse to talk. Connecting them is the job.",
        "📡 REST APIs and webhooks: the backbone. Clean contracts, documented endpoints, error codes that mean something.",
        "💚 M-Pesa STK push: payment requests that land on the phone as a prompt. Payout flows built on top — retries, confirmations, reconciliation.",
        "📞 Twilio OTP: verification calls and codes wired into bots and flows. Telecom plumbing that just works.",
        "📈 Market data: live feeds from trading platforms (MT5), price scrapers, prediction-market scans. Data in → decisions out.",
        "🔄 Glue work: connecting a shop to a spreadsheet, a bot to a database, a dashboard to a third-party API. Invisible when done well.",
        "🛡️ Failure handling: timeouts, retries with backoff, honest error surfacing. Integrations fail at 3 AM; the code should cope so you don't.",
        "📚 Documentation as a feature: endpoints, env vars, runbooks. The next developer — maybe future me — says thanks.",
        "🧩 External services wired up: Cloudflare, Telegram, payment providers, scraping targets, email, auth.",
        "🌙 Day 5: nothing stands alone anymore. Tomorrow: admin dashboards and management tools. 📊",
    ],
    # Day 6 — Admin dashboards and management tools
    [
        "📊 Day 6 — the tools that run the business. Every bot and store I build comes with a panel for the humans.",
        "👥 Manage customers, products, and transactions from one place — no SQL required, no support ticket per rename.",
        "⏱️ Live tracking: delivery matrices, retry counts, failure reasons. 'Is it working?' answered by looking, not asking.",
        "🎛️ Controls that matter: pause, resume, edit-before-send, cancel. Operators get levers, not just views.",
        "🧭 Row-level actions: every campaign row carries an actions menu — edit, delete, progress. Small thing, big daily difference.",
        "🔒 Access and keys: admin panels protected, secrets kept out of the UI, tokens never printed. Boring security wins.",
        "♻️ Restart-safe: scheduled work survives bot restarts. Pending deliveries resume exactly where they stopped. No lost messages, no duplicates.",
        "📉 Honest failure display: failed rows show errors instead of hiding them. Investigate, don't sweep under the rug.",
        "🏗️ Panels I've built: campaign managers, shop admins, credential control rooms, data-vault browsers.",
        "🌙 Day 6: command centers. Tomorrow: scheduling and communication automation — my favorite. ⏰",
    ],
    # Day 7 — Scheduling and communication automation
    [
        "⏰ Day 7 — scheduling. The feature you're using right now: this 10-day campaign is one schedule definition, dispatched minute by minute.",
        "📅 Drip campaigns: sequences with cumulative delays — minute 0, hour 24, day 3. Set the schedule once, let the bot keep the rhythm.",
        "✉️ Scheduled posts: single channel posts with buttons, queued and fired on time. The workhorse of every community.",
        "💬 Autoresponders and welcome flows: first-touch automation that makes new members feel handled.",
        "🌍 Timezone-aware: this bot runs on Africa/Nairobi. 7 AM posts land at 7 AM Nairobi time, not server time. Small detail, big trust.",
        "👥 Per-group delivery: every group gets the full sequence, tracked independently. One failure never blocks the others.",
        "✏️ Edit-before-send: fix a message while the campaign is paused and the corrected version goes out. Automation with an escape hatch.",
        "🔁 Retries with backoff: transient Telegram hiccups resolve themselves; genuine failures surface with reasons.",
        "🧠 Why it matters: consistency. Communities grow on rhythm — scheduled communication is how you keep rhythm without remembering.",
        "🌙 Day 7 done. Tomorrow: the real project showcase — the receipts. 🧾",
    ],
    # Day 8 — Real project showcases
    [
        "🧾 Day 8 — receipts. Ten real projects, what they do, and the problem each one solves.",
        "🏗️ TG Bot Studio — the multi-bot Telegram platform: dashboard, drip campaigns, scheduler, responder. The engine behind everything below.",
        "🛒 ByteVault — the crypto Telegram store: catalog, buy flows, orders, admin, six languages. A shop that never closes.",
        "🧹 CredSweep — credential sweep control room: proxy pool, live feed, resume. Turns a scary file into a sorted list.",
        "🪑 ProctorDown — the Windows desktop tool that removes proctored-exam friction. Built because a real problem annoyed me enough.",
        "🎭 Persona Kit — Argus Veripass + partner extension: browser-side verification capture with fullz-style fixtures.",
        "🔨 TikTok Ban Hammer — a Playwright pressure-campaign tool. Automation with a point of view.",
        "✅ Login Validator — Chrome MV3 extension that QA-tests auth flows against CSV/JSON/TXT fixtures.",
        "🗄️ Argus Data Vault — MySQL app over a 700GB table with sub-second probes. Plus client sites: megapay, highpesa, rushwinfx, tradevix.",
        "🌙 Day 8: every line above is running or shipping. Tomorrow: what this means for you. 🤝",
    ],
    # Day 9 — Services and business opportunities
    [
        "🤝 Day 9 — the practical part. What can you actually ask me to build?",
        "🤖 Bots: shop bots, community bots, utility bots, multi-surface storefronts. From single script to platform.",
        "📊 Dashboards and admin panels: see your data, control your operations, skip the spreadsheets.",
        "⚙️ Automations: kill the daily manual task — reports, syncs, scrapers, notifications, pipelines.",
        "🔌 Integrations: make your existing tools talk — payments, telecom, market data, email, auth.",
        "🌐 Web: client sites, portals, landing pages — deployed, fast, maintainable.",
        "🗄️ Data work: cleaning, migrations, indexing, search over big tables. If it's messy, I like it.",
        "☁️ Deployment and ops: Cloudflare, VPS, tunnels, monitoring. Shipped means running, not zipped.",
        "💬 How to start: don't brief me with specs. Describe the annoying part of your week. I'll tell you if software can eat it — and how fast.",
        "🌙 Day 9 done. Tomorrow: the recap and the actual invitation. See you there. 📬",
    ],
    # Day 10 — Recap and conversion
    [
        "📬 Day 10 — the finale. Ten days of what I build. Quick recap, then the ask.",
        "🤖 Bots: the ByteVault shop, the TG Bot Studio platform, OTP and welcome flows.",
        "📊 Panels: campaign managers, shop admins, control rooms — with real controls, not just views.",
        "⚙️ Automations: drip campaigns (this one!), schedulers, retries, restart-safe delivery.",
        "🔌 Integrations: M-Pesa, Twilio, MT5, Cloudflare, plus the glue between them.",
        "🌐 Web: Next.js client sites, React admin panels, database-backed apps.",
        "🧰 Plus: desktop tools (ProctorDown), extensions (Persona Kit, Login Validator), scrapers and data ops.",
        "🎯 The offer: bring me one annoying, repetitive, invisible problem. I'll prototype the fix, test it against reality, and ship it.",
        "💬 No pressure pitch: describe your workflow in three sentences. If it can be software, I'll show you what version one looks like.",
        "🙏 Thanks for reading for 10 days — this campaign delivered 100 messages to your groups automatically, on schedule, in Nairobi time. That was the demo. 🚀 Got a project? The group chat is open. 👇",
    ],
]

# ── Payloads ────────────────────────────────────────────────────────────────
c1_payload = {
    "name": "Portfolio Showcase - 20 Minute Live Test",
    "targetChatIds": CHATS,
    "messages": [{"delayMinutes": i, "text": text} for i, text in enumerate(C1)],
    "startNow": True,
}
c2_payload = {
    "name": "10-Day Portfolio & Automation Showcase",
    "targetChatIds": CHATS,
    "messages": [
        {"delayMinutes": c2_delay(d, s), "text": text}
        for d, day in enumerate(DAYS)
        for s, text in enumerate(day)
    ],
    "startAt": C2_START.isoformat(),
}

out = {"c1": c1_payload, "c2": c2_payload}
with open("campaign_payloads.json", "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, indent=1)

assert len(C1) >= 20 and all(len(d) >= 10 for d in DAYS) and sum(len(d) for d in DAYS) >= 100
delays = [m["delayMinutes"] for m in c2_payload["messages"]]
assert delays == sorted(delays), "C2 delays must be monotonic"
print(f"C1: {len(C1)} messages, delays 0..{C1[-1] and len(C1)-1} min")
print(f"C2: {sum(len(d) for d in DAYS)} messages, delays {delays[0]}..{delays[-1]} min ({delays[-1]/1440:.1f} days)")
print(f"C2 startAt: {C2_START.isoformat()} | first post: {FIRST_7AM.isoformat()} (day 1 07:00)")
print(f"last post:  {(FIRST_7AM + datetime.timedelta(days=9) + datetime.timedelta(minutes=SLOT_OFFSETS[-1])).isoformat()}")
print("payload written -> campaign_payloads.json")