import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { buildGraph } from './graph.js';
import { LocalTrace } from './trace.js';
import { validateCitations, wordCount } from './guards.js';
import type { BlogState } from './state.js';

function arg(name: string, fallback = '') { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] ?? '' : fallback; }
function words(value: string) { const [min, max] = value.split('-').map(Number); if (!min || !max || min > max) throw new Error('--words must be MIN-MAX'); return { minWords: min, maxWords: max }; }
function yaml(value: string) { return JSON.stringify(value); }
async function main() {
  const topic = arg('topic'); if (!topic) throw new Error('Provide --topic "..."');
  const brief = { audience: arg('audience', 'general readers'), tone: arg('tone', 'clear and engaging'), ...words(arg('words', '800-1000')) };
  const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8);
  const autoApprove = process.argv.includes('--auto-approve'); const trace = new LocalTrace(runId);
  const initial: BlogState = { topic, brief, sources: [], researchNotes: [], outline: { sections: [] }, draft: { sections: [] }, claims: [], reviewNotes: [], revisionCount: 0, finalPost: '', seo: { title: '', metaDescription: '', slug: '', tags: [] }, approval: 'pending', runId, seedUnsupportedClaim: process.argv.includes('--seed-unsupported-claim'), unresolvedClaims: [], autoApprove };
  const result = await buildGraph(trace).invoke(initial) as BlogState;
  const citationsErrors = validateCitations(result.finalPost, result.sources);
  if (citationsErrors.length) throw new Error(`Citation validation failed: ${citationsErrors.join('; ')}`);
  const refs = [...new Set([...result.finalPost.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]))];
  const references = refs.map((id) => { const s = result.sources.find((source) => source.id === id)!; return `- [${s.id}] ${s.title} — ${s.url}`; }).join('\n');
  const post = `---\ntitle: ${yaml(result.seo.title)}\ndescription: ${yaml(result.seo.metaDescription)}\nslug: ${yaml(result.seo.slug)}\ntags: [${result.seo.tags.map(yaml).join(', ')}]\ndate: ${new Date().toISOString().slice(0, 10)}\n---\n\n# ${result.seo.title}\n\n${result.finalPost}\n\n## References\n\n${references}\n`;
  const outputDir = `output/${result.seo.slug}`; await mkdir(outputDir, { recursive: true });
  await writeFile(`${outputDir}/state.json`, JSON.stringify({ ...result, approval: 'pending' }, null, 2));
  console.log(`Title: ${result.seo.title}\nDescription: ${result.seo.metaDescription}\nWord count: ${wordCount(result.finalPost)}\nUnresolved claims: ${result.unresolvedClaims.length ? result.unresolvedClaims.join('\n') : 'none'}\nPost path: ${outputDir}/post.md`);
  let response = 'approve';
  if (!autoApprove) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    response = (await rl.question('Approve / reject / revise-with-feedback? ')).trim().toLowerCase(); rl.close();
  }
  if (response === 'approve' || autoApprove) {
    result.approval = 'approved'; await writeFile(`${outputDir}/post.md`, post);
  } else {
    result.approval = response.startsWith('revise') ? 'rejected' : 'rejected';
    result.reviewNotes.push(`Approval response: ${response}`);
  }
  await writeFile(`${outputDir}/state.json`, JSON.stringify(result, null, 2));
  console.log(`Run trace: ${trace.directory}/trace.md`);
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
