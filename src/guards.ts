import type { Claim, Source } from './state.js';
const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
export function guardEvidence(claims: Claim[], sources: Source[]): Claim[] {
  return claims.map((claim) => {
    if (!claim.sourceIds.length) return { ...claim, verdict: 'unsupported', reason: claim.reason || 'No citations provided.' };
    const cited = sources.filter((s) => claim.sourceIds.includes(s.id));
    const valid = cited.some((s) => normalize(s.text).includes(normalize(claim.evidenceQuote)) && claim.evidenceQuote.length > 0);
    return valid ? claim : { ...claim, verdict: 'unsupported', reason: 'Evidence quote was not found verbatim in the cited source.' };
  });
}
export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
export const citations = (text: string) => [...new Set([...text.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]))];
export function validateCitations(text: string, sources: Source[]): string[] {
  const found = citations(text); const ids = new Set(sources.map((s) => s.id));
  const missing = found.filter((id) => !ids.has(id));
  const ref = text.split('## References')[1] ?? '';
  const listed = [...ref.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]);
  return [...missing.map((id) => `Unknown citation ${id}`), ...found.filter((id) => !listed.includes(id)).map((id) => `Citation ${id} is not referenced`), ...listed.filter((id) => !found.includes(id)).map((id) => `Unused reference ${id}`)];
}
export function validateSeo(seo: { title: string; metaDescription: string; slug: string; tags: string[] }): string[] {
  return [
    ...(seo.title.length <= 60 ? [] : ['Title exceeds 60 characters']),
    ...(seo.metaDescription.length <= 155 ? [] : ['Meta description exceeds 155 characters']),
    ...(seo.tags.length >= 5 && seo.tags.length <= 8 ? [] : ['Tags must number 5-8']),
    ...(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(seo.slug) ? [] : ['Slug must be kebab-case']),
  ];
}
export function markUnresolved(sections: { id: string; heading: string; markdown: string }[], claims: Claim[]) {
  const unresolved = claims.filter((c) => c.verdict === 'unsupported').map((c) => c.text);
  return { sections: sections.map((s) => ({ ...s, markdown: s.markdown.replace(/[^\n]*\[(S\d+)\][^\n]*/g, (line) => line) })), unresolved };
}
