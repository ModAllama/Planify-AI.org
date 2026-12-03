import { AppHeader, AppShell } from '@/components/app-shell'
import { HomeGridSkeleton } from '@/components/loading-ui'

export default function Loading() {
  return (
    <AppShell>
      <AppHeader />
      <HomeGridSkeleton />
    </AppShell>
  )
}
