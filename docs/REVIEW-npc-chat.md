# Review brief: NPCs answer players in Discord (uncommitted, on `main`)

Read `CLAUDE.md` first. **Review only**: don't commit, push or deploy. Make fixes only if Nick asks.
Another uncommitted change may sit beside this one (`docs/REVIEW-story.md`, the in-app AI). They are separate.

An NPC's page has a new **DISCORD CHAT** button. The DM writes who the NPC is and what players may hear, tries it in
the dialog, and sets it to Off, Testing (one private channel) or Open to players. In Discord, `/talk` picks an NPC and
the AI answers as them. Each player gets a set number of replies (5 in 24 hours unless changed); after that a fixed
line is sent with no AI call.

Edited: `types.ts`, `actions.ts`, `admin.ts`, `require-user.ts` (one export), `page-view.tsx`, `CLAUDE.md`. New:

| File | Role |
|---|---|
| `src/app/api/discord/route.ts` | Discord's way in. Public, so the signature check is the gate. |
| `src/discord/bot.ts` | Signature check, and calls to Discord as the bot. |
| `src/discord/npc-chat.ts` | Who answers where, the limits, the log. |
| `src/firebase/admin-firestore.ts` | Firestore with a service account. Skips the rules. |
| `src/ai/flows/npc-chat-flow.ts` | The NPC's prompt. |
| `src/lib/npc-chat.ts` | Settings' shape, limits and defaults. |
| `src/components/page/npc-chat-dialog.tsx` | The dialog. |

No new dependencies or rules changes. Three new environment variables, all optional: without them the rest of the app
works as before, and so does the try-out in the dialog.

## Please look hard at

1. **Any way a hidden field reaches the prompt.** Only `npc.name` and `npc.chat` may.
2. Any way to get an AI call without Discord's signature or the DM's sign-in, or past the limits in `takeReply`.
3. `getAdminApp()` now finds the default app by name. Sign-in must work whichever app is made first.
4. Any way a token or the service account key reaches a log, the browser or the repo. The repo is public.
5. An NPC in Testing must not answer, or be suggested, in the players' channel.

## Known limits

- The spoiler check compares wording, and only holds back Open, not Testing.
- Everyone in the channel sees the question and the answer.
- Deleting an NPC leaves its chat log behind in Firestore, unseen.

## Tested

Typecheck and a production build. In a copy, against the Firebase emulators with stand-ins for Discord and the AI:
24 checks on the route (signatures, channels, limits, six messages at once, resets, failures, what the AI is sent) and
the dialog from start to finish, plus its width on a phone.

## Not tested

Real Discord, the real AI's answers, a real service account key, and Vercel.
