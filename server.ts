import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getServerSupabaseEnv,
  handleCreateUser,
  handleResetUserPassword,
  handleUpdateUser,
} from './api/_lib/adminUsers.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Public runtime client config (ONLY URL & Anon Key - NEVER service role key)
  app.get('/api/system/client-config', (_req, res) => {
    const { supabaseUrl, anonKey } = getServerSupabaseEnv();
    res.json({
      supabaseUrl: supabaseUrl || null,
      supabaseAnonKey: anonKey || null,
    });
  });

  // Elevated User Management APIs (Super Admin only, verified via JWT + server service_role key)
  app.post('/api/users', async (req, res) => {
    const result = await handleCreateUser(req.headers.authorization, req.body);
    res.status(result.status).json(result.body);
  });

  app.patch('/api/users/:id', async (req, res) => {
    const result = await handleUpdateUser(req.headers.authorization, req.params.id, req.body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/users/:id/reset-password', async (req, res) => {
    const result = await handleResetUserPassword(req.headers.authorization, req.params.id, req.body);
    res.status(result.status).json(result.body);
  });

  // Serve Vite or built static assets
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`AAST Hospital Inventory ERP running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
