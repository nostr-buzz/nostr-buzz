import { LayoutGrid, MessageCircle, Newspaper } from 'lucide-react';

import { MORE_PATH } from '@/lib/keptPages';

export const sectionDestinations = [
  { id: 'messenger', to: '/', label: 'Messenger', icon: MessageCircle },
  { id: 'social', to: '/social', label: 'Social', icon: Newspaper },
  { id: 'more', to: MORE_PATH, label: 'More', icon: LayoutGrid },
] as const;
