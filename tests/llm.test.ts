import { describe, expect, it } from 'vitest';
import { extractJson } from '../src/llm.js';
import { entailmentSchema, factCheckSchema } from '../src/agents/factchecker.js';

describe('tolerant structured output', () => {
  it('extracts JSON from fences, prose and think blocks', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a":2} Hope that helps.')).toEqual({ a: 2 });
    expect(extractJson('<think>hmm {"x":0}</think>{"a":3}')).toEqual({ a: 3 });
    expect(() => extractJson('no json here')).toThrow();
  });
  it('accepts null, missing and differently written fact-checker fields', () => {
    const parsed = factCheckSchema.parse({ sentences: [
      { sentenceId: 1, verdict: 'Partially supported', sourceIds: 'S1, S2', evidenceQuote: null },
      { sentenceId: 's1-sentence-2', text: null, factual: 'false', verdict: 'unsupported', sourceIds: null, reason: null },
    ] });
    expect(parsed.sentences[0]).toMatchObject({ sentenceId: '1', verdict: 'partially_supported', sourceIds: ['S1', 'S2'], evidenceQuote: '', factual: true, text: '', reason: '' });
    expect(parsed.sentences[1]).toMatchObject({ factual: false, sourceIds: [], evidenceQuote: '', reason: '' });
  });
  it('rejects a verdict that is genuinely unknown', () => {
    expect(() => factCheckSchema.parse({ sentences: [{ sentenceId: 'a', verdict: 'maybe' }] })).toThrow();
  });
  it('accepts string booleans and a missing reason in entailment answers', () => {
    expect(entailmentSchema.parse({ entailed: 'true' })).toEqual({ entailed: true, reason: '' });
    expect(entailmentSchema.parse({ entailed: false, reason: null })).toEqual({ entailed: false, reason: '' });
  });
});
