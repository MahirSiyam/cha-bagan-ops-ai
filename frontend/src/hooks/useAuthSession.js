import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabaseAuth } from '../services/supabase-client.js';

/**
 * @returns {{
 *   ready: boolean,
 *   session: import('@supabase/supabase-js').Session | null,
 *   signIn: (email: string, password: string) => Promise<void>,
 *   signUp: (email: string, password: string) => Promise<{ needsEmailConfirmation: boolean }>,
 *   signOut: () => Promise<void>,
 *   configured: boolean,
 * }}
 */
export function useAuthSession() {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState(
    /** @type {import('@supabase/supabase-js').Session | null} */ (null),
  );

  useEffect(() => {
    if (!supabaseAuth) {
      setReady(true);
      return undefined;
    }

    let mounted = true;
    supabaseAuth.getSession().then(({ data }) => {
      if (mounted) {
        setSession(data.session ?? null);
        setReady(true);
      }
    });

    const { data: subscription } = supabaseAuth.onAuthStateChange((_event, next) => {
      setSession(next);
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  return {
    ready,
    session,
    configured: isSupabaseConfigured,
    async signIn(email, password) {
      if (!supabaseAuth) {
        throw new Error('Supabase Auth is not configured');
      }
      const { error } = await supabaseAuth.signInWithPassword({ email, password });
      if (error) {
        throw error;
      }
    },
    async signUp(email, password) {
      if (!supabaseAuth) {
        throw new Error('Supabase Auth is not configured');
      }
      const { data, error } = await supabaseAuth.signUp({ email, password });
      if (error) {
        throw error;
      }
      return {
        needsEmailConfirmation: Boolean(data.user) && !data.session,
      };
    },
    async signOut() {
      if (!supabaseAuth) {
        return;
      }
      await supabaseAuth.signOut();
    },
  };
}
