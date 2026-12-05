/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,html}'],
  theme: {
    extend: {
      colors: {
        ops: {
          bg: '#eef1f4',
          panel: '#ffffff',
          ink: '#15171c',
          muted: '#6b7280',
          border: '#e5e7eb',
          accent: '#c6f13a',
          sidebar: '#15171c',
        },
        sev: {
          1: '#b91c1c',
          2: '#c2410c',
          3: '#a16207',
          u: '#64748b',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        panel:
          '0 1px 2px rgba(21, 23, 28, 0.04), 0 10px 28px rgba(21, 23, 28, 0.06)',
        rail: '0 8px 24px rgba(21, 23, 28, 0.18)',
      },
      borderRadius: {
        card: '1.25rem',
      },
    },
  },
  plugins: [],
};
