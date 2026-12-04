import type { BlogState, Claim, DraftSection, Source } from './state.js';

export function normalizeForMatch(text: string): string {
  return text.normalize('NFKC').replace(/\[\s*(?:S\d+(?:\s*[, ]\s*S\d+)*|\d+|citation needed|update|unverified:[^\]]*)\s*\]/gi, ' ').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
export function stripInlineUnverifiedMarker(text: string) {
  return text.replace(/\s*\[unverified:[^\]]*\]/gi, '').trim();
}
export function appendInlineUnverifiedMarker(body: string, sentence: string | undefined, reason: string) {
  const marker = ` [unverified: ${reason.trim().slice(0, 100)}]`;
  if (body.includes(marker)) return body;
  if (!sentence) return `${body.trimEnd()}${marker}`;
  const cleanSentence = stripInlineUnverifiedMarker(sentence);
  return body.replace(sentence, `${cleanSentence}${marker}`);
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
export const wordCount = (text: string) => (stripInlineUnverifiedMarker(text).match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
export function sixWordShingleOverlap(sentence: string, sourceText: string): number {
  const words = (text: string) => (stripInlineUnverifiedMarker(text).replace(/\[\s*S\d+(?:\s*[, ]\s*S\d+)*\s*\]/gi, ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(normalizeForMatch).filter(Boolean);
  const shingles = (text: string) => {
    const tokens = words(text);
    const result = new Set<string>();
    for (let index = 0; index <= tokens.length - 6; index += 1) result.add(tokens.slice(index, index + 6).join(' '));
    return result;
  };
  const sentenceShingles = shingles(sentence);
  if (!sentenceShingles.size) return 0;
  const sourceShingles = shingles(sourceText);
  return [...sentenceShingles].filter((shingle) => sourceShingles.has(shingle)).length / sentenceShingles.size;
}
export function validateCitations(text: string, sources: Source[]): string[] {
  const [body, references = ''] = text.split('## References');
  const found = parseCitations(body);
  const entries = [...references.matchAll(/^- \[(S\d+)\](?:\s+.*?)(?:\s+—\s+(https?:\/\/\S+))?\s*$/gm)].map((match) => ({ id: match[1], url: match[2] }));
  const listed = new Set(entries.map((entry) => entry.id));
  const validEntry = (entry: { id: string; url?: string }) => sources.some((source) => entry.url ? source.url === entry.url : source.id === entry.id);
  return [
    ...[...found].filter((id) => !listed.has(id)).map((id) => `Citation ${id} is not referenced`),
    ...[...found].filter((id) => { const entry = entries.find((item) => item.id === id); return !sources.some((source) => source.id === id) && (!entry || !validEntry(entry)); }).map((id) => `Unknown citation ${id}`),
    ...entries.filter((entry) => !found.has(entry.id)).map((entry) => `Unused reference ${entry.id}`),
    ...entries.filter((entry) => !validEntry(entry)).map((entry) => `Unknown reference ${entry.id}`),
  ];
}
export function validateSeo(seo: { title: string; metaDescription: string; slug: string; tags: string[] }): string[] {
  return [...(seo.title.length <= 60 ? [] : ['Title exceeds 60 characters']), ...(seo.metaDescription.length <= 155 ? [] : ['Meta description exceeds 155 characters']), ...(seo.tags.length >= 5 && seo.tags.length <= 8 ? [] : ['Tags must number 5-8']), ...(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(seo.slug) ? [] : ['Slug must be kebab-case'])];
}
export function sanitizeSlug(slug: string): string { return slug.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
export function markUnresolved(sections: DraftSection[], claims: Claim[]) {
  const failed = deduplicateClaims(claims.filter((claim) => claim.verdict !== 'supported'));
  const bySection = new Map<string, Claim[]>();
  for (const claim of failed) bySection.set(claim.sectionId, [...(bySection.get(claim.sectionId) ?? []), claim]);
  return { sections: sections.map((section) => {
    let body = section.markdown.split('\n').filter((line) => !line.startsWith('> **Unverified claim:**')).join('\n').trimStart();
    for (const claim of bySection.get(section.id) ?? []) {
      const target = splitSentences(body).find((sentence) => normalizeForMatch(sentence) === normalizeForMatch(claim.text));
      body = appendInlineUnverifiedMarker(body, target, claim.reason);
    }
    return { ...section, markdown: body };
  }), unresolved: failed.map((claim) => `${claim.text} — ${claim.reason}`) };
}
export function restoreUnverifiedMarkers(body: string, expectedSections: DraftSection[]) {
  let restored = body;
  for (const section of expectedSections) { const markers = section.markdown.split('\n').filter((line) => line.startsWith('> **Unverified claim:**')); if (!markers.length) continue; const heading = `## ${section.heading}`; const index = restored.indexOf(heading); if (index < 0) { restored = `${markers.join('\n\n')}\n\n${restored}`; continue; } const nextHeading = restored.indexOf('\n## ', index + heading.length); const end = nextHeading < 0 ? restored.length : nextHeading; let content = restored.slice(index, end); for (const marker of markers) if (!content.includes(marker)) content = content.replace(heading, `${heading}\n\n${marker}`); restored = restored.slice(0, index) + content + restored.slice(end); }
  return restored;
}
const yamlString = (value: string) => JSON.stringify(value);
export function assemblePost(state: BlogState): string {
  const sourceIds = [...parseCitations(state.finalPost)];
  const citedSources = sourceIds.map((id) => state.sources.find((source) => source.id === id)).filter((source): source is Source => Boolean(source));
  const renumbered = new Map<string, string>();
  citedSources.forEach((source, index) => renumbered.set(source.id, `S${index + 1}`));
  const body = state.finalPost.split(/\r?\n/).map((line) => {
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (!heading) return line;
    if (heading[1].trim().toLowerCase() === state.seo.title.trim().toLowerCase()) return '';
    return `## ${heading[1]}`;
  }).join('\n').replace(/\[\s*(S\d+(?:\s*[, ]\s*S\d+)*)\s*\]/gi, (_group, contents: string) => `[${[...contents.matchAll(/S\d+/gi)].map(([id]) => renumbered.get(id.toUpperCase()) ?? id.toUpperCase()).join(', ')}]`);
  const references = citedSources.map((source) => `- [${renumbered.get(source.id)}] ${source.title} — ${source.url}`).join('\n');
  return `---\ntitle: ${yamlString(state.seo.title)}\ndescription: ${yamlString(state.seo.metaDescription)}\nslug: ${yamlString(state.seo.slug)}\ntags: [${state.seo.tags.map(yamlString).join(', ')}]\ndate: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${state.seo.title}\n\n${body}\n\n## References\n\n${references}\n`;
}
export function uniqueSentences(sentences: string[]) {
  const seen = new Set<string>();
  return sentences.filter((sentence) => { const key = normalizeForMatch(sentence.replace(/\[(?:S\d+(?:\s*[, ]\s*S\d+)*)\]/gi, '')); if (!key || seen.has(key)) return false; seen.add(key); return true; });
}
