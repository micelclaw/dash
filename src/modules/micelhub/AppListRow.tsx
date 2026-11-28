import type { ComponentProps } from 'react';
import { AppCard } from './AppCard';

export function AppListRow(props: ComponentProps<typeof AppCard>) {
  return <AppCard {...props} list/>;
}
