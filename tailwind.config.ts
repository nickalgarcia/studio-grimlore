import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

/**
 * Every triplet colour is declared as `hsl(var(--token) / <alpha-value>)`.
 *
 * The placeholder is what makes Tailwind's opacity modifiers compose
 * (`border-border/10`, `bg-spot/20`). `line`, `line2` and `scrim` already carry
 * their alpha in the token, so they are plain `var()` and take no modifier.
 */
const hsl = (name: string) => `hsl(var(--${name}) / <alpha-value>)`;

export default {
  // Themes are driven by `data-theme` on <html>; the `dark:` variant follows it.
  darkMode: ['selector', '[data-theme="dark"]'],
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    // lib/ holds class-name maps too (ART_ASPECT_CLASS in lib/art.ts). Without
    // it, classes used only there are never generated: the scene and panel
    // art previews rendered at zero height.
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: { '2xl': '1400px' },
    },
    extend: {
      fontFamily: {
        // Big Shoulders: headlines, names, buttons, nav. Always uppercase.
        headline: ['var(--font-display)', 'Arial Narrow', 'sans-serif'],
        // Newsreader: prose, ledes, list titles, inputs.
        body: ['var(--font-reading)', 'Georgia', 'serif'],
        // JetBrains Mono: labels, meta, counts, chips, kbd.
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
        code: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      colors: {
        // shadcn names (mapped onto the design tokens in globals.css)
        background: hsl('background'),
        foreground: hsl('foreground'),
        card: { DEFAULT: hsl('card'), foreground: hsl('card-foreground') },
        popover: { DEFAULT: hsl('popover'), foreground: hsl('popover-foreground') },
        primary: { DEFAULT: hsl('primary'), foreground: hsl('primary-foreground') },
        secondary: { DEFAULT: hsl('secondary'), foreground: hsl('secondary-foreground') },
        muted: { DEFAULT: hsl('muted'), foreground: hsl('muted-foreground') },
        accent: { DEFAULT: hsl('accent'), foreground: hsl('accent-foreground') },
        destructive: { DEFAULT: hsl('destructive'), foreground: hsl('destructive-foreground') },
        border: hsl('border'),
        input: hsl('input'),
        ring: hsl('ring'),

        // Design-token names, as the README uses them. Prefer these in new code.
        bg: hsl('bg'),
        panel: hsl('panel'),
        ink: hsl('ink'),
        mute: hsl('mute'),
        spot: { DEFAULT: hsl('spot'), on: hsl('spot-on') },
        sand: hsl('sand'),
        cap: { DEFAULT: hsl('cap'), ink: hsl('cap-ink') },
        /** AI co-pilot UI only. */
        holo: hsl('holo'),
        line: 'var(--line)',
        line2: 'var(--line2)',
        scrim: 'var(--scrim)',
      },
      // Radius is 0 by design; the scale is kept so primitives referencing
      // rounded-lg/md/sm resolve to a hard edge rather than a stale default.
      borderRadius: {
        lg: 'var(--radius)',
        md: 'var(--radius)',
        sm: 'var(--radius)',
      },
      // The only shadow in the design is a hard offset "print" shadow in spot.
      boxShadow: {
        'print-sm': '6px 6px 0 hsl(var(--spot))',
        print: '8px 8px 0 hsl(var(--spot))',
        'print-lg': '10px 10px 0 hsl(var(--spot))',
      },
      keyframes: {
        'accordion-down': { from: { height: '0' }, to: { height: 'var(--radix-accordion-content-height)' } },
        'accordion-up': { from: { height: 'var(--radix-accordion-content-height)' }, to: { height: '0' } },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [
    require('tailwindcss-animate'),
    // Variants, not `screens` entries: a raw media query in `screens` turns off
    // Tailwind's `max-*` variants, which the Table relies on.
    plugin(({ addVariant }) => {
      /** Fingers, not a mouse: no hover, and iOS zooms into inputs under 16px. */
      addVariant('touch', '@media (pointer: coarse)');
      /**
       * A phone on its side. Landscape only: a portrait phone's height changes as
       * the browser's bars slide away, which would flip the layout mid-scroll.
       */
      addVariant('short', '@media (max-height: 560px) and (max-width: 1099px) and (orientation: landscape)');
    }),
  ],
} satisfies Config;
