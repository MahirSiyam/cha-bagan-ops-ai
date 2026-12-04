/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,html}'],
  theme: {
    extend: {
      colors: {
        ops: {
          bg: '#f4f6f8',
          panel: '#ffffff',
          ink: '#0f172a',
          muted: '#64748b',
          border: '#e2e8f0',
          accent: '#0f766e',
          sidebar: '#0b1220',
        },
        sev: {
          1: '#b91c1c',
          2: '#c2410c',
          3: '#a16207',
          u: '#64748b',
        },
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        panel: '0 1px 2px rgba(15, 23, 42, 0.04)',
      },
    },
  },
  plugins: [],
};
