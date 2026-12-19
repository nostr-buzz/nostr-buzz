/**
 * The words of a notification, in the app's language.
 *
 * The service worker builds notifications while the app is closed. It cannot use the app's
 * dictionary (it has no access to the saved language and is built as one small file), so it
 * has its own short one here. The app writes its language into the push state; English, or
 * a text with no translation, is shown as written.
 */
export type PushLanguage = 'fa' | 'ar';

const WORDS: Record<string, [fa: string, ar: string]> = {
  'Answer': ['پاسخ', 'ردّ'],
  'Decline': ['رد تماس', 'رفض المكالمة'],
  'Dismiss': ['بستن اعلان', 'تجاهل'],
  'Reply': ['پاسخ', 'ردّ'],
  'Message': ['پیام', 'رسالة'],
  'Mark as read': ['خوانده شد', 'تحديد كمقروء'],
  '📞 Test call notification': ['📞 اعلان تماس آزمایشی', '📞 إشعار مكالمة تجريبية'],
  'Notifications work 🐝': ['اعلان‌ها کار می‌کنند 🐝', 'الإشعارات تعمل 🐝'],
  'You will get messages here, even with the app closed.': ['پیام‌ها اینجا می‌رسند، حتی وقتی برنامه بسته است.', 'ستصلك الرسائل هنا، حتى والتطبيق مغلق.'],
  'You will get messages here while the app is open.': ['وقتی برنامه باز است پیام‌ها اینجا می‌رسند.', 'ستصلك الرسائل هنا والتطبيق مفتوح.'],
  'Liked by {name}': ['{name} پسندید', 'أعجب {name}'],
  'New like': ['پسند تازه', 'إعجاب جديد'],
  'Followed by {name}': ['{name} شما را دنبال کرد', 'تابعك {name}'],
  'New follower': ['دنبال‌کنندهٔ تازه', 'متابع جديد'],
  'Mentioned by {name}': ['{name} از شما نام برد', 'ذكرك {name}'],
  'New mention': ['اشارهٔ تازه', 'إشارة جديدة'],
  'Reply from {name}': ['پاسخ از {name}', 'ردّ من {name}'],
  'New reply': ['پاسخ تازه', 'ردّ جديد'],
  'Reposted by {name}': ['{name} بازنشر کرد', 'أعاد {name} النشر'],
  'New repost': ['بازنشر تازه', 'إعادة نشر جديدة'],
  'Liked by {name} and {count} more': ['{name} و {count} نفر دیگر پسندیدند', 'أعجب {name} و{count} آخرون'],
  '{count} new likes': ['{count} پسند تازه', 'إعجابات جديدة: {count}'],
  'Followed by {name} and {count} more': ['{name} و {count} نفر دیگر شما را دنبال کردند', 'تابعك {name} و{count} آخرون'],
  '{count} new followers': ['{count} دنبال‌کنندهٔ تازه', 'متابعون جدد: {count}'],
  'Reposted by {name} and {count} more': ['{name} و {count} نفر دیگر بازنشر کردند', 'أعاد {name} و{count} آخرون النشر'],
  '{count} new reposts': ['{count} بازنشر تازه', 'إعادات نشر جديدة: {count}'],
  'New message': ['پیام تازه', 'رسالة جديدة'],
  '🐝 Invited you to play Combs': ['🐝 شما را به بازی Combs دعوت کرد', '🐝 دعاك للعب Combs'],
  '♟️ Invited you to play chess': ['♟️ شما را به شطرنج دعوت کرد', '♟️ دعاك للعب الشطرنج'],
  '🎲 Invited you to play backgammon': ['🎲 شما را به تخته‌نرد دعوت کرد', '🎲 دعاك للعب الطاولة'],
  '🎲 Invited you to play Ludo': ['🎲 شما را به منچ دعوت کرد', '🎲 دعاك للعب اللودو'],
  '🐍 Invited you to play Snakes and Ladders': ['🐍 شما را به مار و پله دعوت کرد', '🐍 دعاك للعب السلم والثعبان'],
  '🃏 Invited you to play Hokm': ['🃏 شما را به حکم دعوت کرد', '🃏 دعاك للعب الحُكم'],
  '{count} new messages': ['{count} پیام تازه', 'رسائل جديدة: {count}'],
  'New reaction': ['واکنش تازه', 'تفاعل جديد'],
  'Reacted {emoji}': ['واکنش {emoji}', 'تفاعل {emoji}'],
  '📹 Incoming video call': ['📹 تماس تصویری', '📹 مكالمة فيديو واردة'],
  '📞 Incoming voice call': ['📞 تماس صوتی', '📞 مكالمة صوتية واردة'],
  'Missed call': ['تماس بی‌پاسخ', 'مكالمة فائتة'],
  'Missed video call': ['تماس تصویری بی‌پاسخ', 'مكالمة فيديو فائتة'],
  'Missed voice call': ['تماس صوتی بی‌پاسخ', 'مكالمة صوتية فائتة'],
  'Group': ['گروه', 'مجموعة'],
  'Group chat': ['گفتگوی گروهی', 'محادثة جماعية'],
  'Zap received': ['زپ دریافت شد', 'تم استلام زاب'],
  'Zapped by {name}': ['زپ از {name}', 'زاب من {name}'],
  'Anonymous': ['ناشناس', 'مجهول'],
  'Someone': ['یک نفر', 'شخص ما'],
  'sat': ['ساتس', 'ساتس'],
  'sats': ['ساتس', 'ساتس'],
};

/** The text in the given language. Values fill the `{name}` slots, each kept in one piece. */
export function say(language: PushLanguage | undefined, text: string, values?: Record<string, string>): string {
  const words = language ? WORDS[text]?.[language === 'fa' ? 0 : 1] ?? text : text;
  if (!values) return words;
  return words.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? (language ? `⁨${values[name]}⁩` : values[name]) : whole);
}
