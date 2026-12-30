import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { FlowInputError } from '@/ai/errors';

/**
 * Encrypts a campaign's webhook address so it can be kept in Firestore.
 *
 * The browser can read the campaign document, so it must only ever hold the
 * sealed form; the key is `DISCORD_WEBHOOK_KEY`, on the server alone. AES-GCM
 * also authenticates: the user and campaign ids are bound in, so a sealed
 * address that was edited, or copied to another campaign, doesn't open.
 */

const VERSION = 'v1';

function key(): Buffer {
  const raw = process.env.DISCORD_WEBHOOK_KEY?.trim();
  if (!raw) throw new FlowInputError('Discord isn’t set up on the server yet. Set DISCORD_WEBHOOK_KEY and restart it.');
  // 32 bytes as `openssl rand -base64 32` prints them. Strict, because Buffer
  // skips bad characters and a mangled key would be weak or simply different.
  if (!/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    throw new FlowInputError('DISCORD_WEBHOOK_KEY isn’t a valid key. Make one with: openssl rand -base64 32');
  }
  return Buffer.from(raw, 'base64');
}

const boundTo = (uid: string, campaignId: string) =>
  Buffer.from(JSON.stringify(['discord-webhook', VERSION, uid, campaignId]));

export function seal(address: string, uid: string, campaignId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(boundTo(uid, campaignId));
  const body = Buffer.concat([cipher.update(address, 'utf8'), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), body].map(b => b.toString('base64url'))].join('.');
}

export function unseal(sealed: unknown, uid: string, campaignId: string): string {
  const k = key();
  try {
    if (typeof sealed !== 'string' || sealed.length > 1_000) throw new Error();
    const [version, iv, tag, body, ...rest] = sealed.split('.');
    if (version !== VERSION || !body || rest.length) throw new Error();
    // authTagLength: without it Node accepts a shortened, guessable tag.
    const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    decipher.setAAD(boundTo(uid, campaignId));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new FlowInputError('This campaign’s Discord connection can’t be read. Connect it again with the webhook address.');
  }
}
