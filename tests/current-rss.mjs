// Some verification sandboxes have no procfs. This helper is confined to tests.
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

export async function currentRss({
  native = process.memoryUsage.rss, file = process.env.PRINCIPAL_TEST_PROCESS_METRICS,
  pid = process.pid, now = Date.now, read = readFile, wait = sleep, attempts = 30,
} = {}) {
  try {
    return native();
  } catch (error) {
    if (error.code !== 'ENOENT' || error.syscall !== 'uv_resident_set_memory' || !file) throw error;
  }
  for (let i = 0; i < attempts; i++) {
    try {
      const sample = JSON.parse(await read(file, 'utf8'));
      const bytes = sample.rssBytesByPid?.[pid];
      const age = now() - sample.sampledAt;
      if (Number.isSafeInteger(sample.sampledAt) && age >= 0 && age <= 1000 &&
          Number.isSafeInteger(bytes) && bytes > 0) return bytes;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    await wait(50);
  }
  throw new Error('No fresh RSS sample for verification PID ' + pid);
}
