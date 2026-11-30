/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  experimental: {
    cpus: 1,
    workerThreads: true,
    webpackBuildWorker: false,
    useTypeScriptCli: false,
  },
};
export default config;
