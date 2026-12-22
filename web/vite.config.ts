import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import legacy from '@vitejs/plugin-legacy'
import { readFileSync } from 'node:fs'

// U2.1.4 (DESIGN.md section 7): the footer shows the build version: package version plus the commit when the
// host provides one (Cloudflare Pages sets CF_PAGES_COMMIT_SHA).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
const commit = (process.env.CF_PAGES_COMMIT_SHA ?? '').slice(0, 7)
const appVersion = commit ? `${pkg.version} (${commit})` : pkg.version

export default defineConfig({
    define: {
        __APP_VERSION__: JSON.stringify(appVersion),
    },
    plugins: [
        react(),
        legacy({
            targets: ['chrome >= 53', 'safari >= 11'], // Covers most Smart TVs
            additionalLegacyPolyfills: ['regenerator-runtime/runtime'],
        }),
    ],

    server: {
        port: 3000,
        proxy: {
            '/api': {
                target: 'http://localhost:8000',
                changeOrigin: true,
            },
        },
    },
})