import { issueTitle, recapOf } from '@/lib/issues';
import type { Session } from '@/lib/types';

/**
 * The recap as it goes to the players' Discord channel. Client-safe: the
 * dialog and the server share the shape and the limits. The webhook address is
 * only ever read in `src/discord/webhook.ts`.
 */
export type DiscordRecap = {
  /** The small line above the title: "Previously on <campaign>". */
  header: string;
  title: string;
  text: string;
};

/** Discord's own limits for one embed. All three together must stay under 6,000, and they do. */
export const DISCORD_MAX = { header: 256, title: 256, text: 4_096 } as const;

// Same shape as LINK_RE in lib/mentions.ts, so whatever shows as a link in the
// app is flattened here. `plainLinks` is narrower and would let some through.
const LINK_RE = /\[\[([^[\]\n]+?)\]\]/g;

/**
 * Flatten `[[Name]]` and `[[Name|label]]` to what the page shows. The name
 * behind a label must not survive: `[[Lady Verrin|the masked woman]]` is a
 * spoiler if the brackets reach Discord.
 */
export function flattenLinks(markdown: string): string {
  return markdown.replace(LINK_RE, (_, body: string) => {
    const [target, label] = body.split('|', 2);
    return label?.trim() || target.split('#', 1)[0].trim();
  });
}

/** A bracket `flattenLinks` couldn't read, which could still have a name behind it. */
export function hasRawLinks(text: string): boolean {
  return text.includes('[[') || text.includes(']]');
}

/**
 * Whether an error says the post may be up anyway. Those messages all say to
 * check "before you try again", and must stay on screen while the DM edits, or
 * the warning is gone by the time they post a second copy.
 */
export function mayHavePosted(problem: string | null): boolean {
  return !!problem?.includes('before you try again');
}

/** What the dialog opens with. Only the title and the recap: never notes, captures or the co-pilot log. */
export function recapForDiscord(
  issue: Pick<Session, 'title' | 'sessionNumber' | 'recap' | 'summary'>,
  campaignName: string,
): DiscordRecap {
  return {
    header: `Previously on ${campaignName.trim()}`.slice(0, DISCORD_MAX.header),
    title: flattenLinks(issueTitle(issue)),
    // Discord has three heading sizes and prints a fourth # as text.
    text: flattenLinks(recapOf(issue)).replace(/^(\s*)#{4,6}(?=\s)/gm, '$1###').trim(),
  };
}
