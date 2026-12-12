import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { criarFacilitador } from './facilitador/index.js';

const config = loadConfig();
const facilitador = await criarFacilitador(config);
const app = createApp({
  payTo: config.PAY_TO_ADDRESS as `0x${string}`,
  network: config.X402_NETWORK as `${string}:${string}`,
  facilitator: facilitador.cliente,
  assetsUrl: config.ASSETS_URL,
});

app.listen(config.PORT, () => {
  console.log(`seller ouvindo em http://localhost:${config.PORT} (rede ${config.X402_NETWORK})`);
  console.log(`facilitador: ${facilitador.descricao}`);
});
