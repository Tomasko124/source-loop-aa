import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { roleConfig, type Role } from './config.js';
export type TraceEvent = { node: string; role: Role | 'system'; start: string; end: string; durationMs: number; inputKeys: string[]; summary: string; loopIteration: number; tokenUsage?: unknown };
export class LocalTrace {
  readonly directory: string; private events: TraceEvent[] = [];
  constructor(runId: string) { this.directory = path.join('traces', runId); }
  async record(event: TraceEvent) {
    await mkdir(this.directory, { recursive: true }); this.events.push(event);
    await appendFile(path.join(this.directory, 'events.jsonl'), `${JSON.stringify(event)}\n`);
    const md = ['# Pipeline trace', '', ...this.events.map((e) => `## ${e.node} (${e.role})\n- Model: ${e.role === 'system' ? 'n/a' : roleConfig[e.role].model}\n- Start: ${e.start}\n- End: ${e.end}\n- Duration: ${e.durationMs} ms\n- Input keys: ${e.inputKeys.join(', ')}\n- Iteration: ${e.loopIteration}\n- Output: ${e.summary}\n- Token usage: ${e.tokenUsage ? JSON.stringify(e.tokenUsage) : 'unavailable'}`)].join('\n\n');
    await writeFile(path.join(this.directory, 'trace.md'), md);
  }
}
export async function traced<T>(trace: LocalTrace, node: string, role: Role | 'system', state: Record<string, unknown>, iteration: number, fn: () => Promise<T>): Promise<T> {
  const start = new Date(); const result = await fn(); const end = new Date();
  const summary = typeof result === 'string' ? result.slice(0, 300).replace(/\s+/g, ' ') : JSON.stringify(result).slice(0, 300);
  await trace.record({ node, role, start: start.toISOString(), end: end.toISOString(), durationMs: end.getTime() - start.getTime(), inputKeys: Object.keys(state), summary, loopIteration: iteration });
  return result;
}
