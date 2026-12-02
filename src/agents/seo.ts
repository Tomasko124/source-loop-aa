import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { sanitizeSlug, validateSeo } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import type { BlogState } from '../state.js';
const schema = z.object({ title: z.string(), metaDescription: z.string(), slug: z.string(), tags: z.array(z.string()) });
export async function seo(state: BlogState) {
  const prompt = await loadPrompt('seo');
  let result = await jsonCall<z.infer<typeof schema>>('seo', prompt, JSON.stringify({ topic: state.topic, body: state.finalPost }), schema);
  result = { ...result, slug: sanitizeSlug(result.slug) };
  let errors = validateSeo(result);
  if (errors.length) {
    result = await jsonCall<z.infer<typeof schema>>('seo', `${prompt}\nFix these validation errors: ${errors.join('; ')}`, JSON.stringify({ topic: state.topic, current: result }), schema);
    result = { ...result, slug: sanitizeSlug(result.slug) };
    errors = validateSeo(result);
  }
  if (errors.length) throw new Error(errors.join('; '));
  return { seo: result };
}
