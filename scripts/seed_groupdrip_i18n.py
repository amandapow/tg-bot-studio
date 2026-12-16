"""Adds the missing group-drip locale entries (de/ru/tr) to modules locales."""

import json

BASE = "src/client/src/i18n/locales"

GROUP_DRIP = {
    "de": {
        "name": "Gruppen-Drip-Kampagnen",
        "description": "Veröffentlicht eine komplette Nachrichtensequenz über einen Zeitraum in mehrere Gruppen oder Kanäle.",
        "docs": {
            "overview": [
                "Drip-Kampagnen für Gruppen und Kanäle: eine Nachrichtensequenz, die in jeden ausgewählten Chat veröffentlicht wird.",
                "Verzögerungen sind kumulative Minuten ab dem Kampagnenstart, nicht ab der vorherigen Nachricht.",
                "Jedes (Nachricht, Chat)-Paar wird unabhängig verfolgt — ein Ausfall in einer Gruppe blockiert die andere nie.",
            ],
            "setup": [
                "Kampagne erstellen: Name, Zielgruppen/Kanäle und eine Nachrichtensequenz.",
                "Sequenz von Hand aufbauen oder ein JSON-Array aus {delayMinutes, text} einfügen.",
                "Sofort starten oder einen zukünftigen Startzeitpunkt wählen (in der Bot-Zeitzone).",
                "Fortschritt in der Kampagnen-Historie und im Fortschrittsdialog je Nachricht verfolgen.",
            ],
            "troubleshooting": [
                "Eine Gruppe, die eine Nachricht nicht zustellt, wird bis zu 5 Mal mit Backoff wiederholt, bevor sie als fehlgeschlagen markiert wird.",
                "Pausieren friert ausstehende Nachrichten ein; Fortsetzen verschiebt sie um die Pausendauer.",
                "Das Hinzufügen von Chats oder Nachrichten zu einer pausierten Kampagne synchronisiert ausstehende Zustellungen neu, ohne die gesendete Historie zu verlieren.",
            ],
        },
    },
    "ru": {
        "name": "Drip-кампании групп",
        "description": "Публикует полную последовательность сообщений в несколько групп или каналов со временем.",
        "docs": {
            "overview": [
                "Drip-кампании для групп и каналов: одна последовательность сообщений публикуется в каждый выбранный чат.",
                "Задержки — кумулятивные минуты от старта кампании, а не от предыдущего сообщения.",
                "Каждая пара (сообщение, чат) отслеживается независимо — сбой в одной группе не блокирует другую.",
            ],
            "setup": [
                "Создайте кампанию: название, целевые группы/каналы и последовательность сообщений.",
                "Соберите последовательность вручную или вставьте JSON-массив {delayMinutes, text}.",
                "Запустите сразу или выберите будущее время старта (в часовом поясе бота).",
                "Следите за прогрессом в таблице истории кампаний и диалоге прогресса по каждому сообщению.",
            ],
            "troubleshooting": [
                "Группа, не получившая сообщение, повторяет попытку до 5 раз с задержкой, прежде чем быть отмеченной как ошибка.",
                "Пауза замораживает ожидающие сообщения; возобновление сдвигает их на длительность паузы.",
                "Добавление чатов или сообщений в приостановленную кампанию заново синхронизирует ожидающие доставки без потери отправленной истории.",
            ],
        },
    },
    "tr": {
        "name": "Grup Drip Kampanyaları",
        "description": "Bir mesaj dizisini zamanla birden çok gruba veya kanala yayınlar.",
        "docs": {
            "overview": [
                "Gruplar ve kanallar için drip kampanyaları: seçilen her sohbete yayınlanan tek bir mesaj dizisi.",
                "Gecikmeler, önceki mesajdan değil kampanya başlangıcından itibaren kümülatif dakikalardır.",
                "Her (mesaj, sohbet) çifti bağımsız izlenir — bir gruptaki hata diğerini hiç engellemez.",
            ],
            "setup": [
                "Kampanya oluşturun: ad, hedef gruplar/kanallar ve bir mesaj dizisi.",
                "Diziyi elle kurun veya {delayMinutes, text} JSON dizisini yapıştırın.",
                "Hemen başlatın veya ileri bir başlangıç saati seçin (bot saat dilimine göre).",
                "İlerlemeyi kampanya geçmişi tablosunda ve mesaj başına ilerleme dialogunda izleyin.",
            ],
            "troubleshooting": [
                "Bir mesajı teslim edemeyen grup, hata olarak işaretlenmeden önce bekleme aralıklarla en fazla 5 kez yeniden denenir.",
                "Duraklatma bekleyen mesajları dondurur; devam ettirme onları duraklama süresi kadar kaydırır.",
                "Duraklatılmış bir kampanyaya sohbet veya mesaj eklemek, gönderilen geçmişi kaybetmeden bekleyen teslimatları yeniden eşitler.",
            ],
        },
    },
}

for code, entry in GROUP_DRIP.items():
    path = f"{BASE}/modules.{code}.json"
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    data["group-drip"] = entry
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print("patched", path)