# Review brief: phone and tablet layouts

Uncommitted, built on 3d0d802 (delivered as mobile-layout.patch). Layout only: no data, AI, rules or dependency changes. The laptop
layout (1100px and up) should look the same as before.

## What changed
- **Header:** one row on a phone. Search opens over it, with a + NOTE button. Palette and theme move into the
  campaign menu below 1100px.
- **Table:** compact live bar and turn strip; party dock scrolls sideways and follows the active turn; on a
  phone held sideways the page scrolls instead of being pinned to the screen.
- **Combat set-up:** each combatant takes two rows, with bigger HP and condition buttons.
- **Loom:** names stay put while issues scroll; opens at the newest issue.
- **Rulebook:** a "Jump to a rule" menu replaces the side index, which was hidden on phones.
- **Dialogs:** fit the screen and scroll (two had no height limit).
- **Touch:** upload and generate buttons that needed hover are always shown, except on the Longbox covers.

## Look hardest at
- `command-bar.tsx`: open/close, focus and blur. The closed bar is transparent, not `display: none`, because
  iOS only raises the keyboard if focus() succeeds inside the tap.
- `tailwind.config.ts`: `touch` and `short` are plugin variants because raw `screens` entries disable `max-*`.
- `ui/dialog.tsx` and `ui/alert-dialog.tsx`: the base width, padding and max height changed for every dialog.

## Checked
Typecheck and production build pass. Every screen at 340, 390, 820, 844x390 and 1440px in Chromium with sample
data: nothing runs off the side. Not tried on a real phone, or in Safari.
