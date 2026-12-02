import { textCall } from '../llm.js';
import { citations, markUnresolved, wordCount } from '../guards.js';
import type { BlogState } from '../state.js';
export async function edit(state: BlogState) {
  const filtered = state.unresolvedClaims.length ? markUnresolved(state.draft.sections, state.claims) : { sections: state.draft.sections, unresolved: [] as string[] };
  let body = filtered.sections.map((s) => `## ${s.heading}\n\n${s.markdown}`).join('\n\n');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = citations(body);
    const candidate = await textCall('editor', 'Edit style and flow only for the target audience. Do not add facts or citations. Preserve all citation markers. Return only the full markdown body.', JSON.stringify({ brief: state.brief, draft: body, feedback: attempt ? `Must be ${state.brief.minWords}-${state.brief.maxWords} words; current count ${wordCount(body)}.` : '' }));
    const after = citations(candidate);
    body = after.every((id) => before.includes(id)) ? candidate : body;
    if (wordCount(body) >= state.brief.minWords && wordCount(body) <= state.brief.maxWords) break;
  }
  if (citations(body).some((id) => !citations(state.draft.sections.map((s) => s.markdown).join('\n')).includes(id))) throw new Error('Editor introduced a new citation');
  if (wordCount(body) < state.brief.minWords || wordCount(body) > state.brief.maxWords) throw new Error(`Editor could not meet word range (${wordCount(body)} words).`);
  return { finalPost: body, unresolvedClaims: filtered.unresolved };
}
