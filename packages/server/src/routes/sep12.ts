import { StrKey, extractBaseAddress } from '@stellar/stellar-sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Ctx } from '../context.ts';
import { BANK_FIELDS, BASE_FIELDS, Customers, EXTRA_FIELDS, toSep12 } from '../customers.ts';
import {
  HttpError,
  authenticate,
  badRequest,
  notFound,
  params,
  sessionOf,
  type Authenticated,
} from '../http.ts';

const KNOWN = new Set([
  ...Object.keys(BASE_FIELDS),
  ...Object.keys(BANK_FIELDS),
  ...Object.keys(EXTRA_FIELDS),
]);
const BINARY = new Set([
  'photo_id_front',
  'photo_id_back',
  'notary_approval_of_photo_id',
  'photo_proof_residence',
  'proof_of_income',
  'proof_of_liveness',
]);
const CONTROL = new Set(['id', 'account', 'memo', 'memo_type', 'type', 'transaction_id', 'lang']);

/** Who a SEP-12 request is about: the authenticated account, optionally with a memo (shared accounts). */
function subject(
  auth: Authenticated,
  p: Record<string, string | undefined>,
): { account: string; memo?: string } {
  if (p.account && extractBaseAddress(p.account) !== auth.base)
    throw new HttpError(403, 'account does not match the authenticated account');
  if (p.memo_type && p.memo_type !== 'id') throw badRequest('memo_type must be id');
  if (auth.memo && p.memo && p.memo !== auth.memo)
    throw new HttpError(403, 'memo does not match the authenticated memo');
  if (p.memo && !/^\d{1,20}$/.test(p.memo))
    throw badRequest('memo must be an unsigned 64-bit integer');
  const memo =
    auth.memo ??
    p.memo ??
    (StrKey.isValidMed25519PublicKey(auth.account) ? auth.account : undefined);
  return { account: auth.base, ...(memo ? { memo } : {}) };
}

export async function sep12Routes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const customers = new Customers(ctx);

  async function resolve(
    req: FastifyRequest,
    auth: Authenticated,
    p: Record<string, string | undefined>,
  ) {
    if (p.id) {
      const c = await customers.byId(p.id);
      if (!c || c.account !== auth.base) throw notFound('customer not found');
      return c;
    }
    const s = subject(auth, p);
    return customers.find(s.account, s.memo);
  }

  app.get('/sep12/customer', { config: { sep: true } }, async (req) => {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    const c = await resolve(req, auth, p);
    if (!c) return { status: 'NEEDS_INFO', fields: { ...BASE_FIELDS } };
    return toSep12(c);
  });

  app.put('/sep12/customer', { config: { sep: true } }, async (req, reply) => {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    const session = sessionOf(req);
    const existing = await resolve(req, auth, p);
    const fields: Record<string, string> = {};
    const unknown: string[] = [];
    for (const [k, v] of Object.entries(p)) {
      if (CONTROL.has(k) || v === undefined) continue;
      if (KNOWN.has(k)) fields[k] = v.trim().slice(0, 200);
      else unknown.push(k);
    }
    const files: string[] = [];
    const body = (req.body ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(body)) {
      if (Buffer.isBuffer(v) || (Array.isArray(v) && v.some((x) => Buffer.isBuffer(x)))) {
        if (!BINARY.has(k)) unknown.push(k);
        else files.push(k);
      }
    }
    if (unknown.length) throw badRequest(`unknown fields: ${unknown.join(', ')}`);
    if (fields.email_address && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email_address))
      throw badRequest('email_address is not an email address');
    if (fields.birth_date && !/^\d{4}-\d{2}-\d{2}$/.test(fields.birth_date))
      throw badRequest('birth_date must be YYYY-MM-DD');
    const s = subject(auth, p);
    const c = await customers.upsert({
      session: session.id,
      account: s.account,
      ...(s.memo ? { memo: s.memo } : {}),
      ...(p.type ? { type: p.type } : {}),
      ...(existing ? { id: existing.id } : {}),
      fields,
      files,
      scenario: session.config.scenario,
    });
    return reply.code(202).send({ id: c.id });
  });

  app.put('/sep12/customer/callback', { config: { sep: true } }, async (req) => {
    const auth = await authenticate(ctx, req);
    const p = params(req);
    if (!p.url) throw badRequest('url is required');
    try {
      const u = new URL(p.url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    } catch {
      throw badRequest('url must be an http(s) URL');
    }
    const c = await resolve(req, auth, p);
    if (!c) throw notFound('customer not found; PUT /customer first');
    await customers.setCallback(c, p.url);
    return {};
  });

  app.delete('/sep12/customer/:account', { config: { sep: true } }, async (req) => {
    const auth = await authenticate(ctx, req);
    const account = (req.params as { account: string }).account;
    const p = params(req);
    const c = await resolve(req, auth, { ...p, account });
    if (!c) throw notFound('customer not found');
    await customers.remove(c);
    return {};
  });
}
