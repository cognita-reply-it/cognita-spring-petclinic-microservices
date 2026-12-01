import { createAdmin } from './admin.mjs';
import { listenAddress } from './platform.mjs';

const app = await createAdmin();
app.enableShutdownHooks();
await app.listen(...listenAddress('admin'));
