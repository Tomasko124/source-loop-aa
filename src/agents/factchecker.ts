import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { deduplicateClaims, guardEvidence, parseCitations, quoteMatchesSource, sixWordShingleOverlap, splitSentences, stripInlineUnverifiedMarker } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import type { BlogState, Claim, DraftSection, RemovedClaim, Source } from '../state.js';

const text = z.string().nullish().transform((value) => value ?? '');
const boolish = (fallback: boolean) => z.preprocess((value) => value === undefined || value === null ? fallback : typeof value === 'string' ? value.trim().toLowerCase() === 'true' : value, z.boolean());
const verdict = z.preprocess((value) => typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : value, z.enum(['supported', 'partially_supported', 'unsupported']));
const ids = z.preprocess((value) => value == null ? [] : typeof value === 'string' ? value.match(/S\d+/gi) ?? [] : value, z.array(z.string()));
const schema = z.object({ sentences: z.array(z.object({ sentenceId: z.coerce.string(), text, factual: boolish(true), verdict, sourceIds: ids, evidenceQuote: text, reason: text })) });
export { schema as factCheckSchema };
const rewriteSchema = z.object({ markdown: z.string() });
const entailmentSchema = z.object({ entailed: boolish(false), reason: text });
export { entailmentSchema };
const quoteGuardReason = 'Evidence quote was not found in the cited source.';
const citationIds = (sentence: string) => [...parseCitations(sentence)];

function formatSentenceWithCitations(sentence: string, ids: string[]) {
  const withoutCitations = stripInlineUnverifiedMarker(sentence).replace(/\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]/gi, '').trim().replace(/\s+([.!?])/g, '$1');
  const punctuation = withoutCitations.match(/[.!?]+["'’”)]*$/u)?.[0] ?? '';
  const text = punctuation ? withoutCitations.slice(0, -punctuation.length).trimEnd() : withoutCitations;
  return `${text}${ids.length ? ` [${ids.join(', ')}]` : ''}${punctuation}`;
}

function replaceSentenceCitations(section: DraftSection, sentence: string, ids: string[]) {
  return { ...section, markdown: section.markdown.replace(sentence, formatSentenceWithCitations(sentence, ids)) };
}

function replaceSentence(section: DraftSection, original: string, rewritten: string, ids: string[]) {
  return { ...section, markdown: section.markdown.replace(original, formatSentenceWithCitations(rewritten, ids)) };
}

function removeSentence(section: DraftSection, sentence: string) {
  return { ...section, markdown: section.markdown.replace(sentence, '').replace(/[ \t]{2,}/g, ' ').replace(/\n\s*\n\s*\n/g, '\n\n').trim() };
}

function sourceContext(source: Source, quote: string) {
  const sentences = splitSentences(source.text);
  const index = sentences.findIndex((sentence) => quoteMatchesSource(quote, sentence));
  return sentences.slice(Math.max(0, index - 1), index + 2).join(' ');
}

export function topicSubjectTerms(topic: string) {
  if (/\b(?:rag|retrieval[ -]augmented generation)\b/i.test(topic)) return ['rag', 'retrieval-augmented generation'];
  return [...new Set((topic.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((term) => term.length > 3))];
}

function textNamesSubject(text: string, terms: string[]) {
  const words = (value: string) => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const textWords = words(text);
  return terms.some((term) => {
    const termWords = words(term);
    return textWords.some((_, index) => termWords.every((word, offset) => textWords[index + offset] === word));
  });
}

function cleanSentence(sentence: string) {
  return stripInlineUnverifiedMarker(sentence).replace(/\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]/gi, '').trim().replace(/\s+([.!?])/g, '$1');
}

async function checkEntailment(sentence: string, quote: string, sources: Source[], topic: string) {
  const verified: string[] = [];
  let reason = '';
  const terms = topicSubjectTerms(topic);
  for (const source of sources) {
    const neighbours = sourceContext(source, quote);
    if (terms.length && textNamesSubject(sentence, terms) && !textNamesSubject(`${quote} ${neighbours}`, terms)) {
      reason ||= 'quote is about a different subject';
      continue;
    }
    const entailment = await jsonCall<z.infer<typeof entailmentSchema>>(
      'factchecker',
      'Decide whether the claim is supported. entailed=true only if the quote is about the SAME subject as the sentence (a statement about reasoning models or LLMs in general does not support a sentence about RAG) and directly states or clearly implies it. Return JSON exactly: {"entailed": true|false, "reason": "..."}.',
      JSON.stringify({ claimSentence: sentence, sourceId: source.id, matchedSourceQuote: quote, neighbouringSourceSentences: neighbours }),
      entailmentSchema,
      { temperature: 0 },
    );
    if (entailment.entailed) verified.push(source.id);
    else reason ||= entailment.reason;
    if (verified.length === 2) break;
  }
  return { verified, reason };
}

export async function factCheck(state: BlogState) {
  const claims: Claim[] = [];
  const removedClaims: RemovedClaim[] = [...state.removedClaims];
  const updatedSections = state.draft.sections.map((section) => ({ ...section }));
  const basePrompt = await loadPrompt('factchecker');
  const writerPrompt = await loadPrompt('writer');
  for (const section of state.draft.sections) {
    const sentences = splitSectionSentences(section.markdown);
    if (!sentences.length) continue;
    const citedIds = [...new Set(sentences.flatMap(citationIds))];
    const citedSources = state.sources.filter((source) => citedIds.includes(source.id));
    const passages = selectChunks(section.markdown, citedSources, 4);
    const sourcePassages = passages.map(({ sourceId, text }) => ({ sourceId, text }));
    const result = await jsonCall<z.infer<typeof schema>>('factchecker', basePrompt, JSON.stringify({ sectionId: section.id, sentences: sentences.map((text, index) => ({ sentenceId: `${section.id}-sentence-${index + 1}`, text })), sourcePassages }), schema);
    const byId = new Map(result.sentences.map((answer) => [answer.sentenceId, answer]));
    const nonFactualLimit = Math.floor(sentences.length * 0.3);
    let nonFactualCount = 0;
    for (let index = 0; index < sentences.length; index += 1) {
      const sentence = sentences[index];
      if (index === 0 && cleanSentence(sentence) === `${section.heading} is the focus of this section.`) continue;
      const sentenceId = `${section.id}-sentence-${index + 1}`;
      const answer = byId.get(sentenceId);
      const acceptedAsNonFactual = answer?.factual === false && nonFactualCount < nonFactualLimit;
      if (answer?.factual === false) nonFactualCount += 1;
      if (acceptedAsNonFactual) continue;
      const citedSentenceIds = citationIds(sentence);
      let claim: Claim = {
        id: sentenceId,
        text: cleanSentence(sentence),
        sectionId: section.id,
        sourceIds: citedSentenceIds,
        verdict: answer?.factual === true ? answer.verdict : 'unsupported',
        evidenceQuote: answer?.evidenceQuote ?? '',
        reason: answer?.factual === true ? answer.reason : answer ? 'Non-factual classification exceeded the 30% section limit.' : 'Fact-checker omitted this sentence; treated as factual and unsupported.',
      };
      if (!citedSentenceIds.length) {
        claim = { ...claim, verdict: 'unsupported', evidenceQuote: '', reason: 'Factual sentence has no citation.' };
        claims.push(claim);
        continue;
      }
      if (!answer?.factual) {
        const updated = updatedSections.find((item) => item.id === section.id)!;
        Object.assign(updated, replaceSentenceCitations(updated, sentence, []));
        claim = { ...claim, sourceIds: [], verdict: 'unsupported', evidenceQuote: '', reason: claim.reason || 'Sentence is factual and requires verification.' };
        claims.push(claim);
        continue;
      }
      const guardedCited = guardEvidence([claim], citedSources)[0];
      if (guardedCited.verdict === 'unsupported' && guardedCited.reason === quoteGuardReason && answer.verdict !== 'unsupported') {
        const retryPrompt = `${basePrompt}\n\nQuote-guard retry: return one exact source sentence copied from the supplied passage without bracketed citation markers. Do not paraphrase. If no exact sentence supports it, set verdict unsupported and evidenceQuote to an empty string.`;
        const retry = await jsonCall<z.infer<typeof schema>>('factchecker', retryPrompt, JSON.stringify({ task: 'Repair the quote for this sentence only.', sentenceId, sentence, sourcePassages }), schema);
        const retryAnswer = retry.sentences.find((candidate) => candidate.sentenceId === sentenceId) ?? retry.sentences[0];
        if (retryAnswer) claim = { ...claim, verdict: retryAnswer.verdict, evidenceQuote: retryAnswer.evidenceQuote, reason: retryAnswer.reason };
      }
      const finalQuoteGuard = guardEvidence([claim], citedSources)[0];
      if (finalQuoteGuard.verdict === 'unsupported') {
        const matchesAnotherSource = state.sources.some((source) => !citedSentenceIds.includes(source.id) && quoteMatchesSource(claim.evidenceQuote, source.text));
        const reason = matchesAnotherSource ? 'citation points to the wrong source' : finalQuoteGuard.reason;
        const updated = updatedSections.find((item) => item.id === section.id)!;
        Object.assign(updated, replaceSentenceCitations(updated, sentence, []));
        claims.push({ ...finalQuoteGuard, sourceIds: [], reason });
        continue;
      }
      const matchingSources = citedSentenceIds.map((id) => citedSources.find((source) => source.id === id)).filter((source): source is Source => source !== undefined && quoteMatchesSource(claim.evidenceQuote, source.text));
      const initialCheck = await checkEntailment(sentence, claim.evidenceQuote, matchingSources, state.topic);
      let verifiedSourceIds = initialCheck.verified;
      let entailmentReason = initialCheck.reason;
      if (verifiedSourceIds.length) {
        const citedTexts = state.sources.filter((source) => verifiedSourceIds.includes(source.id)).map((source) => source.text).join('\n');
        if (sixWordShingleOverlap(sentence, citedTexts) >= 0.5) {
          const rewrite = await jsonCall<z.infer<typeof rewriteSchema>>(
            'writer',
            `${writerPrompt}\n\nFor this one sentence, paraphrase it in your own words while keeping exactly the same fact and citation. Do not copy any sentence or example from the passages. Return only the rewritten sentence.`,
            JSON.stringify({ task: 'Paraphrase this sentence to eliminate verbatim overlap while preserving its fact and citation.', sectionId: section.id, sentence, sourcePassages: passages.filter((passage) => verifiedSourceIds.includes(passage.sourceId)).map(({ sourceId, text }) => ({ sourceId, text })) }),
            rewriteSchema,
          );
          const rewrittenSentences = splitSentences(rewrite.markdown).map(stripInlineUnverifiedMarker).filter(Boolean);
          const rewritten = rewrittenSentences.length === 1 ? rewrittenSentences[0] : '';
          const rewrittenClaim = { ...claim, text: cleanSentence(rewritten), sourceIds: verifiedSourceIds };
          const rewrittenQuoteGuard = rewritten ? guardEvidence([{ ...rewrittenClaim, verdict: 'supported' }], state.sources.filter((source) => verifiedSourceIds.includes(source.id)))[0] : undefined;
          const rewrittenSources = state.sources.filter((source) => verifiedSourceIds.includes(source.id) && quoteMatchesSource(claim.evidenceQuote, source.text));
          const rewrittenCheck = rewrittenQuoteGuard?.verdict === 'supported'
            ? await checkEntailment(rewritten, claim.evidenceQuote, rewrittenSources, state.topic)
            : { verified: [], reason: 'Rewritten sentence failed the quote guard.' };
          const rewrittenText = state.sources.filter((source) => rewrittenCheck.verified.includes(source.id)).map((source) => source.text).join('\n');
          const overlapRemains = !rewritten || sixWordShingleOverlap(rewritten, rewrittenText) >= 0.5;
          if (!rewritten || !rewrittenCheck.verified.length || overlapRemains) {
            const reason = overlapRemains ? 'Sentence still overlaps the cited source after one paraphrase.' : rewrittenCheck.reason || 'Rewritten sentence failed quote or entailment verification.';
            const updated = updatedSections.find((item) => item.id === section.id)!;
            Object.assign(updated, removeSentence(updated, sentence));
            const removedClaim = { ...claim, sourceIds: [], verdict: 'unsupported' as const, reason };
            claims.push(removedClaim);
            removedClaims.push({ sectionId: section.id, sentence: claim.text, reason });
            continue;
          }
          verifiedSourceIds = rewrittenCheck.verified;
          entailmentReason = rewrittenCheck.reason;
          claim = { ...claim, text: cleanSentence(rewritten), sourceIds: verifiedSourceIds };
          const updated = updatedSections.find((item) => item.id === section.id)!;
          Object.assign(updated, replaceSentence(updated, sentence, rewritten, verifiedSourceIds));
          claims.push(claim);
          continue;
        }
      }
      const updated = updatedSections.find((item) => item.id === section.id)!;
      Object.assign(updated, replaceSentenceCitations(updated, sentence, verifiedSourceIds));
      if (!verifiedSourceIds.length) {
        claim = { ...claim, sourceIds: [], verdict: 'unsupported', reason: entailmentReason || 'No cited source both contains the quote and entails this sentence.' };
      } else {
        claim = { ...claim, sourceIds: verifiedSourceIds };
      }
      claims.push(claim);
    }
  }
  const guarded = deduplicateClaims(claims);
  const failures = deduplicateClaims(guarded.filter((claim) => claim.verdict !== 'supported'));
  const revisionCount = failures.length ? state.revisionCount + 1 : state.revisionCount;
  const capReached = failures.length > 0 && state.revisionCount >= Number(process.env.MAX_REVISIONS ?? 2);
  return {
    draft: { sections: updatedSections },
    claims: guarded,
    removedClaims: [...new Map(removedClaims.map((claim) => [claim.sentence, claim])).values()],
    revisionCount,
    reviewNotes: failures.map((claim) => `${claim.sectionId}: ${claim.text} — ${claim.reason}`),
    unresolvedClaims: capReached ? failures.map((claim) => `${claim.sectionId}: ${claim.text} — ${claim.reason}`) : [],
  };
}
function splitSectionSentences(markdown: string) {
  return splitSentences(markdown).map(stripInlineUnverifiedMarker).filter(Boolean);
}
