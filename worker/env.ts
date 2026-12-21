// Minimal Cloudflare types so the project type-checks without @cloudflare/workers-types.
// (Install @cloudflare/workers-types later if you want the full definitions.)

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: { changes?: number; last_row_id?: number; [k: string]: unknown };
}
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}
export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}
export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;

  // --- plain settings (wrangler.jsonc "vars") ---
  APP_URL: string; // https://app.mawalkingradio.app
  STATION_BASE: string; // https://www.mawalkingradio.app
  STATION_SHORTCODE: string; // mawalking_radio
  STREAM_URL: string;
  HLS_URL?: string; // optional HLS (.m3u8) stream, used on iPhone/iPad when set
  ADMIN_EMAILS: string; // comma-separated
  ALERT_EMAIL: string; // where "new venue submitted" alerts go
  EMAIL_FROM: string; // "Mawalking Radio <no-reply@mawalkingradio.app>"
  GOOGLE_CLIENT_ID: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_SUBJECT: string; // mailto:info@mawalkingradio.com
  PUSH_BATCH_SIZE?: string; // pushes per minute; 35 fits the free plan

  // --- secrets (wrangler secret put ...) ---
  VAPID_PRIVATE_JWK: string;
  RESEND_API_KEY?: string;
}
