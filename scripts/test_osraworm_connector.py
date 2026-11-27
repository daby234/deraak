# -*- coding: utf-8 -*-
"""اختبار OsraWormConnector بدون مفتاح API حقيقي (محاكاة كاملة)"""
import sys
sys.path.insert(0, "/home/z/my-project/download")
from unittest.mock import MagicMock, patch
from openai import OpenAI
from osraworm_connector import OsraWormConnector

# 1) اختبار الإنشاء (init)
bot = OsraWormConnector(api_key="dummy-key-for-structure-test")
assert bot.client is not None and isinstance(bot.client, OpenAI), "client not created"
assert bot.model == "gpt-4o" and bot.history == [], "defaults wrong"
print("[1] __init__ يعمل: العميل أُنشئ والنموذج gpt-4o والسياق فارغ ✔")

# 2) اختبار reset_conversation
bot.history = [{"role": "user", "content": "قديم"}]
msg = bot.reset_conversation()
assert bot.history == [] and "محادثة" in msg
print("[2] reset_conversation يعمل: تم مسح السياق ✔")

# 3) اختبار send_message بمحاكاة رد OpenAI
fake_response = MagicMock()
fake_response.choices[0].message.content = "هذا تحليل تجريبي للتهديد."
with patch.object(bot.client.chat.completions, "create", return_value=fake_response) as mock_create:
    reply = bot.send_message("حلل هذا الاشتباه")
    assert reply == "هذا تحليل تجريبي للتهديد."
    # تأكد أن الطلب أُرسل بالصيغة الحديثة والسياق صحيح
    # (kwargs["messages"] يشير لنفس قائمة history — نتحقق من العنصر الأول)
    kwargs = mock_create.call_args.kwargs
    assert kwargs["model"] == "gpt-4o"
    assert kwargs["messages"][0] == {"role": "user", "content": "حلل هذا الاشتباه"}
    assert "temperature" in kwargs
    print("[3] send_message يعمل: الطلب بصيغة client.chat.completions.create ✔")

# 4) اختبار تراكم السياق متعدد الأدوار (نفس المحاكاة)
with patch.object(bot.client.chat.completions, "create", return_value=fake_response):
    bot.send_message("سؤال ثانٍ")
    assert bot.history == [
        {"role": "user", "content": "حلل هذا الاشتباه"},
        {"role": "assistant", "content": "هذا تحليل تجريبي للتهديد."},
        {"role": "user", "content": "سؤال ثانٍ"},
        {"role": "assistant", "content": "هذا تحليل تجريبي للتهديد."},
    ]
    print("[4] السياق متعدد الأدوار يتراكم بشكل صحيح ✔")

# 5) اختبار رسالة فارغة والخطأ
assert bot.send_message("   ") == "الرسالة فارغة."
with patch.object(bot.client.chat.completions, "create", side_effect=RuntimeError("401 invalid_api_key")):
    err = bot.send_message("سؤال أثناء انقطاع الخدمة")
    assert "حدث خطأ" in err and "401" in err
    # يجب أن تكون رسالة المستخدم الفاشلة أُزيلت من السياق
    assert bot.history[-1]["role"] != "user"
    print("[5] معالجة الأخطاء والرسائل الفارغة تعمل ✔")

print("\n=== نتيجة الاختبار: 5/5 ناجحة — الكود يعمل بشكل كامل ===")
