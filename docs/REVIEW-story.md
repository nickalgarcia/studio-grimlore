# Review brief: the AI knows the story (uncommitted, on `main`)

Read `CLAUDE.md` first. **Review only**: don't commit, push or deploy. Make fixes only if Nick asks.

The Table's co-pilot and the prep draft now get the whole campaign: every thread, character, NPC, faction and place,
their secrets, and the next session's script. Before, they saw descriptions and backstories but no secrets, and knew
threads by title at most. That is how an old draft came to contradict the plot.

`git diff` shows the edited files. `src/lib/story-brief.ts` is new, so read it whole.

| Change | Where |
|---|---|
| Builds the story text, and the rules for reading it | `src/lib/story-brief.ts`, called in `campaign-provider.tsx` |
| Co-pilot gets it; the prompt is split into a cached part and the current scene | `live-session-flow.ts`, `api/live-session/route.ts`, `use-live-session.ts` |
| Co-pilot secrets are blurred until tapped | `co-pilot.tsx` |
| Prep draft gets it, writes each scene's secret, and adds new threads rarely | `generate-session-prep-flow.ts`, `prep-draft-dialog.tsx` |

No new dependencies, collections, rules changes or environment variables.

## Please look hard at

1. **Any way the story reaches something the players see.** Recaps, panels, the summary, page drafts, art and Discord
   must not get it. A prep draft's `sessionTitle` becomes the issue title, which is posted with the recap.
2. **Anything in the cached block that changes during play.** Each change pays for the whole story again.
3. Whether the provider can throw on an old or half-filled document. It wraps every screen.
4. `splitDmOnly`, including while a reply is still streaming.

## Known limits

- The blur relies on the model writing the `DM ONLY` line. If it forgets, a secret shows in plain text.
- The story stops at 60,000 characters. Past that, whole entries are left out, least important first, and only named.
- The rules reduce contradictions; they can't rule them out. The DM still reads the draft.
- DRAFT PREP waits until the campaign's pages have loaded.

## Tested

Typecheck and a production build. A script, with a real session file as the campaign: every secret is in the text, the
text is identical whatever the load order, oversized and half-empty data, the blur, and a prep draft against a stand-in
for the Anthropic API.

## Not tested

The real model, the screens in a browser, Nick's live campaign data, and Vercel.
