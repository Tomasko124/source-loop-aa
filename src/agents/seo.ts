import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { validateSeo } from '../guards.js';
import type { BlogState } from '../state.js';
const schema = z.object({ title: z.string(), metaDescription: z.string(), slug: z.string(), tags: z.array(z.string()) });
export async function seo(state: BlogState) {
  let result = await jsonCall<z.infer<typeof schema>>('seo', 'Create SEO metadata: title <=60 chars, description <=155 chars, 5-8 tags. Return JSON.', JSON.stringify({ topic: state.topic, body: state.finalPost }), schema);
  result = { ...result, slug: result.slug.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') };
  let errors = validateSeo(result);
  if (errors.length) {
    result = await jsonCall<z.infer<typeof schema>>('seo', `Fix these SEO validation errors: ${errors.join('; ')}`, JSON.stringify({ topic: state.topic, current: result }), schema);
    result = { ...result, slug: result.slug.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') };
    errors = validateSeo(result);
  }
  if (errors.length) throw new Error(errors.join('; '));
  return { seo: result };
}
