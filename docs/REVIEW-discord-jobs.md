# Review brief: POST A JOB (uncommitted, on `main`)

Read `CLAUDE.md` first. **Review only**: don't commit, push or deploy. Make fixes only if Nick asks.

Prep has a new **POST A JOB** button. Its dialog takes who the job is from, a title and the text, and starts a new
post in the players' job board, a Discord forum channel. Jobs have their own webhook, because a recap can't be
posted to a forum. POST TO DISCORD (recaps) should behave as before.

`git diff` shows the seven edited files. These are new, so read them whole:

| File | Role |
|---|---|
| `src/components/prep/post-job-dialog.tsx` | The button and the dialog. |
| `src/components/shared/spoiler-review.tsx` | The spoiler check and its tick, moved out of the recap dialog so both share it. |
| `src/lib/discord-job.ts` | A job's shape and Discord's limits. |

No new dependencies, collections, rules changes, environment variables or AI calls.

## Please look hard at

1. **Any way the webhook address reaches the browser, a log or the repo.** The repo is public.
2. **Whether the recap dialog lost anything** when its spoiler check moved to `spoiler-review.tsx`.
3. Any way to post without the tick, to post twice by accident, or to post text that wasn't on screen.
4. The error messages for a webhook on the wrong kind of channel (`REFUSALS` in `src/discord/webhook.ts`).

## Known limits

- Open / Claimed / Expired tags are set by hand in Discord, and the forum must not require a tag.
- The draft survives closing the dialog, but not leaving Prep. The app keeps no list of posted jobs.
- The check compares wording, so it can't catch a secret told in other words. The dialog says so.

## Tested

Typecheck and a production build. In a copy of the app, against the Firebase emulators with made-up data and a
stand-in for Discord: connecting, wrong channel types, the tag rule, spoiler flags and the tick, leftover brackets,
over-length text, refused names, a double click, and a recap post.

## Not tested

A real Discord server, Nick's real campaign data, and Vercel.
