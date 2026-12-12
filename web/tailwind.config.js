/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    darkMode: 'class',
    theme: {
        extend: {
            fontFamily: {
                sans: ['IBM Plex Sans', 'system-ui', 'sans-serif'],
                display: ['Bricolage Grotesque', 'system-ui', 'sans-serif'],
                mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
            },
            colors: {
                primary: {
                    50: 'var(--color-accent-wash)',
                    100: 'var(--color-accent-wash)',
                    200: 'var(--color-accent-wash)',
                    300: 'var(--color-accent)',
                    400: 'var(--color-accent)',
                    500: 'var(--color-accent)',
                    600: 'var(--color-accent-edge)',
                    700: 'var(--color-accent-edge)',
                    800: 'var(--color-accent-deep)',
                    900: 'var(--color-accent-deep)',
                    950: 'var(--color-accent-deep)',
                },
                dark: {
                    50: 'var(--color-paper)',
                    100: 'var(--color-paper-2)',
                    200: 'var(--color-paper-3)',
                    300: 'var(--color-rule-2)',
                    400: 'var(--color-muted)',
                    500: 'var(--color-muted)',
                    600: 'var(--color-ink-2)',
                    700: 'var(--color-ink-2)',
                    800: 'var(--color-ink)',
                    850: 'var(--color-ink)',
                    900: 'var(--color-ink)',
                    950: 'var(--color-ink)',
                }
            },
            animation: {
                'fade-in': 'fadeIn 0.2s ease-out',
                'slide-up': 'slideUp 0.3s ease-out',
                'slide-in-right': 'slideInRight 0.3s ease-out',
                'scale-in': 'scaleIn 0.2s ease-out',
                'pulse-subtle': 'pulseSubtle 2s ease-in-out infinite',
                'glow': 'glow 2s ease-in-out infinite',
                'shimmer': 'shimmer 2s linear infinite',
            },
            keyframes: {
                fadeIn: {
                    '0%': { opacity: '0' },
                    '100%': { opacity: '1' },
                },
                slideUp: {
                    '0%': { opacity: '0', transform: 'translateY(10px)' },
                    '100%': { opacity: '1', transform: 'translateY(0)' },
                },
                slideInRight: {
                    '0%': { opacity: '0', transform: 'translateX(20px)' },
                    '100%': { opacity: '1', transform: 'translateX(0)' },
                },
                scaleIn: {
                    '0%': { opacity: '0', transform: 'scale(0.95)' },
                    '100%': { opacity: '1', transform: 'scale(1)' },
                },
                pulseSubtle: {
                    '0%, 100%': { opacity: '1' },
                    '50%': { opacity: '0.8' },
                },
                glow: {
                    '0%, 100%': { boxShadow: '0 0 20px rgba(168, 85, 247, 0.3)' },
                    '50%': { boxShadow: '0 0 30px rgba(168, 85, 247, 0.5)' },
                },
                shimmer: {
                    '0%': { backgroundPosition: '-200% 0' },
                    '100%': { backgroundPosition: '200% 0' },
                },
            },
            backdropBlur: {
                xs: '2px',
            },
            boxShadow: {
                'glow': '0 0 20px rgba(168, 85, 247, 0.3)',
                'glow-lg': '0 0 40px rgba(168, 85, 247, 0.4)',
                'inner-glow': 'inset 0 0 20px rgba(168, 85, 247, 0.1)',
            },
        },
    },
    plugins: [],
}

