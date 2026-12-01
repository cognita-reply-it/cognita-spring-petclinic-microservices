import { createGenai } from './genai/app.mjs';
import { listenAddress } from './platform.mjs';

const app = await createGenai();
app.enableShutdownHooks();
await app.listen(...listenAddress('genai'));
