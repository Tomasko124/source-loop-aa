import { ChatOllama } from '@langchain/ollama';
import { ChatOpenAI } from '@langchain/openai';
import { roleConfig, OLLAMA_BASE_URL, type Role } from './config.js';

export function modelFor(role: Role, temperatureOverride?: number) {
  const config = roleConfig[role];
  const temperature = temperatureOverride ?? config.temperature;
  if (config.provider === 'openai-compatible') {
    return new ChatOpenAI({ model: config.model, temperature, apiKey: process.env.LLM_API_KEY ?? 'ollama', configuration: { baseURL: process.env.LLM_BASE_URL } });
  }
  return new ChatOllama({ model: config.model, temperature, numCtx: 8192, baseUrl: OLLAMA_BASE_URL });
}
export async function jsonCall<T>(role: Role, system: string, user: string, schema: { parse(value: unknown): T }, options: { temperature?: number } = {}): Promise<T> {
  const llm = modelFor(role, options.temperature);
  let feedback = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await llm.invoke(`${system}\nReturn only valid JSON. ${feedback}\n\n${user}`);
    const raw = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
    try { return schema.parse(JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))); }
    catch (error) { feedback = `Validation failed: ${error instanceof Error ? error.message : String(error)}. Correct your JSON.`; }
  }
  throw new Error(`${role} returned invalid structured output after one retry`);
}
export async function textCall(role: Role, system: string, user: string): Promise<string> {
  const response = await modelFor(role).invoke(`${system}\n\n${user}`);
  return typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
}
