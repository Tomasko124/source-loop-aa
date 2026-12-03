import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import { normalizeForMatch, parseCitations, splitSentences, wordCount } from '../guards.js';
import type { BlogState, DraftSection } from '../state.js';

const schema = z.object({ markdown: z.string().min(20) });

export async function writeDraft(state: BlogState) {
  const sections: DraftSection[] = [...state.draft.sections];
  const flagged = new Set(state.claims.filter((claim) => claim.verdict !== 'supported').map((claim) => claim.sectionId));
  const targets = state.revisionCount === 0 ? state.outline.sections : state.outline.sections.filter((section) => flagged.has(section.id));
  const sectionTarget = Math.round(((state.brief.minWords + state.brief.maxWords) / 2) / Math.max(state.outline.sections.length, 1));
  for (const section of targets) {
    const sources = state.sources.filter((source) => section.sourceIds.includes(source.id));
    const chunks = selectChunks(`${section.heading} ${section.goal} ${section.keyClaims.join(' ')}`, sources, 4);
    const previousDraft = sections.find((item) => item.id === section.id)?.markdown ?? '';
    const result = await jsonCall<z.infer<typeof schema>>('writer', await loadPrompt('writer'), JSON.stringify({ brief: state.brief, sectionWordTarget: sectionTarget, outline: section, sourcePassages: chunks.map(({ sourceId, text }) => ({ sourceId, text })), previousDraft, reviewNotes: state.reviewNotes }), schema);
    const index = sections.findIndex((item) => item.id === section.id);
    const item = { id: section.id, heading: section.heading, markdown: result.markdown };
    if (index < 0) sections.push(item); else sections[index] = item;
  }
  return { draft: { sections: state.outline.sections.map((section) => sections.find((item) => item.id === section.id)!).filter(Boolean) } };
}

export function findCrossSectionDuplicates(sections: DraftSection[]) {
  const seen = new Set<string>();
  const duplicates: { sectionId: string; sentence: string }[] = [];
  for (const section of sections) {
    for (const sentence of splitSentences(section.markdown)) {
      const key = normalizeForMatch(sentence);
      if (key && seen.has(key)) duplicates.push({ sectionId: section.id, sentence });
      else if (key) seen.add(key);
    }
  }
  return duplicates;
}

async function reviseSection(state: BlogState, section: DraftSection, task: string, target: number) {
  const outline = state.outline.sections.find((entry) => entry.id === section.id)!;
  const sources = state.sources.filter((source) => outline.sourceIds.includes(source.id));
  const passages = selectChunks(`${outline.heading} ${outline.goal} ${outline.keyClaims.join(' ')}`, sources, 4);
  const result = await jsonCall<z.infer<typeof schema>>('writer', await loadPrompt('writer'), JSON.stringify({ task, outline, currentSectionBody: section.markdown, sectionWordTarget: target, sourcePassages: passages.map(({ sourceId, text }) => ({ sourceId, text })) }), schema);
  return result.markdown;
}

async function removeDuplicates(state: BlogState, input: DraftSection[]) {
  const sections = input.map((section) => ({ ...section }));
  const bySection = new Map<string, string[]>();
  for (const duplicate of findCrossSectionDuplicates(sections)) bySection.set(duplicate.sectionId, [...(bySection.get(duplicate.sectionId) ?? []), duplicate.sentence]);
  const target = (state.brief.minWords + state.brief.maxWords) / 2 / Math.max(sections.length, 1);
  for (const [sectionId, duplicates] of bySection) {
    const index = sections.findIndex((section) => section.id === sectionId);
    sections[index].markdown = await reviseSection(state, sections[index], `Rewrite this later section once. Do not repeat these sentences used earlier:\n${duplicates.map((sentence) => `- ${sentence}`).join('\n')}`, target);
  }
  const seen = new Set<string>();
  return sections.map((section) => ({ ...section, markdown: splitSentences(section.markdown).filter((sentence) => {
    const key = normalizeForMatch(sentence);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(' ') }));
}

async function adjustSection(state: BlogState, section: DraftSection, target: number) {
  const count = wordCount(section.markdown);
  if (count >= target * 0.85 && count <= target * 1.15) return section;
  const task = count < target * 0.85
    ? `Expand this section to about ${Math.round(target)} words using only its supplied passages; include citations.`
    : `Shorten this section to about ${Math.round(target)} words, preserving citations.`;
  return { ...section, markdown: await reviseSection(state, section, task, target) };
}

function trimLongSections(sections: DraftSection[], target: number) {
  return sections.map((section) => {
    if (wordCount(section.markdown) <= target * 1.15) return section;
    let sentences = splitSentences(section.markdown);
    while (sentences.length > 1 && wordCount(sentences.join(' ')) > target * 1.15) sentences = sentences.slice(0, -1);
    return { ...section, markdown: sentences.join(' ') };
  });
}

function removeRepeatedSentences(sections: DraftSection[]) {
  const seen = new Set<string>();
  return sections.map((section) => ({ ...section, markdown: splitSentences(section.markdown).filter((sentence) => {
    const key = normalizeForMatch(sentence);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(' ') }));
}

export async function prepareDraft(state: BlogState) {
  let current = await removeDuplicates(state, state.draft.sections);
  const target = (state.brief.minWords + state.brief.maxWords) / 2 / Math.max(current.length, 1);
  let best = current;
  let bestDistance = Infinity;
  for (let pass = 0; pass < 2; pass += 1) {
    current = await Promise.all(current.map((section) => adjustSection(state, section, target)));
    if (pass === 1) current = trimLongSections(current, target);
    const total = current.reduce((sum, section) => sum + wordCount(section.markdown), 0);
    const distance = total < state.brief.minWords ? state.brief.minWords - total : total > state.brief.maxWords ? total - state.brief.maxWords : 0;
    if (distance < bestDistance) { best = current; bestDistance = distance; }
    if (!distance) break;
  }
  const deduplicated = removeRepeatedSentences(best);
  const total = deduplicated.reduce((sum, section) => sum + wordCount(section.markdown), 0);
  const warnings = total < state.brief.minWords || total > state.brief.maxWords
    ? [...state.warnings, `Draft word count ${total} remains outside requested range ${state.brief.minWords}-${state.brief.maxWords}.`]
    : state.warnings;
  return { draft: { sections: deduplicated }, warnings };
}

export async function expandDraft(state: BlogState) {
  return { ...await prepareDraft(state), expansionRounds: 2, expansionComplete: true };
}

export function citationsSubset(before: string, after: string) {
  const prior = parseCitations(before);
  return [...parseCitations(after)].every((citation) => prior.has(citation));
}

export function trimTrailingSentences(markdown: string, maximum: number) {
  let sentences = splitSentences(markdown);
  while (sentences.length > 1 && wordCount(sentences.join(' ')) > maximum) sentences = sentences.slice(0, -1);
  return sentences.join(' ');
}

export function duplicateSentenceKeys(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).map(({ sentence }) => normalizeForMatch(sentence)); }
export function sectionTargetWords(minWords: number, maxWords: number, sections: number) { return (minWords + maxWords) / 2 / Math.max(sections, 1); }
export function withinTargetBand(words: number, target: number) { return words >= target * 0.85 && words <= target * 1.15; }
export function sectionWordCounts(sections: DraftSection[]) { return sections.map((section) => wordCount(section.markdown)); }
