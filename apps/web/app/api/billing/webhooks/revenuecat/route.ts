import { handleRevenueCatWebhook } from '@/lib/billing-webhooks';
import { withRequestLog } from '@/lib/request-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withRequestLog('POST', '/api/billing/webhooks/revenuecat', handleRevenueCatWebhook);
