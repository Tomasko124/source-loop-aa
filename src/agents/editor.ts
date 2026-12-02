import { textCall } from '../llm.js';
import { citations, markUnresolved, restoreUnverifiedMarkers, wordCount } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import type { BlogState } from '../state.js';
export async function edit(state: BlogState) {
  const atCap = state.revisionCount >= Number(process.env.MAX_REVISIONS ?? 2) && state.claims.some((claim) => claim.verdict !== 'supported');
  const marked = atCap ? markUnresolved(state.draft.sections, state.claims) : { sections: state.draft.sections, unresolved: [] as string[] };
  let body = marked.sections.map((section) => `## ${section.heading}\n\n${section.markdown}`).join('\n\n');
  const originalCitations = citations(body);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const candidate = await textCall('editor', await loadPrompt('editor'), JSON.stringify({ brief: state.brief, draft: body, feedback: attempt ? `Must be ${state.brief.minWords}-${state.brief.maxWords} words; current count ${wordCount(body)}.` : '' }));
    const candidateCitations = citations(candidate);
    if (candidateCitations.every((id) => originalCitations.includes(id))) body = candidate;
    body = restoreUnverifiedMarkers(body, marked.sections);
    if (wordCount(body) >= state.brief.minWords && wordCount(body) <= state.brief.maxWords) break;
  }
  if (citations(body).some((id) => !citations(state.draft.sections.map((section) => section.markdown).join('\n')).includes(id))) throw new Error('Editor introduced a new citation');
  const warnings = wordCount(body) < state.brief.minWords || wordCount(body) > state.brief.maxWords ? [`Editor word count ${wordCount(body)} is outside requested range ${state.brief.minWords}-${state.brief.maxWords}.`] : [];
  return { finalPost: body, unresolvedClaims: marked.unresolved, warnings };
}
