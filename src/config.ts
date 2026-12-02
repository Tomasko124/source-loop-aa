import 'dotenv/config';

export type Role = 'researcher' | 'outliner' | 'writer' | 'factchecker' | 'editor' | 'seo';
export interface RoleConfig { provider: 'ollama' | 'openai-compatible'; model: string; temperature: number }
const roles: Role[] = ['researcher', 'outliner', 'writer', 'factchecker', 'editor', 'seo'];
export const roleConfig = Object.fromEntries(roles.map((role) => {
  const key = role.toUpperCase();
  return [role, {
    provider: process.env.LLM_BASE_URL ? 'openai-compatible' : 'ollama',
    model: process.env[`${key}_MODEL`] ?? 'qwen2.5:7b',
    temperature: Number(process.env[`${key}_TEMPERATURE`] ?? '0'),
  } satisfies RoleConfig];
})) as Record<Role, RoleConfig>;
export const MAX_REVISIONS = Number(process.env.MAX_REVISIONS ?? 2);
export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434';
