import { useSeoMeta } from '@unhead/react';
import { Bug, ExternalLink } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';

import { SocialHeader } from '@/components/social/SocialLayout';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { APP_VERSION } from '@/lib/appUpdate';
import { t, tf } from '@/lib/i18n';
import { openOutside } from '@/lib/outsideLink';

const REPOSITORY = 'https://github.com/nostr-buzz/nostr-buzz';

const go = (to: string, label: string) => <Link to={to} className="mt-2 inline-flex min-h-11 items-center font-semibold text-amber-700 hover:underline dark:text-amber-400">{label}</Link>;

const QUESTIONS: { ask: string; answer: string; more?: ReactNode }[] = [
  { ask: t('What is Nostr?'), answer: t('An open network. Your account is a key you own, so no company can close it, and it works in every Nostr app.') },
  { ask: t('How do I keep my account safe?'), answer: t('Back up your key and never show it to anyone. If it is lost, nobody can bring it back.'), more: go('/settings?s=key', t('Key backup')) },
  { ask: t('Who can read my chats?'), answer: t('Only the people in them. Messages are sealed on your device. Posts in Hive are public.') },
  { ask: t('How do I send a zap?'), answer: t('Connect a wallet, then press the bolt on a post. Hold it to choose the amount.'), more: go('/wallet', t('Wallet')) },
  { ask: t('How do I hide things I do not want to see?'), answer: t('Mute words, block people, and cover media from strangers in Privacy & safety.'), more: go('/settings?s=safety', t('Privacy & safety')) },
  { ask: t('How do I change what Home shows?'), answer: t('Open the feed menu on Home: hide kinds of posts, or make a feed of your own.'), more: go('/social', t('Home')) },
  { ask: t('I get no notifications. What now?'), answer: t('Turn them on in Settings, allow them on your device, then send a test.'), more: go('/settings?s=notifications', t('Notifications')) },
  { ask: t('Can I take my account elsewhere?'), answer: t('Yes. Log in with the same key in any Nostr app, or save everything to a file.'), more: go('/settings?s=storage', t('Account & storage')) },
];

const NEWS: { title: string; items: string[] }[] = [
  { title: t('New now'), items: [
    t('Tabs of your own on your profile and on Home'), t('Letters, sealed and on their own paper'), t('Books, PDF files and 3D models open here'), t('Small apps and games inside posts'),
    t('Quizzes, color moments and weather stations'), t('A music player that keeps playing'), t('Wikipedia, the Internet Archive and books, with comments'), t('Earlier versions of your profile, and your account in a file'),
  ] },
  { title: t('December 2026'), items: [t('An Android app that rings'), t('Looks for the whole app'), t('Badges'), t('Meetings with captions, polls and breakout rooms')] },
];

/** Answers, what is new, and a way to report a problem. */
export function HelpPage() {
  const [text, setText] = useState('');
  useSeoMeta({ title: `${t('Help')} · nostr.buzz` });
  const report = (event: FormEvent) => {
    event.preventDefault();
    const words = text.trim();
    if (!words) return;
    // Only what is written here, the version and the browser. The person sees it all before sending.
    const params = new URLSearchParams({ title: words.split('\n')[0].slice(0, 80), body: `${words.slice(0, 4000)}\n\n---\nVersion: ${APP_VERSION}\nBrowser: ${navigator.userAgent}` });
    openOutside(`${REPOSITORY}/issues/new?${params}`);
  };
  return (
    <>
      <SocialHeader><div className="flex h-14 items-center px-4 sm:px-6"><h1 className="truncate font-display text-xl font-bold">{t('Help')}</h1></div></SocialHeader>
      <div className="space-y-10 px-4 py-6 sm:px-6">
        <section aria-labelledby="help-questions">
          <h2 id="help-questions" className="font-display text-2xl font-extrabold">{t('Questions')}</h2>
          <Accordion type="single" collapsible className="mt-2">
            {QUESTIONS.map(({ ask, answer, more }) => (
              <AccordionItem key={ask} value={ask}>
                <AccordionTrigger className="text-start text-base">{ask}</AccordionTrigger>
                <AccordionContent className="text-base leading-relaxed text-muted-foreground"><p>{answer}</p>{more}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
        <section aria-labelledby="help-news">
          <h2 id="help-news" className="font-display text-2xl font-extrabold">{t("What's new")}</h2>
          {NEWS.map(({ title, items }) => (
            <div key={title} className="mt-4">
              <h3 className="font-semibold">{title}</h3>
              <ul className="mt-2 list-disc space-y-1.5 ps-5 text-muted-foreground marker:text-amber-500">{items.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          ))}
          <Button asChild variant="secondary" size="sm" className="mt-4 rounded-full pointer-coarse:h-11"><a href={`${REPOSITORY}/releases`} target="_blank" rel="noopener noreferrer"><ExternalLink /> {t('All versions')}</a></Button>
        </section>
        <section aria-labelledby="help-report">
          <h2 id="help-report" className="font-display text-2xl font-extrabold">{t('Report a problem')}</h2>
          <form onSubmit={report} className="mt-4 space-y-3">
            <Label htmlFor="help-text">{t('What went wrong?')}</Label>
            <Textarea id="help-text" value={text} rows={5} maxLength={4000} dir="auto" onChange={(event) => setText(event.target.value)} />
            <p className="text-sm text-muted-foreground">{t('It opens on GitHub, where you can read it before sending. It is public: never write your key.')}</p>
            <Button type="submit" disabled={!text.trim()} className="rounded-full"><Bug /> {t('Continue')}</Button>
          </form>
        </section>
        <p className="text-sm text-muted-foreground">{tf('Version {version}', { version: APP_VERSION })}</p>
      </div>
    </>
  );
}
