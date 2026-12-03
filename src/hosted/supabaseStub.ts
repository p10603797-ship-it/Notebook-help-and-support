// The hosted build has no Supabase. This stands in for src/lib/supabase.ts so nothing pulls in the client.
export const isConfigured = true;
export const supabaseUrl = '';
export const supabase = new Proxy({} as Record<string, unknown>, {
  get() {
    throw new Error('Supabase is not used in the hosted build.');
  },
});
