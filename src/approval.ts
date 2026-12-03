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
