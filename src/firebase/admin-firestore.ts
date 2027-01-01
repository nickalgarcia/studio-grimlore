import 'server-only';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { initializeFirestore, type Firestore } from 'firebase-admin/firestore';
import { FlowInputError } from '@/ai/errors';

/**
 * Firestore as the server itself, for the Discord bot: a player's /talk arrives
 * with no Firebase sign-in, so there is no user for the rules to check.
 *
 * This skips firestore.rules. Use it only in src/discord/, and only on paths
 * under a uid that came from `requireUser()` or ALLOWED_UIDS.
 *
 * A separate named app, so the token check in admin.ts never depends on this key.
 */
const APP = 'npc-chat';

function serviceAccount(): ServiceAccount {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (!raw) throw new FlowInputError('The server can’t read the campaign for Discord yet. Set FIREBASE_SERVICE_ACCOUNT and restart it.');
  try {
    // The key file as it is, or base64 of it: one line is easier to put in .env.local.
    return JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) as ServiceAccount;
  } catch {
    // Not the parser's own error: it quotes the text, which is a private key.
    throw new FlowInputError('FIREBASE_SERVICE_ACCOUNT isn’t a service account key. Copy the whole JSON file, or base64 of it.');
  }
}

export function adminFirestore(): Firestore {
  let app = getApps().find(a => a.name === APP);
  if (!app) {
    const account = serviceAccount();
    try {
      app = initializeApp({ credential: cert(account), projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID }, APP);
    } catch {
      throw new FlowInputError('FIREBASE_SERVICE_ACCOUNT isn’t a complete service account key. Make a new one and copy the whole file.');
    }
  }
  // REST starts much faster than gRPC on a cold server, and autocomplete has three seconds.
  return initializeFirestore(app, { preferRest: true });
}
