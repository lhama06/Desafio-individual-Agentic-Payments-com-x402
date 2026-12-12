import { z } from 'zod';

const schema = z.object({
  PAY_TO_ADDRESS: z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'endereço EVM inválido'),
  X402_NETWORK: z
    .string()
    .regex(/^[a-z0-9]+:[A-Za-z0-9]+$/)
    .default('eip155:84532'),
  FACILITATOR_URL: z.url().default('https://x402.org/facilitator'),
  /** Com esta chave KMS o seller vira o próprio facilitador (paga o gas e liquida). */
  FACILITATOR_KMS_KEY_ID: z.string().min(1).optional(),
  BASE_SEPOLIA_RPC: z.url().optional(),
  PORT: z.coerce.number().int().positive().default(4021),
  ASSETS_URL: z.string().default(''),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const campos = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida do seller: ${campos}`);
  }
  return parsed.data;
}
