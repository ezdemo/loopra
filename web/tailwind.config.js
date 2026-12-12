import { nextui } from '@nextui-org/react'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'

// pnpm's isolated layout does not expose React's transitive theme at the root.
const requireNextUI = createRequire(createRequire(import.meta.url).resolve('@nextui-org/react'))
const nextuiTheme = dirname(requireNextUI.resolve('@nextui-org/theme')).replaceAll('\\', '/')

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}', `${nextuiTheme}/**/*.{js,ts,jsx,tsx}`],
  darkMode: 'class',
  plugins: [nextui({
    layout: { radius: { small: '0.25rem', medium: '0.375rem', large: '0.5rem' }, borderWidth: { small: '1px', medium: '1px', large: '1px' } },
    themes: {
      light: { colors: {
        background: '#ffffff', foreground: '#191c25', divider: '#e1e2e5', focus: '#4f5bd5',
        content1: '#ffffff', content2: '#f1f2f4', content3: '#e9eaed', content4: '#dfe2e8',
        default: { DEFAULT: '#dfe2e8', foreground: '#191c25' },
        primary: { DEFAULT: '#4f5bd5', foreground: '#fff' },
        success: { DEFAULT: '#1f9d55', foreground: '#fff' }, warning: { DEFAULT: '#b87903', foreground: '#fff' }, danger: { DEFAULT: '#d6453d', foreground: '#fff' },
      } },
      dark: { colors: {
        background: '#0a0a0a', foreground: '#eef0f6', divider: '#303238', focus: '#8794ff',
        content1: '#0a0a0a', content2: '#1d1e22', content3: '#24262b', content4: '#2b2e35',
        default: { DEFAULT: '#2b2e35', foreground: '#eef0f6' },
        primary: { DEFAULT: '#8794ff', foreground: '#111' },
        success: { DEFAULT: '#3ecf8e', foreground: '#111' }, warning: { DEFAULT: '#e5a93d', foreground: '#111' }, danger: { DEFAULT: '#f2685f', foreground: '#111' },
      } },
    },
  })],
}
