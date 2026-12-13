// Empacota o seller e a Lambda de reservas (ZIP, Node.js 22), como na referência.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

for (const [entrada, saida] of [
  ['../src/lambda.ts', '../build/lambda/index.js'],
  ['../src/reservas-lambda.ts', '../build/reservas/index.js'],
]) {
  await build({
    entryPoints: [fileURLToPath(new URL(entrada, import.meta.url))],
    outfile: fileURLToPath(new URL(saida, import.meta.url)),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    sourcemap: false,
  });
}
