import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { t } from '@/lib/i18n';
import { inAppWindow, openOutside } from '@/lib/outsideLink';

/** Shows where a link really leads, and opens it once the user agrees. */
export default function OutsideLinkDialog({ url, open, onOpenChange }: { url: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { host } = new URL(url);
  const [before, after] = [url.slice(0, url.indexOf(host)), url.slice(url.indexOf(host) + host.length)];
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader><AlertDialogTitle>{t('Open this link?')}</AlertDialogTitle></AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription dir="ltr" className="rounded-xl bg-muted px-4 py-3 text-start text-[15px] [overflow-wrap:anywhere]">
            {before}<strong className="font-semibold text-foreground">{host}</strong>{after === '/' ? '' : after}
          </AlertDialogDescription>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction asChild>
            <a href={url} target="_blank" rel="noopener noreferrer nofollow" data-confirmed="" onClick={(event) => {
              if (!inAppWindow()) return;
              event.preventDefault();
              onOpenChange(false);
              openOutside(url);
            }}>{t('Open in browser')}</a>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
