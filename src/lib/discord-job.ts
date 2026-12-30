/**
 * A job as it goes to the players' job board, a Discord forum: each job is its
 * own forum post. Client-safe, like `discord-recap.ts`.
 */
export type DiscordJob = {
  /** Who the post is from, shown in place of the webhook's name. Empty uses the webhook's own. */
  from: string;
  title: string;
  text: string;
};

/** Discord's limits: a webhook's display name, a forum post's title, a plain message. */
export const JOB_MAX = { from: 80, title: 100, text: 2_000 } as const;

export const EMPTY_JOB: DiscordJob = { from: '', title: '', text: '' };

/** Discord refuses a webhook name with either of these anywhere in it. */
export function isRefusedName(name: string): boolean {
  return /clyde|discord/i.test(name);
}
