import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { guardEvidence } from '../guards.js';
import type { BlogState, Claim } from '../state.js';
const schema = z.object({ claims: z.array(z.object({ id: z.string(), text: z.string(), sourceIds: z.array(z.string()), verdict: z.enum(['supported', 'partially_supported', 'unsupported']), evidenceQuote: z.string(), reason: z.string(), sectionId: z.string() })) });
export async function factCheck(state: BlogState) {
  const claims: Claim[] = [];
  for (const section of state.draft.sections) {
    const result = await jsonCall<z.infer<typeof schema>>('factchecker', 'Extract factual claims from this section and verify each against ONLY its cited sources. Quote source text exactly. Claims without citation are unsupported.', JSON.stringify({ sectionId: section.id, draft: section.markdown, sources: state.sources }), schema);
    claims.push(...result.claims.map((c) => ({ ...c, sectionId: section.id })));
  }
  const guarded = guardEvidence(claims, state.sources);
  const failures = guarded.filter((c) => c.verdict !== 'supported');
  const revisionCount = failures.length ? state.revisionCount + 1 : state.revisionCount;
  const capReached = failures.length > 0 && state.revisionCount >= Number(process.env.MAX_REVISIONS ?? 2);
  return { claims: guarded, revisionCount, reviewNotes: failures.map((c) => `${c.sectionId}: ${c.text} — ${c.reason}`), unresolvedClaims: capReached ? failures.map((c) => `${c.text} — ${c.reason}`) : state.unresolvedClaims };
}
