import { HTTPFacilitatorClient } from '@x402/core/server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = createApp({
  payTo: config.PAY_TO_ADDRESS as `0x${string}`,
  network: config.X402_NETWORK as `${string}:${string}`,
  facilitator: new HTTPFacilitatorClient({ url: config.FACILITATOR_URL }),
  assetsUrl: config.ASSETS_URL,
});

app.listen(config.PORT, () => {
  console.log(`seller ouvindo em http://localhost:${config.PORT} (rede ${config.X402_NETWORK})`);
});
