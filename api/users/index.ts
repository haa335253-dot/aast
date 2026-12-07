import { handleCreateUser, type ServerlessRequest, type ServerlessResponse } from '../_lib/adminUsers';

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const result = await handleCreateUser(req.headers.authorization, req.body);
  res.status(result.status).json(result.body);
}
