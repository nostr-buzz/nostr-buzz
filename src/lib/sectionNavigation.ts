import { LayoutGrid, MessageCircle } from 'lucide-react';

import { HiveIcon } from '@/components/brand/HiveIcon';
import { MORE_PATH } from '@/lib/keptPages';

export const sectionDestinations = [
  { id: 'messenger', to: '/', label: 'Messenger', icon: MessageCircle },
  { id: 'social', to: '/social', label: 'Hive', icon: HiveIcon },
  { id: 'more', to: MORE_PATH, label: 'More', icon: LayoutGrid },
] as const;
