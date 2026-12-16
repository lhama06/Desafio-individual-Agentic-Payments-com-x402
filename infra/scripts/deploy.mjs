// Deploy MANUAL em um comando, no padrão do projeto de referência (a CI nunca faz deploy).
// Uso (na pasta infra):
//   npm run deploy -- --account 123456789012 --pay-to 0x... [--profile desafio-2] [--prefix paulo-antonio] [--mode full|backend] [--cloudfront oac|oai]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const infra = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const raiz = resolve(infra, '..');
const REGIAO = 'us-east-1';
const USO =
  'Uso: npm run deploy -- --account CONTA --pay-to 0xCARTEIRA [--profile desafio-2] [--prefix paulo-antonio] [--mode full|backend] [--kms-key-id UUID] [--gas-kms-key-id UUID] [--cloudfront oac|oai]';

const args = process.argv.slice(2).filter((v) => v !== '--');
const opcoes = {};
for (let i = 0; i < args.length; i += 2) {
  if (
    ![
      '--account',
      '--profile',
      '--prefix',
      '--mode',
      '--pay-to',
      '--kms-key-id',
      '--gas-kms-key-id',
      '--cloudfront',
    ].includes(args[i]) ||
    !args[i + 1]
  ) {
    throw new Error(USO);
  }
  opcoes[args[i].slice(2)] = args[i + 1];
}
const conta = opcoes.account;
const perfil = opcoes.profile ?? 'desafio-2';
const prefixo = opcoes.prefix ?? 'paulo-antonio';
const modo = opcoes.mode ?? 'full';
const payTo = opcoes['pay-to'];
const acessoCloudFront = opcoes.cloudfront ?? 'oac';
if (!['oac', 'oai'].includes(acessoCloudFront))
  throw new Error('--cloudfront deve ser oac ou oai.');
if (!/^\d{12}$/.test(conta ?? ''))
  throw new Error('Informe --account com a conta esperada (12 dígitos).');
if (!/^0x[0-9a-fA-F]{40}$/.test(payTo ?? ''))
  throw new Error('Informe --pay-to com o endereço público do seller.');
if (!/^[a-z][a-z0-9-]{2,24}$/.test(prefixo)) throw new Error('Prefixo inválido.');
if (!['full', 'backend'].includes(modo)) throw new Error('Modo inválido. Use full ou backend.');
if (perfil.startsWith('-')) throw new Error('Perfil inválido.');
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Execute este script por npm run deploy.');
const somenteBackend = modo === 'backend';
const kmsKeyId = opcoes['kms-key-id'] ?? '';
if (kmsKeyId && !/^[0-9a-f-]{36}$/.test(kmsKeyId))
  throw new Error('--kms-key-id deve ser o id (UUID) da chave.');
const gasKmsKeyId = opcoes['gas-kms-key-id'] ?? '';
if (gasKmsKeyId && !/^[0-9a-f-]{36}$/.test(gasKmsKeyId))
  throw new Error('--gas-kms-key-id deve ser o id (UUID) da chave.');

function rodar(comando, argumentos, cwd = infra, capturar = false) {
  const r = spawnSync(comando, argumentos, {
    cwd,
    encoding: 'utf8',
    shell: false,
    stdio: capturar ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: {
      ...process.env,
      AWS_PROFILE: perfil,
      AWS_REGION: REGIAO,
      AWS_DEFAULT_REGION: REGIAO,
      AWS_PAGER: '',
    },
  });
  if (r.error || r.status !== 0) {
    throw new Error(`Falha em ${comando}: ${r.error?.message ?? r.stderr ?? r.status}`);
  }
  return r.stdout;
}
const aws = (a, capturar = false) =>
  rodar('aws', [...a, '--profile', perfil, '--region', REGIAO, '--no-cli-pager'], infra, capturar);
const npmRun = (a, cwd) => rodar(process.execPath, [npm, ...a], cwd);

// 1. Só segue se a sessão for SSO na conta esperada.
const identidade = JSON.parse(aws(['sts', 'get-caller-identity', '--output', 'json'], true));
if (identidade.Account !== conta || !identidade.Arn.includes('assumed-role/AWSReservedSSO_')) {
  throw new Error('A identidade não corresponde à conta SSO esperada. Nenhum recurso foi criado.');
}
console.log(`Conta SSO conferida. Região ${REGIAO}. Stack ${prefixo}-viagens (modo ${modo}).`);

// 2. Build determinístico (lockfiles) do seller, do agente e da infra.
for (const pasta of ['seller', 'agent']) {
  npmRun(['ci'], resolve(raiz, pasta));
  npmRun(['run', 'build'], resolve(raiz, pasta));
}
npmRun(['ci'], infra);
const frontend = resolve(raiz, 'frontend');
if (!somenteBackend && existsSync(resolve(frontend, 'package.json'))) {
  npmRun(['ci'], frontend);
  npmRun(['run', 'build'], frontend);
}

// 3. Bucket privado de artefatos (sem bootstrap nem roles administrativas) e a stack.
aws([
  'cloudformation',
  'deploy',
  '--template-file',
  resolve(infra, 'deployment-assets.json'),
  '--stack-name',
  `${prefixo}-assets`,
  '--parameter-overrides',
  `Prefix=${prefixo}`,
  '--no-fail-on-empty-changeset',
]);
const saidaDir = resolve(raiz, '.deploy');
mkdirSync(saidaDir, { recursive: true });
const arquivoSaidas = resolve(saidaDir, 'outputs.json');
npmRun(
  [
    'exec',
    '--',
    'cdk',
    'deploy',
    `${prefixo}-viagens`,
    '--profile',
    perfil,
    '--context',
    `prefix=${prefixo}`,
    '--context',
    `payTo=${payTo}`,
    '--context',
    `backendOnly=${somenteBackend}`,
    '--context',
    `kmsKeyId=${kmsKeyId}`,
    '--context',
    `gasKmsKeyId=${gasKmsKeyId}`,
    '--context',
    `cloudfrontAccess=${acessoCloudFront}`,
    '--outputs-file',
    arquivoSaidas,
    '--require-approval',
    'broadening',
  ],
  infra,
);

const saidas = JSON.parse(readFileSync(arquivoSaidas, 'utf8'))[`${prefixo}-viagens`];
if (!saidas || saidas.Region !== REGIAO) throw new Error('Saídas inesperadas. Confira a stack.');
if (saidas.AgentRuntimeArn) {
  const id = saidas.AgentRuntimeArn.split('/').at(-1);
  aws([
    'logs',
    'put-retention-policy',
    '--log-group-name',
    `/aws/bedrock-agentcore/runtimes/${id}-DEFAULT`,
    '--retention-in-days',
    '7',
  ]);
}
const config = resolve(saidaDir, 'config.json');
writeFileSync(
  config,
  JSON.stringify(
    {
      apiUrl: saidas.ApiUrl,
      sellerUrl: saidas.SellerUrl,
      region: saidas.Region,
      userPoolId: saidas.UserPoolId,
      userPoolClientId: saidas.UserPoolClientId,
    },
    null,
    2,
  ),
);
console.log(`Seller x402: ${saidas.SellerUrl}`);
console.log(`Carteira do agente (KMS): ${saidas.CarteiraKmsKeyId}`);
console.log('Endereço da carteira: na pasta agent, KMS_KEY_ID=<id acima> npm run kms:endereco');

// 4. Frontend (somente no modo full e quando a pasta existir).
const bucket = `${prefixo}-viagens-${conta}-${REGIAO}`;
const site = resolve(frontend, 'dist');
// Interface local (plano B também no modo full): o Next serve frontend/public/config.json (fora do Git).
if (existsSync(frontend)) copyFileSync(config, resolve(frontend, 'public', 'config.json'));
if (somenteBackend || !existsSync(site)) {
  console.log(
    'Backend publicado. Interface local: cd frontend; npm ci; npm run dev e abra http://127.0.0.1:4173 (CORS liberado só para ela).',
  );
  process.exit(0);
}
if (saidas.FrontendBucketName !== bucket)
  throw new Error('Bucket inesperado. Upload interrompido.');
aws([
  's3',
  'sync',
  site,
  `s3://${bucket}/`,
  '--exclude',
  'config.json',
  '--cache-control',
  'no-cache',
]);
aws([
  's3',
  'cp',
  config,
  `s3://${bucket}/config.json`,
  '--content-type',
  'application/json',
  '--cache-control',
  'no-store',
]);
const invalidacao = JSON.parse(
  aws(
    [
      'cloudfront',
      'create-invalidation',
      '--distribution-id',
      saidas.DistributionId,
      '--paths',
      '/*',
      '--output',
      'json',
    ],
    true,
  ),
);
aws([
  'cloudfront',
  'wait',
  'invalidation-completed',
  '--distribution-id',
  saidas.DistributionId,
  '--id',
  invalidacao.Invalidation.Id,
]);
console.log(`Interface publicada: ${saidas.FrontendUrl}`);
