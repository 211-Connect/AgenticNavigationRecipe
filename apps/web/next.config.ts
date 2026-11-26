import fs from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

const ROOT = path.join(__dirname, '../../');

/**
 * The map's public settings live in the repo's one `.env` with everything else. Next.js
 * reads `.env` from this folder only, so the `NEXT_PUBLIC_MAP*` lines are read from the
 * root here. A value already in the environment (Docker build args) wins.
 */
function publicMapEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  let text = '';
  try {
    text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  } catch {
    // No .env: the map draws on a plain background.
  }
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(NEXT_PUBLIC_MAP[A-Z_]*)\s*=\s*(.*)\s*$/);
    if (match) out[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  for (const key of ['NEXT_PUBLIC_MAPLIBRE_STYLE_URL', 'NEXT_PUBLIC_MAPBOX_STYLE_URL', 'NEXT_PUBLIC_MAPBOX_API_KEY']) {
    if (process.env[key]) out[key] = process.env[key]!;
  }
  return out;
}

const config: NextConfig = {
  // The browser tests build into their own folder, so they can run while `make dev` is up
  // (Next.js allows one dev server per build folder).
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // One self-contained server for the Docker image.
  output: 'standalone',
  outputFileTracingRoot: ROOT,
  // The generated types are a workspace package of plain TypeScript.
  transpilePackages: ['@care-plan/ui-types'],
  env: publicMapEnv(),
};

export default config;
