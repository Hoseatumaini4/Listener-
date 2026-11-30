// Database reads shared by the pipeline and the API.
import { HttpError } from './http.js';
import { effectivePlan } from './plans.js';

const PAGE = 1000;

export async function getSession(db, id) {
  const [row] = await db.select('sessions', { id: `eq.${id}`, select: '*' });
  if (!row) throw new HttpError(404, 'Session not found.');
  return row;
}

export async function allSegments(db, sessionId, select = 'seq,started_ms,duration_ms,transcript,status,audio_path') {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await db.select('segments', { session_id: `eq.${sessionId}`, select, order: 'seq.asc', limit: String(PAGE), offset: String(offset) });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

export async function storedSummaries(db, sessionId, lang, select = 'level,idx,start_min,end_min,sig,content') {
  return db.select('summaries', { session_id: `eq.${sessionId}`, lang: `eq.${lang}`, select, order: 'level.asc,idx.asc', limit: '1000' });
}

/** The user's plan and how much of the 30-day allowance is used. */
export async function loadAccount(db, config, user) {
  const [row] = await db.select('account_plans', { user_id: `eq.${user.id}`, select: 'plan,valid_until' });
  const [u] = await db.rpc('usage_last_30_days');
  return {
    ...effectivePlan(config.plans, row),
    usage: { audioSeconds: Number(u?.audio_seconds || 0), llmCalls: Number(u?.llm_calls || 0) },
  };
}

export function assertAudioAllowance(account, seconds) {
  const limit = account.plan.minutes * 60;
  if (account.usage.audioSeconds + seconds > limit) {
    throw new HttpError(402, `You have used the ${account.plan.minutes} audio minutes of the ${account.plan.name} plan for the last 30 days. Your recording stays on this device. Upgrade, or wait for minutes to free up, then press Retry.`, { quota: 'audio', upgrade: true });
  }
}

export function aiStepsLeft(account) {
  return Math.max(0, account.plan.llmCalls - account.usage.llmCalls);
}

export function assertAiAllowance(account, needed = 1) {
  if (aiStepsLeft(account) < needed) {
    throw new HttpError(402, `The ${account.plan.llmCalls} AI steps of the ${account.plan.name} plan are used up for the last 30 days. Everything finished so far is saved. Upgrade to continue.`, { quota: 'ai', upgrade: true });
  }
}
