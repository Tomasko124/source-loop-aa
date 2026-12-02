import { beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { buildGraph } from '../src/graph.js';
import { edit } from '../src/agents/editor.js';
import { assemblePost, citations, markUnresolved, sanitizeSlug, validateCitations, validateSeo } from '../src/guards.js';
import { chunkText, loadCorpus, selectChunks } from '../src/retrieval.js';
import { LocalTrace } from '../src/trace.js';
import type { BlogState, Claim, DraftSection, Source } from '../src/state.js';

const mocks = vi.hoisted(() => ({ jsonCall: vi.fn(), textCall: vi.fn(), writerUsers: [] as string[], checkerCalls: 0, failFirst: false }));
vi.mock('../src/llm.js', () => ({ jsonCall: mocks.jsonCall, textCall: mocks.textCall }));
const fixtureDir = path.resolve('tests/fixtures');
const evidence = 'The sample project tests verify a sample claim';
const fixtureSource: Source = { id: 'S1', title: 'Clearly fake test fixture', url: 'https://fixture.invalid/fake-test-only', text: 'This is fabricated fixture text used only by automated tests. The sample project tests verify a sample claim from this sample passage.' };
const baseState = (): BlogState => ({
  topic: 'Test fixture topic', brief: { audience: 'test readers', tone: 'plain', minWords: 1, maxWords: 500 },
  sources: [fixtureSource], researchNotes: [{ sourceId: 'S1', fact: 'Test-only sample claim.' }],
  outline: { sections: ['s1', 's2', 's3', 's4'].map((id) => ({ id, heading: `Heading ${id}`, goal: 'Explain a test point', keyClaims: ['The sample project tests verify a sample claim'], sourceIds: ['S1'] })) },
  draft: { sections: [] }, claims: [], reviewNotes: [], revisionCount: 0, finalPost: '',
  seo: { title: '', metaDescription: '', slug: '', tags: [] }, approval: 'pending', runId: 'unit-test', seedUnsupportedClaim: false, unresolvedClaims: [], autoApprove: true, warnings: [],
});
function configureFakeModels() {
  mocks.checkerCalls = 0; mocks.writerUsers = []; mocks.failFirst = false;
  mocks.jsonCall.mockImplementation(async (role: string, _prompt: string, user: string) => {
    if (role === 'researcher') return user.includes('"task"') ? { facts: [{ sourceId: 'S1', fact: 'The sample project tests verify a sample claim.' }] } : { queries: ['sample claim', 'test fixture', 'sample project'] };
    if (role === 'outliner') return baseState().outline;
    if (role === 'writer') {
      mocks.writerUsers.push(user);
      return { markdown: `The sample project tests verify a sample claim [S1]. This is a clearly fake example for the section.` };
    }
    if (role === 'factchecker') {
      const input = JSON.parse(user) as { sectionId: string };
      const fail = mocks.failFirst && mocks.checkerCalls === 1 && input.sectionId === 's2';
      mocks.checkerCalls += 1;
      return { claims: [{ id: `${input.sectionId}-c1`, text: 'The sample project tests verify a sample claim.', sourceIds: ['S1'], verdict: fail ? 'unsupported' : 'supported', evidenceQuote: fail ? 'not present in source' : evidence, reason: fail ? 'Fixture failure for loop test.' : 'The quote matches the test fixture.', sectionId: input.sectionId }] };
    }
    if (role === 'seo') return { title: 'Test Topic Guide', metaDescription: 'A test-only sample description.', slug: 'test-topic-guide', tags: ['test', 'fixture', 'sample', 'research', 'writing'] };
    throw new Error(`Unexpected fake model role ${role}`);
  });
  mocks.textCall.mockImplementation(async (_role: string, _prompt: string, user: string) => (JSON.parse(user) as { draft: string }).draft);
}
const fakeTrace = () => ({ record: vi.fn(async () => undefined) }) as unknown as LocalTrace;

beforeEach(() => {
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
    expect(output.outline.sections).toHaveLength(4);
    expect(output.seo.slug).toBe('test-topic-guide');
    expect(output.claims.every((claim) => claim.verdict === 'supported')).toBe(true);
  });

  it('loops on a failed claim and rewrites only the flagged section', async () => {
    mocks.failFirst = true;
    const output = await buildGraph(fakeTrace()).invoke(baseState() as never) as unknown as BlogState;
    expect(output.revisionCount).toBe(1);
    expect(mocks.writerUsers).toHaveLength(5);
    const revisionRequests = mocks.writerUsers.slice(4).map((value) => JSON.parse(value) as { outline: { id: string } });
    expect(revisionRequests.map((request) => request.outline.id)).toEqual(['s2']);
    expect(output.claims.find((claim) => claim.sectionId === 's2')?.verdict).toBe('supported');
  });

  it('marks and reports claims still unresolved at the revision cap', async () => {
    process.env.MAX_REVISIONS = '1';
    const claim: Claim = { id: 'c1', text: 'Unverified fixture statement', sourceIds: ['S1'], verdict: 'partially_supported', evidenceQuote: '', reason: 'No matching evidence.', sectionId: 's1' };
    const sections: DraftSection[] = [{ id: 's1', heading: 'Heading s1', markdown: 'Draft body [S1].' }];
    const result = markUnresolved(sections, [claim]);
    expect(result.sections[0].markdown).toContain('> **Unverified claim:** Unverified fixture statement (No matching evidence.)');
    expect(result.unresolved).toContain('Unverified fixture statement — No matching evidence.');
    const state = baseState(); state.revisionCount = 1; state.claims = [claim]; state.draft.sections = sections;
    mocks.textCall.mockResolvedValue('## Heading s1\\n\\nDraft body [S1].');
    const edited = await edit(state);
    expect(edited.finalPost).toContain('> **Unverified claim:** Unverified fixture statement (No matching evidence.)');
    expect(edited.unresolvedClaims).toContain('Unverified fixture statement — No matching evidence.');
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
    expect(output.warnings).toHaveLength(1);
  });

  it('validates SEO and sanitizes slugs deterministically', () => {
    expect(validateSeo({ title: 'Good', metaDescription: 'Brief', slug: 'good-title', tags: ['a', 'b', 'c', 'd', 'e'] })).toEqual([]);
    expect(validateSeo({ title: 'x'.repeat(61), metaDescription: 'x'.repeat(156), slug: 'Bad Slug', tags: ['a'] })).toHaveLength(4);
    expect(sanitizeSlug(' Héllo, World! ')).toBe('hello-world');
  });
});
