import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { cosmiconfig } from 'cosmiconfig';
import { z } from 'zod';

const ConfigSchema = z.object({
  dbPath: z.string().optional(),
  ui: z.object({
    preview: z.boolean().default(true),
    topK: z.number().int().default(5),
    language: z.enum(['en', 'zh']).default('en')
  }).default({}),
  ranking: z.object({
    halfLifeDays: z.number().default(14),
    weights: z.object({
      F: z.number().default(0.9),
      R: z.number().default(1.2),
      S: z.number().default(0.8),
      C: z.number().default(1.5)
    }).default({})
  }).default({}),
  safety: z.object({
    confirmOnSudo: z.boolean().default(true),
    confirmOnDangerousPatterns: z.boolean().default(true)
  }).default({}),
  context: z.object({
    enable: z.boolean().default(true),
    storeAbsolutePaths: z.boolean().default(false)
  }).default({}),
  embedding: z.object({
    provider: z.string().default('none')
  }).default({})
});

const defaultConfig = {
  dbPath: path.join(os.homedir(), '.local', 'share', 'cmdx', 'cmdx.sqlite'),
  ui: { preview: true, topK: 5, language: 'en' },
  ranking: { halfLifeDays: 14, weights: { F: 0.9, R: 1.2, S: 0.8, C: 1.5 } },
  safety: { confirmOnSudo: true, confirmOnDangerousPatterns: true },
  context: { enable: true, storeAbsolutePaths: false },
  embedding: { provider: 'none' }
};

function expandHome(p) {
  if (!p) return p;
  if (p.startsWith('~')) {
    return path.join(os.homedir(), p.slice(1));
  }
  return p;
}

export async function loadConfigWithPath() {
  const explorer = cosmiconfig('cmdx');
  const result = await explorer.search();
  let configSource = result;

  if (!configSource) {
    const homeConfigPath = path.join(os.homedir(), '.cmdxrc.json');
    if (fs.existsSync(homeConfigPath)) {
      const raw = await fs.promises.readFile(homeConfigPath, 'utf-8');
      const parsed = JSON.parse(raw);
      configSource = { config: parsed, filepath: homeConfigPath };
    }
  }

  const merged = { ...defaultConfig, ...(configSource?.config ?? {}) };
  const parsed = ConfigSchema.parse(merged);
  parsed.dbPath = expandHome(parsed.dbPath ?? defaultConfig.dbPath);
  return { config: parsed, filepath: configSource?.filepath ?? null };
}

export async function loadConfig() {
  const { config } = await loadConfigWithPath();
  return config;
}

export function ensureDirForFile(filePath) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
}

export { defaultConfig };
