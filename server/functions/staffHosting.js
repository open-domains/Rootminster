import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { staffAction, staffOverview } from '../lib/hosting.js';

// Staff: review held versions, take hosted sites down or restore them.
export default async function (req) {
    try {
        const platform = createPlatformClientFromRequest(req);
        const user = await platform.auth.me().catch(() => null);
        if (!user || !['admin', 'staff'].includes(user.role)) return Response.json({ error: 'Forbidden' }, { status: 403 });
        const body = await req.json().catch(() => ({}));
        const action = String(body.action || 'list');
        if (action !== 'list') await staffAction(user, action, { siteId: body.site_id, versionId: body.version_id, note: body.note });
        return Response.json(await staffOverview({ search: body.search }));
    }
    catch (error) {
        return Response.json({ error: error.message }, { status: error.status || 500 });
    }
}
