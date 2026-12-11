/**
 * Primeira compra x402 de ponta a ponta: lê /ofertas, compra /agenda/cotacoes (0,01 USDC)
 * com a carteira KMS e mostra o recibo. O teto é lido daqui (CLI/ambiente), nunca do chat.
 *
 * Uso:
 *   KMS_KEY_ID=alias/x402-buyer AWS_REGION=us-east-1 \
 *   SELLER_URL=http://localhost:4021 TETO_USDC=0.05 npm run primeira-compra
 */
import { KMSClient } from '@aws-sdk/client-kms';
import { criarComprador } from '../src/pagamento/comprador.js';
import { atomicoParaUsdc, Orcamento, usdcParaAtomico } from '../src/pagamento/orcamento.js';
import { createKmsSigner } from '../src/wallet/kms-signer.js';

const USDC_BASE_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const REDE = 'eip155:84532';

const keyId = process.env.KMS_KEY_ID;
const sellerUrl = process.env.SELLER_URL ?? 'http://localhost:4021';
const teto = usdcParaAtomico(process.env.TETO_USDC ?? '0.05');
if (!keyId) {
  console.error('Defina KMS_KEY_ID.');
  process.exit(1);
}

const ofertas = (await (await fetch(`${sellerUrl}/ofertas`)).json()) as {
  recebedor: string;
  ofertas: { rota: string; preco_usdc: string }[];
};
console.log('Ofertas públicas:');
for (const o of ofertas.ofertas) console.log(`  ${o.rota}  ${o.preco_usdc} USDC`);

const signer = await createKmsSigner(new KMSClient({}), keyId);
const orcamento = new Orcamento({
  teto,
  rede: REDE,
  ativo: USDC_BASE_SEPOLIA,
  recebedores: [ofertas.recebedor],
});
const comprar = criarComprador({ signer, rede: REDE, orcamento });

const hoje = new Date().toISOString().slice(0, 10);
const url = `${sellerUrl}/agenda/cotacoes?destino=santos&atracao=passeio-de-barco&data_inicio=${hoje}&dias=3`;
console.log(`\nComprando com a carteira ${signer.address} (teto ${atomicoParaUsdc(teto)} USDC)...`);
const r = await comprar(url);
console.log(
  JSON.stringify(r, (_k, v: unknown) => (typeof v === 'bigint' ? atomicoParaUsdc(v) : v), 2),
);

console.log('\nRecibo:');
for (const l of orcamento.extrato) {
  const link = l.transacao ? `https://sepolia.basescan.org/tx/${l.transacao}` : (l.motivo ?? '');
  console.log(`  #${l.id} ${l.status} ${atomicoParaUsdc(l.valor)} USDC ${l.recurso} ${link}`);
}
console.log(
  `Gasto: ${atomicoParaUsdc(orcamento.gasto)} · Disponível: ${atomicoParaUsdc(orcamento.disponivel)} USDC`,
);
