import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface ServerlessRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
}

export interface ServerlessResponse {
  status: (code: number) => ServerlessResponse;
  json: (data: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

export const VALID_USER_ROLES = new Set([
  'super_admin',
  'warehouse_manager',
  'storekeeper',
  'approver',
  'department_user',
  'auditor',
]);

interface RuntimeProcessLike {
  env?: Record<string, string | undefined>;
}

function getRuntimeEnv(): Record<string, string | undefined> {
  const runtimeGlobal = globalThis as { process?: RuntimeProcessLike };
  return runtimeGlobal.process?.env ?? {};
}

export function getServerSupabaseEnv() {
  const env = getRuntimeEnv();
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { supabaseUrl, anonKey, serviceRoleKey };
}

export function createServerAdminClient(): SupabaseClient | null {
  const { supabaseUrl, anonKey, serviceRoleKey } = getServerSupabaseEnv();
  if (!supabaseUrl || !serviceRoleKey) return null;
  if (serviceRoleKey === anonKey || serviceRoleKey.startsWith('sb_publishable_')) {
    return null;
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function parseJsonBody(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as Record<string, unknown>;
  }
  return {};
}

export async function verifySuperAdminCaller(authHeaderValue: string | string[] | undefined): Promise<
  | { ok: false; status: number; error: string }
  | {
      ok: true;
      admin: SupabaseClient;
      user: { id: string };
      profile: Record<string, unknown>;
    }
> {
  const admin = createServerAdminClient();
  if (!admin) {
    return {
      ok: false,
      status: 503,
      error:
        'Server-side SUPABASE_SERVICE_ROLE_KEY is not configured. Add it to your server/Vercel environment variables or deploy the admin-users Supabase Edge Function.',
    };
  }

  const headerStr = Array.isArray(authHeaderValue) ? authHeaderValue[0] || '' : authHeaderValue || '';
  const token = headerStr.startsWith('Bearer ') ? headerStr.slice(7).trim() : '';
  if (!token) {
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) {
    return { ok: false, status: 401, error: 'Invalid or expired session' };
  }

  const { data: profile, error: profErr } = await admin
    .from('user_profiles')
    .select('*')
    .eq('id', userData.user.id)
    .single();

  if (profErr || !profile || !profile.is_active) {
    return { ok: false, status: 403, error: 'User profile inactive or missing' };
  }

  if (profile.role !== 'super_admin') {
    return { ok: false, status: 403, error: 'Insufficient permissions (Super Admin required)' };
  }

  return { ok: true, admin, user: userData.user, profile };
}

export async function handleCreateUser(
  authHeaderValue: string | string[] | undefined,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const auth = await verifySuperAdminCaller(authHeaderValue);
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error } };
  }

  const { admin, profile: actor } = auth;
  const payload = parseJsonBody(rawBody);
  const { email, password, full_name_ar, full_name_en, role, department_id, phone } = payload;

  if (
    !email ||
    typeof email !== 'string' ||
    !password ||
    typeof password !== 'string' ||
    password.length < 8 ||
    !role ||
    !VALID_USER_ROLES.has(String(role))
  ) {
    return {
      status: 400,
      body: { error: 'Valid email, password (min 8 chars), and valid role are required' },
    };
  }

  const cleanEmail = email.trim().toLowerCase();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: cleanEmail,
    password,
    email_confirm: true,
  });

  if (createErr || !created.user) {
    return { status: 400, body: { error: createErr?.message || 'Unable to create auth user' } };
  }

  const newProfile = {
    id: created.user.id,
    email: cleanEmail,
    full_name_ar: String(full_name_ar || '').trim(),
    full_name_en: String(full_name_en || '').trim(),
    role: String(role),
    department_id: department_id || null,
    phone: String(phone || '').trim(),
    is_active: true,
  };

  const { data: inserted, error: profErr } = await admin
    .from('user_profiles')
    .insert(newProfile)
    .select()
    .single();

  if (profErr) {
    await admin.auth.admin.deleteUser(created.user.id).catch(() => undefined);
    return { status: 400, body: { error: profErr.message } };
  }

  await admin.from('audit_logs').insert({
    user_id: actor.id,
    user_email: actor.email,
    user_name: actor.full_name_en || actor.full_name_ar || actor.email,
    action: 'CREATE_USER',
    document_type: 'user_profile',
    document_id: created.user.id,
    document_number: cleanEmail,
    new_values: newProfile,
    details: `Created user ${cleanEmail} with role ${role}`,
  });

  return { status: 200, body: { user: inserted } };
}

export async function handleUpdateUser(
  authHeaderValue: string | string[] | undefined,
  targetId: string,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const auth = await verifySuperAdminCaller(authHeaderValue);
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error } };
  }

  if (!targetId) {
    return { status: 400, body: { error: 'User ID is required' } };
  }

  const { admin, profile: actor } = auth;
  const payload = parseJsonBody(rawBody);
  const { full_name_ar, full_name_en, role, department_id, phone, is_active } = payload;

  if (role !== undefined && !VALID_USER_ROLES.has(String(role))) {
    return { status: 400, body: { error: 'Invalid role specified' } };
  }

  const { data: oldProfile, error: fetchErr } = await admin
    .from('user_profiles')
    .select('*')
    .eq('id', targetId)
    .single();

  if (fetchErr || !oldProfile) {
    return { status: 404, body: { error: 'User not found' } };
  }

  if (targetId === actor.id && is_active === false) {
    return {
      status: 400,
      body: { error: 'Cannot deactivate your own active Super Admin account' },
    };
  }

  const updates: Record<string, unknown> = {};
  if (full_name_ar !== undefined) updates.full_name_ar = String(full_name_ar).trim();
  if (full_name_en !== undefined) updates.full_name_en = String(full_name_en).trim();
  if (role !== undefined) updates.role = String(role);
  if (department_id !== undefined) updates.department_id = department_id || null;
  if (phone !== undefined) updates.phone = String(phone).trim();
  if (is_active !== undefined) updates.is_active = Boolean(is_active);

  const { data: updated, error: updErr } = await admin
    .from('user_profiles')
    .update(updates)
    .eq('id', targetId)
    .select()
    .single();

  if (updErr) {
    return { status: 400, body: { error: updErr.message } };
  }

  if (is_active !== undefined) {
    await admin.auth.admin.updateUserById(targetId, {
      ban_duration: is_active ? 'none' : '876000h',
    });
  }

  await admin.from('audit_logs').insert({
    user_id: actor.id,
    user_email: actor.email,
    user_name: actor.full_name_en || actor.full_name_ar || actor.email,
    action: 'UPDATE_USER',
    document_type: 'user_profile',
    document_id: targetId,
    document_number: oldProfile.email,
    old_values: oldProfile,
    new_values: updated,
    details: `Updated user ${oldProfile.email}`,
  });

  return { status: 200, body: { user: updated } };
}

export async function handleResetUserPassword(
  authHeaderValue: string | string[] | undefined,
  targetId: string,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const auth = await verifySuperAdminCaller(authHeaderValue);
  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error } };
  }

  if (!targetId) {
    return { status: 400, body: { error: 'User ID is required' } };
  }

  const { admin, profile: actor } = auth;
  const payload = parseJsonBody(rawBody);
  const { newPassword } = payload;

  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
    return { status: 400, body: { error: 'New password must be at least 8 characters' } };
  }

  const { data: targetProfile } = await admin
    .from('user_profiles')
    .select('email')
    .eq('id', targetId)
    .single();

  const { error: resetErr } = await admin.auth.admin.updateUserById(targetId, {
    password: newPassword,
  });

  if (resetErr) {
    return { status: 400, body: { error: resetErr.message } };
  }

  await admin.from('audit_logs').insert({
    user_id: actor.id,
    user_email: actor.email,
    user_name: actor.full_name_en || actor.full_name_ar || actor.email,
    action: 'RESET_USER_PASSWORD',
    document_type: 'user_profile',
    document_id: targetId,
    document_number: targetProfile?.email || targetId,
    details: `Password reset performed by Super Admin for ${targetProfile?.email || targetId}`,
  });

  return { status: 200, body: { success: true } };
}
