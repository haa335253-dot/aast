import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  validateSupabaseClientConfig,
  type SupabaseClientConfigValidation,
} from './supabaseError';

let cachedClient: SupabaseClient | null = null;
let cachedUrl = '';
let cachedKey = '';
let lastValidation: SupabaseClientConfigValidation = { valid: false, reason: 'missing_url' };

function createConfiguredClient(url: string, anonKey: string): SupabaseClient {
  cachedUrl = url;
  cachedKey = anonKey;
  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}

export function getSupabaseConfigDiagnostics(): SupabaseClientConfigValidation {
  return lastValidation;
}

export function getSupabaseClientSync(): SupabaseClient | null {
  if (cachedClient) return cachedClient;

  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

  if (envUrl || envKey) {
    const validation = validateSupabaseClientConfig(envUrl, envKey);
    lastValidation = validation;
    if (validation.valid) {
      return createConfiguredClient(envUrl, envKey);
    }
    if (validation.developerMessage) {
      console.error(`[AAST ERP Supabase Config] ${validation.developerMessage}`);
    }
  }
  return null;
}

export async function initSupabaseClient(): Promise<SupabaseClient | null> {
  const sync = getSupabaseClientSync();
  if (sync) return sync;

  // Optional fallback for self-hosted Node/Express preview environments that inject env vars at runtime.
  // On static/Vercel deployments where VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are baked in at build time,
  // getSupabaseClientSync() already succeeds above without making any network request.
  try {
    const res = await fetch('/api/system/client-config', {
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      const envValidation = validateSupabaseClientConfig(
        import.meta.env.VITE_SUPABASE_URL as string | undefined,
        import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
      );
      lastValidation = envValidation;
      if (!envValidation.valid && envValidation.developerMessage) {
        console.error(`[AAST ERP Supabase Config] ${envValidation.developerMessage}`);
      }
      return null;
    }

    const data = (await res.json()) as {
      supabaseUrl?: string | null;
      supabaseAnonKey?: string | null;
    };
    const url = (data.supabaseUrl || '').trim();
    const key = (data.supabaseAnonKey || '').trim();
    const validation = validateSupabaseClientConfig(url, key);
    lastValidation = validation;

    if (!validation.valid) {
      if (validation.developerMessage) {
        console.error(`[AAST ERP Supabase Config] ${validation.developerMessage}`);
      }
      return null;
    }

    if (cachedClient && cachedUrl === url && cachedKey === key) {
      return cachedClient;
    }

    return createConfiguredClient(url, key);
  } catch {
    const envValidation = validateSupabaseClientConfig(
      import.meta.env.VITE_SUPABASE_URL as string | undefined,
      import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
    );
    lastValidation = envValidation;
    if (!envValidation.valid && envValidation.developerMessage) {
      console.error(`[AAST ERP Supabase Config] ${envValidation.developerMessage}`);
    }
    return null;
  }
}
