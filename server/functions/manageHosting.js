import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { getModuleConfig } from '../core/module-settings.js';
import { hostingSettings, ownerAction, ownerSummary } from '../lib/hosting.js';

// Owners: see their hosted site, roll back, unpublish, or delete versions or the site.
export default async function (req) {
    try {
        const platform = createPlatformClientFromRequest(req);
        const user = await platform.auth.me().catch(() => null);
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
        const settings = await hostingSettings();
        if (!settings.enabled) return Response.json({ enabled: false });
        const body = await req.json().catch(() => ({}));
        const action = String(body.action || 'get');
        if (action !== 'get') await ownerAction(user, body.hostname, action, { versionId: body.version_id });
        const design = await getModuleConfig('design').catch(() => ({ enabled: false }));
        const designUrl = design.enabled && (!design.admins_only || user.role === 'admin') ? design.base_url : null;
        return Response.json({ ...await ownerSummary(user, body.hostname, { settings }), design_url: designUrl || null });
    }
    catch (error) {
        return Response.json({ error: error.message }, { status: error.status || 500 });
    }
}
