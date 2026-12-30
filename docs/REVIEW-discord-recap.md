# Review brief: POST TO DISCORD (uncommitted, on `main`)

Read `CLAUDE.md` first. **Review only**: don't commit, push or deploy. Make fixes only if Nick asks.

Under a published recap, **POST TO DISCORD** opens a dialog with the exact text the players will get. Nick edits
it, clears any flagged lines, and posts it to one channel through a Discord webhook. The app runs as before without it.

`git diff` shows the four edited files. These are new, so read them whole:

| File | Role |
|---|---|
| `src/discord/webhook.ts` | Server-only. Checks and seals a campaign's webhook address; posts recaps to it. |
| `src/discord/seal.ts` | Server-only. AES-256-GCM with `DISCORD_WEBHOOK_KEY`, bound to the user and campaign. |
| `src/components/issue/discord-channel.tsx` | Connect, change or disconnect a campaign's webhook. |
| `src/lib/discord-recap.ts` | The post's shape and limits; flattens `[[Name\|label]]` to its label. |
| `src/lib/spoiler-check.ts` | Pure. Flags sentences whose words come close to a hidden field. |
| `src/components/issue/post-recap-dialog.tsx` | The button and the dialog. |

Edited: `actions.ts` (one gated action), `types.ts` (`Session.discordPostedAt`), `issue/[n]/page.tsx`, `CLAUDE.md`.
No new dependencies, collections, rules changes or AI calls.

## Please look hard at

1. **Any way the webhook address reaches the browser, a log or the repo.** The repo is public.
2. **Any hidden field `hiddenTexts()` misses.** It should cover everything the app blurs.
3. Any way to post without the dialog, to post twice by accident, or to post text that wasn't on screen.
4. Whether the word matching flags too much or too little. It can't catch a secret told in other words, and the dialog says so.

## Tested

In a copy of the app, against the Firebase emulators with this repo's rules, made-up data and a stand-in for
Discord: flags and the tick, an edit that adds a spoiler, leftover brackets, over-length text, Discord errors,
a double click, posting again, a missing or forged sign-in, and a production build.

## Not tested

Posting to a real Discord channel, Nick's real campaign data in the browser, and Vercel.
