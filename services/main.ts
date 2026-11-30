import { Backend, services } from './platform/config';
import { createRuntime } from './platform/runtime';

async function main() {
  const name = process.argv[2] as Backend;
  if (!Object.hasOwn(services, name) || String(name) === 'web') throw new Error('Unknown backend');
  const className = name[0].toUpperCase() + name.slice(1) + 'Module';
  const module = await import('./' + name + '/module');
  const runtime = await createRuntime(name, module[className]);
  try {
    await runtime.app.listen(runtime.settings.port, '0.0.0.0');
    await runtime.management.listen({port: runtime.settings.managementPort, host: '0.0.0.0'});
  } catch (err) {
    await runtime.close();
    throw err;
  }
  let stopping = false;
  const stop = () => { if (!stopping) { stopping = true; void runtime.close(); } };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
void main().catch(() => { console.error('Petclinic service startup failed. Check service name, ports and configuration.'); process.exitCode = 1; });
