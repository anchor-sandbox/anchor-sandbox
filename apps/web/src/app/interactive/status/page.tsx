import { Suspense } from 'react';
import { StatusView } from '@/components/StatusView';

export default function Page() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-gray-500">Loading…</main>}>
      <StatusView />
    </Suspense>
  );
}
