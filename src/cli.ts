import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { requestApproval } from './approval.js';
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
    const citationErrors = validateCitations(post, state.sources);
    if (citationErrors.length) {
      await saveState(outputDir, state);
      throw new Error(`Citation validation failed: ${citationErrors.join('; ')}`);
    }
    await saveState(outputDir, state);
    console.log(`Title: ${state.seo.title}\nDescription: ${state.seo.metaDescription}\nWord count: ${wordCount(state.finalPost)}\nUnresolved claims:\n${state.unresolvedClaims.length ? state.unresolvedClaims.map((claim) => `- ${claim}`).join('\n') : '- none'}\nRemoved sentences:\n${state.removedClaims.length ? state.removedClaims.map((claim) => `- ${claim.sentence} — ${claim.reason}`).join('\n') : '- none'}\nWarnings:\n${state.warnings.length ? state.warnings.map((warning) => `- ${warning}`).join('\n') : '- none'}\nPost path: ${outputDir}/post.md`);
    if (!autoApprove && !stdin.isTTY) {
      console.error('No interactive input; rerun with --auto-approve or in a terminal.');
      throw new Error('Approval requires an interactive terminal.');
    }
    let decision: 'approve' | 'reject' | 'revise' = 'approve';
    let feedback = '';
    if (!autoApprove) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      const approval = await requestApproval((prompt) => rl.question(prompt), state.unresolvedClaims, state.warnings, state.removedClaims.length);
      decision = approval.decision; feedback = approval.feedback; rl.close();
    }
    if (decision === 'approve' || autoApprove) {
      state.approval = 'approved'; await writeFile(`${outputDir}/post.md`, post);
    } else {
      state.approval = 'rejected';
      if (decision === 'revise') state.reviewNotes.push(`Approval feedback for a subsequent run: ${feedback}`);
    }
    await saveState(outputDir, state);
    console.log(`Run trace: ${trace.directory}/trace.md`);
  } catch (error) {
    await saveState(outputDir, state);
    console.error(`State saved to ${outputDir}/state.json; trace saved to ${trace.directory}/`);
    throw error;
  }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
