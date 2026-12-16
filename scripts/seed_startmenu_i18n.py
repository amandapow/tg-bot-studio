"""Adds the Jack-brief start-menu i18n keys to all four modules locales."""

import json

BASE = "src/client/src/i18n/locales"

NEW = {
    "en": {
        "startMessageReturning": {
            "label": "Returning-customer start message",
            "help": "Shown instead of the start message when the user already has a CRM record; falls back to the normal message when empty",
        },
        "aboutText": {
            "label": "About Us text",
            "help": "Business blurb shown by the ℹ️ About Us button; falls back to a default when empty",
        },
        "promosText": {
            "label": "Promotions & Offers text",
            "help": "Current offers shown by the 🎁 button; falls back to a default when empty",
        },
        "url_label": "URL / action key",
        "url_help": "Link destination, or — for type action — one of: marketplace, products, services, partner, orders, payments, promos, support, about, chat",
        "type_help": "folder = chat folder (t.me/addlist/...) share link; action = in-bot button driven by the action key below",
        "troubleshooting": "Action buttons (type action) read the central catalogue — add products to the ecommerce Mini App so 🛒 Buy and 📩 Request quote have something to show.",
    },
    "de": {
        "startMessageReturning": {
            "label": "Willkommensnachricht für Stammkunden",
            "help": "Wird statt der Startnachricht angezeigt, wenn die Person bereits einen CRM-Datensatz hat; leer = normale Nachricht",
        },
        "aboutText": {
            "label": "Text „Über uns“",
            "help": "Unternehmensbeschreibung der ℹ️-Schaltfläche; leer = Standardtext",
        },
        "promosText": {
            "label": "Text für Angebote",
            "help": "Aktuelle Angebote der 🎁-Schaltfläche; leer = Standardtext",
        },
        "url_label": "URL / Aktions-Schlüssel",
        "url_help": "Link-Ziel oder — bei Typ action — einer von: marketplace, products, services, partner, orders, payments, promos, support, about, chat",
        "type_help": "folder = Chat-Ordner-Freigabelink (t.me/addlist/...); action = Bot-Button, gesteuert über den Aktions-Schlüssel unten",
        "troubleshooting": "Aktions-Schaltflächen (Typ action) lesen den zentralen Katalog — Produkte in der E-Commerce-Mini-App anlegen, damit 🛒 Kaufen und 📩 Angebotsanfrage etwas anzeigen.",
    },
    "ru": {
        "startMessageReturning": {
            "label": "Приветствие для постоянных клиентов",
            "help": "Показывается вместо стартового сообщения, если у пользователя уже есть запись в CRM; пусто = обычное сообщение",
        },
        "aboutText": {
            "label": "Текст «О нас»",
            "help": "Описание компании для кнопки ℹ️; пусто = текст по умолчанию",
        },
        "promosText": {
            "label": "Текст акций",
            "help": "Текущие предложения для кнопки 🎁; пусто = текст по умолчанию",
        },
        "url_label": "URL / ключ действия",
        "url_help": "Ссылка или — для типа action — один из: marketplace, products, services, partner, orders, payments, promos, support, about, chat",
        "type_help": "folder = ссылка на чат-папку (t.me/addlist/...); action = кнопка бота, управляемая ключом действия ниже",
        "troubleshooting": "Кнопки действий (тип action) читают центральный каталог — добавьте товары в E-Commerce мини-приложение, чтобы 🛒 Купить и 📩 Запрос имели что показать.",
    },
    "tr": {
        "startMessageReturning": {
            "label": "Mevcut müşteri karşılama mesajı",
            "help": "Kullanıcının CRM kaydı varsa başlangıç mesajı yerine gösterilir; boşsa normal mesaj kullanılır",
        },
        "aboutText": {
            "label": "Hakkımızda metni",
            "help": "ℹ️ düğmesinin gösterdiği işletme tanıtımı; boşsa varsayılan metin",
        },
        "promosText": {
            "label": "Promosyon & Teklifler metni",
            "help": "🎁 düğmesinin gösterdiği güncel teklifler; boşsa varsayılan metin",
        },
        "url_label": "URL / eylem anahtarı",
        "url_help": "Bağlantı hedefi veya — action türü için — şunlardan biri: marketplace, products, services, partner, orders, payments, promos, support, about, chat",
        "type_help": "folder = sohbet klasörü (t.me/addlist/...) paylaşım bağlantısı; action = aşağıdaki eylem anahtarıyla yönetilen bot düğmesi",
        "troubleshooting": "Eylem düğmeleri (action türü) merkezi kataloğu okur — 🛒 Satın Al ve 📩 Teklif İste gösterecek şeyler için e-ticaret Mini App'e ürün ekleyin.",
    },
}

for code, patch in NEW.items():
    path = f"{BASE}/modules.{code}.json"
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    sm = data["start-menu"]
    sm["fields"]["startMessageReturning"] = patch["startMessageReturning"]
    sm["fields"]["aboutText"] = patch["aboutText"]
    sm["fields"]["promosText"] = patch["promosText"]
    sm["fields"]["url"] = {"label": patch["url_label"], "help": patch["url_help"]}
    sm["fields"]["type"]["help"] = patch["type_help"]
    sm["docs"]["troubleshooting"].append(patch["troubleshooting"])
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print("patched", path)