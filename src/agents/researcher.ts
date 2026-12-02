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
  const proposed = await jsonCall('researcher', prompt, JSON.stringify({ topic: state.topic }), queries);
  const passageMap = new Map<string, Passage>();
  for (const query of proposed.queries) for (const passage of selectChunks(query, corpus, 3)) passageMap.set(`${passage.sourceId}:${passage.text.slice(0, 40)}`, passage);
  const passages = [...passageMap.values()].slice(0, 4);
  const sourceIds = [...new Set(passages.map((passage) => passage.sourceId))];
  const sources: Source[] = sourceIds.map((id, index) => {
    const source = corpus.find((doc) => doc.id === id)!;
    return { ...source, id: `S${index + 1}` };
  });
  const idMap = new Map(sourceIds.map((id, index) => [id, `S${index + 1}`]));
  const snippets = passages.map((passage) => ({ sourceId: idMap.get(passage.sourceId), title: passage.title, text: passage.text }));
  if (!sources.length) throw new Error('No matching sources found. Add real articles to corpus/ first.');
  const selected = await jsonCall<z.infer<typeof facts>>('researcher', prompt, JSON.stringify({ task: 'Select evidence-based facts from these passages.', topic: state.topic, passages: snippets }), facts);
  return { sources, researchNotes: selected.facts.filter((fact) => sources.some((source) => source.id === fact.sourceId)) };
}
