import { Suspense } from 'react';
import { InteractiveFlow } from '@/components/InteractiveFlow';

export default function Page() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-gray-500">Loading…</main>}>
      <InteractiveFlow kind="withdraw" />
    </Suspense>
  );
}
