# AAST Hospital Inventory Management System (AHIMS)
**نظام إدارة مخازن مستشفى الأكاديمية العربية للعلوم والتكنولوجيا والنقل البحري**

Production-ready bilingual (Arabic RTL / English LTR) hospital inventory, asset custody, FEFO batch tracking, PDF/Excel import, and official A4 document printing ERP powered by React, TypeScript, Vite, Tailwind CSS, Firebase Authentication, and Cloud Firestore.

---

## 1. Architecture & Security Model

- **Frontend (Browser / Vite SPA)**: Connects directly to Firebase (`firebase-applet-config.json`) using Firebase Authentication and Cloud Firestore.
- **Database Security & Integrity (`firestore.rules`)**: Zero-trust default-deny Cloud Firestore security rules enforce RBAC (`super_admin`, `warehouse_manager`, `storekeeper`, `approver`, `department_user`, `auditor`), verified email sessions, anti-self-approval on adjustments and stock counts, immutable ledger entries (`stock_movements`, `approval_history`, `audit_logs`), atomic uniqueness locks (`uniqueness_locks`), and monotonic sequence counters (`system_counters`).
- **Private Attachments (Spark-Compatible)**: Uploaded receipts, return inspection photos, asset attachments, and imported PDFs are persisted in chunked Firestore documents (`stored_files/{id}/chunks/*`) with strict size and permission validation.

---

## 2. Firebase Console Setup (One-Time Checklist)

1. Open [Firebase Console](https://console.firebase.google.com/) for project **`gen-lang-client-0699411326`**.
2. Go to **Authentication → Sign-in method** and ensure **both** providers are enabled:
   - **Google** (for one-click hospital staff Google sign-in and super-admin bootstrap).
   - **Email/Password** (required so staff accounts created in **Users & Audit** can sign in via email + password and reset passwords).
3. Ensure `firestore.rules` is deployed to Firestore database **`ai-studio-aasthospitalinve-ab2c504c-f3bc-4b62-a19f-7467d636ade9`**.
4. Sign in with the primary Super Admin Google account (`haa335253@gmail.com`): the first sign-in automatically bootstraps `user_profiles/{uid}`, Central Warehouse (`wh_central`), `hospital_settings`, and the 7 default system item categories.

---

## 3. Migrating Historical Data from Supabase to Firestore

Use `/scripts/migrate-supabase-to-firestore.mjs` (zero extra dependencies, Node 20+) to export and import all operational tables, recalculate deterministic balance/batch IDs, populate `uniqueness_locks`, and seed `system_counters`:

```bash
# Dry-run validation against a Supabase JSON export directory
node scripts/migrate-supabase-to-firestore.mjs --input-dir ./supabase-export --dry-run

# Live migration directly from Supabase REST API using a Google Service Account key
node scripts/migrate-supabase-to-firestore.mjs \
  --supabase-url https://YOUR_PROJECT_REF.supabase.co \
  --supabase-key YOUR_SUPABASE_SERVICE_ROLE_KEY \
  --service-account ./service-account.json
```

> **User UIDs Note**: Preserve existing user UIDs via `firebase auth:import`, or pass `--uid-map ./uid-map.json` to map legacy Supabase `auth.users` UUIDs to each user's Firebase Auth UID.

---

## 4. Deploying from GitHub to Vercel

1. Push the repository to GitHub (`.env*` files are excluded by `.gitignore`; `firebase-applet-config.json` contains only public Firebase client identifiers).
2. Open [Vercel](https://vercel.com/) → **Add New… → Project** and import your GitHub repository.
3. `vercel.json` automatically configures:
   - **Framework Preset:** `Vite`
   - **Build Command:** `vite build`
   - **Output Directory:** `dist`
4. Deploy directly—no Supabase environment variables are required.

---

## 5. Local Development & Verification

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Verification Commands
```bash
npm run test             # Pure unit tests (ledger logic, deterministic IDs, Firebase errors)
npx eslint firestore.rules
npm run lint             # TypeScript type-checking (tsc --noEmit)
npm run build            # Production Vite build (dist/)
```
