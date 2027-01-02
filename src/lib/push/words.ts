/**
 * The words of a notification, in the app's language.
 *
 * The service worker builds notifications while the app is closed. It cannot use the app's
 * dictionary (it has no access to the saved language and is built as one small file), so it
 * has its own short one here. The app writes its language into the push state; English, or
 * a text with no translation, is shown as written.
 */
const LANGUAGES = ['fa', 'ar', 'de', 'tr', 'es'] as const;
export type PushLanguage = (typeof LANGUAGES)[number];

const WORDS: Record<string, [fa: string, ar: string, de: string, tr: string, es: string]> = {
  'Answer': ['پاسخ', 'ردّ', 'Annehmen', 'Yanıtla', 'Responder'],
  'Decline': ['رد تماس', 'رفض المكالمة', 'Ablehnen', 'Reddet', 'Rechazar'],
  'Dismiss': ['بستن اعلان', 'تجاهل', 'Schließen', 'Kapat', 'Descartar'],
  'Reply': ['پاسخ', 'ردّ', 'Antworten', 'Yanıtla', 'Responder'],
  'Message': ['پیام', 'رسالة', 'Nachricht', 'Mesaj', 'Mensaje'],
  'Mark as read': ['خوانده شد', 'تحديد كمقروء', 'Als gelesen markieren', 'Okundu olarak işaretle', 'Marcar como leído'],
  '📞 Test call notification': ['📞 اعلان تماس آزمایشی', '📞 إشعار مكالمة تجريبية', '📞 Testanruf', '📞 Deneme araması bildirimi', '📞 Aviso de llamada de prueba'],
  'Notifications work 🐝': ['اعلان‌ها کار می‌کنند 🐝', 'الإشعارات تعمل 🐝', 'Benachrichtigungen funktionieren 🐝', 'Bildirimler çalışıyor 🐝', 'Los avisos funcionan 🐝'],
  'You will get messages here, even with the app closed.': ['پیام‌ها اینجا می‌رسند، حتی وقتی برنامه بسته است.', 'ستصلك الرسائل هنا، حتى والتطبيق مغلق.', 'Nachrichten kommen hier an, auch wenn die App zu ist.', 'Uygulama kapalıyken bile mesajlar buraya gelir.', 'Recibirás los mensajes aquí, incluso con la app cerrada.'],
  'You will get messages here while the app is open.': ['وقتی برنامه باز است پیام‌ها اینجا می‌رسند.', 'ستصلك الرسائل هنا والتطبيق مفتوح.', 'Nachrichten kommen hier an, solange die App offen ist.', 'Uygulama açıkken mesajlar buraya gelir.', 'Recibirás los mensajes aquí mientras la app esté abierta.'],
  'Liked by {name}': ['{name} پسندید', 'أعجب {name}', '{name} gefällt das', '{name} beğendi', 'Le gustó a {name}'],
  'New like': ['پسند تازه', 'إعجاب جديد', 'Neues Like', 'Yeni beğeni', 'Nuevo me gusta'],
  'Followed by {name}': ['{name} شما را دنبال کرد', 'تابعك {name}', '{name} folgt dir', '{name} seni takip etti', '{name} te sigue'],
  'New follower': ['دنبال‌کنندهٔ تازه', 'متابع جديد', 'Neuer Follower', 'Yeni takipçi', 'Nuevo seguidor'],
  'Mentioned by {name}': ['{name} از شما نام برد', 'ذكرك {name}', '{name} hat dich erwähnt', '{name} senden bahsetti', '{name} te mencionó'],
  'New mention': ['اشارهٔ تازه', 'إشارة جديدة', 'Neue Erwähnung', 'Yeni bahsetme', 'Nueva mención'],
  'Reply from {name}': ['پاسخ از {name}', 'ردّ من {name}', 'Antwort von {name}', '{name} yanıtladı', 'Respuesta de {name}'],
  'New reply': ['پاسخ تازه', 'ردّ جديد', 'Neue Antwort', 'Yeni yanıt', 'Nueva respuesta'],
  'Reposted by {name}': ['{name} بازنشر کرد', 'أعاد {name} النشر', '{name} hat repostet', '{name} yeniden paylaştı', '{name} lo reposteó'],
  'New repost': ['بازنشر تازه', 'إعادة نشر جديدة', 'Neuer Repost', 'Yeni paylaşım', 'Nuevo repost'],
  'Liked by {name} and {count} more': ['{name} و {count} نفر دیگر پسندیدند', 'أعجب {name} و{count} آخرون', '{name} und {count} weiteren gefällt das', '{name} ve {count} kişi daha beğendi', 'Le gustó a {name} y {count} más'],
  '{count} new likes': ['{count} پسند تازه', 'إعجابات جديدة: {count}', '{count} neue Likes', '{count} yeni beğeni', '{count} me gusta nuevos'],
  'Followed by {name} and {count} more': ['{name} و {count} نفر دیگر شما را دنبال کردند', 'تابعك {name} و{count} آخرون', '{name} und {count} weitere folgen dir', '{name} ve {count} kişi daha seni takip etti', '{name} y {count} más te siguen'],
  '{count} new followers': ['{count} دنبال‌کنندهٔ تازه', 'متابعون جدد: {count}', '{count} neue Follower', '{count} yeni takipçi', '{count} seguidores nuevos'],
  'Reposted by {name} and {count} more': ['{name} و {count} نفر دیگر بازنشر کردند', 'أعاد {name} و{count} آخرون النشر', '{name} und {count} weitere haben repostet', '{name} ve {count} kişi daha yeniden paylaştı', '{name} y {count} más lo repostearon'],
  '{count} new reposts': ['{count} بازنشر تازه', 'إعادات نشر جديدة: {count}', '{count} neue Reposts', '{count} yeni paylaşım', '{count} reposts nuevos'],
  'Reminder': ['یادآوری', 'تذكير', 'Erinnerung', 'Hatırlatma', 'Recordatorio'],
  'New message': ['پیام تازه', 'رسالة جديدة', 'Neue Nachricht', 'Yeni mesaj', 'Mensaje nuevo'],
  '🐝 Invited you to play Combs': ['🐝 شما را به بازی Combs دعوت کرد', '🐝 دعاك للعب Combs', '🐝 Lädt dich zu Combs ein', '🐝 Seni Combs oynamaya davet etti', '🐝 Te invitó a jugar Combs'],
  '♟️ Invited you to play chess': ['♟️ شما را به شطرنج دعوت کرد', '♟️ دعاك للعب الشطرنج', '♟️ Lädt dich zum Schach ein', '♟️ Seni satranç oynamaya davet etti', '♟️ Te invitó a jugar ajedrez'],
  '🎲 Invited you to play backgammon': ['🎲 شما را به تخته‌نرد دعوت کرد', '🎲 دعاك للعب الطاولة', '🎲 Lädt dich zu Backgammon ein', '🎲 Seni tavla oynamaya davet etti', '🎲 Te invitó a jugar backgammon'],
  '🃏 Invited you to play Hokm': ['🃏 شما را به حکم دعوت کرد', '🃏 دعاك للعب الحُكم', '🃏 Lädt dich zu Hokm ein', '🃏 Seni Hokm oynamaya davet etti', '🃏 Te invitó a jugar Hokm'],
  '👋 Invite accepted': ['👋 دعوت پذیرفته شد', '👋 قُبلت الدعوة', '👋 Einladung angenommen', '👋 Davet kabul edildi', '👋 Invitación aceptada'],
  '🔑 Recovery friend': ['🔑 دوست بازیابی', '🔑 صديق الاستعادة', '🔑 Wiederherstellungsfreund', '🔑 Kurtarma arkadaşı', '🔑 Amigo de recuperación'],
  '🔑 Recovery alert': ['🔑 هشدار بازیابی', '🔑 تنبيه استعادة', '🔑 Wiederherstellungswarnung', '🔑 Kurtarma uyarısı', '🔑 Alerta de recuperación'],
  '{count} new messages': ['{count} پیام تازه', 'رسائل جديدة: {count}', '{count} neue Nachrichten', '{count} yeni mesaj', '{count} mensajes nuevos'],
  'New reaction': ['واکنش تازه', 'تفاعل جديد', 'Neue Reaktion', 'Yeni tepki', 'Nueva reacción'],
  'Reacted {emoji}': ['واکنش {emoji}', 'تفاعل {emoji}', 'Hat mit {emoji} reagiert', '{emoji} tepkisi verdi', 'Reaccionó con {emoji}'],
  '📹 Incoming video call': ['📹 تماس تصویری', '📹 مكالمة فيديو واردة', '📹 Eingehender Videoanruf', '📹 Gelen görüntülü arama', '📹 Videollamada entrante'],
  '📞 Incoming voice call': ['📞 تماس صوتی', '📞 مكالمة صوتية واردة', '📞 Eingehender Sprachanruf', '📞 Gelen sesli arama', '📞 Llamada de voz entrante'],
  '📞 Group call': ['📞 تماس گروهی', '📞 مكالمة جماعية', '📞 Gruppenanruf', '📞 Grup araması', '📞 Llamada de grupo'],
  '📹 Group call': ['📹 تماس گروهی', '📹 مكالمة جماعية', '📹 Gruppenanruf', '📹 Grup araması', '📹 Llamada de grupo'],
  'Missed call': ['تماس بی‌پاسخ', 'مكالمة فائتة', 'Verpasster Anruf', 'Cevapsız arama', 'Llamada perdida'],
  'Missed video call': ['تماس تصویری بی‌پاسخ', 'مكالمة فيديو فائتة', 'Verpasster Videoanruf', 'Cevapsız görüntülü arama', 'Videollamada perdida'],
  'Missed voice call': ['تماس صوتی بی‌پاسخ', 'مكالمة صوتية فائتة', 'Verpasster Anruf', 'Cevapsız sesli arama', 'Llamada de voz perdida'],
  'Silenced unknown caller': ['تماس ناشناس بی‌صدا شد', 'تم كتم متصل مجهول', 'Unbekannter Anrufer stummgeschaltet', 'Bilinmeyen arayan sessize alındı', 'Llamada de desconocido silenciada'],
  'Group': ['گروه', 'مجموعة', 'Gruppe', 'Grup', 'Grupo'],
  'Group chat': ['گفتگوی گروهی', 'محادثة جماعية', 'Gruppenchat', 'Grup sohbeti', 'Chat de grupo'],
  'Zap received': ['زپ دریافت شد', 'تم استلام زاب', 'Zap erhalten', 'Zap alındı', 'Zap recibido'],
  'Zapped by {name}': ['زپ از {name}', 'زاب من {name}', 'Zap von {name}', '{name} zap gönderdi', 'Zap de {name}'],
  'Anonymous': ['ناشناس', 'مجهول', 'Anonym', 'Anonim', 'Anónimo'],
  'Someone': ['یک نفر', 'شخص ما', 'Jemand', 'Biri', 'Alguien'],
  'sat': ['ساتس', 'ساتس', 'Sat', 'sat', 'sat'],
  'sats': ['ساتس', 'ساتس', 'Sats', 'sats', 'sats'],
};

/** The text in the given language. Values fill the `{name}` slots, each kept in one piece. */
export function say(language: PushLanguage | undefined, text: string, values?: Record<string, string>): string {
  const words = language ? WORDS[text]?.[LANGUAGES.indexOf(language)] ?? text : text;
  if (!values) return words;
  return words.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? (language === 'fa' || language === 'ar' ? `⁨${values[name]}⁩` : values[name]) : whole);
}
