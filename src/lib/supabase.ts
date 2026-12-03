import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '');
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY)?.trim();

/** True when the two required environment variables are present. */
export const isConfigured = Boolean(url && key && /^https?:\/\//i.test(url));

export const supabaseUrl = url ?? '';

export const supabase: SupabaseClient = isConfigured
  ? createClient(url!, key!, {
      auth: {
        persistSession: true, // stay signed in after refreshing the page
        autoRefreshToken: true,
        detectSessionInUrl: true, // handles email confirmation / password reset links
        storageKey: 'parley-auth',
      },
      realtime: { params: { eventsPerSecond: 20 } },
    })
  : (null as unknown as SupabaseClient);
