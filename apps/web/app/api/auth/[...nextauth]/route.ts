import { handlers } from '@/auth';
import { withRequestLog } from '@/lib/request-log';

export const GET = withRequestLog('GET', '/api/auth/[...nextauth]', handlers.GET);
export const POST = withRequestLog('POST', '/api/auth/[...nextauth]', handlers.POST);
