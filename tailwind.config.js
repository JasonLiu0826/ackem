const themeColor = (name) => `color-mix(in srgb, var(--color-${name}) calc(<alpha-value> * 100%), transparent)`

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: {
          DEFAULT: themeColor('surface'),
          raised: themeColor('surface-raised'),
          inset: themeColor('surface-inset')
        },
        ink: {
          DEFAULT: themeColor('ink'),
          muted: themeColor('ink-muted'),
          subtle: themeColor('ink-subtle')
        },
        accent: {
          DEFAULT: themeColor('accent'),
          hover: themeColor('accent-hover'),
          glow: themeColor('accent-glow')
        },
        emotion: {
          sweet: themeColor('emotion-sweet'),
          warm: themeColor('emotion-warm'),
          cold: themeColor('emotion-cold'),
          fear: themeColor('emotion-fear')
        },
        line: 'rgb(var(--line-rgb) / <alpha-value>)',
        'on-accent': themeColor('on-accent'),
        success: themeColor('success'),
        warning: themeColor('warning'),
        danger: themeColor('danger')
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Zen Maru Gothic"', 'Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace']
      },
      boxShadow: {
        glow: 'var(--glow-soft)',
        'glow-md': 'var(--glow-medium)',
        'glow-lg': 'var(--glow-strong)'
      },
      transitionTimingFunction: {
        'ackem-out': 'var(--ease-out)',
        'ackem-bounce': 'var(--ease-bounce)'
      }
    }
  },
  plugins: []
}
