import { textCall } from '../llm.js';
import { citations, cleanEditorSection, markUnresolved, restoreUnverifiedMarkers, splitSentences, wordCount } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import type { BlogState, DraftSection } from '../state.js';
export async function edit(state: BlogState) {
  const originalCitations = citations(state.draft.sections.map((section) => section.markdown).join('\n'));
  const sectionTarget = ((state.brief.minWords + state.brief.maxWords) / 2) / Math.max(state.draft.sections.length, 1);
  const sectionMin = Math.floor(sectionTarget * 0.85);
  const sectionMax = Math.ceil(sectionTarget * 1.15);
  const editedSections: DraftSection[] = state.draft.sections.map((section) => {
    const markers = section.markdown.split('\n').filter((line) => line.startsWith('> **Unverified claim:**'));
    return { ...section, markdown: [...markers, cleanEditorSection(section.markdown)].filter(Boolean).join('\n\n') };
  });
  for (let index = 0; index < editedSections.length; index += 1) {
    const section = editedSections[index];
    const candidate = await textCall('editor', await loadPrompt('editor'), JSON.stringify({
      audience: state.brief.audience,
      tone: state.brief.tone,
      sectionHeading: section.heading,
      sectionBody: cleanEditorSection(section.markdown),
      targetWords: sectionTarget,
      allowedWordRange: `${sectionMin}-${sectionMax}`,
      instructions: 'Return ONLY the revised section body. Do not write a heading, preface, closing remarks, word-count statements, or unverified-claim markers.',
    }));
    const cleaned = cleanEditorSection(candidate);
    const safeCitations = citations(cleaned).every((id) => originalCitations.includes(id));
    const currentBody = cleanEditorSection(section.markdown);
    const markers = section.markdown.split('\n').filter((line) => line.startsWith('> **Unverified claim:**'));
    const currentCount = wordCount(currentBody);
    const candidateCount = wordCount(cleaned);
    const otherSectionWords = editedSections.reduce((total, item, itemIndex) => total + (itemIndex === index ? 0 : wordCount(item.markdown)), 0);
    const staysAtMinimum = otherSectionWords + candidateCount >= state.brief.minWords || otherSectionWords + currentCount < state.brief.minWords && candidateCount >= currentCount;
    const staysInBand = candidateCount >= sectionMin && candidateCount <= sectionMax;
    if (safeCitations && staysInBand && staysAtMinimum) editedSections[index] = { ...section, markdown: [...markers, cleaned].filter(Boolean).join('\n\n') };
  }
  let body = editedSections.map((section) => `## ${section.heading}\n\n${section.markdown}`).join('\n\n');
  const marked = { sections: editedSections, unresolved: state.unresolvedClaims };
  body = marked.sections.map((section) => `## ${section.heading}\n\n${section.markdown}`).join('\n\n');
  body = restoreUnverifiedMarkers(body, marked.sections);
  const finalCount = wordCount(body);
  const warnings = finalCount < state.brief.minWords || finalCount > state.brief.maxWords
    ? [...state.warnings, `Final word count ${finalCount} is outside requested range ${state.brief.minWords}-${state.brief.maxWords} after expansion and editing.`]
    : state.warnings;
  for (const section of marked.sections) {
    const count = wordCount(section.markdown);
    if (count < sectionMin || count > sectionMax) warnings.push(`Section "${section.heading}" has ${count} words outside its ${sectionMin}-${sectionMax} target band.`);
  }
  if (citations(body).some((id) => !originalCitations.includes(id))) throw new Error('Editor introduced a new citation');
  return { finalPost: body, unresolvedClaims: marked.unresolved, warnings, editorBaseline: state.draft.sections, editedDraft: { sections: editedSections } };
}
