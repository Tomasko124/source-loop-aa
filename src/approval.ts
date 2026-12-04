import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { wordCount } from './guards.js';
import type { BlogState } from './state.js';

export type Approval = { decision: 'approve' | 'reject' | 'revise'; feedback: string };
export function parseApproval(input: string): Approval | undefined {
  const value = input.trim();
  if (!value) return undefined;
  if (/^approve$/i.test(value)) return { decision: 'approve', feedback: '' };
  if (/^reject$/i.test(value)) return { decision: 'reject', feedback: '' };
  const revise = value.match(/^revise(?:\s+([\s\S]*))?$/i);
  return revise ? { decision: 'revise', feedback: revise[1]?.trim() ?? '' } : undefined;
}
export async function requestApproval(ask: (prompt: string) => Promise<string>, unresolved: string[], warnings: string[], removedCount = 0): Promise<Approval> {
  const context = `Unresolved claims: ${unresolved.join(' | ') || 'none'}\nSentences removed: ${removedCount}\nWarnings: ${warnings.join(' | ') || 'none'}\n`;
  let invalid = false;
  while (true) {
    const prefix = invalid ? 'Please enter approve, reject, or revise followed by optional feedback.\n' : '';
    const parsed = parseApproval(await ask(`${prefix}Approve / reject / revise [feedback]?\n${context}`));
    if (parsed) return parsed;
    invalid = true;
  }
}

export async function saveDraft(directory: string, state: BlogState, post: string) {
  await mkdir(directory, { recursive: true });
  const draftPath = path.join(directory, 'post.draft.md');
  await writeFile(draftPath, post);
  await writeFile(path.join(directory, 'state.json'), JSON.stringify(state, null, 2));
  return draftPath;
}

export async function requestApprovalSafely(
  ask: (prompt: string) => Promise<string>,
  unresolved: string[],
  warnings: string[],
  removedCount: number,
  inputEnded: () => boolean,
  onFailure: (reason: string) => Promise<void>,
): Promise<Approval | undefined> {
  try {
    return await requestApproval(ask, unresolved, warnings, removedCount);
  } catch (error) {
    const reason = inputEnded() ? 'EOF' : `error: ${error instanceof Error ? error.message : String(error)}`;
    await onFailure(reason);
    return undefined;
  }
}

export function approvalPromptFailureMessage(draftPath: string, slug: string) {
  return `Approval input was not received. The draft is saved at ${draftPath}. Run: npm run approve -- ${slug}`;
}
export function isApprovalSlug(value: string) { return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value); }
export async function askSavedDecision(ask: (prompt: string) => Promise<string>): Promise<'approve' | 'reject'> {
  while (true) {
    const answer = (await ask('approve / reject: ')).trim().toLowerCase();
    if (answer === 'approve' || answer === 'reject') return answer;
  }
}

export function approvalSummary(state: BlogState) {
  return `Title: ${state.seo.title}\nWord count: ${wordCount(state.finalPost)}\nRemoved sentences: ${state.removedClaims.length}\nUnresolved claims: ${state.unresolvedClaims.length}\nWarnings: ${state.warnings.length ? state.warnings.join(' | ') : 'none'}`;
}
export async function loadSavedDraft(directory: string) {
  const state = JSON.parse(await readFile(path.join(directory, 'state.json'), 'utf8')) as BlogState;
  const post = await readFile(path.join(directory, 'post.draft.md'), 'utf8');
  return { state, post };
}
export async function applySavedDecision(directory: string, decision: 'approve' | 'reject') {
  const statePath = path.join(directory, 'state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8')) as BlogState;
  if (decision === 'approve') await copyFile(path.join(directory, 'post.draft.md'), path.join(directory, 'post.md'));
  state.approval = decision === 'approve' ? 'approved' : 'rejected';
  await writeFile(statePath, JSON.stringify(state, null, 2));
  return state;
}