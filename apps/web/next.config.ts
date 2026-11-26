import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // One self-contained server for the Docker image.
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // The generated types are a workspace package of plain TypeScript.
  transpilePackages: ['@care-plan/ui-types'],
};

export default config;
