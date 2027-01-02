import { Cloud, LaptopMinimalCheck, MessageCircleQuestionMark } from 'lucide-react';

import { SettingInline } from '@/components/settings/SettingInline';
import { Combobox } from '@/components/ui/combobox';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useDictationSupport } from '@/hooks/useDictation';
import { t } from '@/lib/i18n';

/** Who writes down what is said while dictating. */
export function DictationSetting() {
  const { device, browser, offered } = useDictationSupport();
  const { settings: { dictationEngine }, updateSettings } = useChatSettings();
  if (!offered) return null;
  const options = [
    { value: '' as const, label: t('Ask me'), icon: <MessageCircleQuestionMark /> },
    ...(device ? [{ value: 'device' as const, label: t('On this device'), description: t('Your voice stays here'), icon: <LaptopMinimalCheck /> }] : []),
    ...(browser ? [{ value: 'browser' as const, label: t("The browser's service"), description: t('Your voice goes to the maker of your browser'), icon: <Cloud /> }] : []),
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 last:border-b-0">
      <SettingInline label={t('Dictation')} description={t('Who writes down what you say')} />
      <Combobox aria-label={t('Dictation')} value={dictationEngine} options={options} onValueChange={(engine) => updateSettings({ dictationEngine: engine })} className="w-full sm:w-64" align="end" />
    </div>
  );
}
