import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { HeaderSearchButton } from '@/components/HeaderSearchButton';
import { AppSwitcher } from '@/components/social/AppSwitcher';
import { Button } from '@/components/ui/button';

import { t } from '@/lib/i18n';
export function SectionHeader({ section }: { section: 'wallet' | 'settings' | 'meeting' }) {
  const navigate = useNavigate();
  const back = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };
  return (
    <PageHeader className="safe-sides sticky top-0 z-10 border-b bg-card/95 pt-[env(safe-area-inset-top)] text-card-foreground backdrop-blur-md">
      {/* The same width as the page below it: Wallet, Settings and Meeting share one column. */}
      <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-2 sm:px-4">
        <Button variant="ghost" size="icon" className="size-11 rounded-full bg-muted" aria-label={t('Back')} onClick={back}>
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </Button>
        <h1 className="font-display text-xl font-bold">{{ wallet: t('Wallet'), settings: t('Settings'), meeting: t('Meeting') }[section]}</h1>
        <HeaderSearchButton className="ms-auto" />
        <AppSwitcher current={section} className="hidden md:flex" />
      </div>
    </PageHeader>
  );
}
