import type { BlogState, Claim, DraftSection, Source } from './state.js';

export function normalizeForMatch(text: string): string {
  return text.normalize('NFKC').replace(/\[\s*(\d+|citation needed|update)\s*\]/gi, ' ').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
export function splitSentences(markdown: string): string[] {
  return markdown.split(/\r?\n/).flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed || /^#{1,6}\s/.test(trimmed) || trimmed.startsWith('> **Unverified claim:**')) return [];
    return trimmed.split(/(?<=[.!?])\s+/u).map((sentence) => sentence.trim()).filter(Boolean);
  });
}
export function cleanEditorSection(text: string): string {
  const lines = text.split(/\r?\n/);
  const stop = lines.findIndex((line) => /^\s*---\s*$/.test(line) || /^(?:This revised|Here is|Here's|Note:)/i.test(line.trim()));
  return (stop < 0 ? lines : lines.slice(0, stop))
    .filter((line) => !line.trim().startsWith('> **Unverified claim:**') && !/^\s*#{1,6}\s/.test(line))
    .join('\n').trim();
}
export function quoteMatchesSource(quote: string, sourceText: string): boolean {
  const source = normalizeForMatch(sourceText);
  const fragments = quote.split(/\.\.\.|…/).map(normalizeForMatch).filter((part) => part.length >= 25);
  if (quote.includes('...') || quote.includes('…')) {
    if (!fragments.length) return false;
    let cursor = 0;
    for (const fragment of fragments) {
      const foundAt = source.indexOf(fragment, cursor);
      if (foundAt < 0) return false;
      cursor = foundAt + fragment.length;
    }
    return true;
  }
  const normalized = normalizeForMatch(quote);
  return normalized.length >= 30 && source.includes(normalized);
}
export function guardEvidence(claims: Claim[], sources: Source[]): Claim[] {
  return claims.map((claim) => {
    if (!claim.sourceIds.length) return { ...claim, verdict: 'unsupported', reason: claim.reason || 'No citations provided.' };
    const cited = sources.filter((source) => claim.sourceIds.includes(source.id));
    const valid = cited.some((source) => quoteMatchesSource(claim.evidenceQuote, source.text));
    return valid ? claim : { ...claim, verdict: 'unsupported', reason: 'Evidence quote was not found in the cited source.' };
  });
}
export function deduplicateClaims(claims: Claim[]): Claim[] {
  const seen = new Set<string>();
  return claims.filter((claim) => {
    const key = `${claim.sectionId}:${normalizeForMatch(claim.text)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
export const citations = (text: string) => [...new Set([...text.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]))];
export function validateCitations(text: string, sources: Source[]): string[] {
  const [body, references = ''] = text.split('## References');
  const found = citations(body); const ids = new Set(sources.map((source) => source.id));
  const missing = found.filter((id) => !ids.has(id));
  const listed = [...references.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]);
  return [...missing.map((id) => `Unknown citation ${id}`), ...found.filter((id) => !listed.includes(id)).map((id) => `Citation ${id} is not referenced`), ...listed.filter((id) => !found.includes(id)).map((id) => `Unused reference ${id}`), ...listed.filter((id) => !ids.has(id)).map((id) => `Unknown reference ${id}`)];
}
export function validateSeo(seo: { title: string; metaDescription: string; slug: string; tags: string[] }): string[] {
  return [
    ...(seo.title.length <= 60 ? [] : ['Title exceeds 60 characters']),
    ...(seo.metaDescription.length <= 155 ? [] : ['Meta description exceeds 155 characters']),
    ...(seo.tags.length >= 5 && seo.tags.length <= 8 ? [] : ['Tags must number 5-8']),
    ...(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(seo.slug) ? [] : ['Slug must be kebab-case']),
  ];
}
export function sanitizeSlug(slug: string): string {
  return slug.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
export function markUnresolved(sections: DraftSection[], claims: Claim[]) {
  const failed = deduplicateClaims(claims.filter((claim) => claim.verdict !== 'supported'));
  const markers = new Map<string, string[]>();
  for (const claim of failed) markers.set(claim.sectionId, [...(markers.get(claim.sectionId) ?? []), `> **Unverified claim:** ${claim.text} (${claim.reason})`]);
  return {
    sections: sections.map((section) => {
      const markerLines = markers.get(section.id) ?? [];
      const body = section.markdown.split('\n').filter((line) => !line.startsWith('> **Unverified claim:**')).join('\n').trimStart();
      return { ...section, markdown: [...markerLines, body].filter(Boolean).join('\n\n') };
    }),
    unresolved: failed.map((claim) => `${claim.text} — ${claim.reason}`),
  };
}
export function restoreUnverifiedMarkers(body: string, expectedSections: DraftSection[]) {
  let restored = body;
  for (const section of expectedSections) {
    const markers = section.markdown.split('\n').filter((line) => line.startsWith('> **Unverified claim:**'));
    if (!markers.length) continue;
    const heading = `## ${section.heading}`;
    const index = restored.indexOf(heading);
    if (index < 0) {
      restored = `${markers.join('\n\n')}\n\n${restored}`;
      continue;
    }
    const nextHeading = restored.indexOf('\n## ', index + heading.length);
    const end = nextHeading < 0 ? restored.length : nextHeading;
    let content = restored.slice(index, end);
    for (const marker of markers) if (!content.includes(marker)) content = content.replace(heading, `${heading}\n\n${marker}`);
    restored = restored.slice(0, index) + content + restored.slice(end);
  }
  return restored;
}
const yamlString = (value: string) => JSON.stringify(value);
export function assemblePost(state: BlogState): string {
  const citedIds = citations(state.finalPost);
  const references = citedIds.map((id) => {
    const source = state.sources.find((item) => item.id === id);
    return source ? `- [${source.id}] ${source.title} — ${source.url}` : `- [${id}]`;
  }).join('\n');
  return `---\ntitle: ${yamlString(state.seo.title)}\ndescription: ${yamlString(state.seo.metaDescription)}\nslug: ${yamlString(state.seo.slug)}\ntags: [${state.seo.tags.map(yamlString).join(', ')}]\ndate: ${new Date().toISOString().slice(0, 10)}\n---\n\n## ${state.seo.title}\n\n${state.finalPost}\n\n## References\n\n${references}\n`;
}
