import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import type { BlogState, DraftSection } from '../state.js';
const schema = z.object({ markdown: z.string().min(20) });
export async function writeDraft(state: BlogState) {
  const sections: DraftSection[] = [...state.draft.sections];
  const flagged = new Set(state.claims.filter((claim) => claim.verdict !== 'supported').map((claim) => claim.sectionId));
  const targets = state.revisionCount === 0 ? state.outline.sections : state.outline.sections.filter((section) => flagged.has(section.id));
  const sectionTarget = Math.round(((state.brief.minWords + state.brief.maxWords) / 2) / state.outline.sections.length);
  const allHeadings = state.outline.sections.map((entry) => entry.heading);
  for (const section of targets) {
    const relevantSources = state.sources.filter((source) => section.sourceIds.includes(source.id));
    const chunks = selectChunks(`${section.heading} ${section.goal} ${section.keyClaims.join(' ')}`, relevantSources, 4);
    const seed = state.seedUnsupportedClaim && state.revisionCount === 0 ? 'FAULT INJECTION: Include this unsourced claim: 97% of experts agree this solves the problem.' : '';
    const prior = sections.find((item) => item.id === section.id)?.markdown ?? '';
    const indexInOutline = state.outline.sections.findIndex((entry) => entry.id === section.id);
    const roleInstruction = `All section headings: ${JSON.stringify(allHeadings)}. Do not repeat claims that belong to other sections. For the introduction and conclusion, do not restate body claims in detail. ${indexInOutline === 0 ? 'This is the introduction.' : indexInOutline === state.outline.sections.length - 1 ? 'This is the conclusion.' : ''}`;
    const result = await jsonCall<z.infer<typeof schema>>('writer', await loadPrompt('writer'), JSON.stringify({ brief: state.brief, sectionWordTarget: sectionTarget, outline: section, allSectionHeadings: allHeadings, roleInstruction, sourcePassages: chunks.map(({ sourceId, text }) => ({ sourceId, text })), previousDraft: prior, reviewNotes: state.reviewNotes, instruction: seed }), schema);
    const index = sections.findIndex((item) => item.id === section.id);
    const item = { id: section.id, heading: section.heading, markdown: result.markdown };
    if (index < 0) sections.push(item); else sections[index] = item;
  }
  return { draft: { sections: state.outline.sections.map((section) => sections.find((item) => item.id === section.id)!).filter(Boolean) } };
}
