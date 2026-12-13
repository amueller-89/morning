export interface Env {
  ASSETS: Fetcher;
  KV: KVNamespace;
  OWNER_EMAIL: string;
  OWNER_NAME: string;
  HER_CALENDAR_ID: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  MAPS_API_KEY: string;
  SESSION_SECRET: string;
  TOKEN_KEY: string; // base64url, 32 random bytes
  VAPID_PUBLIC: string;
  VAPID_PRIVATE_JWK: string;
  ANTHROPIC_API_KEY?: string; // optional: enables email summaries
}
