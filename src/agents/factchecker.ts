import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { deduplicateClaims, guardEvidence } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import type { BlogState, Claim } from '../state.js';
const schema = z.object({ claims: z.array(z.object({ id: z.string(), text: z.string(), sourceIds: z.array(z.string()), verdict: z.enum(['supported', 'partially_supported', 'unsupported']), evidenceQuote: z.string(), reason: z.string(), sectionId: z.string() })) });
const quoteGuardReason = 'Evidence quote was not found in the cited source.';
export async function factCheck(state: BlogState) {
  const claims: Claim[] = [];
  const basePrompt = await loadPrompt('factchecker');
  for (const section of state.draft.sections) {
    const citedIds = [...new Set([...section.markdown.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]))];
    const citedSources = state.sources.filter((source) => citedIds.includes(source.id));
    const passages = selectChunks(section.markdown, citedSources, 4);
    const sourcePassages = passages.map(({ sourceId, text }) => ({ sourceId, text }));
    const user = JSON.stringify({ sectionId: section.id, draft: section.markdown, sourcePassages });
    const result = await jsonCall<z.infer<typeof schema>>('factchecker', basePrompt, user, schema);
    for (const modelClaim of result.claims) {
      let claim: Claim = { ...modelClaim, sectionId: section.id };
      const checked = guardEvidence([claim], state.sources)[0];
      if (checked.verdict === 'unsupported' && checked.reason === quoteGuardReason && modelClaim.verdict !== 'unsupported') {
        const retryPrompt = `${basePrompt}\n\nQuote-guard retry: re-check this single claim. Return one exact source sentence copied from the supplied passage without its bracketed citation markers. Do not paraphrase. If no exact sentence supports it, use verdict unsupported and evidenceQuote an empty string.`;
        const retry = await jsonCall<z.infer<typeof schema>>('factchecker', retryPrompt, JSON.stringify({ task: 'Repair the evidence quote for this claim only.', claim: modelClaim, sourcePassages }), schema);
        const retried = retry.claims.find((candidate) => candidate.id === modelClaim.id) ?? retry.claims[0];
        if (retried) claim = { ...retried, sectionId: section.id };
      }
      claims.push(claim);
    }
  }
  const guarded = deduplicateClaims(guardEvidence(claims, state.sources));
  const failures = deduplicateClaims(guarded.filter((claim) => claim.verdict !== 'supported'));
  const revisionCount = failures.length ? state.revisionCount + 1 : state.revisionCount;
  const capReached = failures.length > 0 && state.revisionCount >= Number(process.env.MAX_REVISIONS ?? 2);
  return {
    claims: guarded,
    revisionCount,
    reviewNotes: failures.map((claim) => `${claim.sectionId}: ${claim.text} — ${claim.reason}`),
    unresolvedClaims: capReached ? failures.map((claim) => `${claim.text} — ${claim.reason}`) : [],
  };
}
