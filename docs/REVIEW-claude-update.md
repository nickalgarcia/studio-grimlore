# Review brief: tap-to-reveal and Update from Claude (`feat/update-from-claude`)

You're reviewing one branch against `main`. Read `CLAUDE.md` first; everything there still applies.
**Review only.** Don't push, deploy, run `firebase deploy` or merge. Make fixes only if Nick asks after
reading your findings.

```bash
git diff main...feat/update-from-claude --stat
git log --oneline main..feat/update-from-claude   # two commits, one per feature
npm run typecheck
```

No new dependencies, collections, AI calls or server code, and no rules changes.

## 1. Tap-to-reveal

Players can see the DM's laptop, but only a scene's secret was blurred.

- `components/shared/reveal.tsx` is **new**: blurred, `inert` and hidden from screen readers until tapped.
- Now hidden: NPC wants, knows, look and secret; faction agenda and what they know; thread secrets; and
  wants and knows on the Table's on-stage cards. Changing page or scene hides them again.
- The command bar still searches wants and knows but no longer quotes them.
- The NPC edit dialog has the missing **Secret (DM only)** field.

Not hidden: edit dialogs, Prep, the update preview, place descriptions, and names and dispositions.

## 2. Update from Claude

Campaign menu → **Update from Claude…**. Format: `docs/UPDATE-FROM-CLAUDE.md`.

| File | Role |
|---|---|
| `lib/claude-update.ts` | **New.** Pure: parse, validate, match, and diff against the campaign. |
| `lib/claude-update-write.ts` | **New.** Applies the ticked changes in one `writeBatch`. |
| `components/claude-update-dialog.tsx` | **New.** Load, preview, apply. |
| `lib/types.ts`, `prep/prep-view.tsx` | A Prep scene can hold constraint, pressure, way out and secret, and Stage carries them to the Table. |
| `campaign-provider.tsx` | Exposes `prepLoading` and `rulesLoading`, so nothing is compared with half-loaded data. |
| `lib/roster-import.ts` | Exports `sharedNameWarning`; it now takes any mention kind. |

Unlike the roster import, this overwrites fields on existing pages. The safeguards are at the top of `claude-update.ts`.

## Please look hard at

1. **Any way to overwrite or lose something that wasn't shown and ticked.** This matters most.
2. `findExisting()`: an exact name wins; otherwise any shared alias counts.
3. `applyUpdate()` against `firestore.rules`, for every kind.
4. The prep write is a merge. Arrays are replaced, and a missing prep gets a complete one.
5. A preview can go stale if the campaign changes in another tab before Apply. I accepted that for a single-user app.
6. Anywhere hidden text still leaks, including tooltips, search, and links inside blurred text.

## Already tested

The real app ran against the Firebase emulators with this repo's `firestore.rules` and made-up data,
driven in Chrome: blur and reveal on the Table, NPC and faction pages; search; saving a secret; updating
and creating every kind; clearing a field; unticked changes; a shared name; an NPC joining a faction from
the same file; staging a scene; loading the same file twice; and a file for another campaign.

## Not tested

Nick's real campaign data, offline saving, thread-page secrets in the browser, and phone-size screens.

## Try it by hand

Use a throwaway campaign called `Testlands`. Paste this, apply it, then paste it again: the second time
should offer nothing.

```json
{"format":"previously-update","version":1,"note":"A small test.","campaign":{"name":"Testlands"},
"factions":[{"name":"The Lamplit","description":"Lamp keepers.","currentAgenda":"Buy up the oil."}],
"npcs":[{"name":"Mira Vale","description":"A lamp keeper.","faction":"The Lamplit","wants":"The gate open.","secret":"She is the thief."}],
"prep":{"sessionTitle":"Night One","scenes":[{"title":"The wake","where":"The inn · Dusk","beat":"Toasts.","cast":["Mira Vale"],"pressure":"The lamps are failing.","secret":"The oil was stolen."}]}}
```
