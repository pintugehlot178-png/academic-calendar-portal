/* ==========================================================================
 * J & D Institute of Nursing — Academic & Administrative Calendar Portal
 * ========================================================================== */

const STATE = {
    token: null,
    user: null,
    settings: {
        instituteName: 'J & D Institute of Nursing',
        instituteSubtitle: 'Pipodara, Surat, Gujarat • GNM & B.Sc. Nursing',
        academicSession: '2026-2027',
        saturdayRule: '1st_3rd_off',
        defaultAlertLeadDays: 30,
        criticalWindowDays: 7,
        staffLoginEnabled: true
    },
    events: [],
    logs: [],
    storageMode: 'sqlite',
    activeView: 'dashboard',
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(), // 0-indexed
    calCategoryFilter: 'All',
    calProgramFilter: 'All',
    calSearch: '',
    alertFilter: 'active',
    complianceStatusFilter: 'All',
    examsCatFilter: 'All',
    selectedDateStr: null
};

const STORAGE_KEYS = {
    TOKEN: 'jdn_cal_token',
    USER: 'jdn_cal_user',
    THEME: 'jdn_cal_theme',
    CACHE: 'jdn_cal_cache'
};

// ============================================================================
// UTILITIES
// ============================================================================

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getLocalTodayStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function parseDateLocal(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
}

function diffDaysFromToday(dateStr) {
    const today = parseDateLocal(getLocalTodayStr());
    const target = parseDateLocal(dateStr);
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
}

function formatReadableDate(dateStr) {
    if (!dateStr) return '';
    const dt = parseDateLocal(dateStr);
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDayName(dateStr) {
    const dt = parseDateLocal(dateStr);
    return dt.toLocaleDateString('en-IN', { weekday: 'short' });
}

function formatDateRange(start, end) {
    if (!end || end === start) return formatReadableDate(start);
    return `${formatReadableDate(start)} – ${formatReadableDate(end)}`;
}

function getCategoryClass(category) {
    switch (category) {
        case 'Renewal & Registration': return 'cat-renewal';
        case 'Inspection & Audit': return 'cat-inspection';
        case 'Marks & Exams': return 'cat-marks';
        case 'Academic': return 'cat-academic';
        case 'Programme & Event': return 'cat-programme';
        case 'Holiday': return 'cat-holiday';
        default: return 'cat-academic';
    }
}

function isCompletedStatus(status) {
    return status === 'Completed' || status === 'Renewed' || status === 'Cancelled';
}

function getSaturdayInfo(year, month0, dayNum) {
    const dt = new Date(year, month0, dayNum);
    if (dt.getDay() !== 6) return { isSat: false, isOff: false, nth: 0 };
    const nth = Math.ceil(dayNum / 7);
    const rule = STATE.settings.saturdayRule || '1st_3rd_off';
    let isOff = false;
    if (rule === '1st_3rd_off') isOff = (nth === 1 || nth === 3);
    else if (rule === '2nd_4th_off') isOff = (nth === 2 || nth === 4);
    else if (rule === 'all_off') isOff = true;
    return { isSat: true, isOff, nth };
}

function getSaturdayRuleLabel(rule) {
    switch (rule) {
        case '1st_3rd_off': return '1st & 3rd Sat Off';
        case '2nd_4th_off': return '2nd & 4th Sat Off';
        case 'all_off': return 'All Saturdays Off';
        case 'all_working': return 'All Saturdays Working';
        default: return '1st & 3rd Sat Off';
    }
}

function getAlertState(evt) {
    if (isCompletedStatus(evt.status)) {
        return { isAlert: false, urgency: 'done', daysLeft: 9999, label: evt.status };
    }
    const targetDate = (evt.category === 'Renewal & Registration' || evt.category === 'Marks & Exams')
        ? (evt.endDate || evt.startDate)
        : evt.startDate;
    const daysLeft = diffDaysFromToday(targetDate);
    const leadDays = Number.isFinite(Number(evt.alertDaysBefore))
        ? Number(evt.alertDaysBefore)
        : Number(STATE.settings.defaultAlertLeadDays || 30);
    const critDays = Number(STATE.settings.criticalWindowDays || 7);

    if (daysLeft < 0) {
        return {
            isAlert: true,
            urgency: 'overdue',
            daysLeft,
            label: `OVERDUE by ${Math.abs(daysLeft)}d`
        };
    }
    if (daysLeft === 0) {
        return { isAlert: true, urgency: 'overdue', daysLeft: 0, label: 'DUE TODAY' };
    }
    if (daysLeft <= critDays) {
        return { isAlert: true, urgency: 'critical', daysLeft, label: `${daysLeft}d left (Critical)` };
    }
    if (daysLeft <= leadDays) {
        return { isAlert: true, urgency: 'soon', daysLeft, label: `In ${daysLeft} days` };
    }
    return { isAlert: false, urgency: 'future', daysLeft, label: `In ${daysLeft} days` };
}

function showToast(msg, type = 'info') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
        el.remove();
    }, 3600);
}

// ============================================================================
// API CLIENT
// ============================================================================

async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (STATE.token) {
        headers.Authorization = `Bearer ${STATE.token}`;
    }
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
        headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(options.body);
    }

    const res = await fetch(url, { ...options, headers });
    if (res.status === 401 && !url.includes('/api/auth/login')) {
        handleLogout(true);
        throw new Error('Session expired. Please sign in again.');
    }
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
        throw new Error(data?.error || 'Request failed');
    }
    return data;
}

function applyStatePayload(payload) {
    if (!payload) return;
    if (payload.settings) STATE.settings = { ...STATE.settings, ...payload.settings };
    if (Array.isArray(payload.events)) STATE.events = payload.events;
    if (Array.isArray(payload.logs)) STATE.logs = payload.logs;
    if (payload.storageMode) STATE.storageMode = payload.storageMode;
    try {
        localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify({
            settings: STATE.settings,
            events: STATE.events,
            logs: STATE.logs
        }));
    } catch { /* ignore quota */ }
    renderAll();
}

// ============================================================================
// AUTHENTICATION FLOW
// ============================================================================

function getStoredSession() {
    const token = localStorage.getItem(STORAGE_KEYS.TOKEN) || sessionStorage.getItem(STORAGE_KEYS.TOKEN);
    const userRaw = localStorage.getItem(STORAGE_KEYS.USER) || sessionStorage.getItem(STORAGE_KEYS.USER);
    if (!token || !userRaw) return null;
    try {
        return { token, user: JSON.parse(userRaw) };
    } catch {
        return null;
    }
}

function saveSession(token, user, remember) {
    const store = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;
    other.removeItem(STORAGE_KEYS.TOKEN);
    other.removeItem(STORAGE_KEYS.USER);
    store.setItem(STORAGE_KEYS.TOKEN, token);
    store.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
}

function handleLogout(silent = false) {
    STATE.token = null;
    STATE.user = null;
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.USER);
    sessionStorage.removeItem(STORAGE_KEYS.TOKEN);
    sessionStorage.removeItem(STORAGE_KEYS.USER);
    document.getElementById('app-shell').style.display = 'none';
    document.getElementById('login-overlay').style.display = 'flex';
    if (!silent) showToast('Signed out cleanly.');
}

function applyRoleVisibility() {
    const isAdmin = STATE.user?.role === 'admin';
    document.querySelectorAll('.admin-only').forEach((el) => {
        el.style.display = isAdmin ? '' : 'none';
    });
    const displayName = STATE.user?.displayName || STATE.user?.username || 'User';
    document.getElementById('user-display-name').textContent = displayName;
    document.getElementById('user-role-badge').textContent = isAdmin ? 'Administrator (Full Control)' : 'Staff / Faculty (Read-Only)';
    document.getElementById('user-avatar').textContent = isAdmin ? 'AD' : 'ST';
}

async function bootAuthenticatedPortal() {
    document.getElementById('login-overlay').style.display = 'none';
    document.getElementById('app-shell').style.display = 'flex';
    applyRoleVisibility();

    // Instant cache render if present
    try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.CACHE) || 'null');
        if (cached && Array.isArray(cached.events)) {
            STATE.events = cached.events;
            STATE.settings = { ...STATE.settings, ...(cached.settings || {}) };
            renderAll();
        }
    } catch { /* ignore */ }

    try {
        const data = await apiFetch('/api/state');
        applyStatePayload(data);
        maybeTriggerDesktopAlerts();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ============================================================================
// RENDERING: HEADER, ALERTS & DASHBOARD
// ============================================================================

function renderAll() {
    renderHeaderAndStorage();
    renderAlertBanner();
    renderDashboard();
    renderCalendar();
    renderComplianceView();
    renderExamsView();
    renderHolidaysView();
    renderReportsView();
    populateSettingsForm();
}

function renderHeaderAndStorage() {
    const inst = STATE.settings.instituteName || 'J & D Institute of Nursing';
    const session = STATE.settings.academicSession || '2026-2027';
    document.getElementById('topbar-subtitle').textContent = `${inst} • Session ${session}`;
    document.getElementById('print-inst-name').textContent = inst;
    document.getElementById('print-inst-sub').textContent = `${STATE.settings.instituteSubtitle || ''} • Session ${session}`;
    document.getElementById('print-meta').textContent = `Generated on ${formatReadableDate(getLocalTodayStr())} • Policy: ${getSaturdayRuleLabel(STATE.settings.saturdayRule)}`;

    const pill = document.getElementById('storage-status-pill');
    const warnBanner = document.getElementById('ephemeral-warning');
    if (STATE.storageMode === 'postgres') {
        pill.className = 'storage-pill cloud';
        pill.innerHTML = '<i class="fa-solid fa-cloud-check"></i> <span>Cloud Synced (Neon DB)</span>';
        warnBanner.style.display = 'none';
    } else if (STATE.storageMode === 'ephemeral-tmp') {
        pill.className = 'storage-pill warn';
        pill.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> <span>Temp Storage</span>';
        warnBanner.style.display = 'flex';
    } else {
        pill.className = 'storage-pill cloud';
        pill.innerHTML = '<i class="fa-solid fa-database"></i> <span>Local SQLite Synced</span>';
        warnBanner.style.display = 'none';
    }
}

function getComputedAlerts() {
    const items = STATE.events
        .map((evt) => ({ evt, alert: getAlertState(evt) }))
        .filter((x) => x.alert.isAlert);

    items.sort((a, b) => a.alert.daysLeft - b.alert.daysLeft);
    return items;
}

function renderAlertBanner() {
    const allAlerts = getComputedAlerts();
    const activeUnack = allAlerts.filter((x) => !x.evt.acknowledged);
    const overdueCount = activeUnack.filter((x) => x.alert.urgency === 'overdue').length;
    const criticalCount = activeUnack.filter((x) => x.alert.urgency === 'critical').length;
    const soonCount = activeUnack.filter((x) => x.alert.urgency === 'soon').length;

    const navBadge = document.getElementById('nav-alert-count');
    if (activeUnack.length > 0) {
        navBadge.style.display = 'inline-block';
        navBadge.textContent = String(activeUnack.length);
    } else {
        navBadge.style.display = 'none';
    }

    const banner = document.getElementById('live-alert-banner');
    const bannerText = document.getElementById('live-alert-text');
    if (activeUnack.length === 0) {
        banner.style.display = 'none';
        return;
    }

    const parts = [];
    if (overdueCount > 0) parts.push(`<strong>${overdueCount} Overdue</strong>`);
    if (criticalCount > 0) parts.push(`<strong>${criticalCount} Critical (&le;${STATE.settings.criticalWindowDays || 7}d)</strong>`);
    if (soonCount > 0) parts.push(`<strong>${soonCount} Upcoming</strong>`);
    const nextTop = activeUnack[0];
    bannerText.innerHTML = `ADMIN ALERT: ${parts.join(' • ')} — Immediate focus: <strong>${escapeHtml(nextTop.evt.title)}</strong> (${escapeHtml(nextTop.alert.label)})`;
    banner.style.display = 'flex';
}

function renderDashboard() {
    const allAlerts = getComputedAlerts();
    const unackAlerts = allAlerts.filter((x) => !x.evt.acknowledged);
    const overdue = unackAlerts.filter((x) => x.alert.urgency === 'overdue').length;
    const crit = unackAlerts.filter((x) => x.alert.urgency === 'critical').length;
    const activeRenewals = STATE.events.filter((e) => (e.category === 'Renewal & Registration' || e.category === 'Inspection & Audit') && !isCompletedStatus(e.status)).length;
    const upcomingExams = STATE.events.filter((e) => e.category === 'Marks & Exams' && !isCompletedStatus(e.status)).length;
    const holidaysCount = STATE.events.filter((e) => e.category === 'Holiday').length;

    const kpis = [
        { label: 'Overdue / Today', value: overdue, sub: 'Immediate admin action', icon: 'fa-circle-exclamation', bg: 'var(--danger-soft)', color: 'var(--danger)', view: 'dashboard' },
        { label: `Critical (\u2264${STATE.settings.criticalWindowDays || 7}d)`, value: crit, sub: 'Urgent deadlines ahead', icon: 'fa-bolt', bg: 'var(--warning-soft)', color: 'var(--warning)', view: 'dashboard' },
        { label: 'Active Alert Radar', value: unackAlerts.length, sub: 'Within lead reminder window', icon: 'fa-bell', bg: 'var(--sky-soft)', color: 'var(--sky)', view: 'dashboard' },
        { label: 'Renewals & Audits', value: activeRenewals, sub: 'Pending compliance items', icon: 'fa-file-shield', bg: 'var(--purple-soft)', color: 'var(--purple)', view: 'compliance' },
        { label: 'Marks & Exams', value: upcomingExams, sub: 'Scheduled submissions/exams', icon: 'fa-award', bg: 'var(--indigo-soft)', color: 'var(--indigo)', view: 'exams' },
        { label: 'Holidays Tracked', value: holidaysCount, sub: getSaturdayRuleLabel(STATE.settings.saturdayRule), icon: 'fa-umbrella-beach', bg: 'var(--success-soft)', color: 'var(--success)', view: 'holidays' }
    ];

    document.getElementById('dashboard-kpis').innerHTML = kpis.map((k) => `
        <div class="kpi-card" onclick="switchView('${k.view}')">
            <div class="kpi-top">
                <span class="kpi-label">${escapeHtml(k.label)}</span>
                <span class="kpi-icon" style="background:${k.bg}; color:${k.color};"><i class="fa-solid ${k.icon}"></i></span>
            </div>
            <div class="kpi-value" style="color:${k.color};">${k.value}</div>
            <div class="kpi-sub">${escapeHtml(k.sub)}</div>
        </div>
    `).join('');

    // Alert Radar List
    const showAll = STATE.alertFilter === 'all';
    const radarItems = showAll ? allAlerts : unackAlerts;
    const radarEl = document.getElementById('alert-radar-list');
    const isAdmin = STATE.user?.role === 'admin';

    if (radarItems.length === 0) {
        radarEl.innerHTML = `<div class="alert-item"><div class="alert-title">All clear! No unacknowledged alerts within their lead window.</div><div class="alert-meta">Switch filter to "Include Acknowledged" or open the Interactive Calendar to review future dates.</div></div>`;
    } else {
        radarEl.innerHTML = radarItems.map(({ evt, alert }) => {
            const checklist = evt.checklist || [];
            const doneCount = checklist.filter((c) => c.done).length;
            const badgeClass = alert.urgency === 'overdue' ? 'badge-overdue' : (alert.urgency === 'critical' ? 'badge-critical' : 'badge-soon');
            const cardUrgClass = `urg-${alert.urgency}${evt.acknowledged ? ' is-ack' : ''}`;
            return `
                <div class="alert-item ${cardUrgClass}">
                    <div class="alert-item-top">
                        <div>
                            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin-bottom:5px;">
                                <span class="badge ${badgeClass}">${escapeHtml(alert.label)}</span>
                                <span class="cat-pill ${getCategoryClass(evt.category)}">${escapeHtml(evt.category)}</span>
                                ${evt.recurrence && evt.recurrence !== 'None' ? `<span class="badge badge-muted"><i class="fa-solid fa-arrows-rotate"></i> ${escapeHtml(evt.recurrence)}</span>` : ''}
                            </div>
                            <div class="alert-title">${escapeHtml(evt.title)}</div>
                        </div>
                        <div class="alert-actions">
                            ${isAdmin ? `
                                <button type="button" class="btn btn-primary btn-sm" onclick="completeEventAction('${evt.id}')" title="Mark Complete / Renewed & auto-schedule next cycle">
                                    <i class="fa-solid fa-check-double"></i> ${evt.recurrence !== 'None' ? 'Complete & Roll Next' : 'Mark Done'}
                                </button>
                                <button type="button" class="btn btn-outline btn-sm" onclick="toggleAcknowledge('${evt.id}')">
                                    <i class="fa-regular ${evt.acknowledged ? 'fa-bell' : 'fa-bell-slash'}"></i> ${evt.acknowledged ? 'Re-arm' : 'Snooze'}
                                </button>
                                <button type="button" class="btn btn-outline btn-sm" onclick="openEventModal('${evt.id}')">
                                    <i class="fa-solid fa-pen"></i>
                                </button>
                            ` : `<button type="button" class="btn btn-outline btn-sm" onclick="openDateModal('${evt.startDate}')">View</button>`}
                        </div>
                    </div>
                    <div class="alert-meta">
                        <span><i class="fa-regular fa-calendar"></i> ${escapeHtml(formatDateRange(evt.startDate, evt.endDate))}</span>
                        ${evt.authority ? `<span><i class="fa-solid fa-building-columns"></i> ${escapeHtml(evt.authority)}</span>` : ''}
                        ${evt.assignedTo ? `<span><i class="fa-solid fa-user-check"></i> ${escapeHtml(evt.assignedTo)}</span>` : ''}
                        ${checklist.length > 0 ? `<span><i class="fa-solid fa-list-check"></i> Checklist ${doneCount}/${checklist.length}</span>` : ''}
                    </div>
                </div>
            `;
        }).join('');
    }

    // Next 14 Days Briefing
    const next14 = STATE.events
        .filter((e) => {
            if (isCompletedStatus(e.status)) return false;
            const d = diffDaysFromToday(e.startDate);
            const endD = diffDaysFromToday(e.endDate || e.startDate);
            return endD >= 0 && d <= 14;
        })
        .slice(0, 8);

    const briefEl = document.getElementById('briefing-14d-list');
    if (next14.length === 0) {
        briefEl.innerHTML = '<div style="font-size:12.5px; color:var(--text-muted);">No scheduled items in the next 14 days.</div>';
    } else {
        briefEl.innerHTML = next14.map((e) => {
            const dt = parseDateLocal(e.startDate);
            const mon = dt.toLocaleDateString('en-IN', { month: 'short' });
            const day = dt.getDate();
            return `
                <div class="brief-row" onclick="openDateModal('${e.startDate}')">
                    <div class="brief-date-box">
                        <span>${escapeHtml(mon)}</span>
                        <strong>${day}</strong>
                    </div>
                    <div style="min-width:0; flex:1;">
                        <div style="font-weight:700; font-size:12.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(e.title)}</div>
                        <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(e.category)} • ${escapeHtml(e.programScope)}</div>
                    </div>
                </div>
            `;
        }).join('');
    }

    // Category Breakdown
    const categories = ['Renewal & Registration', 'Inspection & Audit', 'Marks & Exams', 'Academic', 'Programme & Event', 'Holiday'];
    const total = Math.max(STATE.events.length, 1);
    document.getElementById('category-breakdown').innerHTML = categories.map((cat) => {
        const count = STATE.events.filter((e) => e.category === cat).length;
        const pct = Math.round((count / total) * 100);
        return `
            <div class="cat-bar-row">
                <div class="cat-bar-top">
                    <span>${escapeHtml(cat)}</span>
                    <span>${count}</span>
                </div>
                <div class="cat-bar-track">
                    <div class="cat-bar-fill" style="width:${pct}%;"></div>
                </div>
            </div>
        `;
    }).join('');
}

// ============================================================================
// RENDERING: INTERACTIVE CALENDAR
// ============================================================================

function getFilteredEvents() {
    const q = STATE.calSearch.trim().toLowerCase();
    return STATE.events.filter((e) => {
        if (STATE.calCategoryFilter !== 'All' && e.category !== STATE.calCategoryFilter) return false;
        if (STATE.calProgramFilter !== 'All' && e.programScope !== STATE.calProgramFilter) return false;
        if (q) {
            const hay = `${e.title} ${e.subCategory} ${e.authority} ${e.referenceNo} ${e.assignedTo} ${e.notes}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
}

function renderCalendar() {
    const year = STATE.calYear;
    const month0 = STATE.calMonth;
    const titleDate = new Date(year, month0, 1);
    document.getElementById('cal-month-title').textContent = titleDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    document.getElementById('sat-policy-pill').textContent = getSaturdayRuleLabel(STATE.settings.saturdayRule);

    const firstDayIdx = new Date(year, month0, 1).getDay();
    const daysInMonth = new Date(year, month0 + 1, 0).getDate();
    const daysInPrev = new Date(year, month0, 0).getDate();

    const cells = [];
    for (let i = firstDayIdx - 1; i >= 0; i--) {
        const dNum = daysInPrev - i;
        const dt = new Date(year, month0 - 1, dNum);
        cells.push({
            dateStr: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`,
            dayNum: dt.getDate(),
            year: dt.getFullYear(),
            month0: dt.getMonth(),
            inMonth: false
        });
    }
    for (let i = 1; i <= daysInMonth; i++) {
        cells.push({
            dateStr: `${year}-${String(month0 + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`,
            dayNum: i,
            year,
            month0,
            inMonth: true
        });
    }
    const rem = (7 - (cells.length % 7)) % 7;
    for (let i = 1; i <= rem; i++) {
        const dt = new Date(year, month0 + 1, i);
        cells.push({
            dateStr: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`,
            dayNum: dt.getDate(),
            year: dt.getFullYear(),
            month0: dt.getMonth(),
            inMonth: false
        });
    }

    const todayStr = getLocalTodayStr();
    const filtered = getFilteredEvents();

    const gridEl = document.getElementById('calendar-grid');
    gridEl.innerHTML = cells.map((c) => {
        const dayEvents = filtered.filter((e) => c.dateStr >= e.startDate && c.dateStr <= (e.endDate || e.startDate));
        const dt = new Date(c.year, c.month0, c.dayNum);
        const dow = dt.getDay();
        const satInfo = getSaturdayInfo(c.year, c.month0, c.dayNum);
        const hasHoliday = dayEvents.some((e) => e.category === 'Holiday');
        const isOffDay = dow === 0 || satInfo.isOff || hasHoliday;

        let tagHtml = '';
        if (dow === 0) tagHtml = '<span class="cal-off-tag">Sun</span>';
        else if (satInfo.isSat && satInfo.isOff) tagHtml = `<span class="cal-off-tag">${satInfo.nth} Sat Off</span>`;
        else if (satInfo.isSat) tagHtml = `<span class="cal-sat-work-tag">${satInfo.nth} Sat</span>`;

        const shown = dayEvents.slice(0, 3);
        const extra = dayEvents.length - shown.length;

        return `
            <div class="cal-cell ${c.inMonth ? '' : 'other-month'} ${c.dateStr === todayStr ? 'is-today' : ''} ${isOffDay ? 'is-off-day' : ''}" onclick="openDateModal('${c.dateStr}')">
                <div class="cal-cell-head">
                    <span class="cal-day-num">${c.dayNum}</span>
                    ${tagHtml}
                </div>
                <div class="cal-events">
                    ${shown.map((e) => `
                        <div class="cal-evt-chip ${getCategoryClass(e.category)}" title="${escapeHtml(e.title)}">
                            ${escapeHtml(e.title)}
                        </div>
                    `).join('')}
                    ${extra > 0 ? `<div class="cal-more">+${extra} more</div>` : ''}
                </div>
            </div>
        `;
    }).join('');
}

// ============================================================================
// RENDERING: COMPLIANCE, EXAMS, HOLIDAYS & REPORTS
// ============================================================================

function renderComplianceView() {
    const isAdmin = STATE.user?.role === 'admin';
    const filter = STATE.complianceStatusFilter;
    const items = STATE.events.filter((e) => {
        if (e.category !== 'Renewal & Registration' && e.category !== 'Inspection & Audit') return false;
        const done = isCompletedStatus(e.status);
        if (filter === 'Pending' && done) return false;
        if (filter === 'Done' && !done) return false;
        return true;
    });

    const el = document.getElementById('compliance-cards');
    if (items.length === 0) {
        el.innerHTML = '<p style="color:var(--text-muted);">No matching renewals or inspections found.</p>';
        return;
    }

    el.innerHTML = items.map((e) => {
        const alert = getAlertState(e);
        const badgeCls = alert.urgency === 'done'
            ? 'badge-done'
            : (alert.urgency === 'overdue' ? 'badge-overdue' : (alert.urgency === 'critical' ? 'badge-critical' : 'badge-soon'));
        const checklist = e.checklist || [];

        return `
            <div class="comp-card">
                <div class="comp-card-head">
                    <div>
                        <span class="cat-pill ${getCategoryClass(e.category)}">${escapeHtml(e.subCategory || e.category)}</span>
                        <h4 style="margin-top:6px;">${escapeHtml(e.title)}</h4>
                    </div>
                    <span class="badge ${badgeCls}">${escapeHtml(alert.label)}</span>
                </div>
                <div class="comp-meta-grid">
                    <div><strong>Due:</strong> ${escapeHtml(formatDateRange(e.startDate, e.endDate))}</div>
                    <div><strong>Recurrence:</strong> ${escapeHtml(e.recurrence || 'None')}</div>
                    <div><strong>Authority:</strong> ${escapeHtml(e.authority || '—')}</div>
                    <div><strong>Ref No:</strong> ${escapeHtml(e.referenceNo || '—')}</div>
                    <div><strong>Owner:</strong> ${escapeHtml(e.assignedTo || '—')}</div>
                    <div><strong>Alert Lead:</strong> ${e.alertDaysBefore}d prior</div>
                </div>
                ${e.notes ? `<div style="font-size:12px; color:var(--text-muted);">${escapeHtml(e.notes)}</div>` : ''}
                ${checklist.length > 0 ? `
                    <div class="comp-checklist">
                        <div style="font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase;">Readiness Checklist</div>
                        ${checklist.map((item, idx) => `
                            <label class="check-item ${item.done ? 'done' : ''}">
                                <input type="checkbox" ${item.done ? 'checked' : ''} ${isAdmin ? '' : 'disabled'} onchange="toggleChecklistItem('${e.id}', ${idx})">
                                <span>${escapeHtml(item.text)}</span>
                            </label>
                        `).join('')}
                    </div>
                ` : ''}
                ${isAdmin ? `
                    <div class="comp-actions">
                        ${!isCompletedStatus(e.status) ? `
                            <button type="button" class="btn btn-primary btn-sm" onclick="completeEventAction('${e.id}')">
                                <i class="fa-solid fa-check-double"></i> ${e.recurrence !== 'None' ? 'Renewed & Schedule Next' : 'Mark Completed'}
                            </button>
                        ` : ''}
                        <button type="button" class="btn btn-outline btn-sm" onclick="openEventModal('${e.id}')">
                            <i class="fa-solid fa-pen"></i> Edit
                        </button>
                    </div>
                ` : ''}
            </div>
        `;
    }).join('');
}

function renderExamsView() {
    const isAdmin = STATE.user?.role === 'admin';
    const filter = STATE.examsCatFilter;
    const allowedCats = ['Marks & Exams', 'Academic', 'Programme & Event'];
    const items = STATE.events.filter((e) => {
        if (!allowedCats.includes(e.category)) return false;
        if (filter !== 'All' && e.category !== filter) return false;
        return true;
    });

    const tbody = document.getElementById('exams-table-body');
    if (items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="color:var(--text-muted);">No matching records.</td></tr>';
        return;
    }

    tbody.innerHTML = items.map((e) => {
        const alert = getAlertState(e);
        const badgeCls = alert.urgency === 'done'
            ? 'badge-done'
            : (alert.urgency === 'overdue' ? 'badge-overdue' : (alert.urgency === 'critical' ? 'badge-critical' : 'badge-soon'));
        return `
            <tr>
                <td style="white-space:nowrap;"><strong>${escapeHtml(formatDateRange(e.startDate, e.endDate))}</strong>${e.startTime ? `<br><small style="color:var(--text-muted);">${escapeHtml(e.startTime)}</small>` : ''}</td>
                <td><span class="cat-pill ${getCategoryClass(e.category)}">${escapeHtml(e.category)}</span><br><small style="color:var(--text-muted);">${escapeHtml(e.subCategory)}</small></td>
                <td><strong>${escapeHtml(e.title)}</strong>${e.authority ? `<br><small style="color:var(--text-muted);">${escapeHtml(e.authority)} ${e.referenceNo ? '• ' + escapeHtml(e.referenceNo) : ''}</small>` : ''}</td>
                <td>${escapeHtml(e.programScope)}<br><small style="color:var(--text-muted);">${escapeHtml(e.batchScope)}</small></td>
                <td>${escapeHtml(e.assignedTo || '—')}</td>
                <td><span class="badge ${badgeCls}">${escapeHtml(alert.label)}</span></td>
                <td class="no-print">
                    ${isAdmin ? `
                        <button type="button" class="btn btn-outline btn-sm" onclick="openEventModal('${e.id}')"><i class="fa-solid fa-pen"></i></button>
                        ${!isCompletedStatus(e.status) ? `<button type="button" class="btn btn-primary btn-sm" onclick="completeEventAction('${e.id}')" title="Mark Complete"><i class="fa-solid fa-check"></i></button>` : ''}
                    ` : `<button type="button" class="btn btn-outline btn-sm" onclick="openDateModal('${e.startDate}')">View</button>`}
                </td>
            </tr>
        `;
    }).join('');
}

function renderHolidaysView() {
    const isAdmin = STATE.user?.role === 'admin';
    document.getElementById('holiday-policy-desc').textContent =
        `Active Saturday Rule: ${getSaturdayRuleLabel(STATE.settings.saturdayRule)} • Plus Gujarat GAD Public Holidays & Institute Vacations.`;

    const holidays = STATE.events.filter((e) => e.category === 'Holiday');
    const tbody = document.getElementById('holidays-table-body');
    if (holidays.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="color:var(--text-muted);">No holidays recorded.</td></tr>';
        return;
    }

    tbody.innerHTML = holidays.map((h) => {
        const dayStr = h.endDate && h.endDate !== h.startDate
            ? `${formatDayName(h.startDate)} – ${formatDayName(h.endDate)}`
            : formatDayName(h.startDate);
        return `
            <tr>
                <td style="white-space:nowrap;"><strong>${escapeHtml(formatDateRange(h.startDate, h.endDate))}</strong></td>
                <td>${escapeHtml(dayStr)}</td>
                <td><strong>${escapeHtml(h.title)}</strong>${h.notes ? `<br><small style="color:var(--text-muted);">${escapeHtml(h.notes)}</small>` : ''}</td>
                <td><span class="cat-pill cat-holiday">${escapeHtml(h.subCategory || 'Holiday')}</span></td>
                <td>${escapeHtml(h.programScope)}<br><small style="color:var(--text-muted);">${escapeHtml(h.authority)} ${h.referenceNo ? '• ' + escapeHtml(h.referenceNo) : ''}</small></td>
                <td class="no-print">
                    ${isAdmin ? `<button type="button" class="btn btn-outline btn-sm" onclick="openEventModal('${h.id}')"><i class="fa-solid fa-pen"></i></button>` : '—'}
                </td>
            </tr>
        `;
    }).join('');
}

function renderReportsView() {
    const logEl = document.getElementById('activity-log-list');
    if (!STATE.logs || STATE.logs.length === 0) {
        logEl.innerHTML = '<div style="color:var(--text-muted); font-size:12.5px;">No recent activity logs yet.</div>';
        return;
    }
    logEl.innerHTML = STATE.logs.map((l) => `
        <div class="log-row">
            <div>
                <strong>${escapeHtml(l.action)}</strong> — ${escapeHtml(l.target_title || '')}
                <div style="font-size:11px; color:var(--text-muted);">By ${escapeHtml(l.actor)}</div>
            </div>
            <div style="font-size:11px; color:var(--text-muted); white-space:nowrap;">
                ${escapeHtml(new Date(l.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }))}
            </div>
        </div>
    `).join('');
}

function populateSettingsForm() {
    document.getElementById('set-inst-name').value = STATE.settings.instituteName || '';
    document.getElementById('set-session').value = STATE.settings.academicSession || '';
    document.getElementById('set-inst-sub').value = STATE.settings.instituteSubtitle || '';
    document.getElementById('set-sat-rule').value = STATE.settings.saturdayRule || '1st_3rd_off';
    document.getElementById('set-critical-days').value = STATE.settings.criticalWindowDays || 7;
    document.getElementById('cred-staff-enabled').checked = STATE.settings.staffLoginEnabled !== false;
    document.getElementById('cred-new-staff-user').value = STATE.settings.staffUser || 'staff';
}

// ============================================================================
// MODALS & ACTIONS
// ============================================================================

function openDateModal(dateStr) {
    STATE.selectedDateStr = dateStr;
    const dt = parseDateLocal(dateStr);
    const satInfo = getSaturdayInfo(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const dow = dt.getDay();

    let badge = 'WORKING DAY';
    if (dow === 0) badge = 'SUNDAY OFF';
    else if (satInfo.isSat && satInfo.isOff) badge = `${satInfo.nth} SATURDAY OFF`;
    else if (satInfo.isSat) badge = `${satInfo.nth} SATURDAY (WORKING)`;

    document.getElementById('date-modal-badge').textContent = badge;
    document.getElementById('date-modal-title').textContent = dt.toLocaleDateString('en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });

    const dayEvents = STATE.events.filter((e) => dateStr >= e.startDate && dateStr <= (e.endDate || e.startDate));
    const isAdmin = STATE.user?.role === 'admin';
    const body = document.getElementById('date-modal-body');

    if (dayEvents.length === 0) {
        body.innerHTML = `
            <div style="text-align:center; padding:24px 10px; color:var(--text-muted);">
                <i class="fa-regular fa-calendar-check" style="font-size:28px; color:var(--primary); margin-bottom:8px;"></i>
                <p style="margin:0;">No academic events, marks deadlines, holidays, or renewals logged on this date.</p>
            </div>
        `;
    } else {
        body.innerHTML = `<div class="alert-radar-list">` + dayEvents.map((e) => {
            const alert = getAlertState(e);
            return `
                <div class="alert-item">
                    <div class="alert-item-top">
                        <div>
                            <span class="cat-pill ${getCategoryClass(e.category)}">${escapeHtml(e.category)}</span>
                            <span class="badge badge-muted">${escapeHtml(e.status)}</span>
                            <div class="alert-title" style="margin-top:6px;">${escapeHtml(e.title)}</div>
                        </div>
                        ${isAdmin ? `
                            <div class="alert-actions">
                                ${!isCompletedStatus(e.status) ? `<button type="button" class="btn btn-primary btn-sm" onclick="closeDateModal(); completeEventAction('${e.id}')">Complete</button>` : ''}
                                <button type="button" class="btn btn-outline btn-sm" onclick="closeDateModal(); openEventModal('${e.id}')">Edit</button>
                            </div>
                        ` : ''}
                    </div>
                    <div class="alert-meta">
                        <span><i class="fa-regular fa-clock"></i> ${escapeHtml(formatDateRange(e.startDate, e.endDate))} ${e.startTime ? '@ ' + escapeHtml(e.startTime) : ''}</span>
                        <span><i class="fa-solid fa-graduation-cap"></i> ${escapeHtml(e.programScope)} (${escapeHtml(e.batchScope)})</span>
                        ${e.authority ? `<span><i class="fa-solid fa-building-columns"></i> ${escapeHtml(e.authority)}</span>` : ''}
                        ${e.referenceNo ? `<span><i class="fa-solid fa-hashtag"></i> ${escapeHtml(e.referenceNo)}</span>` : ''}
                        <span><i class="fa-regular fa-bell"></i> ${escapeHtml(alert.label)}</span>
                    </div>
                    ${e.notes ? `<div style="font-size:12.5px;">${escapeHtml(e.notes)}</div>` : ''}
                </div>
            `;
        }).join('') + `</div>`;
    }

    document.getElementById('date-modal').style.display = 'flex';
}

function closeDateModal() {
    document.getElementById('date-modal').style.display = 'none';
}

function openEventModal(eventId = null, defaultCategory = 'Renewal & Registration', defaultDate = null) {
    if (STATE.user?.role !== 'admin') return;
    const isEdit = Boolean(eventId);
    const evt = isEdit ? STATE.events.find((e) => e.id === eventId) : null;

    document.getElementById('event-modal-title').textContent = isEdit ? 'Edit Calendar Entry' : 'Add Academic / Administrative Date';
    document.getElementById('evt-id').value = evt ? evt.id : '';
    document.getElementById('evt-title').value = evt ? evt.title : '';
    document.getElementById('evt-category').value = evt ? evt.category : defaultCategory;
    document.getElementById('evt-subcat').value = evt ? (evt.subCategory || '') : '';
    document.getElementById('evt-start').value = evt ? evt.startDate : (defaultDate || getLocalTodayStr());
    document.getElementById('evt-end').value = evt ? (evt.endDate || evt.startDate) : (defaultDate || getLocalTodayStr());
    document.getElementById('evt-time').value = evt ? (evt.startTime || '') : '';
    document.getElementById('evt-program').value = evt ? (evt.programScope || 'All Programs') : 'All Programs';
    document.getElementById('evt-batch').value = evt ? (evt.batchScope || '') : 'Institute-wide';
    document.getElementById('evt-priority').value = evt ? (evt.priority || 'Normal') : 'High';
    document.getElementById('evt-status').value = evt ? (evt.status || 'Scheduled') : 'Scheduled';
    document.getElementById('evt-alert-days').value = evt ? String(evt.alertDaysBefore ?? 30) : '30';
    document.getElementById('evt-recurrence').value = evt ? (evt.recurrence || 'None') : 'None';
    document.getElementById('evt-authority').value = evt ? (evt.authority || '') : '';
    document.getElementById('evt-ref').value = evt ? (evt.referenceNo || '') : '';
    document.getElementById('evt-assigned').value = evt ? (evt.assignedTo || '') : '';
    document.getElementById('evt-notes').value = evt ? (evt.notes || '') : '';
    document.getElementById('evt-checklist-text').value = evt && Array.isArray(evt.checklist)
        ? evt.checklist.map((c) => `${c.done ? '[x] ' : ''}${c.text}`).join('\n')
        : '';

    const delBtn = document.getElementById('btn-delete-event');
    delBtn.style.display = isEdit ? 'inline-flex' : 'none';
    delBtn.onclick = () => deleteEventAction(evt.id);

    document.getElementById('event-modal').style.display = 'flex';
}

function closeEventModal() {
    document.getElementById('event-modal').style.display = 'none';
}

async function completeEventAction(id) {
    try {
        const res = await apiFetch(`/api/events/${id}/complete`, { method: 'POST' });
        applyStatePayload(res);
        if (res.nextEvent) {
            showToast(`Marked completed! Next cycle auto-scheduled for ${formatReadableDate(res.nextEvent.startDate)}.`, 'success');
        } else {
            showToast('Marked as completed.', 'success');
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function toggleAcknowledge(id) {
    try {
        const res = await apiFetch(`/api/events/${id}/acknowledge`, { method: 'POST' });
        applyStatePayload(res);
        showToast(res.event?.acknowledged ? 'Alert snoozed.' : 'Alert re-armed.');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function toggleChecklistItem(eventId, itemIndex) {
    const evt = STATE.events.find((e) => e.id === eventId);
    if (!evt) return;
    const nextChecklist = (evt.checklist || []).map((c, idx) => idx === itemIndex ? { ...c, done: !c.done } : c);
    try {
        const res = await apiFetch(`/api/events/${eventId}`, {
            method: 'PUT',
            body: { checklist: nextChecklist }
        });
        applyStatePayload(res);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteEventAction(id) {
    if (!confirm('Delete this calendar entry permanently?')) return;
    try {
        const res = await apiFetch(`/api/events/${id}`, { method: 'DELETE' });
        closeEventModal();
        applyStatePayload(res);
        showToast('Entry deleted.', 'success');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ============================================================================
// EXPORTS & DESKTOP NOTIFICATIONS
// ============================================================================

async function downloadIcsCalendar() {
    try {
        const res = await fetch('/api/calendar/ics', {
            headers: { Authorization: `Bearer ${STATE.token}` }
        });
        if (!res.ok) throw new Error('ICS export failed');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'JND_Nursing_Academic_Admin_Calendar.ics';
        a.click();
        URL.revokeObjectURL(url);
        showToast('ICS calendar downloaded. Import into Google Calendar or Outlook.', 'success');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function downloadCsvLedger() {
    const headers = ['ID', 'Title', 'Category', 'SubCategory', 'StartDate', 'EndDate', 'Time', 'Program', 'Batch', 'Priority', 'Status', 'AlertDaysBefore', 'Recurrence', 'Authority', 'ReferenceNo', 'AssignedTo', 'Notes'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [headers.join(',')];
    for (const e of STATE.events) {
        rows.push([
            e.id, e.title, e.category, e.subCategory, e.startDate, e.endDate, e.startTime,
            e.programScope, e.batchScope, e.priority, e.status, e.alertDaysBefore, e.recurrence,
            e.authority, e.referenceNo, e.assignedTo, e.notes
        ].map(esc).join(','));
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `JND_Calendar_Ledger_${getLocalTodayStr()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV ledger downloaded.', 'success');
}

function downloadJsonBackup() {
    const blob = new Blob([JSON.stringify({ settings: STATE.settings, events: STATE.events }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `JND_Calendar_Backup_${getLocalTodayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSON backup downloaded.', 'success');
}

function maybeTriggerDesktopAlerts() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const urgent = getComputedAlerts().filter((x) => !x.evt.acknowledged && (x.alert.urgency === 'overdue' || x.alert.urgency === 'critical'));
    if (urgent.length === 0) return;
    const sessionFlag = 'jdn_notified_' + getLocalTodayStr();
    if (sessionStorage.getItem(sessionFlag)) return;
    sessionStorage.setItem(sessionFlag, '1');
    const top = urgent[0];
    new Notification(`J & D Nursing Alert (${urgent.length} urgent)`, {
        body: `${top.evt.title} — ${top.alert.label}`,
        icon: 'logo.png'
    });
}

// ============================================================================
// NAVIGATION & EVENT BINDINGS
// ============================================================================

function switchView(viewName) {
    STATE.activeView = viewName;
    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
        sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
    const titles = {
        dashboard: 'Alert Command Center',
        calendar: 'Interactive Academic & Admin Calendar',
        compliance: 'Renewals, Registrations & Inspections',
        exams: 'Marks, Exams & Programmes',
        holidays: 'Holidays & Off-Days Register',
        reports: 'Exports, ICS Sync & Activity Log',
        settings: 'Settings & Login Credentials'
    };
    document.getElementById('topbar-title').textContent = titles[viewName] || 'Calendar Portal';
    document.getElementById('sidebar').classList.remove('open');
}

function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME) || 'light';
    document.body.classList.toggle('dark-theme', saved === 'dark');
    document.body.classList.toggle('light-theme', saved !== 'dark');
}

document.addEventListener('DOMContentLoaded', () => {
    initTheme();

    // Role Tabs on Login
    document.querySelectorAll('.login-role-tab').forEach((tab) => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.login-role-tab').forEach((t) => t.classList.remove('active'));
            tab.classList.add('active');
            const role = tab.dataset.role;
            document.getElementById('login-username').placeholder = role === 'admin'
                ? 'Enter Administrator Login ID'
                : 'Enter Staff / Faculty Login ID';
        });
    });

    // Toggle password visibility
    document.getElementById('btn-toggle-pass').addEventListener('click', () => {
        const inp = document.getElementById('login-password');
        inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    // Login Form Submit
    document.getElementById('form-login').addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('login-username').value.trim();
        const password = document.getElementById('login-password').value.trim();
        const remember = document.getElementById('login-remember').checked;
        const errBox = document.getElementById('login-error');
        errBox.style.display = 'none';

        try {
            const data = await apiFetch('/api/auth/login', {
                method: 'POST',
                body: { username, password }
            });
            STATE.token = data.token;
            STATE.user = data.user;
            saveSession(data.token, data.user, remember);
            await bootAuthenticatedPortal();
        } catch (err) {
            errBox.textContent = err.message;
            errBox.style.display = 'block';
        }
    });

    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    document.getElementById('btn-open-sidebar').addEventListener('click', () => {
        document.getElementById('sidebar').classList.add('open');
    });
    document.getElementById('btn-close-sidebar').addEventListener('click', () => {
        document.getElementById('sidebar').classList.remove('open');
    });

    // Topbar & Banner buttons
    document.getElementById('btn-logout').addEventListener('click', () => handleLogout(false));
    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
        const nextDark = !document.body.classList.contains('dark-theme');
        document.body.classList.toggle('dark-theme', nextDark);
        document.body.classList.toggle('light-theme', !nextDark);
        localStorage.setItem(STORAGE_KEYS.THEME, nextDark ? 'dark' : 'light');
    });
    document.getElementById('btn-quick-add').addEventListener('click', () => openEventModal(null));
    document.getElementById('btn-banner-inspect').addEventListener('click', () => switchView('dashboard'));
    document.getElementById('btn-enable-notifications').addEventListener('click', async () => {
        if (!('Notification' in window)) {
            showToast('Browser notifications are not supported on this device.', 'error');
            return;
        }
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
            showToast('Desktop alerts enabled for overdue & critical deadlines.', 'success');
            sessionStorage.removeItem('jdn_notified_' + getLocalTodayStr());
            maybeTriggerDesktopAlerts();
        } else {
            showToast('Notification permission was declined.', 'error');
        }
    });

    // Calendar controls
    document.getElementById('btn-prev-month').addEventListener('click', () => {
        if (STATE.calMonth === 0) { STATE.calMonth = 11; STATE.calYear--; }
        else STATE.calMonth--;
        renderCalendar();
    });
    document.getElementById('btn-next-month').addEventListener('click', () => {
        if (STATE.calMonth === 11) { STATE.calMonth = 0; STATE.calYear++; }
        else STATE.calMonth++;
        renderCalendar();
    });
    document.getElementById('btn-today-month').addEventListener('click', () => {
        const now = new Date();
        STATE.calYear = now.getFullYear();
        STATE.calMonth = now.getMonth();
        renderCalendar();
    });
    document.getElementById('cal-search').addEventListener('input', (e) => {
        STATE.calSearch = e.target.value;
        renderCalendar();
    });
    document.getElementById('cal-program-filter').addEventListener('change', (e) => {
        STATE.calProgramFilter = e.target.value;
        renderCalendar();
    });
    document.querySelectorAll('#cal-category-chips .chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            document.querySelectorAll('#cal-category-chips .chip').forEach((c) => c.classList.remove('active'));
            chip.classList.add('active');
            STATE.calCategoryFilter = chip.dataset.cat;
            renderCalendar();
        });
    });

    // View Filters
    document.getElementById('alert-filter-select').addEventListener('change', (e) => {
        STATE.alertFilter = e.target.value;
        renderDashboard();
    });
    document.getElementById('compliance-status-filter').addEventListener('change', (e) => {
        STATE.complianceStatusFilter = e.target.value;
        renderComplianceView();
    });
    document.getElementById('exams-cat-filter').addEventListener('change', (e) => {
        STATE.examsCatFilter = e.target.value;
        renderExamsView();
    });

    // Date Modal Add button
    document.getElementById('btn-add-on-date').addEventListener('click', () => {
        const dt = STATE.selectedDateStr;
        closeDateModal();
        openEventModal(null, 'Academic', dt);
    });

    // Event Form Submit
    document.getElementById('form-event').addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawChecklist = document.getElementById('evt-checklist-text').value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line, i) => {
                const done = line.startsWith('[x]') || line.startsWith('[X]');
                const text = done ? line.slice(3).trim() : line;
                return { id: `c${i + 1}`, text, done };
            });

        const payload = {
            id: document.getElementById('evt-id').value || undefined,
            title: document.getElementById('evt-title').value.trim(),
            category: document.getElementById('evt-category').value,
            subCategory: document.getElementById('evt-subcat').value.trim(),
            startDate: document.getElementById('evt-start').value,
            endDate: document.getElementById('evt-end').value || document.getElementById('evt-start').value,
            startTime: document.getElementById('evt-time').value,
            programScope: document.getElementById('evt-program').value,
            batchScope: document.getElementById('evt-batch').value.trim() || 'Institute-wide',
            priority: document.getElementById('evt-priority').value,
            status: document.getElementById('evt-status').value,
            alertDaysBefore: Number(document.getElementById('evt-alert-days').value),
            recurrence: document.getElementById('evt-recurrence').value,
            authority: document.getElementById('evt-authority').value.trim(),
            referenceNo: document.getElementById('evt-ref').value.trim(),
            assignedTo: document.getElementById('evt-assigned').value.trim(),
            notes: document.getElementById('evt-notes').value.trim(),
            checklist: rawChecklist
        };

        try {
            const res = await apiFetch('/api/events', { method: 'POST', body: payload });
            closeEventModal();
            applyStatePayload(res);
            showToast('Calendar entry saved & synced.', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Settings & Credentials Forms
    document.getElementById('form-settings').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiFetch('/api/settings', {
                method: 'POST',
                body: {
                    instituteName: document.getElementById('set-inst-name').value.trim(),
                    academicSession: document.getElementById('set-session').value.trim(),
                    instituteSubtitle: document.getElementById('set-inst-sub').value.trim(),
                    saturdayRule: document.getElementById('set-sat-rule').value,
                    criticalWindowDays: Number(document.getElementById('set-critical-days').value) || 7
                }
            });
            applyStatePayload(res);
            showToast('Portal configuration saved.', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    document.getElementById('form-credentials').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiFetch('/api/auth/credentials', {
                method: 'POST',
                body: {
                    currentPassword: document.getElementById('cred-current-pass').value,
                    newAdminUser: document.getElementById('cred-new-admin-user').value.trim(),
                    newAdminPassword: document.getElementById('cred-new-admin-pass').value.trim(),
                    staffLoginEnabled: document.getElementById('cred-staff-enabled').checked,
                    newStaffUser: document.getElementById('cred-new-staff-user').value.trim(),
                    newStaffPassword: document.getElementById('cred-new-staff-pass').value.trim()
                }
            });
            document.getElementById('cred-current-pass').value = '';
            document.getElementById('cred-new-admin-pass').value = '';
            document.getElementById('cred-new-staff-pass').value = '';
            if (res.settings) STATE.settings = { ...STATE.settings, ...res.settings };
            showToast('Login credentials updated securely.', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    document.getElementById('btn-reset-seed').addEventListener('click', async () => {
        if (!confirm('Reset all calendar entries back to the built-in 2026-2027 J & D Nursing schedule?')) return;
        try {
            const res = await apiFetch('/api/reset', { method: 'POST' });
            applyStatePayload(res);
            showToast('Baseline 2026-2027 calendar restored.', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Exports
    document.getElementById('btn-export-ics').addEventListener('click', downloadIcsCalendar);
    document.getElementById('btn-export-csv').addEventListener('click', downloadCsvLedger);
    document.getElementById('btn-export-json').addEventListener('click', downloadJsonBackup);
    document.getElementById('btn-print-briefing').addEventListener('click', () => window.print());

    // Auto-restore session if token exists
    const stored = getStoredSession();
    if (stored) {
        STATE.token = stored.token;
        STATE.user = stored.user;
        bootAuthenticatedPortal();
    }
});
