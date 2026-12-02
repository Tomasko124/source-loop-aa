import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { loadPrompt } from '../prompts.js';
import type { BlogState } from '../state.js';
const schema = z.object({ sections: z.array(z.object({ id: z.string(), heading: z.string(), goal: z.string(), keyClaims: z.array(z.string()), sourceIds: z.array(z.string()) })).min(4).max(6) });
export async function outline(state: BlogState) {
  const result = await jsonCall<z.infer<typeof schema>>('outliner', await loadPrompt('outliner'), JSON.stringify({ topic: state.topic, brief: state.brief, sources: state.sources.map(({ id, title }) => ({ id, title })), researchNotes: state.researchNotes }), schema);
  return { outline: result };
}
