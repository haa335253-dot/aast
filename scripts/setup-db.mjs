import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Client as PgClient } from 'pg';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function main() {
  const dbUrl = (process.env.SUPABASE_DB_URL || '').trim();
  const accessToken = (process.env.SUPABASE_ACCESS_TOKEN || '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();

  const migrationsDir = path.join(rootDir, 'supabase', 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  if (files.length === 0) {
    throw new Error('No SQL migration files found in supabase/migrations.');
  }

  const combinedSql = files
    .map((f) => `-- >>> BEGIN ${f} <<<\n${fs.readFileSync(path.join(migrationsDir, f), 'utf8')}`)
    .join('\n\n');

  const setupOutPath = path.join(rootDir, 'supabase', 'setup.sql');
  fs.writeFileSync(
    setupOutPath,
    `-- =============================================================================\n-- AAST Hospital Inventory Management System - Complete Idempotent Setup Script\n-- Run this file ONCE in the Supabase SQL Editor (or via npm run db:setup).\n-- Safe against existing data: uses IF NOT EXISTS & ON CONFLICT DO NOTHING.\n-- =============================================================================\n\n${combinedSql}\n`,
    'utf8'
  );
  console.log(`Generated consolidated setup script: ${path.relative(rootDir, setupOutPath)} (${files.length} migrations)`);

  if (process.argv.includes('--build-only')) {
    return;
  }

  if (dbUrl) {
    console.log('Applying migrations via SUPABASE_DB_URL...');
    const client = new PgClient({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false },
    });
    await client.connect();
    try {
      await client.query(combinedSql);
      console.log('All Supabase SQL migrations applied successfully.');
    } finally {
      await client.end();
    }
    return;
  }

  let projectRef = '';
  try {
    const parts = new URL(supabaseUrl).hostname.split('.');
    if (parts.length >= 3 && parts[1] === 'supabase') projectRef = parts[0];
  } catch {
    projectRef = '';
  }

  if (accessToken && projectRef) {
    console.log(`Applying migrations via Supabase Management API for project ${projectRef}...`);
    const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: combinedSql }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Supabase Management API error (${res.status}): ${text}`);
    }
    console.log('All Supabase SQL migrations applied successfully.');
    return;
  }

  console.error(
    'No SUPABASE_DB_URL or SUPABASE_ACCESS_TOKEN found in environment.\n' +
      'Option 1: Set SUPABASE_DB_URL in .env.local and run: npm run db:setup\n' +
      'Option 2: Copy and run supabase/setup.sql once inside the Supabase SQL Editor.'
  );
  process.exitCode = 1;
}

main().catch((err) => {
  console.error('Database setup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
