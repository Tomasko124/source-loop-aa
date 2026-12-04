import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import path from 'node:path';
import { applySavedDecision, approvalSummary, isApprovalSlug, loadSavedDraft } from '../src/approval.js';

async function main() {
  const slug = process.argv[2] ?? '';
  if (!isApprovalSlug(slug)) throw new Error('Provide a valid slug: npm run approve -- <slug>');
  const directory = path.join('output', slug);
  const { state, post } = await loadSavedDraft(directory);
  const draftPath = path.join(directory, 'post.draft.md');
  console.log(`${approvalSummary(state)}\nDraft path: ${draftPath}`);
  if (!post) throw new Error(`Draft is empty: ${draftPath}`);
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let decision: 'approve' | 'reject';
  try {
    while (true) {
      const answer = (await rl.question('approve / reject: ')).trim().toLowerCase();
      if (answer === 'approve' || answer === 'reject') { decision = answer; break; }
    }
  } catch (error) {
    const reason = stdin.readableEnded || stdin.destroyed ? 'EOF' : error instanceof Error ? error.message : String(error);
    console.log(`Approval input was not received. The draft is saved at ${draftPath}.`);
    console.error(`Approval input ended: ${reason}`);
    return;
  } finally {
    rl.close();
  }
  await applySavedDecision(directory, decision);
  console.log(decision === 'approve' ? `Approved. Published post: ${path.join(directory, 'post.md')}` : 'Rejected. The draft remains saved.');
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
