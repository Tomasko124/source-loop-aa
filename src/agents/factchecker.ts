import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { guardEvidence } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import type { BlogState, Claim } from '../state.js';
const schema = z.object({ claims: z.array(z.object({ id: z.string(), text: z.string(), sourceIds: z.array(z.string()), verdict: z.enum(['supported', 'partially_supported', 'unsupported']), evidenceQuote: z.string(), reason: z.string(), sectionId: z.string() })) });
export async function factCheck(state: BlogState) {
  const claims: Claim[] = [];
  for (const section of state.draft.sections) {
    const citedIds = [...new Set([...section.markdown.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]))];
    const citedSources = state.sources.filter((source) => citedIds.includes(source.id));
    const passages = selectChunks(section.markdown, citedSources, 4);
    const result = await jsonCall<z.infer<typeof schema>>('factchecker', await loadPrompt('factchecker'), JSON.stringify({ sectionId: section.id, draft: section.markdown, sourcePassages: passages.map(({ sourceId, text }) => ({ sourceId, text })) }), schema);
    claims.push(...result.claims.map((claim) => ({ ...claim, sectionId: section.id })));
  }
  const guarded = guardEvidence(claims, state.sources);
  const failures = guarded.filter((claim) => claim.verdict !== 'supported');
  const revisionCount = failures.length ? state.revisionCount + 1 : state.revisionCount;
  const capReached = failures.length > 0 && state.revisionCount >= Number(process.env.MAX_REVISIONS ?? 2);
  return { claims: guarded, revisionCount, reviewNotes: failures.map((claim) => `${claim.sectionId}: ${claim.text} — ${claim.reason}`), unresolvedClaims: capReached ? failures.map((claim) => `${claim.text} — ${claim.reason}`) : state.unresolvedClaims };
}
