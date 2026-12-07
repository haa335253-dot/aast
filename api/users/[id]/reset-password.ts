import {
  handleResetUserPassword,
  type ServerlessRequest,
  type ServerlessResponse,
} from '../../_lib/adminUsers';

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawId = req.query?.id;
  const targetId = Array.isArray(rawId) ? rawId[0] || '' : rawId || '';
  const result = await handleResetUserPassword(req.headers.authorization, targetId, req.body);
  res.status(result.status).json(result.body);
}
