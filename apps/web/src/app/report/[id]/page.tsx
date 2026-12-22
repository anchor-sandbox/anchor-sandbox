import { ReportView } from './ReportView';

// One static shell; the sandbox serves it for every /report/<id> and the browser loads that id.
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ id: '_' }];
}

export default function ReportPage() {
  return <ReportView />;
}
