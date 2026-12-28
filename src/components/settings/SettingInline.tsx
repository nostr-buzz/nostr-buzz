import type { ReactNode } from 'react';

/** The name of a setting and a line about it, beside its button. */
export function SettingInline({ label, description }: { label: string; description: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <span className="block font-medium">{label}</span>
      <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>
    </div>
  );
}
