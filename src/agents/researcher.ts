import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { bm25, loadCorpus } from '../retrieval.js';
import type { BlogState, Source } from '../state.js';
const queries = z.object({ queries: z.array(z.string()).min(3).max(5) });
const facts = z.object({ facts: z.array(z.object({ sourceId: z.string(), fact: z.string() })) });
export async function research(state: BlogState) {
  const corpus = await loadCorpus();
  const proposed = await jsonCall('researcher', 'Propose 3 to 5 short search queries for the topic.', state.topic, queries);
  const ranked = [...new Map(proposed.queries.flatMap((q) => bm25(q, corpus, 5)).map((s) => [s.url + s.title, s])).values()];
  const sources: Source[] = ranked.map((source, i) => ({ ...source, id: `S${i + 1}` }));
  if (!sources.length) throw new Error('No matching sources found. Add real articles to corpus/ first.');
  const schema = facts.extend({ facts: z.array(z.object({ sourceId: z.string().regex(/^S\d+$/), fact: z.string() })) });
  const selected = await jsonCall('researcher', 'Select only relevant, directly supported facts. Keep source IDs exactly as supplied.', JSON.stringify({ topic: state.topic, sources }), schema);
  return { sources, researchNotes: selected.facts.filter((f) => sources.some((s) => s.id === f.sourceId)) };
}
