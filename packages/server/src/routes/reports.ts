import {
  RULES,
  buildReport,
  failedRules,
  renderHtml,
  renderJUnit,
  type WalletReport,
} from '@anchor-sandbox/engine';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../context.ts';
import { badRequest, notFound, params } from '../http.ts';
import type { Session } from '../sessions.ts';
import { controlSession } from './control.ts';

export function reportLinks(ctx: Ctx, id: string) {
  const u = ctx.config.publicUrl;
  return {
    page: `${u}/report/${id}`,
    json: `${u}/api/reports/${id}.json`,
    html: `${u}/api/reports/${id}.html`,
    junit: `${u}/api/reports/${id}.xml`,
  };
}

/** Grade everything the session observed since its run started and store the report. */
export async function createReport(
  ctx: Ctx,
  session: Session,
  rules?: string[],
): Promise<WalletReport> {
  if (rules) {
    const unknown = rules.filter((r) => !RULES.some((x) => x.id === r));
    if (unknown.length) throw badRequest(`unknown rules: ${unknown.join(', ')}`);
  }
  const observations = await ctx.recorder.observations(session.id, session.runStartedAt);
  const report = buildReport({
    id: randomBytes(12).toString('base64url'),
    now: Date.now(),
    mode: ctx.config.mode,
    homeDomain: ctx.config.homeDomain,
    observations,
    scenarios: session.runScenarios,
    ...(rules ? { rules } : {}),
  });
  await ctx.store.put('reports', report.id, session.id, report);
  await ctx.recorder.note(session.id, 'report', { id: report.id, summary: report.summary });
  return report;
}

export async function reportRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.get('/control/rules', async () => ({
    rules: RULES.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      standard: r.standard,
      scenario: r.scenario ?? null,
      observable: r.observable,
    })),
  }));

  app.post('/control/reports', { config: { logged: true } }, async (req) => {
    const s = await controlSession(ctx, req);
    const p = params(req);
    const body = (req.body ?? {}) as { rules?: unknown; fail_on?: unknown };
    const list = (v: unknown, name: string): string[] | undefined => {
      if (v === undefined) return undefined;
      if (typeof v === 'string')
        return v
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v;
      throw badRequest(`${name} must be a list of rule ids`);
    };
    const rules = list(body.rules ?? p.rules, 'rules');
    const failOn = list(body.fail_on ?? p.fail_on, 'fail_on');
    const report = await createReport(ctx, s, rules);
    const failed = failedRules(report, failOn);
    return {
      report,
      links: reportLinks(ctx, report.id),
      failed: failed.map((r) => r.ruleId),
      ok: failed.length === 0,
    };
  });

  app.get('/control/reports', async (req) => {
    const s = await controlSession(ctx, req);
    const list = await ctx.store.list<WalletReport>('reports', s.id, 100);
    return {
      reports: list.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        summary: r.summary,
        links: reportLinks(ctx, r.id),
      })),
    };
  });

  // Reports are shared by link: the id is 96 random bits.
  app.get('/api/reports/:file', async (req, reply) => {
    const file = (req.params as { file: string }).file;
    const m = /^([A-Za-z0-9_-]{16})(?:\.(json|html|xml))?$/.exec(file);
    if (!m) throw notFound('report not found');
    const report = await ctx.store.get<WalletReport>('reports', m[1]!);
    if (!report)
      throw notFound(
        'report not found (hosted demo reports are deleted with their session after 24 hours)',
      );
    const fmt = m[2] ?? 'json';
    if (fmt === 'html') return reply.type('text/html; charset=utf-8').send(renderHtml(report));
    if (fmt === 'xml')
      return reply.type('application/xml; charset=utf-8').send(renderJUnit(report));
    return { report, links: reportLinks(ctx, report.id) };
  });
}
