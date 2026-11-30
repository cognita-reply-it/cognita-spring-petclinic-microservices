import { createGateway } from './gateway.mjs';
import { listenAddress } from './platform.mjs';

const app = await createGateway();
app.enableShutdownHooks();
await app.listen(...listenAddress('gateway'));
