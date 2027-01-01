/**
 * @fileOverview The co-pilot's request shape and system prompt.
 *
 * The conversation itself streams through app/api/live-session/route.ts,
 * which validates against LiveSessionInputSchema and builds the system prompt
 * from the campaign context with buildCampaignSystemPrompt.
 */

import { z } from 'zod';
import { DM_ONLY, MAX_STORY, STORY_RULES } from '@/lib/story-brief';

export const LiveSessionMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});
export type LiveSessionMessage = z.infer<typeof LiveSessionMessageSchema>;

export const LiveSessionInputSchema = z.object({
  // Conversational history — send the full array each time
  messages: z.array(LiveSessionMessageSchema).min(1),

  // Campaign context — rebuilt as the campaign changes, sent with every request
  campaignContext: z.object({
    campaignName: z.string(),
    campaignDescription: z.string().optional(),
    currentLocation: z.string().optional(),
    sessionNumber: z.number().optional().describe('The last session played.'),
    sessionLog: z.string().optional().describe('Full session history, newest first.'),
    /** Who is at the table. Their backstories are in the story. */
    characters: z
      .array(z.object({ name: z.string(), class: z.string().optional(), species: z.string().optional() }))
      .optional(),
    /** Who is on stage. Their pages are in the story. */
    activeNpcs: z.array(z.object({ name: z.string() })).optional(),
    /** Every page, thread and scripted scene, secrets included: lib/story-brief.ts. */
    story: z.string().max(MAX_STORY).optional(),
    /** The current scene's panels, which the DM can edit mid-session. */
    scene: z.object({
      constraint: z.string().max(2_000).optional(),
      pressure: z.string().max(2_000).optional(),
      wayOut: z.string().max(2_000).optional(),
      secret: z.string().max(4_000).optional(),
    }).optional(),
  }),
});
export type LiveSessionInput = z.infer<typeof LiveSessionInputSchema>;

/**
 * Two parts, because only the first is cached. `campaign` is long and stays
 * the same all evening; `tonight` is short and changes with every scene. A
 * change to either text makes the API charge in full for everything after it,
 * so nothing about the current scene may move up into `campaign`.
 */
export function buildCampaignSystemPrompt(ctx: LiveSessionInput['campaignContext']): { campaign: string; tonight: string } {
  const campaign: string[] = [
    `You are an expert Dungeon Master assisting another DM who is running an active session RIGHT NOW.`,
    `You know their campaign and should respond as a trusted creative partner.`,
    `Be concise and immediately actionable — the DM is at the table and needs fast, usable ideas.`,
    `Use specific names, locations, and lore from the campaign. Never give generic D&D advice.`,
    `You can answer follow-up questions, iterate on ideas, and build on what was discussed earlier in this conversation.`,
    `Format responses for quick scanning: use short paragraphs, bolded names, and bullet points for options when helpful.`,
    '',
    STORY_RULES,
    '',
    `The players can see this screen. So put anything they don't know yet (a secret, a hidden identity or motive, something that is still to come) at the end of your reply, after a line that says only "${DM_ONLY}". The app blurs everything below that line until the DM taps it.`,
    `Above the line, write only what would be safe for a player to read, and don't hint that there is more. If the whole answer is secret, start the reply with that line. If nothing is secret, leave the line out.`,
    '',
    '=== CAMPAIGN BRIEFING ===',
    `CAMPAIGN: ${ctx.campaignName}`,
  ];
  if (ctx.campaignDescription) campaign.push(`PREMISE: ${ctx.campaignDescription}`);
  if (ctx.story) campaign.push(`\n=== THE STORY ===\n${ctx.story}\n=== END OF THE STORY ===`);
  if (ctx.sessionLog) campaign.push(`\nWHAT HAS HAPPENED IN PLAY (newest first):\n${ctx.sessionLog}`);

  const tonight: string[] = ['=== RIGHT NOW ==='];
  if (ctx.sessionNumber) tonight.push(`LAST SESSION PLAYED: #${ctx.sessionNumber}`);
  if (ctx.currentLocation) tonight.push(`CURRENT SCENE: ${ctx.currentLocation}`);
  if (ctx.scene?.constraint) tonight.push(`CONSTRAINT: ${ctx.scene.constraint}`);
  if (ctx.scene?.pressure) tonight.push(`PRESSURE: ${ctx.scene.pressure}`);
  if (ctx.scene?.wayOut) tonight.push(`WAY OUT: ${ctx.scene.wayOut}`);
  if (ctx.scene?.secret) tonight.push(`SCENE SECRET: ${ctx.scene.secret}`);
  if (ctx.activeNpcs?.length) tonight.push(`NPCS ON STAGE: ${ctx.activeNpcs.map(n => n.name).join(', ')}`);
  if (ctx.characters?.length) {
    tonight.push(`PARTY AT THE TABLE: ${ctx.characters
      .map(c => `${c.name}${c.class || c.species ? ` (${[c.species, c.class].filter(Boolean).join(' ')})` : ''}`).join(', ')}`);
  }

  return { campaign: campaign.join('\n'), tonight: tonight.join('\n') };
}
