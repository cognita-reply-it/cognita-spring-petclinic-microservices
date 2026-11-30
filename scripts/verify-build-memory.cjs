// Explicit NODE_OPTIONS preload for build verification in a proc-less runner.
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { getHeapStatistics } = require('node:v8');

function currentRss(sample, pid, now) {
  const age = now - sample?.sampledAt;
  const rss = sample?.rssBytesByPid?.[String(pid)];
  if (Number.isSafeInteger(sample?.sampledAt) && age >= 0 && age <= 2000 &&
      Number.isSafeInteger(rss) && rss > 0) return rss;
}

function buildMemoryReader(native, samplePath) {
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));

  function readRssAfter(error) {
    if (error?.code !== 'ENOENT' || error.syscall !== 'uv_resident_set_memory') throw error;
    const deadline = performance.now() + 2000;
    do {
      try {
        const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
        const rss = currentRss(sample, process.pid, Date.now());
        if (rss !== undefined) return rss;
      } catch (readError) {
        if (readError.code !== 'ENOENT' && !(readError instanceof SyntaxError)) throw readError;
      }
      // The Node API is synchronous. Allow the verifier to publish this PID.
      Atomics.wait(waitBuffer, 0, 0, 50);
    } while (performance.now() < deadline);
    throw new Error(`No fresh RSS sample for build process ${process.pid}`, { cause: error });
  }

  function memoryUsage() {
    try {
      return native();
    } catch (error) {
      const rss = readRssAfter(error);
      const heap = getHeapStatistics();
      return {
        rss,
        heapTotal: heap.total_heap_size,
        heapUsed: heap.used_heap_size,
        get external() { throw error; },
        get arrayBuffers() { throw error; },
      };
    }
  }
  memoryUsage.rss = function rss() {
    try {
      return native.rss();
    } catch (error) {
      return readRssAfter(error);
    }
  };
  return memoryUsage;
}

if (module.isPreloading && process.env.PRINCIPAL_TEST_PROCESS_METRICS) {
  process.memoryUsage = buildMemoryReader(process.memoryUsage, process.env.PRINCIPAL_TEST_PROCESS_METRICS);
}

module.exports = { currentRss, buildMemoryReader };
