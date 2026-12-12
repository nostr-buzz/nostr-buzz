export const voiceSetupCopy = {
  en: {
    voice: 'Voice',
    language: 'Spoken language',
    auto: 'Detect automatically',
    notice: 'Starting voice shares your microphone audio with the assistant.',
    start: 'Start voice',
    cancel: 'Cancel',
  },
  fa: {
    voice: 'گفت‌وگوی صوتی',
    language: 'زبان مکالمه',
    auto: 'تشخیص خودکار',
    notice: 'با شروع مکالمه، صدای میکروفن شما برای دستیار فرستاده می‌شود.',
    start: 'شروع مکالمه',
    cancel: 'انصراف',
  },
  ar: {
    voice: 'المحادثة الصوتية',
    language: 'لغة المحادثة',
    auto: 'اكتشاف تلقائي',
    notice: 'عند بدء المحادثة، يُرسل صوت الميكروفون إلى المساعد.',
    start: 'بدء المحادثة',
    cancel: 'إلغاء',
  },
};

export function voiceSetupLocale(language: string) {
  const primary = language.toLowerCase().split('-')[0];
  return primary === 'fa' || primary === 'ar' ? primary : 'en';
}

export function preferredVoiceLanguage(supported: string[], preferred: readonly string[]) {
  for (const preference of preferred) {
    const tag = preference.toLowerCase();
    const exact = supported.find((language) => language.toLowerCase() === tag);
    if (exact) return exact;
    const base = tag.split('-')[0];
    const primary = supported.find((language) => language.toLowerCase().split('-')[0] === base);
    if (primary) return primary;
  }
  return '';
}
