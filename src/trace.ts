import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { roleConfig, type Role } from './config.js';
export type TraceEvent = { node: string; role: Role | 'system'; status: 'ok' | 'error'; error?: string; start: string; end: string; durationMs: number; inputKeys: string[]; summary: string; loopIteration: number; tokenUsage?: unknown };
export class LocalTrace {
  readonly directory: string;
  private events: TraceEvent[] = [];
  constructor(runId: string) { this.directory = path.join('traces', runId); }
  async record(event: TraceEvent) {
    await mkdir(this.directory, { recursive: true }); this.events.push(event);
    await appendFile(path.join(this.directory, 'events.jsonl'), `${JSON.stringify(event)}\n`);
    const md = ['# Pipeline trace', '', ...this.events.map((entry) => `## ${entry.node} (${entry.role}) — ${entry.status}\n- Model: ${entry.role === 'system' ? 'n/a' : roleConfig[entry.role].model}\n- Start: ${entry.start}\n- End: ${entry.end}\n- Duration: ${entry.durationMs} ms\n- Input keys: ${entry.inputKeys.join(', ')}\n- Iteration: ${entry.loopIteration}\n- Output: ${entry.summary}\n- Error: ${entry.error ?? 'none'}\n- Token usage: ${entry.tokenUsage ? JSON.stringify(entry.tokenUsage) : 'unavailable'}`)].join('\n\n');
    await writeFile(path.join(this.directory, 'trace.md'), md);
  }
}
export async function traced<T>(trace: LocalTrace, node: string, role: Role | 'system', state: Record<string, unknown>, iteration: number, fn: () => Promise<T>): Promise<T> {
  const start = new Date();
  try {
    const result = await fn(); const end = new Date();
    const serialized = typeof result === 'string' ? result : JSON.stringify(result);
    const warningText = result && typeof result === 'object' && 'warnings' in result ? ` Warnings: ${JSON.stringify(result.warnings)}.` : '';
    const summary = `${serialized.slice(0, 300).replace(/\s+/g, ' ')}${warningText}`;
    await trace.record({ node, role, status: 'ok', start: start.toISOString(), end: end.toISOString(), durationMs: end.getTime() - start.getTime(), inputKeys: Object.keys(state), summary, loopIteration: iteration });
    return result;
  } catch (error) {
    const end = new Date(); const message = error instanceof Error ? error.message : String(error);
    await trace.record({ node, role, status: 'error', error: message, start: start.toISOString(), end: end.toISOString(), durationMs: end.getTime() - start.getTime(), inputKeys: Object.keys(state), summary: message.slice(0, 300), loopIteration: iteration });
    throw error;
  }
}
