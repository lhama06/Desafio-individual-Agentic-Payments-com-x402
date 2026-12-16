/** Configuração pública gerada pelo deploy (`/config.json`). Nada aqui é segredo. */
export interface AppConfig {
  apiUrl: string;
  sellerUrl: string;
  userPoolId: string;
  userPoolClientId: string;
  region: string;
}

function https(valor: unknown, campo: string): string {
  if (typeof valor !== 'string' || !valor) throw new Error(`Configuração sem ${campo}.`);
  const url = new URL(valor);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`Endereço inválido em ${campo}.`);
  }
  return url.href.replace(/\/+$/, '');
}

export function lerConfig(valor: unknown): AppConfig {
  if (!valor || typeof valor !== 'object') throw new Error('Configuração indisponível.');
  const c = valor as Record<string, unknown>;
  for (const campo of ['userPoolId', 'userPoolClientId', 'region']) {
    if (typeof c[campo] !== 'string' || !c[campo]) throw new Error(`Configuração sem ${campo}.`);
  }
  if (c.region !== 'us-east-1' || !String(c.userPoolId).startsWith('us-east-1_')) {
    throw new Error('Região da aplicação inválida.');
  }
  return {
    apiUrl: https(c.apiUrl, 'apiUrl'),
    sellerUrl: https(c.sellerUrl, 'sellerUrl'),
    userPoolId: String(c.userPoolId),
    userPoolClientId: String(c.userPoolClientId),
    region: 'us-east-1',
  };
}
