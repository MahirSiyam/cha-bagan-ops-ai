import { createClient } from '@supabase/supabase-js';

/**
 * @param {{ supabaseUrl: string, publishableKey: string }} options
 * @returns {import('../../application/ports/out/auth-gateway.js').AuthGateway}
 */
export function createSupabaseAuthGateway(options) {
  const client = createClient(options.supabaseUrl, options.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return {
    async validateAccessToken(accessToken) {
      if (!accessToken) {
        return null;
      }
      const { data, error } = await client.auth.getUser(accessToken);
      if (error || !data.user) {
        return null;
      }
      return {
        id: data.user.id,
        email: data.user.email ?? undefined,
      };
    },
  };
}

/**
 * @returns {import('../../application/ports/out/auth-gateway.js').AuthGateway}
 */
export function createDisabledAuthGateway() {
  return {
    async validateAccessToken() {
      return null;
    },
  };
}
