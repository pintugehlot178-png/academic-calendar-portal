require('dotenv').config();
const path = require('path');
const fs = require('fs');
const { DEFAULT_SETTINGS, DEFAULT_EVENTS } = require('./seedData');

const rawDatabaseUrl = (process.env.DATABASE_URL || '').trim();
const isPostgres = rawDatabaseUrl.startsWith('postgres://') || rawDatabaseUrl.startsWith('postgresql://');
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

let db = null;
let pgPool = null;
let storageMode = isPostgres ? 'postgres' : 'sqlite';

function toPgSql(sql) {
    let idx = 1;
    return sql.replace(/\?/g, () => `$${idx++}`);
}

function getSqlitePath() {
    if (isServerless) {
        storageMode = 'ephemeral-tmp';
        return '/tmp/calendar.db';
    }
    const dataDir = path.join(__dirname, 'data');
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    return path.join(dataDir, 'calendar.db');
}

function getDb() {
    if (isPostgres) {
        if (!pgPool) {
            const { Pool } = require('pg');
            let cleanUrl = rawDatabaseUrl;
            try {
                const parsed = new URL(rawDatabaseUrl);
                parsed.searchParams.delete('channel_binding');
                cleanUrl = parsed.toString();
            } catch {
                cleanUrl = rawDatabaseUrl;
            }
            pgPool = new Pool({
                connectionString: cleanUrl,
                ssl: { rejectUnauthorized: false },
                max: 5
            });
        }
        return pgPool;
    }

    if (!db) {
        const sqlite3 = require('sqlite3').verbose();
        const dbPath = getSqlitePath();
        db = new sqlite3.Database(dbPath);
    }
    return db;
}

async function run(sql, params = []) {
    if (isPostgres) {
        const res = await getDb().query(toPgSql(sql), params);
        return { changes: res.rowCount };
    }
    return new Promise((resolve, reject) => {
        getDb().run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

async function get(sql, params = []) {
    if (isPostgres) {
        const res = await getDb().query(toPgSql(sql), params);
        return res.rows[0] || null;
    }
    return new Promise((resolve, reject) => {
        getDb().get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

async function all(sql, params = []) {
    if (isPostgres) {
        const res = await getDb().query(toPgSql(sql), params);
        return res.rows;
    }
    return new Promise((resolve, reject) => {
        getDb().all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

async function initSchema() {
    getDb();

    await run(`
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS calendar_events (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            sub_category TEXT,
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            start_time TEXT,
            program_scope TEXT,
            batch_scope TEXT,
            priority TEXT DEFAULT 'Normal',
            status TEXT DEFAULT 'Scheduled',
            alert_days_before INTEGER DEFAULT 30,
            recurrence TEXT DEFAULT 'None',
            authority TEXT,
            reference_no TEXT,
            assigned_to TEXT,
            notes TEXT,
            acknowledged INTEGER DEFAULT 0,
            checklist_json TEXT DEFAULT '[]',
            completed_at TEXT,
            created_at TEXT,
            updated_at TEXT
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS activity_logs (
            id TEXT PRIMARY KEY,
            actor TEXT NOT NULL,
            action TEXT NOT NULL,
            target_title TEXT,
            created_at TEXT NOT NULL
        )
    `);

    // Seed default settings if missing
    for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
        const existing = await get('SELECT key FROM settings WHERE key = ?', [key]);
        if (!existing) {
            await run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(val)]);
        }
    }

    // Seed initial nursing events only if table is completely empty
    const countRow = await get('SELECT COUNT(*) as cnt FROM calendar_events');
    const count = Number(countRow ? countRow.cnt : 0);
    if (count === 0) {
        const nowIso = new Date().toISOString();
        for (const evt of DEFAULT_EVENTS) {
            await upsertEvent({ ...evt, createdAt: nowIso, updatedAt: nowIso });
        }
        await logActivity('System', 'Initialized J & D Institute 2026-2027 Calendar', `${DEFAULT_EVENTS.length} baseline records`);
    }
}

function mapEventRow(row) {
    let checklist = [];
    try {
        checklist = row.checklist_json ? JSON.parse(row.checklist_json) : [];
    } catch {
        checklist = [];
    }
    return {
        id: row.id,
        title: row.title,
        category: row.category,
        subCategory: row.sub_category || '',
        startDate: row.start_date,
        endDate: row.end_date || row.start_date,
        startTime: row.start_time || '',
        programScope: row.program_scope || 'All Programs',
        batchScope: row.batch_scope || 'Institute-wide',
        priority: row.priority || 'Normal',
        status: row.status || 'Scheduled',
        alertDaysBefore: Number.isFinite(Number(row.alert_days_before)) ? Number(row.alert_days_before) : 30,
        recurrence: row.recurrence || 'None',
        authority: row.authority || '',
        referenceNo: row.reference_no || '',
        assignedTo: row.assigned_to || '',
        notes: row.notes || '',
        acknowledged: Boolean(row.acknowledged),
        checklist: Array.isArray(checklist) ? checklist : [],
        completedAt: row.completed_at || null,
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null
    };
}

async function getAllSettings(includeSecrets = false) {
    const rows = await all('SELECT key, value FROM settings');
    const merged = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
        try {
            merged[row.key] = JSON.parse(row.value);
        } catch {
            merged[row.key] = row.value;
        }
    }
    if (!includeSecrets) {
        const { adminPassword, staffPassword, ...safe } = merged;
        return safe;
    }
    return merged;
}

async function updateSettings(updates) {
    const allowedKeys = Object.keys(DEFAULT_SETTINGS);
    for (const [key, val] of Object.entries(updates || {})) {
        if (!allowedKeys.includes(key)) continue;
        const serialized = JSON.stringify(val);
        const existing = await get('SELECT key FROM settings WHERE key = ?', [key]);
        if (existing) {
            await run('UPDATE settings SET value = ? WHERE key = ?', [serialized, key]);
        } else {
            await run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, serialized]);
        }
    }
    return getAllSettings(false);
}

async function getAllEvents() {
    const rows = await all('SELECT * FROM calendar_events ORDER BY start_date ASC, title ASC');
    return rows.map(mapEventRow);
}

async function getEventById(id) {
    const row = await get('SELECT * FROM calendar_events WHERE id = ?', [id]);
    return row ? mapEventRow(row) : null;
}

async function upsertEvent(evt) {
    const nowIso = new Date().toISOString();
    const startDate = evt.startDate;
    const endDate = evt.endDate && evt.endDate >= startDate ? evt.endDate : startDate;
    const checklistJson = JSON.stringify(Array.isArray(evt.checklist) ? evt.checklist : []);
    const existing = await get('SELECT id, created_at FROM calendar_events WHERE id = ?', [evt.id]);

    if (existing) {
        await run(
            `UPDATE calendar_events SET
                title = ?, category = ?, sub_category = ?, start_date = ?, end_date = ?,
                start_time = ?, program_scope = ?, batch_scope = ?, priority = ?, status = ?,
                alert_days_before = ?, recurrence = ?, authority = ?, reference_no = ?,
                assigned_to = ?, notes = ?, acknowledged = ?, checklist_json = ?,
                completed_at = ?, updated_at = ?
             WHERE id = ?`,
            [
                evt.title,
                evt.category,
                evt.subCategory || '',
                startDate,
                endDate,
                evt.startTime || '',
                evt.programScope || 'All Programs',
                evt.batchScope || 'Institute-wide',
                evt.priority || 'Normal',
                evt.status || 'Scheduled',
                Number.isFinite(Number(evt.alertDaysBefore)) ? Number(evt.alertDaysBefore) : 30,
                evt.recurrence || 'None',
                evt.authority || '',
                evt.referenceNo || '',
                evt.assignedTo || '',
                evt.notes || '',
                evt.acknowledged ? 1 : 0,
                checklistJson,
                evt.completedAt || null,
                nowIso,
                evt.id
            ]
        );
    } else {
        await run(
            `INSERT INTO calendar_events (
                id, title, category, sub_category, start_date, end_date, start_time,
                program_scope, batch_scope, priority, status, alert_days_before, recurrence,
                authority, reference_no, assigned_to, notes, acknowledged, checklist_json,
                completed_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                evt.id,
                evt.title,
                evt.category,
                evt.subCategory || '',
                startDate,
                endDate,
                evt.startTime || '',
                evt.programScope || 'All Programs',
                evt.batchScope || 'Institute-wide',
                evt.priority || 'Normal',
                evt.status || 'Scheduled',
                Number.isFinite(Number(evt.alertDaysBefore)) ? Number(evt.alertDaysBefore) : 30,
                evt.recurrence || 'None',
                evt.authority || '',
                evt.referenceNo || '',
                evt.assignedTo || '',
                evt.notes || '',
                evt.acknowledged ? 1 : 0,
                checklistJson,
                evt.completedAt || null,
                evt.createdAt || nowIso,
                nowIso
            ]
        );
    }
    return getEventById(evt.id);
}

async function deleteEvent(id) {
    const existing = await getEventById(id);
    if (!existing) return null;
    await run('DELETE FROM calendar_events WHERE id = ?', [id]);
    return existing;
}

function addMonthsToDateStr(dateStr, monthsToAdd) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + monthsToAdd, d));
    // Clamp month-end overflow (e.g. Jan 31 + 1 month -> Feb 28)
    if (dt.getUTCMonth() !== ((m - 1 + monthsToAdd) % 12 + 12) % 12) {
        dt.setUTCDate(0);
    }
    return dt.toISOString().slice(0, 10);
}

function getRecurrenceMonths(recurrence) {
    switch (recurrence) {
        case 'Annual': return 12;
        case 'Semi-Annual': return 6;
        case 'Quarterly': return 3;
        case 'Monthly': return 1;
        default: return 0;
    }
}

async function completeAndRolloverEvent(id, actor) {
    const current = await getEventById(id);
    if (!current) return null;

    const completedStatus = current.category === 'Renewal & Registration' ? 'Renewed' : 'Completed';
    const nowIso = new Date().toISOString();

    const updatedCurrent = await upsertEvent({
        ...current,
        status: completedStatus,
        acknowledged: true,
        completedAt: nowIso
    });

    let nextEvent = null;
    const months = getRecurrenceMonths(current.recurrence);
    if (months > 0) {
        const nextStart = addMonthsToDateStr(current.startDate, months);
        const nextEnd = addMonthsToDateStr(current.endDate || current.startDate, months);
        const nextYear = nextStart.slice(0, 4);
        const resetChecklist = (current.checklist || []).map((item, idx) => ({
            id: item.id || `c${idx + 1}`,
            text: item.text,
            done: false
        }));
        nextEvent = await upsertEvent({
            ...current,
            id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            startDate: nextStart,
            endDate: nextEnd,
            status: 'Scheduled',
            acknowledged: false,
            completedAt: null,
            checklist: resetChecklist,
            notes: `${current.notes ? current.notes + '\n' : ''}[Auto-scheduled next ${current.recurrence.toLowerCase()} cycle for ${nextYear}]`
        });
    }

    await logActivity(actor || 'Admin', completedStatus, current.title);
    return { updatedCurrent, nextEvent };
}

async function logActivity(actor, action, targetTitle) {
    const id = `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await run(
        'INSERT INTO activity_logs (id, actor, action, target_title, created_at) VALUES (?, ?, ?, ?, ?)',
        [id, actor, action, targetTitle || '', new Date().toISOString()]
    );
    // Keep only recent 100 logs
    const oldRows = await all('SELECT id FROM activity_logs ORDER BY created_at DESC LIMIT -1 OFFSET 100');
    if (oldRows && oldRows.length > 0 && !isPostgres) {
        for (const r of oldRows) {
            await run('DELETE FROM activity_logs WHERE id = ?', [r.id]);
        }
    }
}

async function getRecentLogs(limit = 30) {
    return all('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT ?', [limit]);
}

async function resetToSeedData(actor = 'Admin') {
    await run('DELETE FROM calendar_events');
    const nowIso = new Date().toISOString();
    for (const evt of DEFAULT_EVENTS) {
        await upsertEvent({ ...evt, createdAt: nowIso, updatedAt: nowIso });
    }
    await logActivity(actor, 'Reset calendar to 2026-2027 baseline', `${DEFAULT_EVENTS.length} items restored`);
    return getFullState();
}

async function getFullState() {
    const [settings, events, logs] = await Promise.all([
        getAllSettings(false),
        getAllEvents(),
        getRecentLogs(25)
    ]);
    return {
        settings,
        events,
        logs,
        storageMode,
        isPostgres
    };
}

module.exports = {
    isPostgres,
    getStorageMode: () => storageMode,
    initSchema,
    getAllSettings,
    updateSettings,
    getAllEvents,
    getEventById,
    upsertEvent,
    deleteEvent,
    completeAndRolloverEvent,
    logActivity,
    getRecentLogs,
    resetToSeedData,
    getFullState
};
