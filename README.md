# AAST Hospital Inventory Management System (AHIMS)
**نظام إدارة مخازن مستشفى الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري**

Production-ready bilingual (Arabic RTL / English LTR) hospital inventory, asset custody, FEFO batch tracking, PDF/Excel import, and official A4 document printing ERP powered by React, TypeScript, Vite, Tailwind CSS, and Supabase (PostgreSQL, Auth, Storage, RLS).

---

## 1. Architecture & Security Model

- **Frontend (Browser / Vite SPA)**: Connects directly to Supabase using **only** the public variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Row Level Security (RLS) and PostgreSQL RPC functions enforce all permissions, FEFO issuing, inventory balance updates, and audit logging.
- **Server-Side Privileged Operations (`/api/users/*` on Vercel Serverless & `supabase/functions/admin-users`)**: User creation, account suspension/activation, and password resets use `SUPABASE_SERVICE_ROLE_KEY` exclusively on the server—never bundled into or sent to the browser.
- **Database Schema & Migrations (`supabase/migrations/*` + `supabase/setup.sql`)**: Schema setup is **one-time, idempotent, and non-destructive**. Running `supabase/setup.sql` preserves all existing tables and operational data.

---

## 2. Supabase Setup (One-Time Before Deployment)

### Step A: Collect Your Supabase Keys
1. Open your project in the [Supabase Dashboard](https://supabase.com/dashboard).
2. Go to **Project Settings → API** (or **Connect**).
3. Copy:
   - **Project URL** → `VITE_SUPABASE_URL`
   - **anon / public key** (or `sb_publishable_...`) → `VITE_SUPABASE_ANON_KEY`
   - **service_role secret key** → `SUPABASE_SERVICE_ROLE_KEY` *(server-only, used for Vercel `/api/users/*` admin endpoints)*

> **Security Warning:** Never place `SUPABASE_SERVICE_ROLE_KEY` in any `VITE_*` variable.

### Step B: Initialize or Update Database Tables Safely (Idempotent)
Choose **one** of the following safe methods:

**Option 1 — Supabase SQL Editor (Recommended, zero CLI needed):**
1. Open **SQL Editor** in your Supabase Dashboard.
2. Copy the entire contents of `supabase/setup.sql` and click **Run**.
   - This safely creates/updates all tables, indexes, RPC functions, storage bucket (`receipt-attachments`), and RLS policies without deleting or overwriting existing records.

**Option 2 — One-Time CLI Command:**
```bash
SUPABASE_DB_URL="postgresql://postgres:YOUR_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres" npm run db:setup
```

### Step C: Ensure Your First Super Admin User Exists
If this is a **brand-new** Supabase project with zero users yet:
1. In **Supabase Dashboard → Authentication → Users**, click **Add user → Create new user** with email + strong password (check **Auto Confirm User**).
2. Copy the new user's **UUID**, then run in **SQL Editor**:
```sql
INSERT INTO public.user_profiles (
  id, email, full_name_ar, full_name_en, role, is_active
) VALUES (
  'PASTE_AUTH_USER_UUID_HERE',
  'admin@hospital.aast.edu',
  'مدير النظام الرئيسي',
  'System Super Admin',
  'super_admin',
  true
)
ON CONFLICT (id) DO UPDATE
SET role = 'super_admin', is_active = true;
```

---

## 3. Deploying from GitHub to Vercel

1. **Push the repository to GitHub** (`.env*` files are automatically excluded by `.gitignore`; only `.env.example` is tracked).
2. Open [Vercel](https://vercel.com/) → **Add New… → Project** and import your GitHub repository.
3. Verify build settings (auto-configured via `vercel.json`):
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Open **Project Settings → Environment Variables** and add:
   | Name | Value | Scope |
   | --- | --- | --- |
   | `VITE_SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | Production, Preview, Development |
   | `VITE_SUPABASE_ANON_KEY` | Your Supabase `anon` public key | Production, Preview, Development |
   | `SUPABASE_SERVICE_ROLE_KEY` | Your Supabase `service_role` secret key | Production, Preview, Development |
5. Click **Deploy** (or **Redeploy** after adding variables so Vite embeds `VITE_SUPABASE_*` into the build).

### Optional: Supabase Edge Function Fallback for Admin User Management
If deploying without Node serverless functions, deploy `supabase/functions/admin-users/index.ts` via Supabase CLI:
```bash
supabase functions deploy admin-users
```

---

## 4. Local Development

```bash
cp .env.example .env.local
# Fill in VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local

npm install
npm run dev
```

Open `http://localhost:3000`.

### Verification Commands
```bash
npm run test    # Unit tests (business logic, Supabase error classification, config validation)
npm run lint    # TypeScript type-checking (tsc --noEmit)
npm run build   # Production Vite build (dist/)
```
