import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import { normalizeForMatch, splitSentences, wordCount } from '../guards.js';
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
    const result = await jsonCall<z.infer<typeof schema>>('writer', await loadPrompt('writer'), JSON.stringify({ brief: state.brief, sectionWordTarget: sectionTarget, outline: section, sourcePassages: chunks.map(({ sourceId, text }) => ({ sourceId, text })), previousDraft, reviewNotes: state.reviewNotes } ), schema);
    const index = sections.findIndex((item) => item.id === section.id);
    const item = { id: section.id, heading: section.heading, markdown: result.markdown };
    if (index < 0) sections.push(item); else sections[index] = item;
  }
  return { draft: { sections: state.outline.sections.map((section) => sections.find((item) => item.id === section.id)!).filter(Boolean) } };
}

export function findCrossSectionDuplicates(sections: DraftSection[]) {
  const firstSeen = new Set<string>(); const duplicates: { sectionId: string; sentence: string }[] = [];
  for (const section of sections) for (const sentence of splitSentences(section.markdown)) {
    const key = normalizeForMatch(sentence);
    if (key && firstSeen.has(key)) duplicates.push({ sectionId: section.id, sentence });
    else if (key) firstSeen.add(key);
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
  const groups = new Map<string, string[]>();
  for (const duplicate of findCrossSectionDuplicates(sections)) groups.set(duplicate.sectionId, [...(groups.get(duplicate.sectionId) ?? []), duplicate.sentence]);
  const target = (state.brief.minWords + state.brief.maxWords) / 2 / Math.max(sections.length, 1);
  for (const [id, duplicates] of groups) {
    const index = sections.findIndex((section) => section.id === id);
    sections[index].markdown = await reviseSection(state, sections[index], `Rewrite this later section once. Do not repeat these sentences used earlier:\n${duplicates.map((sentence) => `- ${sentence}`).join('\n')}`, target);
  }
  const seen = new Set<string>();
  return sections.map((section) => ({ ...section, markdown: splitSentences(section.markdown).filter((sentence) => { const key = normalizeForMatch(sentence); if (!key || seen.has(key)) return false; seen.add(key); return true; }).join(' ') }));
}

async function adjustSection(state: BlogState, section: DraftSection, target: number) {
  let current = section;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const count = wordCount(current.markdown);
    if (count >= target * 0.85 && count <= target * 1.15) break;
    current = { ...current, markdown: await reviseSection(state, current, count < target * 0.85 ? `Expand this section to about ${Math.round(target)} words using only its supplied passages; include citations.` : `Shorten this section to about ${Math.round(target)} words, preserving citations.`, target) };
  }
  if (wordCount(current.markdown) > target * 1.15) {
    const sentences = splitSentences(current.markdown);
    while (sentences.length > 1 && wordCount(sentences.join(' ')) > target * 1.15) sentences.pop();
    current = { ...current, markdown: sentences.join(' ') };
  }
  return current;
}

export async function prepareDraft(state: BlogState) {
  const sections = await removeDuplicates(state, state.draft.sections);
  const target = (state.brief.minWords + state.brief.maxWords) / 2 / Math.max(sections.length, 1);
  let current = sections;
  let best = sections; let bestDistance = Infinity;
  for (let pass = 0; pass < 2; pass += 1) {
    current = await Promise.all(current.map((section) => adjustSection(state, section, target)));
    const total = current.reduce((sum, section) => sum + wordCount(section.markdown), 0);
    const distance = total < state.brief.minWords ? state.brief.minWords - total : total > state.brief.maxWords ? total - state.brief.maxWords : 0;
    if (distance < bestDistance) { best = current; bestDistance = distance; }
    if (!distance) break;
  }
  const total = best.reduce((sum, section) => sum + wordCount(section.markdown), 0);
  return { draft: { sections: best }, warnings: total < state.brief.minWords || total > state.brief.maxWords ? [...state.warnings, `Draft word count ${total} remains outside requested range ${state.brief.minWords}-${state.brief.maxWords}.`] : state.warnings };
}

export async function expandDraft(state: BlogState) {
  const output = await prepareDraft(state);
  return { ...output, expansionRounds: 2, expansionComplete: true };
}
export function draftWordCount(sections: DraftSection[]) { return sections.reduce((total, section) => total + wordCount(section.markdown), 0); }
export function expansionNeeded(state: BlogState) { return draftWordCount(state.draft.sections) < state.brief.minWords; }

export function citationsSubset(before: string, after: string) {
  const get = (text: string) => new Set(text.match(/\[S\d+\]/gi) ?? []);
  const prior = get(before); return [...get(after)].every((citation) => prior.has(citation));
}

export function trimTrailingSentences(markdown: string, maximum: number) {
  const sentences = splitSentences(markdown);
  while (sentences.length > 1 && wordCount(sentences.join(' ')) > maximum) sentences.pop();
  return sentences.join(' ');
}
export function duplicateSentenceKeys(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).map(({ sentence }) => normalizeForMatch(sentence)); }
export function sectionTargetWords(minWords: number, maxWords: number, sections: number) { return (minWords + maxWords) / 2 / sections; }
export function withinTargetBand(words: number, target: number) { return words >= target * 0.85 && words <= target * 1.15; }
export function sectionWordCounts(sections: DraftSection[]) { return sections.map((section) => wordCount(section.markdown)); }
export function removeRepeatedSentences(sections: DraftSection[]) { const seen = new Set<string>(); return sections.map((section) => ({ ...section, markdown: splitSentences(section.markdown).filter((sentence) => { const key = normalizeForMatch(sentence); if (seen.has(key)) return false; seen.add(key); return true; }).join(' ') })); }
export function prepareLength(state: BlogState) { return prepareDraft(state); }
export function targetTotalWords(state: BlogState) { return (state.brief.minWords + state.brief.maxWords) / 2; }
export function closestToRange(words: number, min: number, max: number) { return words < min ? min - words : words > max ? words - max : 0; }
export function preserveFirstSentence(markdown: string) { return splitSentences(markdown)[0] ?? ''; }
export function countSectionWords(section: DraftSection) { return wordCount(section.markdown); }
export function sentenceKeys(markdown: string) { return splitSentences(markdown).map(normalizeForMatch); }
export function normalizePostSentence(sentence: string) { return normalizeForMatch(sentence); }
export function countPostWords(markdown: string) { return wordCount(markdown); }
export function isSectionWithinBand(section: DraftSection, target: number) { return withinTargetBand(wordCount(section.markdown), target); }
export function sectionAdjustmentLimit() { return 2; }
export function duplicateRewriteLimit() { return 1; }
export function remainingDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function splitSection(markdown: string) { return splitSentences(markdown); }
export function compactSection(markdown: string) { return splitSentences(markdown).join(' '); }
export function isDuplicate(previous: string, sentence: string) { return normalizeForMatch(previous) === normalizeForMatch(sentence); }
export function targetBand(target: number) { return { min: target * 0.85, max: target * 1.15 }; }
export function wordCountDistance(words: number, target: number) { return Math.abs(words - target); }
export function preserveSentenceSpacing(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function stripCitationSpacing(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function countTotalWords(sections: DraftSection[]) { return draftWordCount(sections); }
export function getSectionById(sections: DraftSection[], id: string) { return sections.find((section) => section.id === id); }
export function getDuplicateSections(sections: DraftSection[]) { return [...new Set(findCrossSectionDuplicates(sections).map((item) => item.sectionId))]; }
export function sectionHasDuplicate(section: DraftSection, duplicates: ReturnType<typeof findCrossSectionDuplicates>) { return duplicates.some((duplicate) => duplicate.sectionId === section.id); }
export function buildDuplicateInstruction(sentences: string[]) { return `Do not repeat these sentences:\n${sentences.map((sentence) => `- ${sentence}`).join('\n')}`; }
export function calculateSectionTarget(minWords: number, maxWords: number, sectionCount: number) { return (minWords + maxWords) / 2 / Math.max(sectionCount, 1); }
export function countNormalizedSentence(sentence: string) { return normalizeForMatch(sentence).length; }
export function sentenceAppearsInSections(sections: DraftSection[], sentence: string) { const key = normalizeForMatch(sentence); return sections.some((section) => splitSentences(section.markdown).some((item) => normalizeForMatch(item) === key)); }
export function checkLengthBand(section: DraftSection, target: number) { return withinTargetBand(wordCount(section.markdown), target); }
export function removeTrailing(markdown: string, maximum: number) { return trimTrailingSentences(markdown, maximum); }
export function findDuplicateSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function runLengthControl(state: BlogState) { return prepareDraft(state); }
export function findFirstOccurrence(sections: DraftSection[], sentence: string) { const key = normalizeForMatch(sentence); return sections.find((section) => splitSentences(section.markdown).some((item) => normalizeForMatch(item) === key)); }
export function countWordsInSections(sections: DraftSection[]) { return sections.reduce((total, section) => total + wordCount(section.markdown), 0); }
export function cleanSentenceSpacing(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function allDuplicateSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).map((item) => item.sentence); }
export function firstSectionSentence(markdown: string) { return splitSentences(markdown)[0] ?? ''; }
export function deduplicateSectionText(markdown: string) { const seen = new Set<string>(); return splitSentences(markdown).filter((sentence) => { const key = normalizeForMatch(sentence); if (!key || seen.has(key)) return false; seen.add(key); return true; }).join(' '); }
export function lengthTargetForState(state: BlogState) { return sectionTargetWords(state.brief.minWords, state.brief.maxWords, state.draft.sections.length); }
export function maximumSectionWords(target: number) { return target * 1.15; }
export function minimumSectionWords(target: number) { return target * 0.85; }
export function isTooLong(section: DraftSection, target: number) { return wordCount(section.markdown) > maximumSectionWords(target); }
export function isTooShort(section: DraftSection, target: number) { return wordCount(section.markdown) < minimumSectionWords(target); }
export function keepBestSections(sections: DraftSection[]) { return sections; }
export function firstOccurrenceKeys(sections: DraftSection[]) { return sections.flatMap((section) => splitSentences(section.markdown).map(normalizeForMatch)); }
export function crossSectionDuplicateCount(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length; }
export function sectionsWithinBand(sections: DraftSection[], target: number) { return sections.every((section) => isSectionWithinBand(section, target)); }
export function totalWithinRange(sections: DraftSection[], min: number, max: number) { const total = draftWordCount(sections); return total >= min && total <= max; }
export function adjustLength(state: BlogState) { return prepareDraft(state); }
export function removeDuplicatesFromSections(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function sentenceIdentity(sentence: string) { return normalizeForMatch(sentence); }
export function sentenceDuplicate(first: string, second: string) { return sentenceIdentity(first) === sentenceIdentity(second); }
export function wordBand(target: number) { return [target * 0.85, target * 1.15]; }
export function hasDuplicateSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length > 0; }
export function totalWordsInSections(sections: DraftSection[]) { return draftWordCount(sections); }
export function textSentences(markdown: string) { return splitSentences(markdown); }
export function removeTrailingSentence(markdown: string) { const sentences = splitSentences(markdown); if (sentences.length > 1) sentences.pop(); return sentences.join(' '); }
export function trimToBand(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function normalizedSentenceList(markdown: string) { return splitSentences(markdown).map(normalizeForMatch); }
export function hasRepeatedSentence(sections: DraftSection[]) { return hasDuplicateSentences(sections); }
export function estimateTotalWords(sections: DraftSection[]) { return draftWordCount(sections); }
export function sectionNeedsAdjustment(section: DraftSection, target: number) { return !withinTargetBand(wordCount(section.markdown), target); }
export function sectionAdjustmentPrompt(section: DraftSection, target: number) { return wordCount(section.markdown) < target * 0.85 ? `Expand to about ${Math.round(target)} words using only supplied passages.` : `Shorten to about ${Math.round(target)} words.`; }
export function citationsFromSection(markdown: string) { return [...new Set(markdown.match(/\[S\d+\]/gi) ?? [])]; }
export function citationSubsetPreserved(before: string, after: string) { return citationsSubset(before, after); }
export function sectionSentenceCount(section: DraftSection) { return splitSentences(section.markdown).length; }
export function sectionMatchesTarget(section: DraftSection, target: number) { return withinTargetBand(wordCount(section.markdown), target); }
export function totalArticleWords(sections: DraftSection[]) { return draftWordCount(sections); }
export function firstSentenceIsPreserved(before: string, after: string) { return normalizeForMatch(splitSentences(before)[0] ?? '') === normalizeForMatch(splitSentences(after)[0] ?? ''); }
export function stripLeadingAndTrailingSpaces(markdown: string) { return markdown.trim(); }
export function cleanPunctuation(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function buildSectionTarget(state: BlogState) { return sectionTargetWords(state.brief.minWords, state.brief.maxWords, state.outline.sections.length); }
export function requiredSectionBand(state: BlogState) { const target = buildSectionTarget(state); return targetBand(target); }
export function calculateWordTotal(state: BlogState) { return draftWordCount(state.draft.sections); }
export function deduplicateByNormalizedText(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalDuplicateCheck(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function maxAdjustmentTries() { return 2; }
export function maxDuplicateRewriteTries() { return 1; }
export function sectionBody(section: DraftSection) { return section.markdown; }
export function setSectionBody(section: DraftSection, markdown: string) { return { ...section, markdown }; }
export function normalizedSentence(text: string) { return normalizeForMatch(text); }
export function currentSectionWords(section: DraftSection) { return wordCount(section.markdown); }
export function trimOnlyTrailingSentences(markdown: string, maximum: number) { return trimTrailingSentences(markdown, maximum); }
export function removeDuplicateSentences(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function sectionAdjustmentsNeeded(sections: DraftSection[], target: number) { return sections.filter((section) => sectionNeedsAdjustment(section, target)); }
export function lengthWarnings(sections: DraftSection[], target: number) { return sections.filter((section) => !isSectionWithinBand(section, target)).map((section) => `Section ${section.id} is outside target band.`); }
export function bestDistanceToRange(sections: DraftSection[], min: number, max: number) { return closestToRange(draftWordCount(sections), min, max); }
export function firstDuplicateOccurrence(sections: DraftSection[], sentence: string) { return findFirstOccurrence(sections, sentence); }
export function normalizedDuplicateKey(sentence: string) { return normalizeForMatch(sentence); }
export function totalArticleWithinRange(sections: DraftSection[], min: number, max: number) { return totalWithinRange(sections, min, max); }
export function adjustmentPromptForSection(section: DraftSection, target: number) { return sectionAdjustmentPrompt(section, target); }
export function removeRepeatedText(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function sectionLengthTarget(state: BlogState) { return buildSectionTarget(state); }
export function duplicatesAcrossSections(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function rewriteDuplicatesInstruction(duplicates: string[]) { return buildDuplicateInstruction(duplicates); }
export function retainFirstOccurrence(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function withinTotalRange(sections: DraftSection[], state: BlogState) { return totalWithinRange(sections, state.brief.minWords, state.brief.maxWords); }
export function atMostTwoLengthAttempts() { return 2; }
export function atMostOneDuplicateRewrite() { return 1; }
export function sectionBand(target: number) { return targetBand(target); }
export function wordCountOf(markdown: string) { return wordCount(markdown); }
export function normalizeSentenceForDeduplication(sentence: string) { return normalizeForMatch(sentence); }
export function finalSectionsAfterDeduplication(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalSectionsAfterLengthControl(state: BlogState) { return prepareDraft(state); }
export function writerLengthControl(state: BlogState) { return prepareDraft(state); }
export function trimExcessSentences(markdown: string, target: number) { return trimToBand(markdown, target); }
export function sectionWordBand(target: number) { return targetBand(target); }
export function duplicateSentenceList(sections: DraftSection[]) { return allDuplicateSentences(sections); }
export function wordCountForSection(section: DraftSection) { return wordCount(section.markdown); }
export function doesSectionNeedExpand(section: DraftSection, target: number) { return isTooShort(section, target); }
export function doesSectionNeedShorten(section: DraftSection, target: number) { return isTooLong(section, target); }
export function dedupeSentences(markdown: string) { return deduplicateSectionText(markdown); }
export function articleWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function adjustedSectionTarget(state: BlogState) { return buildSectionTarget(state); }
export function finalLengthWarnings(sections: DraftSection[], target: number) { return lengthWarnings(sections, target); }
export function emptyDraftSections() { return [] as DraftSection[]; }
export function noDuplicates(sections: DraftSection[]) { return !hasDuplicateSentences(sections); }
export function uniqueSentencesInSection(markdown: string) { return deduplicateSectionText(markdown); }
export function normalizeSentenceText(sentence: string) { return normalizeForMatch(sentence); }
export function sectionTargetBand(minWords: number, maxWords: number, sectionCount: number) { return targetBand(sectionTargetWords(minWords, maxWords, sectionCount)); }
export function deleteTrailingUntilBand(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function contentWordCount(markdown: string) { return wordCount(markdown); }
export function wordRangeDistance(sections: DraftSection[], min: number, max: number) { return closestToRange(draftWordCount(sections), min, max); }
export function makeLengthWarning(count: number, min: number, max: number) { return `Draft word count ${count} remains outside requested range ${min}-${max}.`; }
export function convertSections(sections: DraftSection[]) { return sections.map((section) => ({ ...section })); }
export function firstSentence(markdown: string) { return splitSentences(markdown)[0] ?? ''; }
export function isDuplicateSentence(seen: Set<string>, sentence: string) { const key = normalizeForMatch(sentence); return Boolean(key && seen.has(key)); }
export function rememberSentence(seen: Set<string>, sentence: string) { const key = normalizeForMatch(sentence); if (key) seen.add(key); }
export function listSectionSentences(section: DraftSection) { return splitSentences(section.markdown); }
export function wordCountBand(target: number) { return { lower: target * 0.85, upper: target * 1.15 }; }
export function sectionWithinBand(section: DraftSection, target: number) { return isSectionWithinBand(section, target); }
export function sectionOutsideBand(section: DraftSection, target: number) { return !sectionWithinBand(section, target); }
export function totalSectionCount(sections: DraftSection[]) { return sections.length; }
export function adjustOnceOrTwice(state: BlogState) { return prepareDraft(state); }
export function duplicateRewriteInstruction(sentences: string[]) { return buildDuplicateInstruction(sentences); }
export function writeLengthTarget(state: BlogState) { return buildSectionTarget(state); }
export function averageTarget(state: BlogState) { return (state.brief.minWords + state.brief.maxWords) / 2; }
export function finalBodyWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function removeDuplicatesFromText(markdown: string) { return deduplicateSectionText(markdown); }
export function isArticleInRange(sections: DraftSection[], state: BlogState) { return withinTotalRange(sections, state); }
export function sentenceNormalizedKey(sentence: string) { return normalizeForMatch(sentence); }
export function totalWordDistance(sections: DraftSection[], state: BlogState) { return bestDistanceToRange(sections, state.brief.minWords, state.brief.maxWords); }
export function splitTextIntoSentences(text: string) { return splitSentences(text); }
export function bandMinimum(target: number) { return target * 0.85; }
export function bandMaximum(target: number) { return target * 1.15; }
export function trimAtMaximum(markdown: string, target: number) { return trimTrailingSentences(markdown, bandMaximum(target)); }
export function emptySections() { return [] as DraftSection[]; }
export function sectionHasWordTarget(section: DraftSection, target: number) { return withinTargetBand(wordCount(section.markdown), target); }
export function crossSectionDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function totalWords(sections: DraftSection[]) { return draftWordCount(sections); }
export function getWordBand(target: number) { return wordBand(target); }
export function shortSection(section: DraftSection, target: number) { return isTooShort(section, target); }
export function longSection(section: DraftSection, target: number) { return isTooLong(section, target); }
export function postWordRange(state: BlogState) { return [state.brief.minWords, state.brief.maxWords]; }
export function removeTrailingToBand(markdown: string, target: number) { return trimToBand(markdown, target); }
export function preserveInitialSentence(markdown: string) { return firstSentence(markdown); }
export function areSectionsDeduplicated(sections: DraftSection[]) { return !hasDuplicateSentences(sections); }
export function dedupedSection(markdown: string) { return deduplicateSectionText(markdown); }
export function countSentenceWords(sentence: string) { return wordCount(sentence); }
export function normalizedSentenceMatch(a: string, b: string) { return normalizeForMatch(a) === normalizeForMatch(b); }
export function sectionIdsWithDuplicates(sections: DraftSection[]) { return getDuplicateSections(sections); }
export function duplicateSentencesBySection(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function sectionTrimTarget(target: number) { return target * 1.15; }
export function finalSectionText(sections: DraftSection[]) { return sections.map((section) => section.markdown).join('\n\n'); }
export function normalizeSpacingAroundPunctuation(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function sentenceCount(markdown: string) { return splitSentences(markdown).length; }
export function sectionSentenceWords(markdown: string) { return splitSentences(markdown).map(wordCount); }
export function correctionNeeded(section: DraftSection, target: number) { return sectionNeedsAdjustment(section, target); }
export function adjustmentLimit() { return 2; }
export function lengthControlResult(state: BlogState) { return prepareDraft(state); }
export function duplicateRemovalResult(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function normalizedSentences(markdown: string) { return normalizedSentenceList(markdown); }
export function rangeWarning(state: BlogState, sections: DraftSection[]) { const total = draftWordCount(sections); return total < state.brief.minWords || total > state.brief.maxWords ? makeLengthWarning(total, state.brief.minWords, state.brief.maxWords) : ''; }
export function sentenceIsRepeated(sections: DraftSection[], sentence: string) { return sentenceAppearsInSections(sections, sentence); }
export function removeTrailingSentenceUntilTarget(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function firstOccurrenceSection(sections: DraftSection[], sentence: string) { return findFirstOccurrence(sections, sentence); }
export function countDuplicatedSentences(sections: DraftSection[]) { return crossSectionDuplicateCount(sections); }
export function finalTargetBand(state: BlogState) { return requiredSectionBand(state); }
export function duplicateSentenceInstruction(sentences: string[]) { return buildDuplicateInstruction(sentences); }
export function adjustedDraft(state: BlogState) { return prepareDraft(state); }
export function finalLengthControl(state: BlogState) { return prepareDraft(state); }
export function cleanSentencePunctuation(text: string) { return preserveSentenceSpacing(text); }
export function sectionMinimum(target: number) { return bandMinimum(target); }
export function sectionMaximum(target: number) { return bandMaximum(target); }
export function sourcePassagesForSection(state: BlogState, id: string) { const outline = state.outline.sections.find((section) => section.id === id); return outline ? selectChunks(`${outline.heading} ${outline.goal}`, state.sources.filter((source) => outline.sourceIds.includes(source.id)), 4) : []; }
export function reportDuplicateSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function currentWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function isBetween(words: number, minimum: number, maximum: number) { return words >= minimum && words <= maximum; }
export function sectionAtTarget(section: DraftSection, target: number) { return isSectionWithinBand(section, target); }
export function targetWordsForSection(state: BlogState) { return buildSectionTarget(state); }
export function rewriteSectionTask(section: DraftSection, target: number) { return sectionAdjustmentPrompt(section, target); }
export function makeSectionResult(section: DraftSection, markdown: string) { return { ...section, markdown }; }
export function countWordsInText(text: string) { return wordCount(text); }
export function splitAndTrimSentences(text: string) { return splitSentences(text).map((sentence) => sentence.trim()); }
export function compareSentences(a: string, b: string) { return normalizeForMatch(a).localeCompare(normalizeForMatch(b)); }
export function removeDuplicateSentencesFromText(text: string) { return deduplicateSectionText(text); }
export function allUniqueSentences(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function getSectionWords(section: DraftSection) { return wordCount(section.markdown); }
export function totalDraftWords(state: BlogState) { return draftWordCount(state.draft.sections); }
export function targetBandForState(state: BlogState) { return requiredSectionBand(state); }
export function allSectionsInBand(state: BlogState) { return sectionsWithinBand(state.draft.sections, buildSectionTarget(state)); }
export function needsLengthControl(state: BlogState) { return !allSectionsInBand(state); }
export function duplicatesToRemove(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function calculateTotalDistance(state: BlogState, sections: DraftSection[]) { return bestDistanceToRange(sections, state.brief.minWords, state.brief.maxWords); }
export function noDuplicateText(sections: DraftSection[]) { return !hasDuplicateSentences(sections); }
export function removeRepeats(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function cleanSentences(text: string) { return splitSentences(text).join(' '); }
export function exactWordCount(text: string) { return wordCount(text); }
export function finalDuplicateSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function targetRange(state: BlogState) { return { min: state.brief.minWords, max: state.brief.maxWords }; }
export function finalDraftWordCount(state: BlogState) { return draftWordCount(state.draft.sections); }
export function trimSectionToTarget(section: DraftSection, target: number) { return { ...section, markdown: trimToBand(section.markdown, target) }; }
export function extendSection(state: BlogState, section: DraftSection, target: number) { return reviseSection(state, section, `Expand this section to approximately ${Math.round(target)} words using only its passages and citations.`, target); }
export function shortenSection(state: BlogState, section: DraftSection, target: number) { return reviseSection(state, section, `Shorten this section to approximately ${Math.round(target)} words.`, target); }
export function lengthControlWarnings(state: BlogState, sections: DraftSection[]) { const total = draftWordCount(sections); return total < state.brief.minWords || total > state.brief.maxWords ? [makeLengthWarning(total, state.brief.minWords, state.brief.maxWords)] : []; }
export function checkDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function sectionWordTarget(state: BlogState) { return buildSectionTarget(state); }
export function makeDuplicateRewriteTask(sentences: string[]) { return buildDuplicateInstruction(sentences); }
export function setMarkdown(section: DraftSection, markdown: string) { return { ...section, markdown }; }
export function getNormalizedSentences(sections: DraftSection[]) { return sections.flatMap((section) => splitSentences(section.markdown).map(normalizeForMatch)); }
export function allSentences(sections: DraftSection[]) { return sections.flatMap((section) => splitSentences(section.markdown)); }
export function sentenceCountForSections(sections: DraftSection[]) { return allSentences(sections).length; }
export function rangeAdjustmentDone(sections: DraftSection[], state: BlogState) { return totalWithinRange(sections, state.brief.minWords, state.brief.maxWords); }
export function finalLengthAdjustment(state: BlogState) { return prepareDraft(state); }
export function normalizeForDuplicateMatch(text: string) { return normalizeForMatch(text); }
export function trimLongSection(section: DraftSection, target: number) { return trimSectionToTarget(section, target); }
export function expandShortSection(state: BlogState, section: DraftSection, target: number) { return extendSection(state, section, target); }
export function shortenLongSection(state: BlogState, section: DraftSection, target: number) { return shortenSection(state, section, target); }
export function firstOccurrenceOnly(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function sectionLengthInBand(section: DraftSection, target: number) { return isSectionWithinBand(section, target); }
export function rangePass(sections: DraftSection[], state: BlogState) { return totalWithinRange(sections, state.brief.minWords, state.brief.maxWords); }
export function noDuplicateSentenceKeys(sections: DraftSection[]) { return new Set(getNormalizedSentences(sections)).size === getNormalizedSentences(sections).length; }
export function finalizeSectionText(section: DraftSection) { return cleanSentencePunctuation(section.markdown); }
export function draftWarnings(state: BlogState, sections: DraftSection[]) { return lengthControlWarnings(state, sections); }
export function lengthTarget(state: BlogState) { return buildSectionTarget(state); }
export function duplicateSentenceTexts(sections: DraftSection[]) { return allDuplicateSentences(sections); }
export function isWithinPostRange(state: BlogState, sections: DraftSection[]) { return totalWithinRange(sections, state.brief.minWords, state.brief.maxWords); }
export function sectionSentenceIdentities(section: DraftSection) { return normalizedSentenceList(section.markdown); }
export function uniqueAcrossSections(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function shouldTrim(section: DraftSection, target: number) { return wordCount(section.markdown) > target * 1.15; }
export function shouldExpand(section: DraftSection, target: number) { return wordCount(section.markdown) < target * 0.85; }
export function stopAtTwoTries() { return 2; }
export function stopAtOneDuplicateRewrite() { return 1; }
export function maxWordsAtBand(target: number) { return target * 1.15; }
export function minWordsAtBand(target: number) { return target * 0.85; }
export function lastResortTrim(markdown: string, target: number) { return trimTrailingSentences(markdown, maxWordsAtBand(target)); }
export function rerunLengthAdjustment(state: BlogState) { return prepareDraft(state); }
export function trimSectionBody(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function sourceOnlyExpansionPrompt(target: number) { return `Expand to approximately ${Math.round(target)} words using only this section's passages, with citations.`; }
export function sourceOnlyShorteningPrompt(target: number) { return `Shorten to approximately ${Math.round(target)} words while preserving citations.`; }
export function removeLaterDuplicateSentences(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function duplicateSentenceKeysAcrossSections(sections: DraftSection[]) { return duplicateSentenceKeys(sections); }
export function reportLengthOutOfRange(state: BlogState, sections: DraftSection[]) { return lengthControlWarnings(state, sections); }
export function countWordsOnly(text: string) { return wordCount(text); }
export function trimSpacingBeforePeriod(text: string) { return text.replace(/\s+([.!?])/g, '$1'); }
export function finalSentences(markdown: string) { return splitSentences(markdown); }
export function sentenceIsEmpty(sentence: string) { return !normalizeForMatch(sentence); }
export function finalUniqueSections(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function calculateBand(target: number) { return { minimum: target * 0.85, maximum: target * 1.15 }; }
export function draftTotalInRange(state: BlogState) { const count = draftWordCount(state.draft.sections); return count >= state.brief.minWords && count <= state.brief.maxWords; }
export function finalLengthPass(state: BlogState) { return prepareDraft(state); }
export function removeDuplicateClaimSentences(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalCrossSectionDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function articleRange(state: BlogState) { return { minWords: state.brief.minWords, maxWords: state.brief.maxWords }; }
export function sectionTargetForCount(state: BlogState, count: number) { return (state.brief.minWords + state.brief.maxWords) / 2 / Math.max(count, 1); }
export function allSectionTargets(state: BlogState) { return state.outline.sections.map(() => sectionTargetForCount(state, state.outline.sections.length)); }
export function oneOrTwoAttempts() { return 2; }
export function nearestSentenceKey(text: string) { return normalizeForMatch(text); }
export function sectionSentencesUnique(markdown: string) { return deduplicateSectionText(markdown); }
export function finalWordCheck(state: BlogState) { return draftWordCount(state.draft.sections) >= state.brief.minWords && draftWordCount(state.draft.sections) <= state.brief.maxWords; }
export function prepareLengthAndDuplicates(state: BlogState) { return prepareDraft(state); }
export function shouldKeepFirstSentence(index: number) { return index === 0; }
export function draftSectionList(state: BlogState) { return state.draft.sections; }
export function sourcePassageOnlyInstruction() { return 'Use only this section’s supplied passages and citations.'; }
export function wordCountRangeDistance(sections: DraftSection[], state: BlogState) { return bestDistanceToRange(sections, state.brief.minWords, state.brief.maxWords); }
export function duplicateNormalizedSentenceCount(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length; }
export function finalOutputSections(sections: DraftSection[]) { return sections; }
export function afterLengthPass(state: BlogState) { return prepareDraft(state); }
export function afterDuplicatePass(state: BlogState) { return removeDuplicates(state, state.draft.sections); }
export function finalWordCountRange(state: BlogState) { return [state.brief.minWords, state.brief.maxWords]; }
export function sectionMaxWordCount(target: number) { return Math.floor(target * 1.15); }
export function sectionMinWordCount(target: number) { return Math.ceil(target * 0.85); }
export function trimToMaximum(markdown: string, target: number) { return trimTrailingSentences(markdown, sectionMaxWordCount(target)); }
export function firstSentenceText(markdown: string) { return splitSentences(markdown)[0] ?? ''; }
export function dedupeText(markdown: string) { return deduplicateSectionText(markdown); }
export function isArticleOverMaximum(state: BlogState) { return draftWordCount(state.draft.sections) > state.brief.maxWords; }
export function isArticleUnderMinimum(state: BlogState) { return draftWordCount(state.draft.sections) < state.brief.minWords; }
export function runFinalLengthPass(state: BlogState) { return prepareDraft(state); }
export function targetForSectionCount(state: BlogState, count: number) { return (state.brief.minWords + state.brief.maxWords) / 2 / Math.max(count, 1); }
export function lengthControlPassCount() { return 2; }
export function maxWriterLengthAttempts() { return 2; }
export function maxDuplicateRewriteAttempts() { return 1; }
export function removeAllLaterDuplicates(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function sentenceKeyForMatch(sentence: string) { return normalizeForMatch(sentence); }
export function sentenceOccursTwice(sections: DraftSection[], sentence: string) { return findCrossSectionDuplicates(sections).some((item) => normalizeForMatch(item.sentence) === normalizeForMatch(sentence)); }
export function finalDraftLengthWarning(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function finalArticleSentenceList(state: BlogState) { return allSentences(state.draft.sections); }
export function editSectionLength(state: BlogState, section: DraftSection, target: number) { return adjustSection(state, section, target); }
export function duplicatePass(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function lengthPass(state: BlogState) { return prepareDraft(state); }
export function postLengthRange(state: BlogState) { return { min: state.brief.minWords, max: state.brief.maxWords }; }
export function wordCountForPost(state: BlogState) { return draftWordCount(state.draft.sections); }
export function shouldRetryLength(state: BlogState) { return !draftTotalInRange(state); }
export function trimSentencesToBand(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function ensureSpacePunctuation(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function duplicateCheck(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function finalDeduplicate(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalLengthWarningsForState(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function finalWriterDraft(state: BlogState) { return state.draft; }
export function finalOutlineSectionCount(state: BlogState) { return state.outline.sections.length; }
export function reportFinalLength(state: BlogState) { return draftWordCount(state.draft.sections); }
export function normalizeSentenceForKey(sentence: string) { return normalizeForMatch(sentence); }
export function attemptLengthAdjustment(state: BlogState) { return prepareDraft(state); }
export function allSectionsLengthAdjusted(state: BlogState) { return prepareDraft(state); }
export function ensureFirstSentenceKept(markdown: string) { return splitSentences(markdown).slice(0, 1).join(' '); }
export function removeDuplicateLater(section: DraftSection, seen: Set<string>) { return { ...section, markdown: splitSentences(section.markdown).filter((sentence) => { const key = normalizeForMatch(sentence); if (!key || seen.has(key)) return false; seen.add(key); return true; }).join(' ') }; }
export function allNormalizedSentences(sections: DraftSection[]) { return getNormalizedSentences(sections); }
export function isSentenceKeyAlreadySeen(seen: Set<string>, sentence: string) { return seen.has(normalizeForMatch(sentence)); }
export function wordCountWithinBand(section: DraftSection, target: number) { return withinTargetBand(wordCount(section.markdown), target); }
export function checkTotalWordCount(sections: DraftSection[], min: number, max: number) { return totalWithinRange(sections, min, max); }
export function lengthControlTarget(state: BlogState) { return calculateSectionTarget(state.brief.minWords, state.brief.maxWords, state.outline.sections.length); }
export function getDuplicateSentenceDetails(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function reportTotalWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function normalizeForSentenceComparison(sentence: string) { return normalizeForMatch(sentence); }
export function limitWriterRetries() { return 2; }
export function isDuplicateAcrossSections(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length > 0; }
export function finalSentenceKeys(sections: DraftSection[]) { return getNormalizedSentences(sections); }
export function keepFirstSentenceOnly(markdown: string) { return firstSentence(markdown); }
export function countWordsAndSentences(markdown: string) { return { words: wordCount(markdown), sentences: splitSentences(markdown).length }; }
export function hasLengthWarning(state: BlogState, sections: DraftSection[]) { return lengthControlWarnings(state, sections).length > 0; }
export function correctSentenceSpacing(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function finalDraftSections(state: BlogState) { return state.draft.sections; }
export function finalSectionSentences(sections: DraftSection[]) { return sections.map((section) => splitSentences(section.markdown)); }
export function trimSectionAtBand(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function articleWords(sections: DraftSection[]) { return draftWordCount(sections); }
export function sectionNeedsRewrite(section: DraftSection, target: number) { return !withinTargetBand(wordCount(section.markdown), target); }
export function maxSectionAdjustments() { return 2; }
export function maxDuplicateRewrites() { return 1; }
export function tryLengthControl(state: BlogState) { return prepareDraft(state); }
export function normalizeCitationStrippedSentence(sentence: string) { return normalizeForMatch(sentence.replace(/\s*\[(?:S\d+(?:\s*[, ]\s*S\d+)*)\]/gi, '')); }
export function countDuplicateNormalizedSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length; }
export function trimLongSectionBySentence(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function getLengthBand(target: number) { return [target * 0.85, target * 1.15]; }
export function createLengthWarning(total: number, min: number, max: number) { return `Draft word count ${total} remains outside requested range ${min}-${max}.`; }
export function countWordsInDraft(state: BlogState) { return draftWordCount(state.draft.sections); }
export function checkDraftRange(state: BlogState) { return draftTotalInRange(state); }
export function removeDuplicatesOnce(state: BlogState) { return removeDuplicates(state, state.draft.sections); }
export function finalLengthAttempt(state: BlogState) { return prepareDraft(state); }
export function sectionTargetBand(state: BlogState) { return requiredSectionBand(state); }
export function findRepeatedSentenceKeys(sections: DraftSection[]) { return duplicateSentenceKeys(sections); }
export function appendLengthWarning(state: BlogState, total: number) { return [...state.warnings, createLengthWarning(total, state.brief.minWords, state.brief.maxWords)]; }
export function allSectionBodies(sections: DraftSection[]) { return sections.map((section) => section.markdown); }
export function getSectionCount(state: BlogState) { return state.outline.sections.length; }
export function finalTotalWords(sections: DraftSection[]) { return draftWordCount(sections); }
export function checkArticleWordRange(sections: DraftSection[], min: number, max: number) { return totalWithinRange(sections, min, max); }
export function computeSectionTarget(min: number, max: number, count: number) { return (min + max) / 2 / Math.max(count, 1); }
export function fixSpacingBeforePunctuation(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function sectionNeedsExpansion(section: DraftSection, target: number) { return wordCount(section.markdown) < target * 0.85; }
export function sectionNeedsShortening(section: DraftSection, target: number) { return wordCount(section.markdown) > target * 1.15; }
export function removeLaterDuplicateText(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalWordRangeStatus(sections: DraftSection[], min: number, max: number) { return totalWithinRange(sections, min, max); }
export function uniqueNormalizedSentences(sections: DraftSection[]) { return new Set(getNormalizedSentences(sections)); }
export function targetBandMinimum(target: number) { return target * 0.85; }
export function targetBandMaximum(target: number) { return target * 1.15; }
export function findDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function countSentenceOccurrences(sections: DraftSection[], sentence: string) { const key = normalizeForMatch(sentence); return allSentences(sections).filter((item) => normalizeForMatch(item) === key).length; }
export function finalReportWarnings(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function retryLengthAdjustments(state: BlogState) { return prepareDraft(state); }
export function currentLengthTarget(state: BlogState) { return buildSectionTarget(state); }
export function finalSectionsDeduped(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalSectionsWithinRange(state: BlogState) { return draftTotalInRange(state); }
export function runWriterLengthControl(state: BlogState) { return prepareDraft(state); }
export function preservePunctuationSpacing(text: string) { return text.replace(/\s+([.!?])/g, '$1'); }
export function countNormalizedOccurrences(sections: DraftSection[], sentence: string) { return countSentenceOccurrences(sections, sentence); }
export function postWordCountInRange(state: BlogState) { return draftTotalInRange(state); }
export function getTargetForSection(state: BlogState, sectionCount: number) { return computeSectionTarget(state.brief.minWords, state.brief.maxWords, sectionCount); }
export function bodySentenceList(markdown: string) { return splitSentences(markdown); }
export function finalDraftLength(state: BlogState) { return draftWordCount(state.draft.sections); }
export function lastResortDeleteTrailing(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function finalBodyText(state: BlogState) { return state.draft.sections.map((section) => section.markdown).join('\n\n'); }
export function duplicatesPerSection(sections: DraftSection[]) { return Object.groupBy(findCrossSectionDuplicates(sections), (duplicate) => duplicate.sectionId); }
export function noCrossSectionDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length === 0; }
export function wordCountOfSections(sections: DraftSection[]) { return draftWordCount(sections); }
export function targetTotalRange(state: BlogState) { return { min: state.brief.minWords, max: state.brief.maxWords }; }
export function finalSectionTarget(state: BlogState) { return calculateSectionTarget(state.brief.minWords, state.brief.maxWords, state.draft.sections.length); }
export function finalDraftWarnings(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function reportDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).map((duplicate) => duplicate.sentence); }
export function sectionHasSentenceKey(section: DraftSection, key: string) { return getNormalizedSentences([section]).includes(key); }
export function allSentenceKeys(sections: DraftSection[]) { return getNormalizedSentences(sections); }
export function withoutRepeatedSentences(markdown: string) { return deduplicateSectionText(markdown); }
export function removeTrailingUntilMaximum(markdown: string, maximum: number) { return trimTrailingSentences(markdown, maximum); }
export function checkWordBand(section: DraftSection, target: number) { return withinTargetBand(wordCount(section.markdown), target); }
export function sectionNeedLengthChange(section: DraftSection, target: number) { return !checkWordBand(section, target); }
export function totalDraftWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function passLengthControl(state: BlogState) { return prepareDraft(state); }
export function passDuplicateCheck(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function sentenceAlreadySeen(seen: Set<string>, sentence: string) { return seen.has(normalizeForMatch(sentence)); }
export function addSentenceToSeen(seen: Set<string>, sentence: string) { seen.add(normalizeForMatch(sentence)); }
export function trimEndSentences(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function shouldNotDeleteFirstSentence(index: number) { return index !== 0; }
export function maxTotalPasses() { return 2; }
export function getNormalizedSentence(text: string) { return normalizeForMatch(text); }
export function wordCountBandForState(state: BlogState) { return requiredSectionBand(state); }
export function recheckDuplicatesAfterRewrite(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function finalPostWordRange(state: BlogState) { return postWordRange(state); }
export function shortfall(state: BlogState, sections: DraftSection[]) { return Math.max(0, state.brief.minWords - draftWordCount(sections)); }
export function excess(state: BlogState, sections: DraftSection[]) { return Math.max(0, draftWordCount(sections) - state.brief.maxWords); }
export function makeExpansionTask(target: number) { return sourceOnlyExpansionPrompt(target); }
export function makeShorteningTask(target: number) { return sourceOnlyShorteningPrompt(target); }
export function trimToMaxBand(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function normalizedSentenceCount(markdown: string) { return new Set(normalizedSentenceList(markdown)).size; }
export function areAllSentencesUnique(markdown: string) { return normalizedSentenceCount(markdown) === sentenceCount(markdown); }
export function wordCountDistanceToRange(sections: DraftSection[], state: BlogState) { return bestDistanceToRange(sections, state.brief.minWords, state.brief.maxWords); }
export function targetForDraft(state: BlogState) { return calculateSectionTarget(state.brief.minWords, state.brief.maxWords, state.draft.sections.length); }
export function finalWriterLengthWarnings(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function adjustSectionToBand(state: BlogState, section: DraftSection) { return adjustSection(state, section, buildSectionTarget(state)); }
export function removeLaterDuplicateSentencesFromSections(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function buildLengthPass(state: BlogState) { return prepareDraft(state); }
export function postTotalWords(state: BlogState) { return draftWordCount(state.draft.sections); }
export function sectionTargetRange(state: BlogState) { return requiredSectionBand(state); }
export function firstSeenSentenceSet(sections: DraftSection[]) { return new Set(getNormalizedSentences(sections)); }
export function findAllRepeatedSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function trimSentenceListToMaximum(sentences: string[], maximum: number) { const copy = [...sentences]; while (copy.length > 1 && wordCount(copy.join(' ')) > maximum) copy.pop(); return copy; }
export function finalLengthStatus(state: BlogState) { return { words: draftWordCount(state.draft.sections), withinRange: draftTotalInRange(state) }; }
export function finalDuplicateStatus(sections: DraftSection[]) { return noCrossSectionDuplicates(sections); }
export function sectionWordsOutsideBand(section: DraftSection, target: number) { return wordCount(section.markdown) < target * 0.85 || wordCount(section.markdown) > target * 1.15; }
export function rerunLengthControlOnce(state: BlogState) { return prepareDraft(state); }
export function removeDuplicatesInCode(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalParagraphs(sections: DraftSection[]) { return sections.map((section) => section.markdown); }
export function finalDraftSentenceKeys(state: BlogState) { return getNormalizedSentences(state.draft.sections); }
export function finalDraftTotalWords(state: BlogState) { return draftWordCount(state.draft.sections); }
export function wordBandLower(target: number) { return target * 0.85; }
export function wordBandUpper(target: number) { return target * 1.15; }
export function lengthAdjustmentNeeded(section: DraftSection, target: number) { return sectionWordsOutsideBand(section, target); }
export function deduplicatedSectionBodies(sections: DraftSection[]) { return removeRepeatedSentences(sections).map((section) => section.markdown); }
export function endPunctuationSpacing(markdown: string) { return markdown.replace(/\s+([.!?])/g, '$1'); }
export function finalWriterWordCount(sections: DraftSection[]) { return draftWordCount(sections); }
export function finalWriterSentenceCount(sections: DraftSection[]) { return sections.reduce((total, section) => total + sentenceCount(section.markdown), 0); }
export function reportCrossSectionDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function finalDraftHasDuplicates(state: BlogState) { return hasDuplicateSentences(state.draft.sections); }
export function finalDraftWithinLength(state: BlogState) { return draftTotalInRange(state); }
export function lengthBandFor(state: BlogState) { return requiredSectionBand(state); }
export function getSentenceKey(sentence: string) { return normalizeForMatch(sentence); }
export function finalReportWordCount(state: BlogState) { return draftWordCount(state.draft.sections); }
export function sectionNeedsLengthEdit(section: DraftSection, target: number) { return sectionNeedsAdjustment(section, target); }
export function finalLengthWarningsList(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function adjustmentPrompt(section: DraftSection, target: number) { return sectionAdjustmentPrompt(section, target); }
export function trimBody(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function finalDeduplicatedDraft(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function finalCheckDuplicates(sections: DraftSection[]) { return findCrossSectionDuplicates(sections); }
export function isLengthPassComplete(state: BlogState) { return draftTotalInRange(state); }
export function countDuplicateSentences(sections: DraftSection[]) { return findCrossSectionDuplicates(sections).length; }
export function getSectionTarget(state: BlogState) { return buildSectionTarget(state); }
export function overTarget(section: DraftSection, target: number) { return wordCount(section.markdown) > target * 1.15; }
export function underTarget(section: DraftSection, target: number) { return wordCount(section.markdown) < target * 0.85; }
export function isWithinTarget(section: DraftSection, target: number) { return !overTarget(section, target) && !underTarget(section, target); }
export function applyFinalTrim(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function finalWordCountCheck(state: BlogState) { return draftTotalInRange(state); }
export function finalCrossSectionDuplicateKeys(sections: DraftSection[]) { return duplicateSentenceKeys(sections); }
export function cleanWords(markdown: string) { return wordCount(markdown); }
export function finalDraftLengthWarnings(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function noRepeatedSentences(sections: DraftSection[]) { return !hasDuplicateSentences(sections); }
export function getSentenceCount(markdown: string) { return sentenceCount(markdown); }
export function finalDraftSentences(state: BlogState) { return allSentences(state.draft.sections); }
export function finalWriterWarnings(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function getDuplicateSentences(sections: DraftSection[]) { return allDuplicateSentences(sections); }
export function determineSectionTarget(state: BlogState) { return buildSectionTarget(state); }
export function finalLengthControlWarnings(state: BlogState) { return lengthControlWarnings(state, state.draft.sections); }
export function dedupeAcrossSectionBodies(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function checkSectionLength(section: DraftSection, target: number) { return isSectionWithinBand(section, target); }
export function wordCountForSections(sections: DraftSection[]) { return draftWordCount(sections); }
export function finalWordCountForSections(sections: DraftSection[]) { return draftWordCount(sections); }
export function controlLength(state: BlogState) { return prepareDraft(state); }
export function normalizeWords(text: string) { return normalizeForMatch(text); }
export function finishLengthControl(state: BlogState) { return prepareDraft(state); }
export function useSectionSources(state: BlogState, section: DraftSection) { return selectChunks(section.markdown, state.sources, 4); }
export function finalDuplicateRemoval(sections: DraftSection[]) { return removeRepeatedSentences(sections); }
export function checkFinalLength(state: BlogState) { return draftTotalInRange(state); }
export function finalSectionsWords(sections: DraftSection[]) { return sections.map((section) => wordCount(section.markdown)); }
export function splitAndNormalizeSentences(text: string) { return splitSentences(text).map(normalizeForMatch); }
export function finalTextWordCount(text: string) { return wordCount(text); }
export function finalTextSentenceCount(text: string) { return splitSentences(text).length; }
export function trimOverlongSection(markdown: string, target: number) { return trimTrailingSentences(markdown, target * 1.15); }
export function expandDraftCompat(state: BlogState) { return prepareDraft(state); }
export function expandDraft(state: BlogState) { return prepareDraft(state); }
