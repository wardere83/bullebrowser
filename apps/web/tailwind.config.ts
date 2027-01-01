import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#20BAD1',
          hover: '#1A9BAE',
        },
        accent: {
          DEFAULT: '#E8D833',
          hover: '#CBBC26',
        },
        surface: {
          dark: '#071422',
          light: '#FFFFFF',
          muted: '#EFF7F8',
        },
        ink: {
          primary: '#191825',
          // Darkened brand slate for WCAG AA on white and ice surfaces.
          secondary: '#58616B',
          inverse: '#FFFFFF',
        },
        line: {
          DEFAULT: '#DCE9EC',
          strong: '#BFD4D9',
        },
        // Shared brand palette (packages/brand-tokens), also used in the app previews.
        brand: {
          teal: '#20BAD1',
          gold: '#E8D833',
          navy: '#071422',
          ice: '#EFF7F8',
        },
      },
      fontFamily: {
        ui: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['var(--font-jetbrains)', 'ui-monospace', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
