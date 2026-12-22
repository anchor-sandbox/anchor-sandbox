import { getScenario, type CustomerOutcome, type ScenarioId } from '@anchor-sandbox/engine';
import { randomUUID } from 'node:crypto';
import type { Ctx } from './context.ts';

export type CustomerStatus = 'NEEDS_INFO' | 'PROCESSING' | 'ACCEPTED' | 'REJECTED';

export interface FieldSpec {
  type: 'string' | 'binary' | 'number' | 'date';
  description: string;
  choices?: string[];
  optional?: boolean;
}

/** SEP-9 fields the sandbox asks for. All data is fake; the hosted demo pre-fills it. */
export const BASE_FIELDS: Record<string, FieldSpec> = {
  first_name: { type: 'string', description: 'First or given name' },
  last_name: { type: 'string', description: 'Last or family name' },
  email_address: { type: 'string', description: 'Email address' },
};

export const BANK_FIELDS: Record<string, FieldSpec> = {
  bank_name: { type: 'string', description: 'Name of the (fake) bank' },
  bank_account_number: {
    type: 'string',
    description: 'Number identifying the (fake) bank account',
  },
};

/** Asked for on a second page when the needs_more_info scenario is active. */
export const EXTRA_FIELDS: Record<string, FieldSpec> = {
  address: { type: 'string', description: 'Full address on one line' },
  birth_date: { type: 'date', description: 'Date of birth, YYYY-MM-DD' },
};

export const FAKE_CUSTOMER: Record<string, string> = {
  first_name: 'Ada',
  last_name: 'Sandbox',
  email_address: 'ada@example.com',
  bank_name: 'Sandbox Bank',
  bank_account_number: '000123456789',
  address: '1 Test Street, Testville',
  birth_date: '1990-01-01',
};

export interface Customer {
  id: string;
  session: string;
  /** Base account, G... or C... */
  account: string;
  memo?: string;
  type: string;
  fields: Record<string, string>;
  /** Names of uploaded binary fields; contents are discarded. */
  files: string[];
  status: CustomerStatus;
  message?: string;
  /** Scenario that decided the outcome; fixed when the customer is first created. */
  outcome: CustomerOutcome;
  /** True once the needs_info second page has been requested at least once. */
  askedForMore: boolean;
  callback?: string;
  createdAt: number;
  updatedAt: number;
}

const key = (account: string, memo?: string) => (memo ? `${account}:${memo}` : account);

export function outcomeFor(scenario: ScenarioId): CustomerOutcome {
  return getScenario(scenario).customer ?? 'accept';
}

/** Fields still missing, given the customer's outcome. */
export function missingFields(
  c: Pick<Customer, 'fields' | 'files' | 'outcome' | 'askedForMore'>,
  kind?: 'deposit' | 'withdrawal',
): Record<string, FieldSpec> {
  const need: Record<string, FieldSpec> = { ...BASE_FIELDS, ...(kind ? BANK_FIELDS : {}) };
  if (c.outcome === 'needs_info' && c.askedForMore) Object.assign(need, EXTRA_FIELDS);
  const out: Record<string, FieldSpec> = {};
  for (const [k, v] of Object.entries(need))
    if (!v.optional && !c.fields[k] && !c.files.includes(k)) out[k] = v;
  return out;
}

export class Customers {
  private readonly ctx: Ctx;
  constructor(ctx: Ctx) {
    this.ctx = ctx;
  }

  async byId(id: string): Promise<Customer | undefined> {
    return this.ctx.store.get<Customer>('customers', id);
  }

  async find(account: string, memo?: string): Promise<Customer | undefined> {
    const idx = await this.ctx.store.get<{ id: string }>('customer_index', key(account, memo));
    return idx ? this.byId(idx.id) : undefined;
  }

  private decide(c: Customer): void {
    if (
      c.outcome === 'reject' &&
      Object.keys(missingFields({ ...c, askedForMore: false })).length === 0
    ) {
      c.status = 'REJECTED';
      c.message =
        'The customer did not pass the (simulated) review: sandbox scenario customer_rejected.';
      return;
    }
    if (
      c.outcome === 'needs_info' &&
      !c.askedForMore &&
      Object.keys(missingFields(c)).length === 0
    ) {
      c.askedForMore = true;
      c.message = 'The (simulated) review needs an address and a date of birth.';
    }
    if (Object.keys(missingFields(c)).length > 0) {
      c.status = 'NEEDS_INFO';
      return;
    }
    c.status = 'ACCEPTED';
    c.message = undefined;
  }

  /** Create or update a customer and recompute its status. */
  async upsert(input: {
    session: string;
    account: string;
    memo?: string;
    type?: string;
    id?: string;
    fields: Record<string, string>;
    files?: string[];
    scenario: ScenarioId;
  }): Promise<Customer> {
    const now = Date.now();
    let c = input.id ? await this.byId(input.id) : await this.find(input.account, input.memo);
    const before = c?.status;
    if (!c) {
      c = {
        id: randomUUID(),
        session: input.session,
        account: input.account,
        ...(input.memo ? { memo: input.memo } : {}),
        type: input.type ?? 'sep24',
        fields: {},
        files: [],
        status: 'NEEDS_INFO',
        outcome: outcomeFor(input.scenario),
        askedForMore: false,
        createdAt: now,
        updatedAt: now,
      };
      await this.ctx.store.put('customer_index', key(input.account, input.memo), input.session, {
        id: c.id,
      });
    }
    for (const [k, v] of Object.entries(input.fields)) if (v !== '') c.fields[k] = v;
    for (const f of input.files ?? []) if (!c.files.includes(f)) c.files.push(f);
    if (input.type) c.type = input.type;
    this.decide(c);
    c.updatedAt = now;
    await this.ctx.store.put('customers', c.id, c.session, c);
    if (before !== c.status) await this.notify(c);
    return c;
  }

  async setCallback(c: Customer, url: string): Promise<void> {
    c.callback = url;
    await this.ctx.store.put('customers', c.id, c.session, c);
  }

  async remove(c: Customer): Promise<void> {
    await this.ctx.store.delete('customers', c.id);
    await this.ctx.store.delete('customer_index', key(c.account, c.memo));
  }

  private async notify(c: Customer): Promise<void> {
    if (!c.callback) return;
    const { sendCallback } = await import('./callbacks.ts');
    const { isLocalDomain } = await import('./config.ts');
    const r = await sendCallback(
      this.ctx.keys.signing,
      c.callback,
      toSep12(c),
      isLocalDomain(this.ctx.config.homeDomain),
    );
    await this.ctx.recorder.note(c.session, 'callback', {
      customerId: c.id,
      kind: 'customer',
      ...r,
    });
  }
}

/** GET /customer body. */
export function toSep12(c: Customer, kind?: 'deposit' | 'withdrawal'): Record<string, unknown> {
  const provided: Record<string, unknown> = {};
  const all = { ...BASE_FIELDS, ...BANK_FIELDS, ...EXTRA_FIELDS };
  for (const k of Object.keys(c.fields)) {
    const spec = all[k];
    if (spec)
      provided[k] = {
        type: spec.type,
        description: spec.description,
        status: c.status === 'REJECTED' ? 'REJECTED' : 'ACCEPTED',
      };
  }
  const missing = c.status === 'NEEDS_INFO' ? missingFields(c, kind) : {};
  return {
    id: c.id,
    status: c.status,
    ...(Object.keys(missing).length ? { fields: missing } : {}),
    ...(Object.keys(provided).length ? { provided_fields: provided } : {}),
    ...(c.message ? { message: c.message } : {}),
  };
}
