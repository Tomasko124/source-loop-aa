import { z } from 'zod';
import { jsonCall } from '../llm.js';
import { parseCitations, sanitizeSlug, validateSeo } from '../guards.js';
import { loadPrompt } from '../prompts.js';
import type { BlogState } from '../state.js';
const schema = z.object({ title: z.string(), metaDescription: z.string(), slug: z.string(), tags: z.array(z.string()) });
function splitKeptSentences(text: string) {
  return text.split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
}
function deriveTags(text: string, suggested: string[]) {
  const allowed = new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 3));
  const tags = suggested.map((tag) => tag.trim()).filter((tag) => tag && tag.split(/\s+/).every((word) => allowed.has(word.toLowerCase())));
  for (const word of allowed) if (tags.length >= 8) break; else if (!tags.some((tag) => tag.toLowerCase() === word)) tags.push(word);
  return tags.slice(0, 8);
}
export async function seo(state: BlogState) {
  const prompt = await loadPrompt('seo');
  const title = state.seo.title;
  const keptSections = state.draft.sections.map((section) => section.markdown.split('\n').filter((line) => !line.startsWith('> **Unverified claim:**')).join('\n'));
  const sectionTexts = keptSections.flatMap((markdown) => splitKeptSentences(markdown).filter((sentence) => !/\[unverified:/i.test(sentence)));
  const usedSourceIds = new Set(sectionTexts.flatMap((sentence) => [...parseCitations(sentence)]));
  const tagsFromKeptText = [title, ...sectionTexts.map((sentence) => sentence.replace(/\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]/gi, '').replace(/\s*\[unverified:[^\]]*\]/gi, ''))].join(' ');
  let result = await jsonCall<z.infer<typeof schema>>('seo', prompt, JSON.stringify({ topic: state.topic, title, body: sectionTexts.join(' '), tagsFromKeptText, usedSourceIds: [...usedSourceIds] }), schema);
  const tagText = `${result.title} ${tagsFromKeptText}`;
  result = { ...result, tags: deriveTags(tagText, result.tags) };
  result = { ...result, slug: sanitizeSlug(result.slug) };
  let errors = validateSeo(result);
  if (errors.length) {
    result = await jsonCall<z.infer<typeof schema>>('seo', `${prompt}\nFix these validation errors: ${errors.join('; ')}`, JSON.stringify({ topic: state.topic, current: { ...result, tags: deriveTags(`${result.title} ${tagsFromKeptText}`, result.tags) }, title: result.title, body: sectionTexts.join(' '), tagsFromKeptText }), schema);
    result = { ...result, tags: deriveTags(`${result.title} ${tagsFromKeptText}`, result.tags), slug: sanitizeSlug(result.slug) };
    errors = validateSeo(result);
  }
  if (errors.length) throw new Error(errors.join('; '));
  return { seo: result };
}
