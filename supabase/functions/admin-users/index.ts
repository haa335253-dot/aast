// Supabase Edge Function for Super Admin User Management
// Deploy with: supabase functions deploy admin-users
// Uses Supabase-injected SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY secrets (never exposed to browser)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const VALID_ROLES = new Set([
  'super_admin',
  'warehouse_manager',
  'storekeeper',
  'approver',
  'department_user',
  'auditor',
]);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'Edge Function server secrets missing' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return new Response(JSON.stringify({ error: 'Authentication required' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerData, error: callerErr } = await admin.auth.getUser(token);
    if (callerErr || !callerData.user) {
      return new Response(JSON.stringify({ error: 'Invalid or expired session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: actor, error: actorErr } = await admin
      .from('user_profiles')
      .select('*')
      .eq('id', callerData.user.id)
      .single();

    if (actorErr || !actor || !actor.is_active || actor.role !== 'super_admin') {
      return new Response(JSON.stringify({ error: 'Insufficient permissions (Super Admin required)' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const action = String(body?.action || '');

    if (action === 'create_user') {
      const email = String(body?.email || '').trim().toLowerCase();
      const password = String(body?.password || '');
      const role = String(body?.role || '');
      if (!email || password.length < 8 || !VALID_ROLES.has(role)) {
        return new Response(
          JSON.stringify({ error: 'Valid email, password (min 8 chars), and valid role are required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (createErr || !created.user) {
        return new Response(JSON.stringify({ error: createErr?.message || 'Unable to create auth user' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const newProfile = {
        id: created.user.id,
        email,
        full_name_ar: String(body?.full_name_ar || '').trim(),
        full_name_en: String(body?.full_name_en || '').trim(),
        role,
        department_id: body?.department_id || null,
        phone: String(body?.phone || '').trim(),
        is_active: true,
      };

      const { data: inserted, error: profErr } = await admin
        .from('user_profiles')
        .insert(newProfile)
        .select()
        .single();

      if (profErr) {
        await admin.auth.admin.deleteUser(created.user.id);
        return new Response(JSON.stringify({ error: profErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      await admin.from('audit_logs').insert({
        user_id: actor.id,
        user_email: actor.email,
        user_name: actor.full_name_en || actor.full_name_ar || actor.email,
        action: 'CREATE_USER',
        document_type: 'user_profile',
        document_id: created.user.id,
        document_number: email,
        new_values: newProfile,
        details: `Created user ${email} with role ${role}`,
      });

      return new Response(JSON.stringify({ user: inserted }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'update_user') {
      const targetId = String(body?.userId || '').trim();
      if (!targetId) {
        return new Response(JSON.stringify({ error: 'userId is required' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (body?.role !== undefined && !VALID_ROLES.has(String(body.role))) {
        return new Response(JSON.stringify({ error: 'Invalid role specified' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (targetId === actor.id && body?.is_active === false) {
        return new Response(
          JSON.stringify({ error: 'Cannot deactivate your own active Super Admin account' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const { data: oldProfile, error: fetchErr } = await admin
        .from('user_profiles')
        .select('*')
        .eq('id', targetId)
        .single();
      if (fetchErr || !oldProfile) {
        return new Response(JSON.stringify({ error: 'User not found' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const updates: Record<string, unknown> = {};
      if (body?.full_name_ar !== undefined) updates.full_name_ar = String(body.full_name_ar).trim();
      if (body?.full_name_en !== undefined) updates.full_name_en = String(body.full_name_en).trim();
      if (body?.role !== undefined) updates.role = String(body.role);
      if (body?.department_id !== undefined) updates.department_id = body.department_id || null;
      if (body?.phone !== undefined) updates.phone = String(body.phone).trim();
      if (body?.is_active !== undefined) updates.is_active = Boolean(body.is_active);

      const { data: updated, error: updErr } = await admin
        .from('user_profiles')
        .update(updates)
        .eq('id', targetId)
        .select()
        .single();
      if (updErr) {
        return new Response(JSON.stringify({ error: updErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      if (body?.is_active !== undefined) {
        await admin.auth.admin.updateUserById(targetId, {
          ban_duration: body.is_active ? 'none' : '876000h',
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

      return new Response(JSON.stringify({ user: updated }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'reset_password') {
      const targetId = String(body?.userId || '').trim();
      const newPassword = String(body?.newPassword || '');
      if (!targetId || newPassword.length < 8) {
        return new Response(
          JSON.stringify({ error: 'userId and newPassword (min 8 chars) are required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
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
        return new Response(JSON.stringify({ error: resetErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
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

      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Unsupported action' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
