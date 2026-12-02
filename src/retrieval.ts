import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Source } from './state.js';
export type CorpusDoc = Source;
export type Passage = { sourceId: string; title: string; url: string; text: string };
const tokenize = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export function chunkText(text: string, size = 1200, overlap = 120): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < text.length; start += size - overlap) {
    const chunk = text.slice(start, start + size).trim();
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}
export function selectChunks(query: string, docs: CorpusDoc[], limit = 4): Passage[] {
  const all = docs.flatMap((source) => chunkText(source.text).map((text) => ({ sourceId: source.id, title: source.title, url: source.url, text })));
  const terms = tokenize(query);
  const avg = all.reduce((n, d) => n + tokenize(d.text).length, 0) / Math.max(all.length, 1);
  return all.map((passage) => {
    const words = tokenize(passage.text); const counts = new Map<string, number>();
    words.forEach((word) => counts.set(word, (counts.get(word) ?? 0) + 1));
    const score = terms.reduce<number>((sum, term) => {
      const tf = counts.get(term) ?? 0;
      const df = all.filter((doc) => tokenize(doc.text).includes(term)).length;
      return sum + Math.log(1 + (all.length - df + 0.5) / (df + 0.5)) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * words.length / Math.max(avg, 1)));
    }, 0);
    return { passage, score };
  }).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((entry) => entry.passage);
}
export function bm25(query: string, docs: CorpusDoc[], limit = 5): CorpusDoc[] {
  const hits = selectChunks(query, docs, Math.max(limit * 4, limit));
  const ids = [...new Set(hits.map((hit) => hit.sourceId))].slice(0, limit);
  return ids.map((id) => docs.find((doc) => doc.id === id)!).filter(Boolean);
}
export async function loadCorpus(directory = process.env.CORPUS_DIR ?? 'corpus'): Promise<Source[]> {
  const files = (await readdir(directory)).filter((file) => /\.(md|txt)$/i.test(file)).sort();
  const docs: Source[] = [];
  for (const file of files) {
    const raw = await readFile(path.join(directory, file), 'utf8');
    const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
    if (!match) continue;
    const title = match[1].match(/^title:\s*["']?(.*?)["']?\s*$/m)?.[1] ?? file;
    const url = match[1].match(/^url:\s*["']?(.*?)["']?\s*$/m)?.[1] ?? '';
    docs.push({ id: `S${docs.length + 1}`, title, url, text: match[2].trim() });
  }
  return docs;
}
