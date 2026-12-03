import { normalizeForMatch, splitSentences, wordCount } from '../guards.js';
import type { BlogState, DraftSection, RemovedClaim } from '../state.js';
import { factCheck } from './factchecker.js';

export async function removeUnsupportedAtCap(state: BlogState) {
  const removed: RemovedClaim[] = [...state.removedClaims];
  const unresolved: string[] = [];
  const sections = state.draft.sections.map((section) => {
    let body = section.markdown;
    for (const claim of state.claims.filter((item) => item.sectionId === section.id && item.verdict !== 'supported')) {
      const target = splitSentences(body).find((sentence) => normalizeForMatch(sentence) === normalizeForMatch(claim.text));
      if (!target) continue;
      const remaining = splitSentences(body).filter((sentence) => sentence !== target).join(' ');
      if (wordCount(remaining) < 60) {
        unresolved.push(`${claim.text} — ${claim.reason}`);
        body = `> **Unverified claim:** ${claim.text} (${claim.reason})\n\n${body}`;
      } else {
        body = remaining;
        removed.push({ sectionId: section.id, sentence: claim.text, reason: claim.reason });
      }
    }
    return { ...section, markdown: body };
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
  if (!failed.size) return {};
  const sections = edited.map((section) => failed.has(section.id) ? baseline.find((item) => item.id === section.id) ?? section : section);
  return {
    draft: { sections },
    editedDraft: { sections },
    finalPost: sections.map((section) => `## ${section.heading}\n\n${section.markdown}`).join('\n\n'),
    warnings: [...state.warnings, ...[...failed].map((id) => `Editor changes in section "${id}" failed final verification; restored pre-edit text.`)],
  };
}
