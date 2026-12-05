import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { loadCorpus, selectChunks, type Passage } from '../retrieval.js';
import { loadPrompt } from '../prompts.js';
import type { BlogState, Source } from '../state.js';
const queries = z.object({ queries: z.array(z.string()).min(3).max(5) });
const facts = z.object({ facts: z.array(z.object({ sourceId: z.string(), fact: z.string() })) });
export async function research(state: BlogState) {
  const corpus = await loadCorpus();
  const prompt = await loadPrompt('researcher');
  const proposed = await jsonCall('researcher', `${prompt}\n\nPHASE: QUERIES. Respond ONLY with JSON of this exact shape: {"queries": ["query one", "query two", "query three"]}.`, JSON.stringify({ topic: state.topic }), queries);
  const candidates = new Map<string, Passage>();
  for (const query of proposed.queries) for (const passage of selectChunks(query, corpus, 5)) candidates.set(`${passage.sourceId}:${passage.text}`, passage);
  const bySource = new Map<string, Passage[]>();
  for (const passage of candidates.values()) bySource.set(passage.sourceId, [...(bySource.get(passage.sourceId) ?? []), passage]);
  const sourceOrder = [...bySource.keys()];
  const passages: Passage[] = [];
  const counts = new Map<string, number>();
  for (let round = 0; round < 3 && passages.length < 8; round += 1) {
    for (const sourceId of sourceOrder) {
      if (passages.length >= 8) break;
      if ((counts.get(sourceId) ?? 0) >= 3) continue;
      const next = bySource.get(sourceId)?.[round];
      if (!next) continue;
      passages.push(next);
      counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1);
    }
  }
  const sourceIds = [...new Set(passages.map((passage) => passage.sourceId))];
  const sources: Source[] = sourceIds.map((id, index) => {
    const source = corpus.find((doc) => doc.id === id)!;
    return { ...source, id: `S${index + 1}` };
  });
  const idMap = new Map(sourceIds.map((id, index) => [id, `S${index + 1}`]));
  const snippets = passages.map((passage) => ({ sourceId: idMap.get(passage.sourceId), title: passage.title, text: passage.text }));
  if (!sources.length) throw new Error('No matching sources found. Add real articles to corpus/ first.');
  const selected = await jsonCall<z.infer<typeof facts>>('researcher', `${prompt}\n\nPHASE: FACTS. The search queries are already done; do NOT return queries. Respond ONLY with JSON of this exact shape: {"facts": [{"sourceId": "S1", "fact": "A fact explicitly present in a passage."}]}. Use only the supplied passages and their sourceId values.`, JSON.stringify({ task: 'Select evidence-based facts from these passages.', topic: state.topic, passages: snippets }), facts);
  return { sources, researchNotes: selected.facts.filter((fact) => sources.some((source) => source.id === fact.sourceId)) };
}
