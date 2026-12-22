'use client';
import { api, storeSession, storedSession, type Info, type SessionView } from './api';

/** Hosted demo: make sure this browser has its own session. Local mode has a single session. */
export async function ensureSession(info: Info): Promise<SessionView> {
  if (info.hosted) {
    const s = storedSession();
    if (s) {
      try {
        return await api<SessionView>('/control/session');
      } catch {
        storeSession(null); // expired (24 h) or purged
      }
    }
    const created = await api<SessionView>('/control/sessions', { method: 'POST', session: false });
    storeSession({ id: created.id, token: created.token! });
    return created;
  }
  return api<SessionView>('/control/session');
}

/** The session this browser already has, or null on the hosted demo when it has none yet. */
export async function currentSession(info: Info): Promise<SessionView | null> {
  if (info.hosted && !storedSession()) return null;
  try {
    return await api<SessionView>('/control/session');
  } catch (e) {
    if (!info.hosted) throw e;
    storeSession(null);
    return null;
  }
}

export async function setScenario(
  info: Info,
  scenario: string,
  timeScale?: number,
): Promise<SessionView> {
  await ensureSession(info);
  return api<SessionView>('/control/scenario', {
    method: 'PUT',
    body: { scenario, ...(timeScale !== undefined ? { time_scale: timeScale } : {}) },
  });
}
