/**
 * Which backend this build talks to.
 *  - false: the normal website build, backed by Supabase (see README).
 *  - true:  the build that runs inside Claude as a shared app — accounts are Claude sign-ins,
 *           and data lives in the app's own Claude-hosted database (see src/hosted).
 */
export const HOSTED = import.meta.env.VITE_PLATFORM === 'claude';
