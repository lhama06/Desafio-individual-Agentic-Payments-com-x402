/**
 * Executa uma tarefa do agente pela linha de comando (Bedrock + carteira KMS + seller x402).
 *
 * Uso:
 *   KMS_KEY_ID=alias/x402-buyer BEDROCK_MODEL_ID=<id do modelo no Bedrock> \
 *   SELLER_URL=http://localhost:4021 SELLER_PAY_TO=0x... [TETO_USDC=0.03] \
 *   npm run tarefa -- "Somos 4, estamos no Aquário de Santos. Dá para fazer o passeio de barco hoje?"
 *
 * TETO_USDC é o teto manual (Opções avançadas/CLI). Sem ele, o código calcula pela complexidade.
 */
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { KMSClient } from '@aws-sdk/client-kms';
import { executarTarefa } from '../src/agente/tarefa.js';
import { criarComprador } from '../src/pagamento/comprador.js';
import { atomicoParaUsdc, Orcamento, usdcParaAtomico } from '../src/pagamento/orcamento.js';
import { createKmsSigner } from '../src/wallet/kms-signer.js';

const USDC_BASE_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const REDE = 'eip155:84532';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) {
    console.error(`Defina ${k}.`);
    process.exit(1);
  }
  return v;
};

const mensagem = process.argv.slice(2).join(' ');
if (!mensagem) {
  console.error('Uso: npm run tarefa -- "seu pedido"');
  process.exit(1);
}

const signer = await createKmsSigner(new KMSClient({}), env('KMS_KEY_ID'));
const bedrock = new BedrockRuntimeClient({});
const tetoManual = process.env.TETO_USDC;

const r = await executarTarefa([{ role: 'user', content: [{ text: mensagem }] }], {
  converse: (input) => bedrock.send(new ConverseCommand(input)),
  modelId: env('BEDROCK_MODEL_ID'),
  sellerUrl: process.env.SELLER_URL ?? 'http://localhost:4021',
  ...(tetoManual ? { tetoManual: usdcParaAtomico(tetoManual) } : {}),
  criarOrcamento: (teto) =>
    new Orcamento({
      teto,
      rede: REDE,
      ativo: USDC_BASE_SEPOLIA,
      recebedores: [env('SELLER_PAY_TO')],
    }),
  criarComprador: (orcamento) => criarComprador({ signer, rede: REDE, orcamento }),
});

console.log(`\n${r.resposta}\n`);
if (r.teto) {
  console.log(`Teto: ${atomicoParaUsdc(r.teto.teto)} USDC (${r.teto.origem})`);
  for (const i of r.teto.itens) console.log(`  ${i.item}: ${atomicoParaUsdc(i.valor)}`);
}
console.log('Recibo:');
for (const l of r.extrato) {
  const extra = l.transacao ? `https://sepolia.basescan.org/tx/${l.transacao}` : (l.motivo ?? '');
  console.log(`  #${l.id} ${l.status} ${atomicoParaUsdc(l.valor)} USDC ${l.recurso} ${extra}`);
}
for (const b of r.bloqueiosDeModo) console.log(`  bloqueado pelo modo ${b.modo}: ${b.rota}`);
console.log(`Gasto total: ${atomicoParaUsdc(r.gasto)} USDC`);
