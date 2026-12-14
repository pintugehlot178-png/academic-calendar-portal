require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const {
    isPostgres,
    getStorageMode,
    initSchema,
    getAllSettings,
    updateSettings,
    getAllEvents,
    getEventById,
    upsertEvent,
    deleteEvent,
    completeAndRolloverEvent,
    logActivity,
    resetToSeedData,
    getFullState
} = require('./database');

const app = express();
const PORT = process.env.PORT || 5050;
const AUTH_SECRET = process.env.AUTH_SECRET || 'jd-nursing-calendar-portal-secret-2026';

app.use(cors());
app.use(express.json({ limit: '10mb' }));

function generateAuthToken(userPayload) {
    const payload = Buffer.from(JSON.stringify({
        ...userPayload,
        exp: Date.now() + (14 * 24 * 60 * 60 * 1000)
    })).toString('base64url');
    const signature = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
    return `${payload}.${signature}`;
}

function verifyAuthToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, signature] = parts;
    const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
    if (signature !== expectedSig) return null;
    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (data.exp && Date.now() > data.exp) return null;
        return data;
    } catch {
        return null;
    }
}

function extractToken(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        return authHeader.substring(7).trim();
    }
    if (req.query && typeof req.query.token === 'string') {
        return req.query.token.trim();
    }
    return '';
}

function requireAuth(req, res, next) {
    const token = extractToken(req);
    const user = verifyAuthToken(token);
    if (!user) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
    }
    req.user = user;
    next();
}

function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ success: false, error: 'Administrator permission required' });
    }
    next();
}

// Cold-start safe initialization
let isInitialized = false;
let initPromise = null;
function ensureInitialized() {
    if (isInitialized) return Promise.resolve();
    if (!initPromise) {
        initPromise = initSchema()
            .then(() => {
                isInitialized = true;
            })
            .catch((err) => {
                initPromise = null;
                throw err;
            });
    }
    return initPromise;
}

app.use(async (req, res, next) => {
    try {
        await ensureInitialized();
        next();
    } catch (err) {
        console.error('Database init error:', err);
        res.status(500).json({ success: false, error: 'Database initialization failed', details: err.message });
    }
});

const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
    }
}));

// =========================================================================
// HEALTH & AUTH ENDPOINTS
// =========================================================================

app.get('/api/health', (req, res) => {
    res.json({
        ok: true,
        service: 'J & D Institute of Nursing - Academic & Administrative Calendar Portal',
        storageMode: getStorageMode(),
        isPostgres
    });
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json({ success: false, error: 'Login ID and password are required.' });
        }
        const settings = await getAllSettings(true);
        const inputUser = String(username).trim().toLowerCase();
        const inputPass = String(password).trim();

        const adminUser = String(settings.adminUser || 'admin').trim().toLowerCase();
        const adminPass = String(settings.adminPassword || 'admin123').trim();

        if (inputUser === adminUser && inputPass === adminPass) {
            const user = {
                username: settings.adminUser || 'admin',
                role: 'admin',
                displayName: 'Principal / Administrator'
            };
            const token = generateAuthToken(user);
            return res.json({ success: true, user, token });
        }

        if (settings.staffLoginEnabled !== false) {
            const staffUser = String(settings.staffUser || 'staff').trim().toLowerCase();
            const staffPass = String(settings.staffPassword || 'staff123').trim();
            if (inputUser === staffUser && inputPass === staffPass) {
                const user = {
                    username: settings.staffUser || 'staff',
                    role: 'staff',
                    displayName: 'Faculty / Staff Viewer'
                };
                const token = generateAuthToken(user);
                return res.json({ success: true, user, token });
            }
        }

        return res.status(401).json({ success: false, error: 'Invalid Login ID or Password.' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ success: true, user: req.user });
});

app.post('/api/auth/credentials', requireAuth, requireAdmin, async (req, res) => {
    try {
        const {
            currentPassword,
            newAdminUser,
            newAdminPassword,
            staffLoginEnabled,
            newStaffUser,
            newStaffPassword
        } = req.body || {};

        const settings = await getAllSettings(true);
        if (!currentPassword || String(currentPassword).trim() !== String(settings.adminPassword).trim()) {
            return res.status(401).json({ success: false, error: 'Current Admin Password is incorrect.' });
        }

        const updates = {};
        if (newAdminUser && String(newAdminUser).trim().length >= 3) {
            updates.adminUser = String(newAdminUser).trim();
        }
        if (newAdminPassword && String(newAdminPassword).trim().length >= 4) {
            updates.adminPassword = String(newAdminPassword).trim();
        }
        if (typeof staffLoginEnabled === 'boolean') {
            updates.staffLoginEnabled = staffLoginEnabled;
        }
        if (newStaffUser && String(newStaffUser).trim().length >= 3) {
            updates.staffUser = String(newStaffUser).trim();
        }
        if (newStaffPassword && String(newStaffPassword).trim().length >= 4) {
            updates.staffPassword = String(newStaffPassword).trim();
        }

        await updateSettings(updates);
        await logActivity(req.user.displayName, 'Updated portal access credentials', updates.adminUser || settings.adminUser);
        const updated = await getAllSettings(false);
        res.json({ success: true, message: 'Credentials updated successfully.', settings: updated });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// =========================================================================
// STATE, EVENTS & SETTINGS ENDPOINTS
// =========================================================================

app.get('/api/state', requireAuth, async (req, res) => {
    try {
        const state = await getFullState();
        res.json({ success: true, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/events', requireAuth, requireAdmin, async (req, res) => {
    try {
        const payload = req.body || {};
        if (!payload.title || !payload.category || !payload.startDate) {
            return res.status(400).json({ success: false, error: 'Title, category, and startDate are required.' });
        }
        const id = payload.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const saved = await upsertEvent({ ...payload, id });
        await logActivity(req.user.displayName, payload.id ? 'Updated event' : 'Added event', saved.title);
        const state = await getFullState();
        res.json({ success: true, event: saved, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.put('/api/events/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const existing = await getEventById(req.params.id);
        if (!existing) {
            return res.status(404).json({ success: false, error: 'Event not found.' });
        }
        const saved = await upsertEvent({ ...existing, ...req.body, id: req.params.id });
        await logActivity(req.user.displayName, 'Updated event', saved.title);
        const state = await getFullState();
        res.json({ success: true, event: saved, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/events/:id/complete', requireAuth, requireAdmin, async (req, res) => {
    try {
        const result = await completeAndRolloverEvent(req.params.id, req.user.displayName);
        if (!result) {
            return res.status(404).json({ success: false, error: 'Event not found.' });
        }
        const state = await getFullState();
        res.json({ success: true, ...result, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/events/:id/acknowledge', requireAuth, requireAdmin, async (req, res) => {
    try {
        const existing = await getEventById(req.params.id);
        if (!existing) {
            return res.status(404).json({ success: false, error: 'Event not found.' });
        }
        const ack = typeof req.body?.acknowledged === 'boolean' ? req.body.acknowledged : !existing.acknowledged;
        const saved = await upsertEvent({ ...existing, acknowledged: ack });
        await logActivity(req.user.displayName, ack ? 'Acknowledged alert' : 'Re-armed alert', saved.title);
        const state = await getFullState();
        res.json({ success: true, event: saved, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/events/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const removed = await deleteEvent(req.params.id);
        if (!removed) {
            return res.status(404).json({ success: false, error: 'Event not found.' });
        }
        await logActivity(req.user.displayName, 'Deleted event', removed.title);
        const state = await getFullState();
        res.json({ success: true, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/events/import', requireAuth, requireAdmin, async (req, res) => {
    try {
        const items = Array.isArray(req.body?.events) ? req.body.events : [];
        if (items.length === 0) {
            return res.status(400).json({ success: false, error: 'No events provided to import.' });
        }
        let importedCount = 0;
        for (const item of items) {
            if (!item.title || !item.category || !item.startDate) continue;
            const id = item.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            await upsertEvent({ ...item, id });
            importedCount++;
        }
        await logActivity(req.user.displayName, 'Bulk imported calendar events', `${importedCount} records`);
        const state = await getFullState();
        res.json({ success: true, importedCount, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/settings', requireAuth, requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        // Do not allow silent overwrite of credentials via general settings endpoint
        delete body.adminUser;
        delete body.adminPassword;
        delete body.staffUser;
        delete body.staffPassword;
        await updateSettings(body);
        await logActivity(req.user.displayName, 'Updated portal configuration', body.academicSession || 'Settings');
        const state = await getFullState();
        res.json({ success: true, ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/reset', requireAuth, requireAdmin, async (req, res) => {
    try {
        const state = await resetToSeedData(req.user.displayName);
        res.json({ success: true, message: 'Calendar restored to baseline 2026-2027 schedule.', ...state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// =========================================================================
// ICS CALENDAR EXPORT (Import into Google Calendar / Outlook / Apple)
// =========================================================================

function escapeIcsText(val) {
    return String(val || '')
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;');
}

function addOneDayIcs(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + 1));
    return dt.toISOString().slice(0, 10).replace(/-/g, '');
}

app.get('/api/calendar/ics', requireAuth, async (req, res) => {
    try {
        const events = await getAllEvents();
        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//J & D Institute of Nursing//Academic & Admin Calendar//EN',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'X-WR-CALNAME:J & D Institute of Nursing - Academic & Admin Calendar',
            'X-WR-TIMEZONE:Asia/Kolkata'
        ];

        for (const evt of events) {
            const dtStart = evt.startDate.replace(/-/g, '');
            const dtEnd = addOneDayIcs(evt.endDate || evt.startDate);
            const descParts = [
                `Category: ${evt.category}${evt.subCategory ? ' (' + evt.subCategory + ')' : ''}`,
                `Program: ${evt.programScope} | Batch: ${evt.batchScope}`,
                `Priority: ${evt.priority} | Status: ${evt.status}`,
                evt.authority ? `Authority: ${evt.authority}` : '',
                evt.referenceNo ? `Ref No: ${evt.referenceNo}` : '',
                evt.assignedTo ? `Owner: ${evt.assignedTo}` : '',
                evt.notes ? `Notes: ${evt.notes}` : ''
            ].filter(Boolean).join('\n');

            lines.push('BEGIN:VEVENT');
            lines.push(`UID:${evt.id}@jndnursing.portal`);
            lines.push(`DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`);
            lines.push(`DTSTART;VALUE=DATE:${dtStart}`);
            lines.push(`DTEND;VALUE=DATE:${dtEnd}`);
            lines.push(`SUMMARY:${escapeIcsText('[' + evt.category + '] ' + evt.title)}`);
            lines.push(`DESCRIPTION:${escapeIcsText(descParts)}`);
            if (evt.alertDaysBefore > 0) {
                lines.push('BEGIN:VALARM');
                lines.push(`TRIGGER:-P${evt.alertDaysBefore}D`);
                lines.push('ACTION:DISPLAY');
                lines.push(`DESCRIPTION:${escapeIcsText('Reminder: ' + evt.title)}`);
                lines.push('END:VALARM');
            }
            lines.push('END:VEVENT');
        }

        lines.push('END:VCALENDAR');
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="JND_Nursing_Academic_Admin_Calendar.ics"');
        res.send(lines.join('\r\n'));
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// SPA Fallback
app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ success: false, error: 'API endpoint not found' });
    }
    res.sendFile(path.join(publicDir, 'index.html'));
});

if (require.main === module) {
    ensureInitialized()
        .then(() => {
            app.listen(PORT, () => {
                console.log(`✅ J & D Academic & Admin Calendar Portal running at http://localhost:${PORT} [${getStorageMode()}]`);
            });
        })
        .catch((err) => {
            console.error('❌ Failed to start server:', err);
            process.exit(1);
        });
}

module.exports = app;
