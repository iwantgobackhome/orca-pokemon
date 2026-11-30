import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config'

export default defineWorkersConfig({
  esbuild: { tsconfigRaw: '{}' },
  test: {
    poolOptions: {
      workers: {
        main: './test/worker.ts',
        wrangler: { configPath: './wrangler.toml' },
        miniflare: { outboundService: () => { throw new Error('Tests cannot use external services') } },
        singleWorker: true,
        isolatedStorage: false,
      },
    },
  },
})
