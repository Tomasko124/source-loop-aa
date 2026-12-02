import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Role } from './config.js';
const roles: Role[] = ['researcher', 'outliner', 'writer', 'factchecker', 'editor', 'seo'];
const promptCache = new Map<Role, string>();
export async function loadPrompt(role: Role): Promise<string> {
  if (!roles.includes(role)) throw new Error(`Unknown prompt role: ${role}`);
  const cached = promptCache.get(role);
  if (cached) return cached;
  const prompt = await readFile(path.resolve('prompts', `${role}.md`), 'utf8');
  promptCache.set(role, prompt);
  return prompt;
}
