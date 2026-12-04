import { normalizeForMatch, splitSentences, wordCount } from '../guards.js';
import type { BlogState, DraftSection, RemovedClaim } from '../state.js';
import { factCheck } from './factchecker.js';

export async function removeUnsupportedAtCap(state: BlogState) {
  const removed: RemovedClaim[] = [...state.removedClaims];
  const unresolved: string[] = [];
  const sections = state.draft.sections.map((section) => {
    let body = section.markdown.split('\n').filter((line) => !line.startsWith('> **Unverified claim:**')).join('\n').trimStart();
    let markerLines = Array.from(new Set(section.markdown.split('\n').filter((line) => line.startsWith('> **Unverified claim:**'))));
    for (const claim of state.claims.filter((item) => item.sectionId === section.id && item.verdict !== 'supported')) {
      const sentences = splitSentences(body);
      const target = sentences.find((sentence) => normalizeForMatch(sentence) === normalizeForMatch(claim.text));
      const remaining = target ? sentences.filter((sentence) => sentence !== target).join(' ') : body;
      const marker = `> **Unverified claim:** ${claim.text} (${claim.reason})`;
      if (target && wordCount(remaining) >= 60) {
        body = remaining;
        markerLines = markerLines.filter((line) => line !== marker);
        removed.push({ sectionId: section.id, sentence: claim.text, reason: claim.reason });
        continue;
      }
      unresolved.push(`${claim.text} — ${claim.reason}`);
      if (!markerLines.includes(marker)) markerLines.push(marker);
    }
    return { ...section, markdown: [...markerLines, body].filter(Boolean).join('\n\n') };
  });
  return {
    draft: { sections },
    removedClaims: [...new Map(removed.map((claim) => [normalizeForMatch(claim.sentence), claim])).values()],
    unresolvedClaims: [...new Map(unresolved.map((item) => [normalizeForMatch(item.split(' — ')[0]), item])).values()],
  };
}

export async function verifyEditedSections(state: BlogState) {
  const baseline = state.editorBaseline;
  const edited = state.editedDraft.sections;
  const changed: DraftSection[] = edited.flatMap((section) => {
    const before = baseline.find((item) => item.id === section.id);
    if (!before) return [section];
    const oldSentences = new Set(splitSentences(before.markdown).map((sentence) => sentence.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()));
    const changedSentences = splitSentences(section.markdown).filter((sentence) => !oldSentences.has(sentence.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()));
    return changedSentences.length ? [{ ...section, markdown: changedSentences.join(' ') }] : [];
  });
  if (!changed.length) return {};
  const result = await factCheck({ ...state, draft: { sections: changed } });
  const failed = new Set(result.claims.filter((claim) => claim.verdict !== 'supported').map((claim) => claim.sectionId));
  const checkedSections = new Map(result.draft.sections.map((section) => [section.id, section]));
  const sections = edited.map((section) => {
    if (failed.has(section.id)) return baseline.find((item) => item.id === section.id) ?? section;
    const originalChanged = changed.find((item) => item.id === section.id);
    const checked = checkedSections.get(section.id);
    if (!originalChanged || !checked) return section;
    let markdown = section.markdown;
    const originalSentences = splitSentences(originalChanged.markdown);
    const checkedSentences = splitSentences(checked.markdown);
    originalSentences.forEach((sentence, index) => { markdown = markdown.replace(sentence, checkedSentences[index] ?? sentence); });
    return { ...section, markdown };
  });
  const warnings = failed.size
    ? [...state.warnings, ...[...failed].map((id) => `Editor changes in section "${id}" failed final verification; restored pre-edit text.`)]
    : state.warnings;
  return {
    draft: { sections },
    editedDraft: { sections },
    finalPost: sections.map((section) => `## ${section.heading}\n\n${section.markdown}`).join('\n\n'),
    warnings,
  };
}
