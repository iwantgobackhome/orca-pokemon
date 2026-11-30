import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config'

export default defineWorkersConfig({
  esbuild: { tsconfigRaw: '{}' },
  test: {
    poolOptions: {
      workers: {
        main: './test/worker.ts',
        wrangler: { configPath: './wrangler.toml' },
        miniflare: {
          bindings: { FIREBASE_PROJECT_ID: 'demo-orca-pokemon' },
          outboundService: () => { throw new Error('Tests cannot use external services') },
        },
        singleWorker: true,
        isolatedStorage: false,
      },
    },
  },
})
