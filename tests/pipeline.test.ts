import { beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { buildGraph } from '../src/graph.js';
import { edit } from '../src/agents/editor.js';
import { expandDraft, findCrossSectionDuplicates, prepareDraft, refillShortSections, removeRepeatedSentences, validSectionLeadIn } from '../src/agents/writer.js';
import { removeUnsupportedAtCap, verifyEditedSections } from '../src/agents/removal.js';
import { factCheck, topicSubjectTerms } from '../src/agents/factchecker.js';
import { seo } from '../src/agents/seo.js';
import { applySavedDecision, approvalPromptFailureMessage, askSavedDecision, requestApproval, requestApprovalSafely, saveDraft } from '../src/approval.js';
import { assemblePost, citations, deduplicateClaims, guardEvidence, markUnresolved, normalizeForMatch, parseCitations, sanitizeSlug, sixWordShingleOverlap, splitSentences, validateCitations, validateSeo } from '../src/guards.js';
import { chunkText, loadCorpus, selectChunks } from '../src/retrieval.js';
import { LocalTrace } from '../src/trace.js';
import { loadPrompt } from '../src/prompts.js';
import type { BlogState, Claim, DraftSection, Source } from '../src/state.js';

const mocks = vi.hoisted(() => ({ jsonCall: vi.fn(), textCall: vi.fn(), writerUsers: [] as string[], checkerCalls: 0, failFirst: false }));
vi.mock('../src/llm.js', () => ({ jsonCall: mocks.jsonCall, textCall: mocks.textCall }));
const fixtureDir = path.resolve('tests/fixtures');
const evidence = 'The sample project evaluations record evidence for an illustrative claim originating from this sample passage';
const fixtureSource: Source = { id: 'S1', title: 'Clearly fake test fixture', url: 'https://fixture.invalid/fake-test-only', text: 'This is fabricated fixture text used only by automated tests. The sample project evaluations record evidence for an illustrative claim originating from this sample passage.' };
const baseState = (): BlogState => ({
  topic: 'Test fixture topic', brief: { audience: 'test readers', tone: 'plain', minWords: 1, maxWords: 500 },
  sources: [fixtureSource], researchNotes: [{ sourceId: 'S1', fact: 'Test-only sample claim.' }],
  outline: { sections: ['s1', 's2', 's3', 's4'].map((id) => ({ id, heading: `Heading ${id}`, goal: 'Explain a test point', keyClaims: ['The sample project tests verify a sample claim'], sourceIds: ['S1'] })) },
  draft: { sections: [] }, claims: [], reviewNotes: [], revisionCount: 0, finalPost: '',
  seo: { title: '', metaDescription: '', slug: '', tags: [] }, approval: 'pending', runId: 'unit-test', seedUnsupportedClaim: false, unresolvedClaims: [], autoApprove: true, warnings: [], expansionRounds: 0, expansionComplete: false, removedClaims: [], editorBaseline: [], editedDraft: { sections: [] },
});
function configureFakeModels() {
  mocks.checkerCalls = 0; mocks.writerUsers = []; mocks.failFirst = false;
  mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
    if (role === 'researcher') return user.includes('"task"') ? { facts: [{ sourceId: 'S1', fact: 'The sample project tests verify a sample claim.' }] } : { queries: ['sample claim', 'test fixture', 'sample project'] };
    if (role === 'outliner') return baseState().outline;
    if (role === 'writer') {
      mocks.writerUsers.push(user);
      const input = JSON.parse(user) as { outline?: { id: string } };
      const sections: Record<string, string> = {
        s1: 'The sample project tests verify a sample claim from the available fixture [S1].',
        s2: 'Independent benchmark measurements quantify system behavior for operators across several usage conditions [S1].',
        s3: 'Historical datasets describe project evolution across multiple periods and document substantial changes [S1].',
        s4: 'Implementation notes explain configuration choices, deployment steps, operational constraints, and maintenance considerations [S1].',
      };
      return { markdown: sections[input.outline?.id ?? 's1'] };
    }
    if (role === 'factchecker') {
      const input = JSON.parse(user) as { claimSentence?: string; sentenceId?: string; sentence?: string; sectionId?: string; sentences?: { sentenceId: string; text: string }[] };
      if (input.claimSentence) return { entailed: true, reason: 'The sample fixture directly states the sentence.' };
      if (!input.sentences) return { sentences: [{ sentenceId: input.sentenceId!, text: input.sentence!, factual: true, sourceIds: ['S1'], verdict: 'supported', evidenceQuote: evidence, reason: 'Quote repaired from the test fixture.' }] };
      const fail = mocks.failFirst && mocks.checkerCalls === 1 && input.sectionId === 's2';
      mocks.checkerCalls += 1;
      return { sentences: input.sentences.map((sentence, index) => ({ sentenceId: sentence.sentenceId, text: sentence.text, factual: true, sourceIds: ['S1'], verdict: fail && index === 0 ? 'unsupported' : 'supported', evidenceQuote: fail && index === 0 ? 'not present in source' : evidence, reason: fail && index === 0 ? 'Fixture failure for loop test.' : 'The quote matches the test fixture.' })) };
    }
    if (role === 'seo') return { title: 'Test Topic Guide', metaDescription: 'A test-only sample description.', slug: 'test-topic-guide', tags: ['test', 'fixture', 'sample', 'research', 'writing'] };
    throw new Error(`Unexpected fake model role ${role}`);
  });
  mocks.textCall.mockImplementation(async (_role: string, _prompt: string, user: string) => {
    const input = JSON.parse(user) as { draft?: string; sectionBody?: string };
    return input.sectionBody ?? input.draft ?? '';
  });
}
const fakeTrace = () => ({ record: vi.fn(async () => undefined) }) as unknown as LocalTrace;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.writerUsers = [];
  process.env.CORPUS_DIR = fixtureDir;
  process.env.MAX_REVISIONS = '2';
  configureFakeModels();
});

describe('offline pipeline', () => {
  it('loads the fake fixture and ranks BM25 chunks within a small source budget', async () => {
    const docs = await loadCorpus();
    const chunks = chunkText(docs[0].text);
    expect(docs).toHaveLength(1);
    expect(chunks.length).toBeGreaterThan(0);
    expect(selectChunks('sample project claim', docs, 4).length).toBeGreaterThan(0);
    expect(selectChunks('sample project claim', docs, 4).reduce((sum, item) => sum + item.text.length, 0)).toBeLessThanOrEqual(4800);
  });

  it('compiles and completes the full LangGraph with scripted models', async () => {
    const output = await buildGraph(fakeTrace()).invoke(baseState() as never) as unknown as BlogState;
    console.info('Fixture claims:', output.claims.map(({ sectionId, text, verdict, reason }) => ({ sectionId, text, verdict, reason })));
    expect(output.outline.sections).toHaveLength(4);
    expect(output.seo.slug).toBe('test-topic-guide');
    expect(output.claims.every((claim) => claim.verdict === 'supported')).toBe(true);
  });

  it('loops on a failed claim and rewrites only the flagged section', async () => {
    mocks.failFirst = true;
    const state = baseState();
    state.brief = { audience: 'test readers', tone: 'plain', minWords: 1, maxWords: 100 };
    const output = await buildGraph(fakeTrace()).invoke(state as never) as unknown as BlogState;
    console.info('Fixture claims:', output.claims.map(({ sectionId, text, verdict, reason }) => ({ sectionId, text, verdict, reason })));
    expect(output.revisionCount).toBe(1);
    expect(mocks.writerUsers).toHaveLength(5);
    const revisionRequests = mocks.writerUsers.slice(4).map((value) => JSON.parse(value) as { outline: { id: string } });
    expect(revisionRequests.map((request) => request.outline.id)).toEqual(['s2']);
    expect(output.claims.find((claim) => claim.sectionId === 's2')?.verdict).toBe('supported');
  });

  it('marks and reports claims still unresolved at the revision cap', async () => {
    process.env.MAX_REVISIONS = '1';
    const claim: Claim = { id: 'c1', text: 'Unverified fixture statement', sourceIds: ['S1'], verdict: 'partially_supported', evidenceQuote: '', reason: 'No matching evidence.', sectionId: 's1' };
    const sections: DraftSection[] = [{ id: 's1', heading: 'Heading s1', markdown: 'Unverified fixture statement [S1]. Draft body continues safely.' }];
    const result = markUnresolved(sections, [claim]);
    expect(result.sections[0].markdown).toContain('Unverified fixture statement [S1]. [unverified: No matching evidence.]');
    expect(result.sections[0].markdown).not.toContain('> **Unverified claim:**');
    expect(result.unresolved).toContain('Unverified fixture statement — No matching evidence.');
    const state = baseState(); state.revisionCount = 1; state.claims = [claim]; state.draft.sections = sections;
    const removal = await removeUnsupportedAtCap(state);
    expect(removal.draft.sections[0].markdown).toContain('Unverified fixture statement [S1]. [unverified: No matching evidence.]');
    expect(removal.draft.sections[0].markdown).not.toContain('> **Unverified claim:**');
    state.draft = removal.draft;
    state.unresolvedClaims = removal.unresolvedClaims;
    state.removedClaims = removal.removedClaims;
    mocks.textCall.mockResolvedValue('## Heading s1\\n\\nDraft body [S1].');
    const edited = await edit(state);
    expect(edited.finalPost).toContain('[unverified: No matching evidence.]');
    expect(edited.unresolvedClaims).toContain('Unverified fixture statement — No matching evidence.');
  });

  it('rewrites a verbatim factual sentence once and deletes it when the rewrite remains verbatim', async () => {
    const state = baseState();
    const copied = 'The sample project tests verify a sample claim from this sample passage [S1].';
    state.sources = [{ ...fixtureSource, text: 'The sample project tests verify a sample claim from this sample passage.' }];
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: copied }];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      const input = JSON.parse(user) as { claimSentence?: string; sentenceId?: string; sentences?: { sentenceId: string; text: string }[] };
      if (role === 'factchecker' && input.claimSentence) return { entailed: true, reason: 'Directly supported.' };
      if (role === 'factchecker') return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: ['S1'], evidenceQuote: 'The sample project tests verify a sample claim from this sample passage.', reason: 'Quote from fixture.' })) };
      if (role === 'writer') return { markdown: copied };
      throw new Error(`Unexpected fake role ${role}`);
    });
    expect(sixWordShingleOverlap(copied, state.sources[0].text)).toBeGreaterThanOrEqual(0.5);
    const result = await factCheck(state);
    expect(mocks.jsonCall.mock.calls.filter(([role]) => role === 'writer')).toHaveLength(1);
    expect(result.draft.sections[0].markdown).not.toContain('The sample project tests verify');
    expect(result.removedClaims).toContainEqual(expect.objectContaining({ sentence: 'The sample project tests verify a sample claim from this sample passage.' }));
  });

  it('deletes near-duplicates inside a section and rejects banned lead-in openings', () => {
    const section: DraftSection = { id: 's1', heading: 'Alerts', markdown: 'This system helps operators monitor incoming incident alerts [S1]. This system helps operators monitor incoming incident alerts quickly [S1]. A distinct conclusion remains.' };
    const result = removeRepeatedSentences([section]);
    expect(splitSentences(result[0].markdown)).toHaveLength(2);
    expect(validSectionLeadIn('This section covers alerts. More detail follows.')).toBe(false);
    expect(validSectionLeadIn('Alert workflows help operators identify incoming incidents.')).toBe(true);
  });

  it('limits practical-advice outline sections to research notes that support when or why to use', async () => {
    const prompt = await loadPrompt('outliner');
    expect(prompt).toContain('If the notes do not support practical advice, choose a heading that accurately describes supported source content, such as limitations or trade-offs');
    expect(prompt).toContain('support that guidance');
  });

  it('rejects a quote about reasoning models when the claim is explicitly about RAG', async () => {
    const source: Source = { ...fixtureSource, text: 'Reasoning models solve complex problems through iterative thought and careful planning.' };
    const state = baseState();
    state.topic = 'Retrieval-Augmented Generation (RAG)';
    state.sources = [source];
    state.draft.sections = [{ id: 's1', heading: 'RAG', markdown: 'RAG solves problems through retrieval and grounded context [S1].' }];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error(`Unexpected fake role ${role}`);
      const input = JSON.parse(user) as { sentences?: { sentenceId: string; text: string }[]; claimSentence?: string };
      if (input.claimSentence) throw new Error('Subject mismatch must be caught before entailment');
      return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: ['S1'], evidenceQuote: source.text, reason: 'Quote from unrelated topic.' })) };
    });
    const result = await factCheck(state);
    expect(topicSubjectTerms(state.topic)).toEqual(['rag', 'retrieval-augmented generation']);
    expect(result.claims[0].verdict).toBe('unsupported');
    expect(result.claims[0].reason).toBe('quote is about a different subject');
  });

  it('derives SEO tags only from the title and kept sentences', async () => {
    const state = baseState();
    state.seo.title = 'Sample Testing Guide';
    state.draft.sections = [{ id: 's1', heading: 'Testing', markdown: 'Sample testing uses clear measures and careful review [S1].\n\nHidden deleted phrase [unverified: removed assertion].' }];
    const output = await seo(state);
    expect(output.seo.tags.join(' ').toLowerCase()).not.toContain('hidden');
    expect(output.seo.tags.join(' ').toLowerCase()).not.toContain('deleted');
  });

  it('assembles a post whose inline citations and references validate', () => {
    const state = baseState();
    state.finalPost = 'A sample claim [S1].';
    state.seo = { title: 'Test Topic Guide', metaDescription: 'A test-only sample description.', slug: 'test-topic-guide', tags: ['test', 'fixture', 'sample', 'research', 'writing'] };
    const post = assemblePost(state);
    expect(post).toContain('# Test Topic Guide');
    expect(post).toContain('## References');
    expect(validateCitations(post, state.sources)).toEqual([]);
  });

  it('reverts editor output that introduces a citation and warns on length miss', async () => {
    const state = baseState();
    state.brief = { audience: 'test', tone: 'plain', minWords: 100, maxWords: 120 };
    state.draft.sections = [{ id: 's1', heading: 'Heading s1', markdown: 'Short safe text [S1].' }];
    mocks.textCall.mockResolvedValue('Short safe text [S1]. New unsupported citation [S2].');
    const output = await edit(state);
    expect(citations(output.finalPost)).toEqual(['S1']);
    expect(output.warnings).toEqual([
      'Final word count 6 is outside requested range 100-120 after expansion and editing.',
      'Section "Heading s1" has 4 words outside its 93-127 target band.',
    ]);
  });

  it('renumbers cited sources by first appearance in text and references', () => {
    const state = baseState();
    const second: Source = { ...fixtureSource, id: 'S2', title: 'Second cited fixture', url: 'https://fixture.invalid/second' };
    const unused: Source = { ...fixtureSource, id: 'S3', title: 'Unused fixture', url: 'https://fixture.invalid/unused' };
    state.sources = [fixtureSource, second, unused];
    state.seo.title = 'Renumbered citations';
    state.finalPost = 'Second source first [S2]. Then the first source [S1].';
    const post = assemblePost(state);
    expect(post).toContain('Second source first [S1]. Then the first source [S2].');
    expect(post).toContain('- [S1] Second cited fixture — https://fixture.invalid/second');
    expect(post).toContain('- [S2] Clearly fake test fixture — https://fixture.invalid/fake-test-only');
    expect(post).not.toContain('Unused fixture');
    expect(validateCitations(post, state.sources)).toEqual([]);
  });

  it('parses multi-id and adjacent citations and keeps trailing citations with their sentence', () => {
    expect([...parseCitations('[S1, S2] [S1,S2] [S1, S2, S3] [S1][S2]')]).toEqual(['S1', 'S2', 'S3']);
    expect(splitSentences('First data. [S1, S2] Second data [S2].')).toEqual(['First data. [S1, S2]', 'Second data [S2].']);
    expect(splitSentences('data . [S1]')).toEqual(['data. [S1]']);
  });

  it('keeps only citations whose quoted source entails the sentence', async () => {
    const state = baseState();
    state.sources = [
      fixtureSource,
      { ...fixtureSource, id: 'S2', title: 'Second fake source', url: 'https://fixture.invalid/second' },
      { ...fixtureSource, id: 'S3', title: 'Unmatching fake source', url: 'https://fixture.invalid/third', text: 'Unrelated source text with no matching sample claim for this check.' },
    ];
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: 'The sample project tests verify a sample claim Alpha [S1, S2, S3]. Another sample project tests verify a sample claim Beta [S1, S2].' }];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error(`Unexpected role ${role}`);
      const input = JSON.parse(user) as { claimSentence?: string; sourceId?: string; sentences?: { sentenceId: string; text: string }[] };
      if (input.claimSentence) return { entailed: input.claimSentence.includes('Alpha') && input.sourceId === 'S2', reason: 'Only source S2 directly supports Alpha.' };
      return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: ['S1', 'S2', 'S3'], evidenceQuote: evidence, reason: 'Quote from the fixture.' })) };
    });
    const result = await factCheck(state);
    expect(result.claims[0].sourceIds).toEqual(['S2']);
    expect(result.claims[0].verdict).toBe('supported');
    expect(result.claims[1].sourceIds).toEqual([]);
    expect(result.claims[1].verdict).toBe('unsupported');
    expect(result.draft.sections[0].markdown).toContain('Alpha [S2].');
    expect(result.draft.sections[0].markdown).toContain('Beta.');
    expect(result.draft.sections[0].markdown).not.toContain('Beta [S1');
  });

  it('accepts multi-id citation forms during sentence-level checks', async () => {
    const state = baseState();
    state.sources = [fixtureSource, { ...fixtureSource, id: 'S2' }, { ...fixtureSource, id: 'S3' }];
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: [
      'The sample project tests verify a sample claim Alpha [S1, S2].',
      'The sample project tests verify a sample claim Beta [S1,S2].',
      'The sample project tests verify a sample claim Gamma [S1, S2, S3].',
      'The sample project tests verify a sample claim Delta [S1][S2].',
    ].join(' ')}];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error(`Unexpected role ${role}`);
      const input = JSON.parse(user) as { claimSentence?: string; sentences?: { sentenceId: string; text: string }[] };
      if (input.claimSentence) return { entailed: true, reason: 'Directly stated in the fake source.' };
      return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: ['S1', 'S2', 'S3'], evidenceQuote: evidence, reason: 'Quoted from the fixture.' })) };
    });
    const result = await factCheck(state);
    expect(result.claims).toHaveLength(4);
    expect(result.claims.every((claim) => claim.verdict === 'supported')).toBe(true);
    expect(splitSentences(result.draft.sections[0].markdown).every((sentence) => parseCitations(sentence).size <= 2)).toBe(true);
  });

  it('normalizes citation markers, spacing, curly punctuation, and case in quotes', () => {
    const source: Source = { ...fixtureSource, text: 'The [1] QUICK “brown” fox [citation needed] jumps over the lazy dog with remarkable speed.' };
    const claim: Claim = { id: 'c1', text: 'The fox jumps.', sourceIds: ['S1'], verdict: 'supported', evidenceQuote: 'the   quick “BROWN” fox jumps over the lazy dog with remarkable speed', reason: '', sectionId: 's1' };
    expect(guardEvidence([claim], [source])[0].verdict).toBe('supported');
    expect(normalizeForMatch('[2] ABC!')).toBe('abc');
  });

  it('rejects absent quotes and verifies ellipsis fragments in order', () => {
    const source: Source = { ...fixtureSource, text: 'First fragment has more than twenty five characters here. A gap. Second fragment also has over twenty five characters.' };
    const absent: Claim = { id: 'c1', text: 'Absent', sourceIds: ['S1'], verdict: 'supported', evidenceQuote: 'A completely unrelated sentence that is nowhere inside this source text.', reason: '', sectionId: 's1' };
    const ellipsis: Claim = { ...absent, id: 'c2', evidenceQuote: 'First fragment has more than twenty five characters...Second fragment also has over twenty five characters.' };
    const reversed: Claim = { ...absent, id: 'c3', evidenceQuote: 'Second fragment also has over twenty five characters...First fragment has more than twenty five characters here.' };
    expect(guardEvidence([absent, ellipsis, reversed], [source]).map((claim) => claim.verdict)).toEqual(['unsupported', 'supported', 'unsupported']);
  });

  it('deduplicates claims by normalized text across sections', () => {
    const claims: Claim[] = [
      { id: 'a', text: 'A repeated claim!', sourceIds: [], verdict: 'unsupported', evidenceQuote: '', reason: '', sectionId: 's1' },
      { id: 'b', text: 'a repeated claim', sourceIds: [], verdict: 'unsupported', evidenceQuote: '', reason: '', sectionId: 's1' },
      { id: 'c', text: 'A repeated claim', sourceIds: [], verdict: 'unsupported', evidenceQuote: '', reason: '', sectionId: 's2' },
    ];
    expect(deduplicateClaims(claims).map((claim) => claim.id)).toEqual(['a']);
  });

  it('deletes later cross-section duplicates and preserves distinct content', async () => {
    const state = baseState();
    state.brief = { audience: 'test', tone: 'plain', minWords: 1, maxWords: 500 };
    state.outline.sections = state.outline.sections.slice(0, 2);
    state.draft.sections = [
      { id: 's1', heading: 'First', markdown: 'A repeated sample sentence appears here [S1].' },
      { id: 's2', heading: 'Second', markdown: 'A repeated sample sentence appears here [S1].' },
    ];
    expect(findCrossSectionDuplicates(state.draft.sections)).toHaveLength(1);
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role === 'writer') {
        mocks.writerUsers.push(user);
        return { markdown: 'A distinct rewritten sentence stays here with enough words [S1].' };
      }
      throw new Error(`Unexpected role ${role}`);
    });
    const prepared = await prepareDraft(state);
    expect(findCrossSectionDuplicates(prepared.draft.sections)).toHaveLength(0);
    expect(prepared.draft.sections[0].markdown).not.toContain('A repeated sample sentence appears here');
  });

  it('detects near-duplicate sentences across different sections by token overlap', () => {
    const sections: DraftSection[] = [
      { id: 's1', heading: 'First', markdown: 'This tool helps teams monitor system alerts quickly [S1].' },
      { id: 's2', heading: 'Second', markdown: 'This tool helps teams track system alerts quickly [S1].' },
    ];
    expect(findCrossSectionDuplicates(sections)).toEqual([{ sectionId: 's2', sentence: 'This tool helps teams track system alerts quickly [S1].' }]);
  });

  it('deletes unsupported sentences at the cap and records their reason', async () => {
    const state = baseState();
    const sentence = 'Unsupported fixture claim [S1].';
    state.claims = [{ id: 'c1', text: 'Unsupported fixture claim.', sourceIds: ['S1'], verdict: 'unsupported', evidenceQuote: '', reason: 'No source support.', sectionId: 's1' }];
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: `${sentence} ${Array(65).fill('safe').join(' ')}.` }];
    const output = await removeUnsupportedAtCap(state);
    expect(output.draft.sections[0].markdown).not.toContain('Unsupported fixture claim');
    expect(output.draft.sections[0].markdown).not.toContain('Unverified claim');
    expect(output.removedClaims).toEqual([{ sectionId: 's1', sentence: 'Unsupported fixture claim.', reason: 'No source support.' }]);
  });

  it('marks an unsupported claim when its sentence cannot be found in the section', async () => {
    const state = baseState();
    const claim: Claim = { id: 'missing', text: 'Sentence absent from this section.', sourceIds: ['S1'], verdict: 'unsupported', evidenceQuote: '', reason: 'Missing from draft.', sectionId: 's1' };
    const marker = ' [unverified: Missing from draft.]';
    state.claims = [claim];
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: 'Safe sentence stays here.' }];
    const output = await removeUnsupportedAtCap(state);
    expect(output.draft.sections[0].markdown).toBe(`Safe sentence stays here.${marker}`);
    expect(output.unresolvedClaims).toEqual(['Sentence absent from this section. — Missing from draft.']);
    expect(output.removedClaims).toEqual([]);
  });

  it('deletes a located unsupported sentence when exactly 60 words remain', async () => {
    const state = baseState();
    state.claims = [{ id: 'located', text: 'Claim to remove.', sourceIds: ['S1'], verdict: 'unsupported', evidenceQuote: '', reason: 'No support.', sectionId: 's1' }];
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: `Claim to remove [S1]. ${Array(60).fill('safe').join(' ')}.` }];
    const output = await removeUnsupportedAtCap(state);
    expect(output.draft.sections[0].markdown).not.toContain('Claim to remove');
    expect(output.draft.sections[0].markdown).not.toContain('Unverified claim');
    expect(output.removedClaims).toEqual([{ sectionId: 's1', sentence: 'Claim to remove.', reason: 'No support.' }]);
    expect(output.unresolvedClaims).toEqual([]);
  });

  it('replaces unresolved reporting with only the final fact-check pass', async () => {
    const state = baseState();
    state.unresolvedClaims = ['stale earlier concern'];
    state.draft.sections = [{ id: 's1', heading: 'Heading s1', markdown: `The sample project tests verify a sample claim [S1].` }];
    const output = await factCheck(state);
    expect(output.unresolvedClaims).toEqual([]);
  });

  it('asks again after empty approval input', async () => {
    const ask = vi.fn().mockResolvedValueOnce('').mockResolvedValueOnce('approve');
    await expect(requestApproval(ask, [], [])).resolves.toEqual({ decision: 'approve', feedback: '' });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][0]).toContain('Please enter approve');
  });

  it('keeps the saved draft and prints the separate approval command on EOF', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'sourceloop-approval-'));
    try {
      const state = baseState();
      state.seo.slug = 'test-slug';
      const post = '# Test title\n\n## Section\n';
      const draftPath = await saveDraft(directory, state, post);
      let printed = '';
      let traceReason = '';
      const result = await requestApprovalSafely(
        async () => { throw new Error('readline closed'); },
        [], [], 0,
        () => true,
        async (reason) => { traceReason = reason; printed = approvalPromptFailureMessage(draftPath, 'test-slug'); },
      );
      expect(result).toBeUndefined();
      expect(await readFile(draftPath, 'utf8')).toBe(post);
      expect(printed).toBe(`Approval input was not received. The draft is saved at ${draftPath}. Run: npm run approve -- test-slug`);
      expect(traceReason).toBe('EOF');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('uses fake stdin to collect only approve or reject for the saved-draft command', async () => {
    const ask = vi.fn().mockResolvedValueOnce('later').mockResolvedValueOnce('approve');
    await expect(askSavedDecision(ask)).resolves.toBe('approve');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('publishes the saved draft only after the standalone approval decision', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'sourceloop-approve-script-'));
    try {
      const state = baseState();
      const post = '# Test title\n\n## Section\n';
      await saveDraft(directory, state, post);
      const rejected = await applySavedDecision(directory, 'reject');
      expect(rejected.approval).toBe('rejected');
      await expect(readFile(path.join(directory, 'post.md'), 'utf8')).rejects.toThrow();
      const approved = await applySavedDecision(directory, 'approve');
      expect(approved.approval).toBe('approved');
      expect(await readFile(path.join(directory, 'post.md'), 'utf8')).toBe(post);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reverts an edited section when final sentence verification finds a new failure', async () => {
    const state = baseState();
    const before = `${Array(249).fill('safe').join(' ')} [S1].`;
    const candidate = `Uncited new fact. ${Array(247).fill('newword').join(' ')}.`;
    state.brief = { audience: 'test', tone: 'plain', minWords: 1, maxWords: 500 };
    state.draft.sections = [{ id: 's1', heading: 'Verified', markdown: before }];
    mocks.textCall.mockResolvedValue(candidate);
    const edited = await edit(state);
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error(`Unexpected role ${role}`);
      const input = JSON.parse(user) as { sentences: { sentenceId: string; text: string }[] };
      return { sentences: input.sentences.map((sentence) => ({ ...sentence, factual: true, verdict: 'unsupported', sourceIds: [], evidenceQuote: '', reason: 'No citation.' })) };
    });
    const verified = await verifyEditedSections({ ...state, ...edited });
    expect('finalPost' in verified && verified.finalPost?.includes(before)).toBe(true);
    expect('warnings' in verified && verified.warnings?.[0]?.includes('restored pre-edit text')).toBe(true);
  });

  it('cleans editor commentary and model-created unverified markers, then uses only code markers', async () => {
    const state = baseState();
    state.brief = { audience: 'test', tone: 'plain', minWords: 50, maxWords: 60 };
    state.outline.sections = [{ id: 's1', heading: 'Only section', goal: '', keyClaims: [], sourceIds: [] }];
    state.draft.sections = [{ id: 's1', heading: 'Only section', markdown: 'old safe body' }];
    const body = Array(50).fill('word').join(' ');
    mocks.textCall.mockResolvedValue(`${body}\n> **Unverified claim:** fabricated by editor (fake reason)\nThis revised version adds commentary.\n---\nHere is more commentary.`);
    const output = await edit(state);
    expect(output.finalPost).toContain(`## Only section\n\n${body}`);
    expect(output.finalPost).not.toContain('Unverified claim');
    expect(output.finalPost).not.toContain('This revised');
    expect(output.finalPost).not.toContain('---');

    state.revisionCount = 2;
    state.claims = [{ id: 'c1', text: 'Unresolved test claim.', sourceIds: [], verdict: 'unsupported', evidenceQuote: '', reason: 'No support.', sectionId: 's1' }];
    state.draft.sections = [{ id: 's1', heading: 'Only section', markdown: 'Unresolved test claim. A short supporting section.' }];
    const removal = await removeUnsupportedAtCap(state);
    expect(removal.draft.sections[0].markdown).toContain('Unresolved test claim. [unverified: No support.]');
    state.draft = removal.draft;
    state.unresolvedClaims = removal.unresolvedClaims;
    state.removedClaims = removal.removedClaims;
    const bodyKeepingClaim = `Unresolved test claim. ${Array(47).fill('word').join(' ')}`;
    mocks.textCall.mockResolvedValue(bodyKeepingClaim);
    const marked = await edit(state);
    expect(marked.finalPost).toContain('Unresolved test claim. [unverified: No support.]');
    expect(marked.finalPost).not.toContain('fabricated by editor');
  });

  it('refills a short section once and removes failing refill sentences', async () => {
    const state = baseState();
    state.brief = { audience: 'test', tone: 'plain', minWords: 100, maxWords: 100 };
    state.outline.sections = [{ id: 's1', heading: 'Sample topic', goal: '', keyClaims: [], sourceIds: ['S1'] }];
    state.draft.sections = [{ id: 's1', heading: 'Sample topic', markdown: 'A short lead-in names the topic [S1].' }];
    state.removedClaims = [{ sectionId: 's1', sentence: 'A removed fact from earlier.', reason: 'Unsupported.' }];
    const writerRequests: string[] = [];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role === 'writer') {
        writerRequests.push(user);
        return { markdown: 'This section covers sample project testing [S1]. The sample project tests verify a sample claim [S1]. An unsupported refill addition has no citation.' };
      }
      if (role !== 'factchecker') throw new Error(`Unexpected role ${role}`);
      const input = JSON.parse(user) as { claimSentence?: string; sentences?: { sentenceId: string; text: string }[] };
      if (input.claimSentence) return { entailed: true, reason: 'Directly stated in the fake source.' };
      return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: ['S1'], evidenceQuote: evidence, reason: 'Fixture quote.' })) };
    });
    const output = await refillShortSections(state);
    expect(writerRequests).toHaveLength(1);
    expect(writerRequests[0]).toContain('A removed fact from earlier.');
    expect(output.draft.sections[0].markdown).toContain('The sample project tests verify a sample claim [S1].');
    expect(splitSentences(output.draft.sections[0].markdown)[0]).toBe('This section covers sample project testing [S1].');
    expect(output.draft.sections[0].markdown).not.toContain('unsupported refill addition');
    expect(output.removedClaims).toContainEqual({ sectionId: 's1', sentence: 'An unsupported refill addition has no citation.', reason: 'Factual sentence has no citation.' });
  });

  it('expands short sections no more than twice each', async () => {
    const state = baseState();
    state.brief = { audience: 'test', tone: 'plain', minWords: 100, maxWords: 140 };
    state.draft.sections = [
      { id: 's1', heading: 'Shortest', markdown: 'Tiny.' },
      { id: 's2', heading: 'Longer', markdown: 'A slightly longer but still very small section.' },
    ];
    const output = await expandDraft(state);
    expect(output.expansionRounds).toBe(2);
    expect(output.expansionComplete).toBe(true);
    expect(mocks.writerUsers).toHaveLength(4);
  });

  it('trims an overlong section after two Writer attempts without deleting its first sentence', async () => {
    const state = baseState();
    state.brief = { audience: 'test', tone: 'plain', minWords: 85, maxWords: 115 };
    state.outline.sections = [{ id: 's1', heading: 'Long', goal: '', keyClaims: [], sourceIds: ['S1'] }];
    state.draft.sections = [{ id: 's1', heading: 'Long', markdown: `${Array(150).fill('initial').join(' ')}.` }];
    const first = `${Array(110).fill('anchor').join(' ')}.`;
    const candidate = `${first} ${Array(20).fill('extra').join(' ')}.`;
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'writer') throw new Error(`Unexpected role ${role}`);
      mocks.writerUsers.push(user);
      return { markdown: candidate };
    });
    const output = await prepareDraft(state);
    expect(output.draft.sections[0].markdown).toContain(first);
    expect(output.draft.sections[0].markdown).not.toContain('extra');
    expect(mocks.writerUsers).toHaveLength(2);
  });

  it('flags uncited factual sentences as unsupported', async () => {
    const state = baseState();
    state.draft.sections = [{ id: 's1', heading: 'Facts', markdown: 'The sample project tests verify a sample claim.' }];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error('Unexpected role');
      const input = JSON.parse(user) as { sentences: { sentenceId: string; text: string }[] };
      return { sentences: input.sentences.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: [], evidenceQuote: evidence, reason: 'Model asserted support.' })) };
    });
    const output = await factCheck(state);
    expect(output.claims[0].verdict).toBe('unsupported');
    expect(output.claims[0].reason).toBe('Factual sentence has no citation.');
  });

  it('marks a source quote as unsupported when entailment fails', async () => {
    const state = baseState();
    state.draft.sections = [{ id: 's1', heading: 'Claims', markdown: 'Developers need this approach to be faster [S1].' }];
    const entailmentInputs: { claimSentence?: string; matchedSourceQuote?: string; neighbouringSourceSentences?: string }[] = [];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error('Unexpected role');
      const input = JSON.parse(user) as { claimSentence?: string; matchedSourceQuote?: string; neighbouringSourceSentences?: string; sentences?: { sentenceId: string; text: string }[] };
      if (input.claimSentence) { entailmentInputs.push(input); return { entailed: false, reason: 'The quote says nothing about developer needs or speed.' }; }
      return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'supported', sourceIds: ['S1'], evidenceQuote: evidence, reason: 'Quote was found.' })) };
    });
    const output = await factCheck(state);
    expect(output.claims[0].verdict).toBe('unsupported');
    expect(output.claims[0].reason).toContain('developer needs');
    expect(entailmentInputs[0].claimSentence).toBe('Developers need this approach to be faster [S1].');
    expect(entailmentInputs[0].matchedSourceQuote).toBe(evidence);
    expect(entailmentInputs[0].neighbouringSourceSentences).toContain('This is fabricated fixture text');
    expect(entailmentInputs[0].neighbouringSourceSentences).toContain('from this sample passage.');
  });

  it('flags a quote found only in a different source as a wrong-source citation', async () => {
    const state = baseState();
    state.sources = [
      { ...fixtureSource, text: 'A different source about unrelated fixture content with enough detail.' },
      { id: 'S2', title: 'Other fake fixture', url: 'https://fixture.invalid/other', text: evidence },
    ];
    state.draft.sections = [{ id: 's1', heading: 'Claims', markdown: 'The sample project tests verify a sample claim [S1].' }];
    mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
      if (role !== 'factchecker') throw new Error('Unexpected role');
      const input = JSON.parse(user) as { sentences?: { sentenceId: string; text: string }[] };
      return { sentences: input.sentences!.map((sentence) => ({ ...sentence, factual: true, verdict: 'unsupported', sourceIds: ['S1'], evidenceQuote: evidence, reason: 'Not supported.' })) };
    });
    const output = await factCheck(state);
    expect(output.claims[0].verdict).toBe('unsupported');
    expect(output.claims[0].reason).toBe('citation points to the wrong source');
  });

  it('keeps final headings at level two with exactly one H1 title', () => {
    const state = baseState();
    state.seo.title = 'Test title';
    state.finalPost = '## Test title\n\n### Section one\n\nText.';
    const post = assemblePost(state);
    const headings = [...post.matchAll(/^#{1,6}\s.*$/gm)].map((match) => match[0]);
    expect(headings).toEqual(['# Test title', '## Section one', '## References']);
    expect(headings.filter((heading) => heading.startsWith('# '))).toHaveLength(1);
  });

  it('validates SEO and sanitizes slugs deterministically', () => {
    expect(validateSeo({ title: 'Good', metaDescription: 'Brief', slug: 'good-title', tags: ['a', 'b', 'c', 'd', 'e'] })).toEqual([]);
    expect(validateSeo({ title: 'x'.repeat(61), metaDescription: 'x'.repeat(156), slug: 'Bad Slug', tags: ['a'] })).toHaveLength(4);
    expect(sanitizeSlug(' Héllo, World! ')).toBe('hello-world');
  });
});
