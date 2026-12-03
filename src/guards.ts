import type { BlogState, Claim, DraftSection, Source } from './state.js';

export function normalizeForMatch(text: string): string {
  return text.normalize('NFKC').replace(/\[\s*(?:S\d+(?:\s*[, ]\s*S\d+)*|\d+|citation needed|update)\s*\]/gi, ' ').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
export function parseCitations(sentence: string): Set<string> {
  const ids = new Set<string>();
  for (const match of sentence.matchAll(/\[\s*(S\d+(?:\s*[, ]\s*S\d+)*)\s*\]/gi)) {
    for (const id of match[1].matchAll(/S\d+/gi)) ids.add(id[0].toUpperCase());
  }
  return ids;
}
export const citations = (text: string) => [...parseCitations(text)];
export function splitSentences(markdown: string): string[] {
  return markdown.split(/\r?\n/).flatMap((line) => {
    const trimmed = line.trim().replace(/\s+([.!?])/g, '$1');
    if (!trimmed || /^#{1,6}\s/.test(trimmed) || trimmed.startsWith('> **Unverified claim:**')) return [];
    const result: string[] = [];
    let start = 0;
    let bracketDepth = 0;
    for (let index = 0; index < trimmed.length; index += 1) {
      if (trimmed[index] === '[') { bracketDepth += 1; continue; }
      if (trimmed[index] === ']') { bracketDepth = Math.max(0, bracketDepth - 1); continue; }
      if (bracketDepth || !'.!?'.includes(trimmed[index])) continue;
      let end = index + 1;
      while (/\s/.test(trimmed[end] ?? '')) end += 1;
      while (trimmed[end] === '[') {
        const close = trimmed.indexOf(']', end + 1);
        if (close < 0 || !/^\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]$/i.test(trimmed.slice(end, close + 1))) break;
        end = close + 1;
        while (/\s/.test(trimmed[end] ?? '')) end += 1;
      }
      if (end < trimmed.length && end > index + 1) {
        const sentence = trimmed.slice(start, end).trim();
        if (sentence) result.push(sentence);
        start = end;
        index = end - 1;
      }
    }
    const tail = trimmed.slice(start).trim();
    if (tail) result.push(tail);
    return result;
  });
}
export function cleanEditorSection(text: string): string {
  const lines = text.split(/\r?\n/);
  const stop = lines.findIndex((line) => /^\s*---\s*$/.test(line) || /^(?:This revised|Here is|Here's|Note:)/i.test(line.trim()));
  return (stop < 0 ? lines : lines.slice(0, stop)).filter((line) => !line.trim().startsWith('> **Unverified claim:**') && !/^\s*#{1,6}\s/.test(line)).join('\n').trim().replace(/\s+([.!?])/g, '$1');
}
export function quoteMatchesSource(quote: string, sourceText: string): boolean {
  const source = normalizeForMatch(sourceText);
  const fragments = quote.split(/\.\.\.|…/).map(normalizeForMatch).filter((part) => part.length >= 25);
  if (quote.includes('...') || quote.includes('…')) {
    if (!fragments.length) return false;
    let cursor = 0;
    for (const fragment of fragments) { const foundAt = source.indexOf(fragment, cursor); if (foundAt < 0) return false; cursor = foundAt + fragment.length; }
    return true;
  }
  const normalized = normalizeForMatch(quote);
  return normalized.length >= 30 && source.includes(normalized);
}
export function guardEvidence(claims: Claim[], sources: Source[]): Claim[] {
  return claims.map((claim) => {
    if (!claim.sourceIds.length) return { ...claim, verdict: 'unsupported', reason: claim.reason || 'No citations provided.' };
    const cited = sources.filter((source) => claim.sourceIds.includes(source.id));
    return cited.some((source) => quoteMatchesSource(claim.evidenceQuote, source.text)) ? claim : { ...claim, verdict: 'unsupported', reason: 'Evidence quote was not found in the cited source.' };
  });
}
export function deduplicateClaims(claims: Claim[]): Claim[] {
  const seen = new Set<string>();
  return claims.filter((claim) => { const key = normalizeForMatch(claim.text); if (seen.has(key)) return false; seen.add(key); return true; });
}
export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
export function validateCitations(text: string, sources: Source[]): string[] {
  const [body, references = ''] = text.split('## References');
  const found = parseCitations(body); const ids = new Set(sources.map((source) => source.id));
  const missing = [...found].filter((id) => !ids.has(id)); const listed = [...parseCitations(references)];
  return [...missing.map((id) => `Unknown citation ${id}`), ...[...found].filter((id) => !listed.includes(id)).map((id) => `Citation ${id} is not referenced`), ...listed.filter((id) => !found.has(id)).map((id) => `Unused reference ${id}`), ...listed.filter((id) => !ids.has(id)).map((id) => `Unknown reference ${id}`)];
}
export function validateSeo(seo: { title: string; metaDescription: string; slug: string; tags: string[] }): string[] {
  return [...(seo.title.length <= 60 ? [] : ['Title exceeds 60 characters']), ...(seo.metaDescription.length <= 155 ? [] : ['Meta description exceeds 155 characters']), ...(seo.tags.length >= 5 && seo.tags.length <= 8 ? [] : ['Tags must number 5-8']), ...(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(seo.slug) ? [] : ['Slug must be kebab-case'])];
}
export function sanitizeSlug(slug: string): string { return slug.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
export function markUnresolved(sections: DraftSection[], claims: Claim[]) {
  const failed = deduplicateClaims(claims.filter((claim) => claim.verdict !== 'supported'));
  const markers = new Map<string, string[]>();
  for (const claim of failed) markers.set(claim.sectionId, [...(markers.get(claim.sectionId) ?? []), `> **Unverified claim:** ${claim.text} (${claim.reason})`]);
  return { sections: sections.map((section) => { const markerLines = markers.get(section.id) ?? []; const body = section.markdown.split('\n').filter((line) => !line.startsWith('> **Unverified claim:**')).join('\n').trimStart(); return { ...section, markdown: [...markerLines, body].filter(Boolean).join('\n\n') }; }), unresolved: failed.map((claim) => `${claim.text} — ${claim.reason}`) };
}
export function restoreUnverifiedMarkers(body: string, expectedSections: DraftSection[]) {
  let restored = body;
  for (const section of expectedSections) { const markers = section.markdown.split('\n').filter((line) => line.startsWith('> **Unverified claim:**')); if (!markers.length) continue; const heading = `## ${section.heading}`; const index = restored.indexOf(heading); if (index < 0) { restored = `${markers.join('\n\n')}\n\n${restored}`; continue; } const nextHeading = restored.indexOf('\n## ', index + heading.length); const end = nextHeading < 0 ? restored.length : nextHeading; let content = restored.slice(index, end); for (const marker of markers) if (!content.includes(marker)) content = content.replace(heading, `${heading}\n\n${marker}`); restored = restored.slice(0, index) + content + restored.slice(end); }
  return restored;
}
const yamlString = (value: string) => JSON.stringify(value);
export function assemblePost(state: BlogState): string {
  const citedIds = [...parseCitations(state.finalPost)];
  const references = citedIds.map((id) => { const source = state.sources.find((item) => item.id === id); return source ? `- [${source.id}] ${source.title} — ${source.url}` : `- [${id}]`; }).join('\n');
  return `---\ntitle: ${yamlString(state.seo.title)}\ndescription: ${yamlString(state.seo.metaDescription)}\nslug: ${yamlString(state.seo.slug)}\ntags: [${state.seo.tags.map(yamlString).join(', ')}]\ndate: ${new Date().toISOString().slice(0, 10)}\n---\n\n## ${state.seo.title}\n\n${state.finalPost}\n\n## References\n\n${references}\n`;
}
export function uniqueSentences(sentences: string[]) {
  const seen = new Set<string>();
  return sentences.filter((sentence) => { const key = normalizeForMatch(sentence.replace(/\[(?:S\d+(?:\s*[, ]\s*S\d+)*)\]/gi, '')); if (!key || seen.has(key)) return false; seen.add(key); return true; });
}
