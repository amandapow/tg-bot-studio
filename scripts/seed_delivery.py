"""Attach real deliverable files to the Jack catalogue (idempotent).

For every `digital`/`auto` product in the ecommerce Mini App config:
  1. Generate a one-page PDF deliverable (title + description + how-to-use).
  2. Upload it to Telegram (sendDocument to the owner chat) to obtain a
     reusable file_id — uploaded once, skipped on later runs.
  3. Store `fileId` + `deliveryText` on the product so markOrderPaid can
     deliver it instantly after a Stars payment.

Run: python scripts/seed_delivery.py
"""

from __future__ import annotations

import io
import json
import sqlite3
import urllib.request
import uuid

DB = "data/studio.sqlite"
BOT_ID = "b671106c-ddff-40ab-8e70-5d0f5406dc28"
APP_ID = "9ce03a25-a299-4d3f-bdbd-d0c629c2d15f"
OWNER_CHAT_ID = "8954018930"

HOWTO = (
    "HOW TO USE THIS PURCHASE\n"
    "1. The file below is yours — open it right in this chat.\n"
    "2. It stays available in your chat history; no expiry, no app needed.\n"
    "3. Anything unclear? Tap 💬 Chat with Jack and he will walk you through it.\n"
    "4. Want more? Browse the marketplace from the main menu (/start).\n"
)


def _pdf_escape(text: str) -> str:
    return text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")


def make_pdf(title: str, description: str) -> bytes:
    """Hand-rolled one-page PDF (Helvetica) — no external deps."""
    lines: list[tuple[int, int, float, str]] = []  # (x, y, size, text)
    y = 780
    lines.append((50, y, 16, title))
    y -= 34
    for para in [description, HOWTO]:
        for row in para.split("\n"):
            if not row.strip():
                y -= 10
                continue
            size = 11
            lines.append((50, y, size, row))
            y -= size + 6
        y -= 10

    stream_ops = ["BT"]
    for x, ly, size, text in lines:
        stream_ops.append(f"/F1 {size} Tf")
        stream_ops.append(f"1 0 0 1 {x} {ly} Tm")
        stream_ops.append(f"({_pdf_escape(text)}) Tj")
    stream_ops.append("ET")
    stream = "\n".join(stream_ops).encode("latin-1", "replace")

    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(out.tell())
        out.write(f"{i} 0 obj\n".encode() + body + b"\nendobj\n")
    xref_pos = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n".encode())
    out.write(b"0000000000 65535 f \n")
    for off in offsets:
        out.write(f"{off:010d} 00000 n \n".encode())
    out.write(
        f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF".encode()
    )
    return out.getvalue()


def main() -> None:
    con = sqlite3.connect(DB)
    token = con.execute("SELECT token FROM bots WHERE id = ?", (BOT_ID,)).fetchone()[0]
    row = con.execute(
        "SELECT config_json FROM mini_apps WHERE id = ?", (APP_ID,)
    ).fetchone()
    config = json.loads(row[0])
    products = config.get("products", [])
    api = f"https://api.telegram.org/bot{token}"

    updated = 0
    for product in products:
        if product.get("fulfillment") != "auto":
            continue  # services stay inquiry-based
        if product.get("fileId"):
            print(f"  skip {product['id']} (already has fileId)")
            updated += 1
            continue
        pdf = make_pdf(
            product.get("title", "Your purchase"),
            product.get("description", ""),
        )
        boundary = uuid.uuid4().hex
        name = f"{product['id']}-{product.get('title', 'file')[:40]}.pdf"
        buf = io.BytesIO()
        buf.write(f"--{boundary}\r\n".encode())
        buf.write(
            b'Content-Disposition: form-data; name="chat_id"\r\n\r\n'
        )
        buf.write(OWNER_CHAT_ID.encode() + b"\r\n")
        buf.write(f"--{boundary}\r\n".encode())
        buf.write(
            b'Content-Disposition: form-data; name="document"; filename="'
            + name.encode("latin-1", "replace")
            + b'"\r\nContent-Type: application/pdf\r\n\r\n'
        )
        buf.write(pdf)
        buf.write(b"\r\n")
        buf.write(f"--{boundary}--\r\n".encode())
        req = urllib.request.Request(
            api + "/sendDocument",
            data=buf.getvalue(),
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.load(resp)
        if not data.get("ok"):
            print(f"  FAIL {product['id']}: {data}")
            continue
        file_id = data["result"]["document"]["file_id"]
        product["fileId"] = file_id
        product["deliveryText"] = (
            f"📥 Here is your copy of “{product.get('title', 'your purchase')}” "
            "— delivered instantly. Enjoy!"
        )
        updated += 1
        print(f"  uploaded {product['id']} -> file_id {file_id[:24]}…")

    config["products"] = products
    con.execute(
        "UPDATE mini_apps SET config_json = ?, updated_at = ? WHERE id = ?",
        (json.dumps(config, ensure_ascii=False), str(__import__("time").time()), APP_ID),
    )
    con.commit()
    print(f"done — {updated} auto products carry a delivery payload")


if __name__ == "__main__":
    main()