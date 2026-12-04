import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { deduplicateClaims, guardEvidence, parseCitations, quoteMatchesSource, splitSentences } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import { selectChunks } from '../retrieval.js';
import type { BlogState, Claim, DraftSection, Source } from '../state.js';

const schema = z.object({ sentences: z.array(z.object({ sentenceId: z.string(), text: z.string(), factual: z.boolean(), verdict: z.enum(['supported', 'partially_supported', 'unsupported']), sourceIds: z.array(z.string()), evidenceQuote: z.string(), reason: z.string() })) });
const entailmentSchema = z.object({ entailed: z.boolean(), reason: z.string() });
const quoteGuardReason = 'Evidence quote was not found in the cited source.';
const citationIds = (sentence: string) => [...parseCitations(sentence)];

function replaceSentenceCitations(section: DraftSection, sentence: string, ids: string[]) {
  const withoutCitations = sentence.replace(/\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]/gi, '').trim().replace(/\s+([.!?])/g, '$1');
  const punctuation = withoutCitations.match(/[.!?]+["'’”)]*$/u)?.[0] ?? '';
  const text = punctuation ? withoutCitations.slice(0, -punctuation.length).trimEnd() : withoutCitations;
  const replacement = `${text}${ids.length ? ` [${ids.join(', ')}]` : ''}${punctuation}`;
  return { ...section, markdown: section.markdown.replace(sentence, replacement) };
}

function sourceContext(source: Source, quote: string) {
  const sentences = splitSentences(source.text);
  const index = sentences.findIndex((sentence) => quoteMatchesSource(quote, sentence));
  return sentences.slice(Math.max(0, index - 1), index + 2).join(' ');
}

export async function factCheck(state: BlogState) {
  const claims: Claim[] = [];
  const updatedSections = state.draft.sections.map((section) => ({ ...section }));
  const basePrompt = await loadPrompt('factchecker');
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
      const sentenceId = `${section.id}-sentence-${index + 1}`;
      const answer = byId.get(sentenceId);
      const acceptedAsNonFactual = answer?.factual === false && nonFactualCount < nonFactualLimit;
      if (answer?.factual === false) nonFactualCount += 1;
      if (acceptedAsNonFactual) continue;
      const citedSentenceIds = citationIds(sentence);
      let claim: Claim = {
        id: sentenceId,
        text: sentence.replace(/\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]/gi, '').trim().replace(/\s+([.!?])/g, '$1'),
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
      const verifiedSourceIds: string[] = [];
      let entailmentReason = '';
      for (const source of matchingSources) {
        const entailment = await jsonCall<z.infer<typeof entailmentSchema>>(
          'factchecker',
          'Decide whether the claim sentence is directly stated or clearly implied by the supplied passage. Return JSON exactly: {"entailed": true|false, "reason": "..."}.',
          JSON.stringify({ claimSentence: sentence, sourceId: source.id, matchedSourceQuote: claim.evidenceQuote, neighbouringSourceSentences: sourceContext(source, claim.evidenceQuote) }),
          entailmentSchema,
          { temperature: 0 },
        );
        if (entailment.entailed) verifiedSourceIds.push(source.id);
        else entailmentReason ||= entailment.reason;
        if (verifiedSourceIds.length === 2) break;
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
    revisionCount,
    reviewNotes: failures.map((claim) => `${claim.sectionId}: ${claim.text} — ${claim.reason}`),
    unresolvedClaims: capReached ? failures.map((claim) => `${claim.sectionId}: ${claim.text} — ${claim.reason}`) : [],
  };
}
function splitSectionSentences(markdown: string) {
  return splitSentences(markdown);
}
