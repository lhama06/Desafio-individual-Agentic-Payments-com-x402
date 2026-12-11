// Empacota o seller para a Lambda (ZIP, Node.js 22), como na referência.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  entryPoints: [fileURLToPath(new URL('../src/lambda.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('../build/lambda/index.js', import.meta.url)),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
});
