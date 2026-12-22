import type { ReactNode } from 'react';

export const STATUS_COLOR: Record<string, string> = {
  completed: 'bg-emerald-100 text-emerald-800',
  refunded: 'bg-sky-100 text-sky-800',
  expired: 'bg-gray-200 text-gray-700',
  error: 'bg-red-100 text-red-800',
  no_market: 'bg-red-100 text-red-800',
  too_small: 'bg-red-100 text-red-800',
  too_large: 'bg-red-100 text-red-800',
  incomplete: 'bg-amber-100 text-amber-800',
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-block rounded px-2 py-0.5 font-mono text-xs ${STATUS_COLOR[status] ?? 'bg-indigo-100 text-indigo-800'}`}
    >
      {status}
    </span>
  );
}

export function Card({
  title,
  children,
  actions,
}: {
  title?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  variant = 'primary',
  type = 'button',
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
  type?: 'button' | 'submit';
  title?: string;
}) {
  const styles = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-700',
    secondary: 'border border-gray-300 bg-white text-gray-800 hover:bg-gray-50',
    danger: 'bg-red-600 text-white hover:bg-red-700',
  }[variant];
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${styles}`}
    >
      {children}
    </button>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
    >
      {children}
    </p>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-gray-100 px-1 py-0.5 text-xs [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}

export function Shorten({ value, keep = 6 }: { value: string; keep?: number }) {
  if (value.length <= keep * 2 + 3) return <Mono>{value}</Mono>;
  return (
    <span title={value}>
      <Mono>{`${value.slice(0, keep)}…${value.slice(-keep)}`}</Mono>
    </span>
  );
}

export function explorerTx(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function explorerAccount(id: string): string {
  return id.startsWith('C')
    ? `https://stellar.expert/explorer/testnet/contract/${id}`
    : `https://stellar.expert/explorer/testnet/account/${id}`;
}
