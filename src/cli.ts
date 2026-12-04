import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { approvalPromptFailureMessage, requestApprovalSafely, saveDraft } from './approval.js';
import { buildGraph } from './graph.js';
import { LocalTrace } from './trace.js';
import { assemblePost, validateCitations, wordCount } from './guards.js';
import type { BlogState } from './state.js';

function arg(name: string, fallback = '') { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] ?? '' : fallback; }
function words(value: string) { const [min, max] = value.split('-').map(Number); if (!min || !max || min > max) throw new Error('--words must be MIN-MAX'); return { minWords: min, maxWords: max }; }
async function saveState(directory: string, state: BlogState) {
  await mkdir(directory, { recursive: true });
  await writeFile(`${directory}/state.json`, JSON.stringify(state, null, 2));
}
async function main() {
  const topic = arg('topic'); if (!topic) throw new Error('Provide --topic "..."');
  const brief = { audience: arg('audience', 'general readers'), tone: arg('tone', 'clear and engaging'), ...words(arg('words', '800-1000')) };
  const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
  const autoApprove = process.argv.includes('--auto-approve'); const trace = new LocalTrace(runId);
  const state: BlogState = { topic, brief, sources: [], researchNotes: [], outline: { sections: [] }, draft: { sections: [] }, claims: [], reviewNotes: [], revisionCount: 0, finalPost: '', seo: { title: '', metaDescription: '', slug: '', tags: [] }, approval: 'pending', runId, seedUnsupportedClaim: process.argv.includes('--seed-unsupported-claim'), unresolvedClaims: [], autoApprove, warnings: [], expansionRounds: 0, expansionComplete: false, removedClaims: [], editorBaseline: [], editedDraft: { sections: [] } };
  if (!autoApprove) console.log('Please do not press keys while SourceLoop is running. It will ask for approval after the pipeline completes.');
  let outputDir = `output/${runId}`;
  try {
    Object.assign(state, await buildGraph(trace).invoke(state as never));
    outputDir = `output/${state.seo.slug || runId}`;
    const post = assemblePost(state);
    const draftPath = await saveDraft(outputDir, state, post);
    console.log(`Title: ${state.seo.title}\nDescription: ${state.seo.metaDescription}\nWord count: ${wordCount(state.finalPost)}\nUnresolved claims:\n${state.unresolvedClaims.length ? state.unresolvedClaims.map((claim) => `- ${claim}`).join('\n') : '- none'}\nRemoved sentences:\n${state.removedClaims.length ? state.removedClaims.map((claim) => `- ${claim.sentence} — ${claim.reason}`).join('\n') : '- none'}\nWarnings:\n${state.warnings.length ? state.warnings.map((warning) => `- ${warning}`).join('\n') : '- none'}\nDraft path: ${draftPath}`);
    const citationErrors = validateCitations(post, state.sources);
    if (citationErrors.length) throw new Error(`Citation validation failed: ${citationErrors.join('; ')}`);
    if (autoApprove) {
      await copyFile(draftPath, `${outputDir}/post.md`);
      state.approval = 'approved';
      await saveState(outputDir, state);
    } else {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      const approval = await requestApprovalSafely(
        (prompt) => rl.question(prompt),
        state.unresolvedClaims,
        state.warnings,
        state.removedClaims.length,
        () => stdin.readableEnded || stdin.destroyed,
        async (reason) => {
          console.log(approvalPromptFailureMessage(draftPath, state.seo.slug || runId));
          const time = new Date().toISOString();
          try {
            await trace.record({ node: 'approval_input', role: 'system', status: 'error', error: reason, start: time, end: time, durationMs: 0, inputKeys: [], summary: `Approval input failed: ${reason}`, loopIteration: state.revisionCount });
          } catch (traceError) {
            console.error(`Could not record approval input failure: ${traceError instanceof Error ? traceError.message : String(traceError)}`);
          }
        },
      );
      rl.close();
      if (!approval) {
        process.exitCode = 0;
        return;
      }
      if (approval.decision === 'approve') {
        await copyFile(draftPath, `${outputDir}/post.md`);
        state.approval = 'approved';
      } else {
        state.approval = 'rejected';
        if (approval.decision === 'revise') state.reviewNotes.push(`Approval feedback for a subsequent run: ${approval.feedback}`);
      }
      await saveState(outputDir, state);
    }
    console.log(`Run trace: ${trace.directory}/trace.md`);
  } catch (error) {
    await saveState(outputDir, state);
    console.error(`State saved to ${outputDir}/state.json; trace saved to ${trace.directory}/`);
    throw error;
  }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
