import { ChatOllama } from '@langchain/ollama';
import { ChatOpenAI } from '@langchain/openai';
import { roleConfig, OLLAMA_BASE_URL, type Role } from './config.js';

export function modelFor(role: Role, temperatureOverride?: number) {
  const config = roleConfig[role];
  const temperature = temperatureOverride ?? config.temperature;
  if (config.provider === 'openai-compatible') {
    const reasoning = /gpt-oss/i.test(config.model) ? { reasoning_effort: 'low' } : {};
    return new ChatOpenAI({ model: config.model, temperature, maxTokens: 4096, modelKwargs: reasoning, apiKey: process.env.LLM_API_KEY ?? 'ollama', configuration: { baseURL: process.env.LLM_BASE_URL } });
  }
  return new ChatOllama({ model: config.model, temperature, numCtx: 8192, baseUrl: OLLAMA_BASE_URL });
}
export function extractJson(raw: string): unknown {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(unfenced); } catch { /* fall through to substring extraction */ }
  const first = unfenced.indexOf('{');
  const last = unfenced.lastIndexOf('}');
  if (first >= 0 && last > first) return JSON.parse(unfenced.slice(first, last + 1));
  throw new Error('No JSON object found in the model output');
}
export async function jsonCall<T>(role: Role, system: string, user: string, schema: { parse(value: unknown): T }, options: { temperature?: number } = {}): Promise<T> {
  const llm = modelFor(role, options.temperature);
  let feedback = '';
  let lastError = '';
  let lastRaw = '';
  let lastMeta = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await llm.invoke(`${system}\nReturn only valid JSON, no commentary. ${feedback}\n\n${user}`);
    const raw = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
    lastRaw = raw;
    lastMeta = JSON.stringify((response as { response_metadata?: unknown }).response_metadata ?? {});
    try { return schema.parse(extractJson(raw)); }
    catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      feedback = `Validation failed: ${lastError.slice(0, 600)}. Correct your JSON and use empty strings instead of null.`;
    }
  }
  throw new Error(`${role} returned invalid structured output after 3 attempts. Validation: ${lastError.replace(/\s+/g, ' ').slice(0, 400)} | Raw output (start): ${lastRaw.replace(/\s+/g, ' ').slice(0, 300)} | Metadata: ${lastMeta.slice(0, 250)}`);
}
export async function textCall(role: Role, system: string, user: string): Promise<string> {
  const response = await modelFor(role).invoke(`${system}\n\n${user}`);
  return typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
}
