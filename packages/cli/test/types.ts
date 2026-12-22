// Compile-time check: the published declarations (types/index.d.ts) match the implementation.
import type * as Published from '../types/index.d.ts';
import * as impl from '../src/index.ts';

const _start: (opts?: Published.SandboxOptions) => Promise<Published.RunningSandbox> = (o) =>
  impl.startSandbox(o as Parameters<typeof impl.startSandbox>[0]);
const _assert: typeof Published.assertNoFailedRules = impl.assertNoFailedRules;
const _client: Published.ControlClient = new impl.ControlClient('http://localhost:8000');
const _report = (r: impl.ReportResponse): Published.ReportResponse => r;
void [_start, _assert, _client, _report];
