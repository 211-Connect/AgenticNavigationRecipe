import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // The browser tests build into their own folder, so they can run while `make dev` is up
  // (Next.js allows one dev server per build folder).
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // One self-contained server for the Docker image.
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // The generated types are a workspace package of plain TypeScript.
  transpilePackages: ['@care-plan/ui-types'],
};

export default config;
