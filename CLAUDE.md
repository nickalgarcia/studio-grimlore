# Previously — context for Claude Code

The app was called Grimlore Forge until October 2026. The repo, Firebase project, Vercel project and
localStorage keys (`grimlore.*`) keep the old name on purpose; renaming the keys would reset saved prefs.

Personal DM command center for Nick's homebrew D&D 5e campaign (a seven-player party).
One owner, used live at the table on a laptop, and on a phone or tablet away from it. Treat it as a single-user app, not a SaaS.

- **Story** (`/`) — the campaign as a comic series: Longbox of issue covers, the Loom (threads × issues), selected issue.
- **Issue** (`/issue/[n]`), **Page** (`/page/[kind]/[id]`) — recaps and one page template for every entity.
- **Prep** (`/prep`), **Rulebook** (`/rules`), **Table** (`/table`, the live console with the AI co-pilot).
- **Command bar** (`/`, ⌘K / Ctrl+K) — search everything, or start with `+` to capture a note from any screen.

## Stack

Next.js 15 App Router (one client-rendered route), React 18, TypeScript, Tailwind 3 + shadcn/ui (Radix),
Firebase Auth (email/password) + Firestore (client SDK, realtime listeners), `firebase-admin` on the
server only to verify ID tokens, Anthropic Messages API via raw `fetch` (no SDK), Zod for AI I/O.

## Commands

| Command | Notes |
|---|---|
| `npm run dev` | Dev server on **port 9002** |
| `npm run typecheck` | **Run before calling any change done.** Currently passes clean. |
| `npm run build` | `next.config.js` sets `ignoreBuildErrors` — a green build does NOT mean types pass |
| `npm run lint` | Not functional yet: ESLint isn't installed |

No test runner yet.

## Environment

`.env.local` (gitignored — never commit it, never print its values):
- `ANTHROPIC_API_KEY` — server-only. Never prefix with `NEXT_PUBLIC_`, never import `anthropic-client.ts` from a client component.
- `GEMINI_API_KEY` — server-only, for generated art (Gemini image model). Same rules as the Anthropic key;
  only `src/ai/gemini-client.ts` reads it. Must also be set in Vercel, and the Google AI Studio project needs billing.
- `ALLOWED_UIDS` — server-only, comma-separated Firebase uids allowed to use the AI. Fails closed:
  unset or empty means every AI call is refused. Must also be set in Vercel.
- `DISCORD_WEBHOOK_KEY` — server-only, optional: encrypts the campaigns' Discord webhook addresses (`openssl rand -base64 32`).
  Must also be set in Vercel, with the same value, or addresses connected in one place won't open in the other.
  Each campaign has its own webhooks, pasted into the POST TO DISCORD and POST A JOB dialogs and saved sealed in
  `campaign.discord` (recaps, a text channel) and `campaign.discordJobs` (jobs, a forum channel);
  there is no shared fallback. Anyone holding a plain address can post there: never log it, return it or store it
  unsealed. Only `src/discord/` handles it.
- `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `FIREBASE_SERVICE_ACCOUNT` — server-only, optional: for NPCs the players
  /talk to in Discord. The last is a Google service account key (the JSON, or base64 of it) with only the
  "Cloud Datastore User" role; it skips `firestore.rules`, so only `src/firebase/admin-firestore.ts` reads it.
- `NEXT_PUBLIC_FIREBASE_*` — public by design (Firebase web config).

## Deployment

The owner ships via GitHub Desktop → Vercel. Don't push, deploy, or run `firebase deploy` unless asked.
`firestore.rules` and `storage.rules` are deployed separately with the Firebase CLI (project in `.firebaserc`).
`apphosting.yaml`, `.idx/`, `docs/backend.json`, and the README are leftovers from the Firebase Studio
scaffold. `docs/blueprint.md` describes an OLD design (purple/green/parchment) — ignore it.
**Never run `cleanup.sh`** — it deletes `.git` and force-pushes.

## Where things live

```
src/app/(app)/layout.tsx         auth gate → CampaignProvider → Header; routes / issue/[n] page/[kind]/[id] rules prep table
                                 (Director's Cut redesign: see docs/DIRECTORS-CUT-PLAN.md for decisions and stand-ins)
src/app/actions.ts               server actions, one per AI feature, take idToken first, return { data, error }
src/app/api/live-session/route.ts  streaming co-pilot (SSE passthrough); verifies Firebase ID token
src/app/api/generate-art/route.ts  generated art: returns image bytes; verifies the token, then generate-art-flow
src/ai/gemini-client.ts          Gemini image model via raw fetch, GEMINI_IMAGE_MODEL
src/lib/art.ts                   art kinds, aspect ratios, default style (client-safe; shared with the server)
src/components/art/              Generate dialog (any ImageSlot's GENERATE button) and Art direction dialog
src/ai/anthropic-client.ts       callClaude / callClaudeJson, CLAUDE_MODEL
src/ai/flows/*.ts                one file per AI feature: zod schema + prompt builder
src/lib/story-brief.ts           the campaign as one text, secrets included, for the Table co-pilot and the prep draft only
src/components/campaign/campaign-provider.tsx  shared data for every route: campaigns, codex, threads, mentions, live session
src/components/shell/            header, command-bar (search + `+` capture; replaced the ⌘K Spotlight)
src/components/table/            live console: use-live-session, use-combat, turn strip, scene column, co-pilot, dock
src/components/prep|rules/       Prep screen + co-pilot draft dialog; house-rule editor
src/lib/core-rules.ts, conditions.ts  5e core rules (SRD 5.1 summaries) and the 16 conditions, as constants
src/lib/mentions.ts, loom.ts     derived mentions index (never stored) and Loom geometry
src/lib/page-model.ts            one Page shape for every entity kind; recap excerpts; related pages
src/components/story|issue|page/ Longbox, Loom, panel strip; recap renderer + draft; Page template + draft
src/firebase/storage.ts          image upload (re-encoded to WebP); storage.rules is deployed separately
src/components/codex/            use-codex-entries (merges every collection into CodexEntry[]), detail/dialog
src/components/combat-tracker.tsx  combat SET UP sheet contents; state is in table/use-combat.ts
src/components/markdown.tsx      safe renderer for AI output (builds React nodes; no innerHTML)
src/components/shared/reveal.tsx  blur-until-tapped, for anything the players mustn't read off the screen
src/lib/claude-update.ts         "Update from Claude": diff a JSON file against the campaign; -write.ts applies it.
                                 File format: docs/UPDATE-FROM-CLAUDE.md (keep in step)
src/discord/webhook.ts           server-only: connects a campaign's Discord webhook, posts reviewed recaps and jobs to it
src/discord/seal.ts              server-only: encrypts webhook addresses, bound to their user and campaign
src/components/prep/post-job-dialog.tsx  POST A JOB on Prep: a new post in the players' job board, a Discord forum
src/lib/discord-job.ts           a job's shape and limits
src/components/shared/spoiler-review.tsx  the spoiler check and its tick, in front of both Discord dialogs
src/app/api/discord/route.ts     where Discord sends /talk; checks Discord's signature, answers "thinking", then replies
src/discord/npc-chat.ts          server-only: who answers in a channel, reply limits, the log. src/discord/bot.ts calls Discord
src/ai/flows/npc-chat-flow.ts    an NPC's prompt. It gets `npc.chat` and nothing else from the campaign; keep it that way
src/components/page/npc-chat-dialog.tsx  DISCORD CHAT on an NPC's page: settings, a try-out, channels, conversations
src/lib/discord-recap.ts         the post's shape and limits; flattens [[Name|label]] to its label
src/lib/spoiler-check.ts         flags recap sentences close to hidden fields. Blur a new field → add it here too
src/firebase/                    provider, useCollection/useDoc/useMemoFirebase, non-blocking writes, error emitter
src/firebase/require-user.ts     server-only auth gate for AI entry points (admin.ts verifies the token)
src/lib/types.ts                 every Firestore document type
src/lib/codex.ts                 Codex kind colours/labels/order
firestore.rules                  owner-only rules per subcollection
```

## Data model (Firestore)

Everything lives under `users/{uid}/`:
- `concepts/{id}` — saved generator output (carries `userId`)
- `campaigns/{campaignId}` with subcollections: `characters`, `npcs`, `factions`, `locations`,
  `sessions`, `scenes`, `threads`, `combatState`, `sessionPrep`, `liveSession/current`.
  Rules also exist for `plotHooks`, `encounterIdeas`, `npcConcepts`, which no current code uses.

`npcs/{id}` also has `chatPlayers`, `chatTotals` and `chatLog`, written and read only by the server
(`src/discord/npc-chat.ts`). They have no rules on purpose: the browser gets the log through an action.

Adding a collection = add the type to `types.ts`, copy an existing rules block (including the
`campaignId == campaignId` check), and tell the owner the rules need deploying. Firestore default-denies
anything without a rule, which surfaces as a "permission" error.

## Conventions that are load-bearing (don't "simplify" them away)

- Refs passed to `useCollection` / `useDoc` must be built with `useMemoFirebase`.
- Inside `src/firebase/firestore/`, import from `@/firebase/provider`, not the `@/firebase` barrel (circular).
- Firestore throws on `undefined` field values: use `stripUndefined()` or conditional spreads.
- Use `clientCreatedAt()` (ISO string) where a field is ordered on; `serverTimestamp()` only for `updatedAt`.
  Newest scene by `createdAt` *is* the current scene.
- `use-live-session.ts`: hydrate once per mount, 800 ms debounced persist, state read via refs,
  SSE partial-line buffering. Each exists to fix a real bug. `use-combat.ts`: hydrate once per mount, active
  turn by id, monotonic `seq` tiebreak.
- Both hooks live in `CampaignScope` (campaign-provider.tsx), which is keyed by campaign id: switching
  campaigns remounts them, so hydrate-once never mixes two campaigns' state. Don't remove the key.
- `activeParty` (campaign provider) is the PCs in play; `codex.raw.characters` is everyone, including those sitting
  out (`character.away`). Tonight and the next session use the first; the past (mentions, recaps, export) the second.
- END SESSION order matters: create the session doc first (abort on failure), then archive, then reset
  `liveSession/current` with `startedAt: deleteField()`.
- `grid-rows-[minmax(0,1fr)]` on the Table's body keeps the party dock on screen.
- Comments in this codebase explain *why*. Keep that style; don't strip them.

## Design system (Director's Cut)

Spec: `design_handoff_grimlore_directors_cut/README.md` (authoritative; match its sizes and borders).

- **Palettes:** Hyperspace (default) and World's Finest, each dark and light. Set by `data-palette` /
  `data-theme` on `<html>`, applied before paint by `PREFS_SCRIPT` (`src/lib/prefs.ts`), persisted in
  localStorage `grimlore.palette` / `grimlore.theme`. Switchers: `components/shell/appearance.tsx`.
- **Tokens** (`src/app/globals.css`, HSL triplets): `bg`, `panel`, `ink`, `mute`, `spot`, `spot-on`, `sand`,
  `cap`, `cap-ink`, `holo`, plus `line` / `line2` / `scrim` (whole rgba colours, no `/opacity`). Use these
  names in new code (`bg-spot text-spot-on`, `border-line2`); shadcn's names map onto them.
- **`--spot` is the only saturated UI colour**, one thing per region. Text on a spot fill is `text-spot-on`.
- **`--holo` is reserved for the AI co-pilot** and "draft with co-pilot" buttons.
  One deliberate exception: the logo (`components/shell/logo-mark.tsx`, `app/icon.svg`) uses holo's
  Hyperspace cyan as a fixed colour. It's branding, not UI, so it doesn't follow the palette; don't "fix" it.
- **Fonts:** `font-headline` = Big Shoulders (always uppercase, pinned to its display cut, opsz 72),
  `font-body` = Newsreader (prose, inputs), `font-mono` = JetBrains Mono (labels, numbers).
- **Edges:** radius 0 (circles excepted). Borders carry meaning: 3px ink for panels and covers, 1.5px for
  cards/buttons/tabs, 1px `line` for separators; dashed = "not yet". The only shadow is the hard print
  shadow (`shadow-print-sm/print/print-lg`, offset in spot). No blur shadows.
- **Glyphs:** Unicode only for content types (`GLYPH` in `src/lib/pages.ts`); lucide for functional icons.
- **Motion:** nearly none: only the transitions the spec lists, all dropped under `prefers-reduced-motion`.
- **Small screens:** three layouts. Phone (below `md`, 768px): one-row header with search behind a button.
  Tablet (up to 1099px): co-pilot in a sheet, party dock scrolls sideways, palette and theme in the campaign
  menu. Laptop (1100px up): the spec's design; keep it unchanged. Two extra Tailwind variants: `touch:` (no
  mouse: show hover-only buttons, inputs at least 16px or iOS zooms in) and `short:` (a phone on its side, where
  the Table scrolls). `.tap` gives small text buttons a finger-sized target. Heights use `dvh` and `--header-h`.
- **Readability:** 11px floor for anything read mid-session (HP, AC, names, AI output).

## AI conventions

- All Anthropic calls are server-side, through `callClaude` / `callClaudeJson` (or the streaming route).
- The model id lives in one place: `CLAUDE_MODEL` in `src/ai/anthropic-client.ts`. The image model's is
  `GEMINI_IMAGE_MODEL` in `src/ai/gemini-client.ts`.
- Generated art is stateless on Gemini's side: every request resends the campaign's `artStyle`,
  `styleRefUrls`, the chosen characters' portraits and `look`, and a scene's place pictures. A "change just this"
  request sends the picture itself instead of the brief, style and places. The route fetches reference images
  itself and only from the caller's own `users/{uid}/` Storage folder; keep that check.
- Each flow owns a Zod input schema. Give every string/array a `.max()`; inputs are paid for per token.
- The story brief (`src/lib/story-brief.ts`) holds every secret. Only the Table co-pilot and the prep draft get it. Never
  send it to a feature whose output the players read or see: recaps, panels, the campaign summary, page drafts, art,
  Discord. It comes from the campaign's own documents; no story goes in code or prompts, because the repo is public.
- The co-pilot's system prompt is two blocks. The first (story, past sessions) is cached for an hour; the current scene
  goes in the second. Anything that changes during play and lands in the first makes every question cost full price.
- The co-pilot puts secrets under a `DM ONLY` line, which the Table blurs. A prep draft puts them in a scene's `secret`.
- Render model output with `<Markdown>`, never `dangerouslySetInnerHTML`.

## Security rules for any change

- Every AI entry point (server action or route) must verify the caller's Firebase ID token on the server
  before spending tokens. Server actions take `idToken` as their first argument and run their body
  through `gated()` in `actions.ts`, which calls `requireUser()` (`src/firebase/require-user.ts`);
  clients pass `await idTokenFor(user)`. Routes call `requireUser()` directly.
- One exception: `/api/discord` is called by Discord for players who have no account. Its gate is Discord's
  signature (`isFromDiscord`), before anything else, and every AI call behind it is counted first (`takeReply`).
- Only `src/app/actions.ts` carries `'use server'`. Don't add the directive to flow files: every
  exported async function in such a file becomes a public endpoint.
- No secrets in client code, logs returned to the browser, or commits. Don't read or echo `.env*`.
- New Firestore paths need rules; keep everything scoped to `request.auth.uid == userId`.

## Open work

`docs/REVIEW-2026-10.md` is a prioritized list of security, UX, and housekeeping fixes with IDs
(S1…, U1…, H1…). When asked to "work through the review", take items in order and tick them off there.
