import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const isSupabaseConfigured = Boolean(url && publishableKey);

/**
 * Auth-only Supabase client. Operational data must go through Express APIs.
 * Do not call `.from()`, `.rpc()`, or Storage against Postgres from the browser.
 *
 * @type {import('@supabase/supabase-js').SupabaseClient | null}
 */
const supabaseClient = isSupabaseConfigured
  ? createClient(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      // Keep realtime/db unused — frontend never connects to operational tables.
      realtime: { params: { eventsPerSecond: 0 } },
    })
  : null;

/** @type {import('@supabase/supabase-js').SupabaseClient['auth'] | null} */
export const supabaseAuth = supabaseClient?.auth ?? null;

/**
 * @deprecated Prefer `supabaseAuth` — keeps call sites on Auth only.
 * @type {import('@supabase/supabase-js').SupabaseClient | null}
 */
export const supabase = supabaseClient;
