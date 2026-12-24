import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import legacy from '@vitejs/plugin-legacy'
import { readFileSync } from 'node:fs'

// U2.1.4 (DESIGN.md section 7): the footer shows the release version from package.json (for example v2.0.0).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
const appVersion = pkg.version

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