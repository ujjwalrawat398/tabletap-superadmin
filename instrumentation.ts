/**
 * Fail-closed production boot: without DATABASE_URL (or explicit DEMO_MODE)
 * the server refuses to start instead of silently serving from memory.
 */
export async function register() {
  const { assertProductionConfig } = await import('./src/lib/env');
  assertProductionConfig();
}
