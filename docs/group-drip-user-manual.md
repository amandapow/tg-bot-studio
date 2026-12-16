# Group Drip Campaigns — User Manual

Publish one message sequence to many groups/channels, spread over days.
Example: a 3-day welcome campaign where day 1 posts now, day 2 posts tomorrow, day 3 posts the day after.

## Which menu do I use?

| Menu | Use it for |
| --- | --- |
| **Channel Post Scheduler → Message sequence** tab | ✅ The main place. Build multi-message group campaigns here. |
| **Channel Post Scheduler → Single post** tab | One-off channel posts with inline buttons. |
| **Group Drip Campaigns** (sidebar) | Direct shortcut to the same campaign editor. |
| **Drip Sequences** (sidebar) | Individual-user journeys (onboarding etc.), not groups. |

## Creating a campaign

1. **Channel Post Scheduler → Message sequence → New campaign**.
2. Enter a **campaign name**.
3. Pick **target groups and channels** (loaded live from Chat Connections — always current).
4. Edit the steps in the **Visual Timeline** tab:
   - Each **Step N** card = one message. Set the **delay in minutes** (or use the 15m / 1h / 24h / 3d presets).
   - Between cards you'll see **"Wait 1 day(s) after step N"** so the schedule is readable.
   - **Media URL (optional)** attaches an image/video to that step.
   - **Add Next Step** appends a step; the trash icon removes one.
5. Choose **Start now** or a **future start** (bot timezone: Africa/Nairobi).
6. Click **Create & start**. Every selected group receives the whole sequence, tracked independently.

## The JSON workflow (ChatGPT trick)

A new campaign opens with a **working 3-step example** already in it.

1. Open the **JSON** tab (or **Import JSON**).
2. **Copy** the example JSON → paste into ChatGPT → ask for the timeline you want
   (e.g. "make a 10-day version with a promo on day 5").
3. **Paste the result back** into the JSON tab and blur (or use Import JSON → Validate & import).
4. The Visual Timeline updates instantly.

JSON shape:

```json
[
  { "delayMinutes": 0,    "text": "Day 1 — {group_name} welcome!", "mediaUrl": "" },
  { "delayMinutes": 1440, "text": "Day 2 — tip from {bot_name}." },
  { "delayMinutes": 2880, "text": "Day 3 — bonus 🎁", "mediaUrl": "https://example.com/img.png" }
]
```

- `delayMinutes` = **minutes from campaign start** (cumulative, not between steps): 0 = start, 1440 = +1 day, 2880 = +2 days, 4320 = +3 days.
- `mediaUrl` is optional; omit it when unused.

## Placeholders

Group messages support: `{bot_name}`, `{group_name}`, `{date}`, `{time}`.
(`{first_name}` / `{mention}` belong to the individual-user Drip Sequences module.)

## While it runs

- **Progress** column shows delivered/total per campaign; open it for the per-group delivery matrix.
- **Pause / resume** any time — not-yet-sent messages can be **edited while paused**.
- A failure in one group never stops delivery to the others; failed rows retry automatically (up to 5 attempts).
- The bot survives restarts: pending steps resume from where they left off.