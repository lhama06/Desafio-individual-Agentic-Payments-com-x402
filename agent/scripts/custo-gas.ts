/**
 * Custo real de liquidação do facilitador próprio, lido do recibo da transação na Base Sepolia.
 * Só leitura. Mostra gas usado, preço efetivo, taxa de dados L1 e o total em ETH e em US$.
 *
 * Uso: npm run custo-gas -- 0xHASH [0xHASH ...] [--eth-usd 3000]
 * (BASE_SEPOLIA_RPC opcional; padrão: RPC público da Base Sepolia)
 */
import { createPublicClient, formatEther, formatGwei, http, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';

const args = process.argv.slice(2);
const i = args.indexOf('--eth-usd');
const ethUsd = i >= 0 ? Number(args[i + 1]) : 3000;
const hashes = args.filter(
  (a, j) => /^0x[0-9a-fA-F]{64}$/.test(a) && (i < 0 || j !== i + 1),
) as Hex[];
if (!hashes.length || !Number.isFinite(ethUsd)) {
  console.error('Uso: npm run custo-gas -- 0xHASH [0xHASH ...] [--eth-usd 3000]');
  process.exit(1);
}

const cliente = createPublicClient({
  chain: baseSepolia,
  transport: http(process.env.BASE_SEPOLIA_RPC),
});

let somaWei = 0n;
for (const hash of hashes) {
  const r = await cliente.getTransactionReceipt({ hash });
  const l2 = r.gasUsed * r.effectiveGasPrice;
  const l1 = (r as { l1Fee?: bigint | null }).l1Fee ?? 0n;
  const total = l2 + l1;
  somaWei += total;
  console.log(`\n${hash}`);
  console.log(`  status:            ${r.status}`);
  console.log(`  gas usado:         ${r.gasUsed.toString()}`);
  console.log(`  preço efetivo:     ${formatGwei(r.effectiveGasPrice)} gwei`);
  console.log(`  execução L2:       ${formatEther(l2)} ETH`);
  console.log(`  dados L1:          ${formatEther(l1)} ETH`);
  console.log(
    `  total:             ${formatEther(total)} ETH ≈ US$ ${(Number(formatEther(total)) * ethUsd).toFixed(6)}`,
  );
}
const media = somaWei / BigInt(hashes.length);
console.log(
  `\nMédia por liquidação: ${formatEther(media)} ETH ≈ US$ ${(Number(formatEther(media)) * ethUsd).toFixed(6)} (ETH a US$ ${String(ethUsd)})`,
);
