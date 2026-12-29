import { Globe } from 'lucide-react';

import { BlobImage } from '@/components/media/BlobMedia';
import { useLinkPreviewsOn } from '@/hooks/useLinkPreview';
import { siteIconUrl } from '@/lib/linkPreview';
import { cn } from '@/lib/utils';

/** A site's small icon, from our own server: the site never sees who looks at a link to it. */
export function SiteIcon({ url, className }: { url: string; className?: string }) {
  const icon = siteIconUrl(url);
  const globe = <Globe aria-hidden="true" className="size-full opacity-60" />;
  return (
    <span aria-hidden="true" className={cn('inline-block size-4 shrink-0 overflow-hidden rounded-sm', className)}>
      {useLinkPreviewsOn() && icon ? <BlobImage key={icon} src={icon} className="size-full" imgClassName="size-full object-contain" fallback={globe} /> : globe}
    </span>
  );
}
