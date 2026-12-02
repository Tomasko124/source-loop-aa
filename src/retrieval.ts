import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Source } from './state.js';
export type CorpusDoc = Source;
const tokenize = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export function bm25(query: string, docs: CorpusDoc[], limit = 5): CorpusDoc[] {
  const terms = tokenize(query); const avg = docs.reduce((n, d) => n + tokenize(d.text).length, 0) / Math.max(docs.length, 1);
  return docs.map((doc) => {
    const words = tokenize(doc.text); const counts = new Map<string, number>(); words.forEach((w) => counts.set(w, (counts.get(w) ?? 0) + 1));
    const score = terms.reduce<number>((sum, term) => {
      const tf = counts.get(term) ?? 0; const df = docs.filter((d) => tokenize(d.text).includes(term)).length;
      return sum + Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * words.length / Math.max(avg, 1)));
    }, 0);
    return { doc, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.doc);
}
export async function loadCorpus(directory = 'corpus'): Promise<Source[]> {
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
