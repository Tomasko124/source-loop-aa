import { describe, expect, it } from 'vitest';
import { bm25 } from '../src/retrieval.js';
import { guardEvidence, validateCitations, validateSeo, wordCount } from '../src/guards.js';
import type { Claim, Source } from '../src/state.js';
const source: Source = { id: 'S1', title: 'Fixture', url: 'https://fixture.invalid', text: 'The sample instrument measures temperature accurately.' };
const claim: Claim = { id: 'C1', text: 'It measures temperature.', sourceIds: ['S1'], verdict: 'supported', evidenceQuote: 'absent phrase', reason: '', sectionId: 's1' };
describe('deterministic guards', () => {
  it('ranks lexical BM25 matches', () => expect(bm25('instrument temperature', [source])).toHaveLength(1));
  it('downgrades evidence quotes not present in the cited source', () => expect(guardEvidence([claim], [source])[0].verdict).toBe('unsupported'));
  it('checks citation/reference consistency', () => expect(validateCitations('Fact [S1]\n\n## References\n- [S1] Fixture', [source])).toEqual([]));
  it('counts words and validates SEO metadata', () => {
    expect(wordCount('one two-three')).toBe(2);
    expect(validateSeo({ title: 'Title', metaDescription: 'Short description', slug: 'short-description', tags: ['a','b','c','d','e'] })).toEqual([]);
  });
});
