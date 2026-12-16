// Empacota o runtime do AgentCore (ZIP NODE_22, sem Docker/ECR) e a Lambda de chat em index.js
// únicos, como no projeto de referência.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

for (const [entrada, saida] of [
  ['main', 'runtime/index.js'],
  ['chat-lambda', 'chat/index.js'],
]) {
  await build({
    entryPoints: [fileURLToPath(new URL(`../src/${entrada}.ts`, import.meta.url))],
    outfile: fileURLToPath(new URL(`../build/${saida}`, import.meta.url)),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    sourcemap: false,
  });
}
