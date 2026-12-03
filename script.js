/* =========================================================
   GPS Work Log Lite — application script
   Developed by Dewan Mahmud
   ---------------------------------------------------------
   Everything is stored locally (localStorage). Storage keys
   and record shapes are kept compatible with earlier versions
   so existing users keep their data. See CLAUDE.md.
   ========================================================= */
'use strict';

(() => {
  const APP_VERSION = '2.4.9';

  /* ---------- Storage keys (do not rename: existing user data) ---------- */
  const KEYS = {
    shifts: 'worklog.smart.away.v1',
    manual: 'workLogLite.manualWorkingShifts.v1',
    rate: 'worklog.hourlyRate.v1',
    settings: 'worklog.settings.v1',
    profile: 'worklog.profile.v1',
    showRate: 'worklog.showHourlyRateOnReport.v1',
    periodType: 'worklog.reportPeriodType.v1',
    weekStart: 'worklog.reportWeekStart.v1',
    customStart: 'worklog.reportCustomStart.v1',
    customEnd: 'worklog.reportCustomEnd.v1',
    payOptions: 'worklog.payOptions.v1',
    logo: 'worklog.reportLogo.v1',
    noticeSeen: 'worklog.backupNoticeSeen.v1',
    payments: 'worklog.payments.v1'
  };
  const PERIOD_TYPES = ['weekly', 'biweekly', 'monthly', 'all', 'custom'];
  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;
  const APP_LOGO = 'assets/app-logo.png';
  const FOOTER_LOGO = APP_LOGO; // report footer always shows the app logo
  const DEVELOPER = 'Dewan Mahmud';

  const $ = (id) => document.getElementById(id);

  /* =========================================================
     Storage helpers
     ========================================================= */
  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null || raw === '') return fallback;
      const value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch { return fallback; }
  }
  function readStr(key, fallback = '') {
    try { const v = localStorage.getItem(key); return v == null ? fallback : v; } catch { return fallback; }
  }
  let storageWarned = false;
  function write(key, value) {
    try {
      localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      return true;
    } catch {
      if (!storageWarned) {
        storageWarned = true;
        showMessage('Your browser storage is full or blocked, so the latest change could not be saved. Download a backup, then free up space (for example remove a large custom logo).', 'Could not save', 'error');
      }
      return false;
    }
  }

  /* =========================================================
     State
     ========================================================= */
  let shifts = normalizeShifts(readJSON(KEYS.shifts, []));
  let manual = normalizeManual(readJSON(KEYS.manual, { shifts: [] }));
  let settings = loadSettings();
  let profile = loadProfile();
  let pay = loadPay();
  let range = loadRange();
  let logo = loadLogo();
  let payments = loadPayments();

  let historyFilter = 'all';
  const openCards = new Set();
  let busyAction = null;
  let gpsFail = { mode: 'in', at: null };
  let manualEdit = { id: null, location: null, capturing: false };
  let selectedReason = '';
  let columnPx = null;
  let deferredInstall = null;
  let watchId = null;
  let lastWatchPosition = null;
  let lastAwayNotice = 0;

  function normalizeShifts(list) {
    if (!Array.isArray(list)) list = (list && Array.isArray(list.shifts)) ? list.shifts : [];
    return list.filter(s => s && typeof s === 'object' && s.timeIn && isValidDate(s.timeIn)).map(s => {
      if (!s.id) s.id = uid();
      if (s.timeOut && !isValidDate(s.timeOut)) s.timeOut = null;
      if (!Array.isArray(s.breaks)) s.breaks = [];
      if (!Array.isArray(s.awayEvents)) s.awayEvents = [];
      return s;
    });
  }
  function normalizeManual(data) {
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.shifts) ? data.shifts : []);
    return {
      ...(data && !Array.isArray(data) ? data : {}),
      shifts: list.filter(s => s && typeof s === 'object' && isValidDate(s.startTime) && isValidDate(s.endTime)).map(s => {
        if (!s.id) s.id = 'manual_shift_' + uid();
        if (!Array.isArray(s.edits)) s.edits = [];
        return s;
      })
    };
  }
  function loadSettings() {
    const s = Object.assign({ workRadiusMeters: 250, enableAwayWatch: true }, readJSON(KEYS.settings, {}));
    s.workRadiusMeters = clampNum(s.workRadiusMeters, 50, 5000, 250);
    s.enableAwayWatch = s.enableAwayWatch !== false;
    return s;
  }
  function loadProfile() {
    const p = readJSON(KEYS.profile, {});
    return { employeeName: str(p.employeeName), storeName: str(p.storeName), storeAddress: str(p.storeAddress) };
  }
  function loadPay() {
    const o = readJSON(KEYS.payOptions, {});
    return {
      hourlyRate: clampNum(readStr(KEYS.rate, '0'), 0, 100000, 0),
      showRateOnReport: readStr(KEYS.showRate, 'false') === 'true',
      overtimeThreshold: clampNum(o.overtimeThreshold, 0, 168, 40),
      overtimeMultiplier: clampNum(o.overtimeMultiplier, 1, 10, 1.5),
      paidBreakMinutes: clampNum(o.paidBreakMinutes, 0, 600, 0),
      unpaidBreakMinutes: clampNum(o.unpaidBreakMinutes, 0, 600, 0),
      tipsAmount: clampNum(o.tipsAmount, 0, 1e7, 0),
      extraPayAmount: clampNum(o.extraPayAmount, 0, 1e7, 0),
      deductionAmount: clampNum(o.deductionAmount, 0, 1e7, 0),
      showPayBreakdownOnReport: o.showPayBreakdownOnReport !== false
    };
  }
  function loadRange() {
    let type = readStr(KEYS.periodType, 'weekly');
    if (!PERIOD_TYPES.includes(type)) type = 'weekly';
    const weekStart = clampNum(readStr(KEYS.weekStart, '0'), 0, 6, 0);
    return { type, weekStart: Math.round(weekStart), start: readStr(KEYS.customStart, ''), end: readStr(KEYS.customEnd, '') };
  }
  function loadLogo() {
    const saved = readJSON(KEYS.logo, null);
    if (!saved || typeof saved !== 'object') return { mode: 'app', customDataUrl: '', customName: '' };
    if (saved.mode) return { mode: ['app', 'badge', 'custom'].includes(saved.mode) ? saved.mode : 'app', customDataUrl: str(saved.customDataUrl), customName: str(saved.customName) };
    // Legacy format { name, dataUrl }
    const url = String(saved.dataUrl || '');
    if (url.startsWith('data:image/svg')) return { mode: 'badge', customDataUrl: '', customName: '' };
    if (url.startsWith('data:image/')) return { mode: 'custom', customDataUrl: url, customName: str(saved.name) };
    return { mode: 'app', customDataUrl: '', customName: '' };
  }

  function saveShifts() { write(KEYS.shifts, shifts); }
  function persistManual() { write(KEYS.manual, manual); }
  function saveSettings() { write(KEYS.settings, settings); }
  function saveProfile() { write(KEYS.profile, profile); }
  function savePay() {
    write(KEYS.rate, String(pay.hourlyRate));
    write(KEYS.showRate, pay.showRateOnReport ? 'true' : 'false');
    write(KEYS.payOptions, {
      overtimeThreshold: pay.overtimeThreshold, overtimeMultiplier: pay.overtimeMultiplier,
      paidBreakMinutes: pay.paidBreakMinutes, unpaidBreakMinutes: pay.unpaidBreakMinutes,
      tipsAmount: pay.tipsAmount, extraPayAmount: pay.extraPayAmount, deductionAmount: pay.deductionAmount,
      showPayBreakdownOnReport: pay.showPayBreakdownOnReport
    });
  }
  function saveRange() {
    write(KEYS.periodType, range.type);
    write(KEYS.weekStart, String(range.weekStart));
    write(KEYS.customStart, range.start || '');
    write(KEYS.customEnd, range.end || '');
  }
  function saveLogo() { write(KEYS.logo, logo); }

  /* ---------- Payments (did the worker get paid?) ----------
     A payment = { id, date: 'YYYY-MM-DD', amount, note, createdAt, shifts: ['auto:<id>', 'manual:<id>'] }.
     Each covered shift record gets  payment: { id, paidOn }  so history, reports and CSV can show it. */
  function loadPayments() {
    const list = readJSON(KEYS.payments, []);
    return Array.isArray(list) ? list.filter(p => p && p.id && Array.isArray(p.shifts)) : [];
  }
  function savePayments() { write(KEYS.payments, payments); }
  function recordByKey(key) {
    const [kind, ...rest] = String(key).split(':');
    const id = rest.join(':');
    return kind === 'manual' ? manual.shifts.find(m => m.id === id) : shifts.find(s => s.id === id);
  }
  function paymentFor(rec) { return rec && rec.payment ? payments.find(p => p.id === rec.payment.id) || null : null; }

  function getActive() { return shifts.find(s => s.timeIn && !s.timeOut) || null; }

  /* =========================================================
     Generic helpers
     ========================================================= */
  function uid() {
    try { if (crypto && crypto.randomUUID) return crypto.randomUUID(); } catch { /* insecure context */ }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function str(v) { return v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); }
  function multiline(v) { return v == null ? '' : String(v).replace(/\r\n/g, '\n').trim(); }
  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (v === '' || v == null || !Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }
  function isValidDate(v) { return v != null && v !== '' && Number.isFinite(new Date(v).getTime()); }
  function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }

  /* ---------- Dates ---------- */
  function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function weekStartOf(d, ws) { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() - ws + 7) % 7)); return x; }
  function toDateInput(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function parseDateInput(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isFinite(d.getTime()) ? d : null;
  }
  function toLocalInput(iso) {
    if (!isValidDate(iso)) return '';
    const d = new Date(iso);
    return `${toDateInput(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fromLocalInput(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v || '');
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  function sameDay(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }

  /* ---------- Formatting ---------- */
  const moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  function money(n) { return moneyFmt.format(Number.isFinite(n) ? n : 0); }
  /** Rounds to whole cents (half away from zero), avoiding binary floating-point drift. */
  function cents(n) { return Number.isFinite(n) ? Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7) / 100 : 0; }
  function fmtDur(ms) {
    if (ms > 0 && ms < 60000) return `${Math.max(1, Math.floor(ms / 1000))} sec`; // a short shift shows real seconds ("45 sec"), not 0h 00m
    const m = Math.floor(Math.max(0, ms) / 60000);
    return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
  }
  function fmtDurSec(ms) {
    const t = Math.floor(Math.max(0, ms) / 1000);
    return `${Math.floor(t / 3600)}h ${pad(Math.floor((t % 3600) / 60))}m ${pad(t % 60)}s`;
  }
  /** Stopwatch format for the live timer: 2:54:07 */
  function fmtTimer(ms) {
    const t = Math.floor(Math.max(0, ms) / 1000);
    return `${Math.floor(t / 3600)}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`;
  }
  function fmtHours(h) { return (Math.round(h * 100) / 100).toFixed(2); }
  function fmtDate(d) { return new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
  function fmtDay(d) { return new Date(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); }
  function fmtTime(d) { return new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
  function fmtDateTime(d) {
    if (!isValidDate(d)) return '—';
    return new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function timeRange(start, end) {
    if (end == null) return `${fmtTime(start)} – now`;
    return `${fmtTime(start)} – ${fmtTime(end)}${sameDay(start, end) ? '' : ' (+' + Math.round((startOfDay(end) - startOfDay(start)) / DAY_MS) + 'd)'}`;
  }

  /* ---------- Locations ---------- */
  const IS_APPLE = /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);

  /* ---------- Native iOS app bridge ----------
     The iOS app (ios/ folder) injects window.__WORKLOG_IOS__ and a "worklog" message handler.
     Inside it, printing, file saving, sharing and notifications go through native iOS APIs,
     because WKWebView does not support window.print(), download links or web notifications. */
  const IOS_APP = !!(window.__WORKLOG_IOS__ && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.worklog);
  function nativePost(message) {
    try { window.webkit.messageHandlers.worklog.postMessage(message); return true; } catch { return false; }
  }
  function hasCoords(loc) { return !!loc && Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude)); }
  function coordText(loc) { return hasCoords(loc) ? `${Number(loc.latitude).toFixed(5)}, ${Number(loc.longitude).toFixed(5)}` : ''; }
  function locText(loc) {
    if (!loc) return '';
    const addr = str(loc.shortAddress || loc.address || loc.fullAddress);
    if (addr && !/address unavailable/i.test(addr)) return addr;
    return coordText(loc) || 'Location saved';
  }
  function mapUrl(loc) {
    if (!hasCoords(loc)) return '';
    const ll = `${Number(loc.latitude)},${Number(loc.longitude)}`;
    return IS_APPLE ? `https://maps.apple.com/?ll=${ll}&q=${ll}` : `https://www.google.com/maps/search/?api=1&query=${ll}`;
  }
  function distanceMeters(a, b) {
    const R = 6371000, rad = x => x * Math.PI / 180;
    const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  /* =========================================================
     Periods
     ========================================================= */
  function earliestRecord() {
    const times = [
      ...shifts.map(s => new Date(s.timeIn).getTime()),
      ...manual.shifts.map(s => new Date(s.startTime).getTime())
    ].filter(Number.isFinite);
    return times.length ? { min: Math.min(...times), max: Math.max(...times) } : null;
  }
  function getPeriod() {
    const now = new Date();
    const ws = range.weekStart;
    let start, end, label;
    switch (range.type) {
      case 'monthly':
        start = new Date(now.getFullYear(), now.getMonth(), 1);
        end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
        label = 'This Month';
        break;
      case 'biweekly':
        end = addDays(weekStartOf(now, ws), 7);
        start = addDays(end, -14);
        label = 'Last 2 Weeks';
        break;
      case 'all': {
        const r = earliestRecord();
        start = startOfDay(r ? new Date(r.min) : now);
        end = addDays(startOfDay(now), 1);
        if (r && r.max >= end.getTime()) end = addDays(startOfDay(new Date(r.max)), 1);
        label = 'All Records';
        break;
      }
      case 'custom': {
        let s = parseDateInput(range.start), e = parseDateInput(range.end);
        if (!s && !e) { s = weekStartOf(now, ws); e = addDays(s, 6); }
        else if (!s) s = e;
        else if (!e) e = s;
        if (e < s) [s, e] = [e, s];
        start = s; end = addDays(e, 1);
        label = 'Custom Range';
        break;
      }
      default:
        start = weekStartOf(now, ws);
        end = addDays(start, 7);
        label = 'This Week';
    }
    const lastDay = addDays(end, -1);
    const text = sameDay(start, lastDay) ? fmtDate(start) : `${fmtDate(start)} – ${fmtDate(lastDay)}`;
    return { type: range.type, start, end, label, text };
  }
  function shiftRange(dir) {
    const p = getPeriod();
    if (p.type === 'all') return;
    let s, e;
    const isWholeMonth = p.start.getDate() === 1 && p.end.getDate() === 1 && (p.end.getMonth() - p.start.getMonth() + 12) % 12 === 1;
    if (isWholeMonth) {
      s = new Date(p.start.getFullYear(), p.start.getMonth() + dir, 1);
      e = new Date(s.getFullYear(), s.getMonth() + 1, 0);
    } else {
      const days = Math.round((p.end - p.start) / DAY_MS);
      s = addDays(p.start, dir * days);
      e = addDays(p.end, dir * days - 1);
    }
    range.type = 'custom';
    range.start = toDateInput(s);
    range.end = toDateInput(e);
    saveRange();
    renderAll();
  }

  /* =========================================================
     Calculations (single source of truth for every total)
     ========================================================= */
  function isExcluded(rec) { return !!(rec && (rec.excludeFromTotals || rec.excluded || rec.excludedFromTotals)); }
  function gpsIssues(s) {
    if (Array.isArray(s.gpsExceptions) && s.gpsExceptions.length) return s.gpsExceptions;
    return s.gpsException ? [s.gpsException] : [];
  }
  /** Break time inside [startMs, endMs], so edited shift times never count stray breaks. */
  function recordedBreakMs(s, startMs, endMs) {
    return (s.breaks || []).reduce((sum, b) => {
      if (!b || !isValidDate(b.start)) return sum;
      const bs = Math.max(new Date(b.start).getTime(), startMs);
      const be = Math.min(b.end && isValidDate(b.end) ? new Date(b.end).getTime() : endMs, endMs);
      return sum + Math.max(0, be - bs);
    }, 0);
  }
  function openBreak(s) { return s ? (s.breaks || []).find(b => b && b.start && !b.end) || null : null; }

  function autoEntry(s, nowMs) {
    const start = new Date(s.timeIn).getTime();
    const end = s.timeOut ? new Date(s.timeOut).getTime() : null;
    const effEnd = end == null ? Math.max(nowMs, start) : end;
    const grossMs = Math.max(0, effEnd - start);
    const brk = recordedBreakMs(s, start, effEnd);
    let paidBreakMs = 0, unpaidBreakMs = 0, autoDeducted = false;
    if (brk > 0) {
      paidBreakMs = Math.min(brk, pay.paidBreakMinutes * 60000);
      unpaidBreakMs = brk - paidBreakMs;
    } else if (end != null && pay.unpaidBreakMinutes > 0) {
      unpaidBreakMs = pay.unpaidBreakMinutes * 60000;
      autoDeducted = true;
    }
    unpaidBreakMs = Math.min(unpaidBreakMs, grossMs);
    return {
      kind: 'auto', id: s.id, src: s, start, end, active: end == null, excluded: isExcluded(s),
      grossMs, breakMs: brk, paidBreakMs, unpaidBreakMs, autoDeducted,
      paidMs: grossMs - unpaidBreakMs, workingMs: Math.max(0, grossMs - brk),
      inLoc: s.punchInLocation || null, outLoc: s.punchOutLocation || null,
      gps: gpsIssues(s), edits: Array.isArray(s.editHistory) ? s.editHistory : [],
      away: (s.awayEvents || []).filter(e => e && !(e.systemCreated || e.systemGenerated)),
      notes: '', employee: profile.employeeName,
      paidOn: s.payment && s.payment.paidOn ? s.payment.paidOn : null
    };
  }
  function manualEntry(m) {
    const start = new Date(m.startTime).getTime();
    const end = new Date(m.endTime).getTime();
    const grossMs = Math.max(0, end - start);
    const unpaidBreakMs = Math.min(grossMs, clampNum(m.unpaidBreakMinutes, 0, 1440, 0) * 60000);
    return {
      kind: 'manual', id: m.id, src: m, start, end, active: false, excluded: isExcluded(m),
      grossMs, breakMs: unpaidBreakMs, paidBreakMs: 0, unpaidBreakMs, autoDeducted: false,
      paidMs: grossMs - unpaidBreakMs, workingMs: grossMs - unpaidBreakMs,
      inLoc: m.manualPunchInLocation || null, outLoc: null,
      gps: [], edits: Array.isArray(m.edits) ? m.edits : [], away: [],
      notes: multiline(m.notes), employee: str(m.employee) || profile.employeeName,
      paidOn: m.payment && m.payment.paidOn ? m.payment.paidOn : null
    };
  }
  function allEntries(nowMs = Date.now()) {
    return [...shifts.map(s => autoEntry(s, nowMs)), ...manual.shifts.map(manualEntry)].filter(e => Number.isFinite(e.start));
  }
  function summarize(period) {
    const nowMs = Date.now();
    const entries = allEntries(nowMs).filter(e => e.start >= period.start.getTime() && e.start < period.end.getTime());
    const counted = entries.filter(e => !e.active && !e.excluded).sort((a, b) => a.start - b.start);
    const rate = pay.hourlyRate, thr = pay.overtimeThreshold, mult = pay.overtimeMultiplier;
    const weekHours = new Map();
    const t = { paidMs: 0, grossMs: 0, paidBreakMs: 0, unpaidBreakMs: 0, regularHours: 0, overtimeHours: 0, regularPay: 0, overtimePay: 0 };
    counted.forEach(e => {
      const key = weekStartOf(new Date(e.start), range.weekStart).getTime();
      const before = weekHours.get(key) || 0;
      const h = e.paidMs / HOUR_MS;
      const after = before + h;
      weekHours.set(key, after);
      const reg = thr > 0 ? Math.max(0, Math.min(after, thr) - Math.min(before, thr)) : h;
      e.regularHours = reg;
      // Ignore floating-point dust (e.g. 1e-15 h) so a shift never shows "0.00 h overtime".
      e.overtimeHours = h - reg > 1e-6 ? h - reg : 0;
      if (e.overtimeHours === 0) e.regularHours = h;
      // Each shift's pay is rounded to the cent (like a pay stub line), and every total is the
      // sum of those rounded amounts, so the dashboard, history, report and CSV always agree.
      const regPay = cents(e.regularHours * rate);
      const otPay = cents(e.overtimeHours * rate * mult);
      e.pay = cents(regPay + otPay);
      t.paidMs += e.paidMs; t.grossMs += e.grossMs; t.paidBreakMs += e.paidBreakMs; t.unpaidBreakMs += e.unpaidBreakMs;
      t.regularHours += e.regularHours; t.overtimeHours += e.overtimeHours;
      t.regularPay = cents(t.regularPay + regPay); t.overtimePay = cents(t.overtimePay + otPay);
    });
    entries.forEach(e => {
      if (e.pay == null) { e.pay = 0; e.regularHours = 0; e.overtimeHours = 0; }
      e.potentialPay = cents((e.paidMs / HOUR_MS) * rate);
    });
    const wages = cents(t.regularPay + t.overtimePay);
    const hasWork = counted.length > 0;
    const tips = hasWork ? pay.tipsAmount : 0;
    const bonus = hasWork ? pay.extraPayAmount : 0;
    const deductions = hasWork ? pay.deductionAmount : 0;
    entries.sort((a, b) => b.start - a.start);
    return {
      period, entries, counted, ...t, wages, tips, bonus, deductions,
      total: Math.max(0, cents(wages + tips + bonus - deductions)),
      autoCount: counted.filter(e => e.kind === 'auto').length,
      manualCount: counted.filter(e => e.kind === 'manual').length,
      excludedCount: entries.filter(e => e.excluded && !e.active).length,
      activeCount: entries.filter(e => e.active).length,
      paidAmount: cents(counted.filter(e => e.paidOn).reduce((a, e) => a + e.pay, 0)),
      unpaidAmount: cents(counted.filter(e => !e.paidOn).reduce((a, e) => a + e.pay, 0)),
      paidCount: counted.filter(e => e.paidOn).length,
      unpaidCount: counted.filter(e => !e.paidOn).length
    };
  }
  /** Time worked today. A shift that crosses midnight counts only the part after midnight. */
  function todayMs() {
    const nowMs = Date.now();
    const t0 = startOfDay(new Date(nowMs)).getTime(), t1 = t0 + DAY_MS;
    return allEntries(nowMs).filter(e => !e.excluded).reduce((sum, e) => {
      const end = e.active ? nowMs : e.end;
      const from = Math.max(e.start, t0), to = Math.min(end, t1);
      if (to <= from) return sum;
      if (e.active) return sum + Math.max(0, (to - from) - recordedBreakMs(e.src, from, to));
      return sum + (e.grossMs > 0 ? e.paidMs * (to - from) / e.grossMs : 0);
    }, 0);
  }

  /* =========================================================
     UI primitives: toast, modals, message, confirm
     ========================================================= */
  let toastTimer = null;
  // Optional action, e.g. { label: 'Undo', run: fn }: shown as a button and kept on screen longer.
  function toast(text, type = 'success', action = null) {
    const el = $('toast');
    el.textContent = text;
    el.className = 'toast' + (type === 'error' ? ' error' : '') + (action ? ' has-action' : '');
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
      b.addEventListener('click', () => { clearTimeout(toastTimer); el.hidden = true; action.run(); });
      el.appendChild(b);
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, action ? 7000 : 2800);
  }

  const modalStack = [];
  const returnFocus = new Map();
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function visibleFocusables(root) {
    return [...root.querySelectorAll(FOCUSABLE)].filter(el => !el.closest('[hidden]') && el.offsetParent !== null);
  }
  function openModal(id, focusSelector) {
    const m = $(id);
    if (!m) return;
    const idx = modalStack.indexOf(id);
    if (idx !== -1) modalStack.splice(idx, 1);
    else returnFocus.set(id, document.activeElement);
    modalStack.push(id);
    m.hidden = false;
    m.style.zIndex = String(60 + modalStack.length);
    document.body.classList.add('modal-open');
    closeSidebar();
    requestAnimationFrame(() => {
      // Focus the named field, otherwise the dialog itself (never the Close button first).
      const target = (focusSelector && m.querySelector(focusSelector)) || m.querySelector('.modal-card') || visibleFocusables(m)[0];
      try { target && target.focus({ preventScroll: true }); } catch { /* ignore */ }
    });
  }
  function closeModal(id) {
    const m = $(id);
    if (!m || m.hidden) return;
    m.hidden = true;
    const idx = modalStack.indexOf(id);
    if (idx !== -1) modalStack.splice(idx, 1);
    if (!modalStack.length) document.body.classList.remove('modal-open');
    if (id === 'confirmModal') resolveConfirm(false);
    if (id === 'reportModal') document.body.classList.remove('printing-report');
    const back = returnFocus.get(id);
    returnFocus.delete(id);
    if (back && document.contains(back)) { try { back.focus({ preventScroll: true }); } catch { /* ignore */ } }
  }
  function topModal() { return modalStack.length ? modalStack[modalStack.length - 1] : null; }

  function showMessage(text, title = 'Notice', type = 'warning') {
    $('messageTitle').textContent = title;
    $('messageText').textContent = text;
    const icon = $('messageIcon');
    icon.className = 'message-icon' + (type === 'error' ? ' error' : type === 'success' ? '' : ' warning');
    icon.innerHTML = `<svg class="ic"><use href="#i-mark-${type === 'success' ? 'check' : 'alert'}"/></svg>`;
    openModal('messageModal');
  }

  let confirmResolver = null;
  function confirmAction({ title = 'Please Confirm', text = '', okText = 'Continue', danger = true } = {}) {
    resolveConfirm(false);
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    const ok = $('confirmOkBtn');
    ok.textContent = okText;
    ok.className = 'btn ' + (danger ? 'danger' : 'primary');
    // Destructive actions start on Cancel, so a stray Enter never deletes anything.
    openModal('confirmModal', danger ? '#confirmModal [data-close]' : '#confirmOkBtn');
    return new Promise(resolve => { confirmResolver = resolve; });
  }
  function resolveConfirm(value) {
    if (confirmResolver) { const r = confirmResolver; confirmResolver = null; r(value); }
  }

  /* ---------- Sidebar ---------- */
  const desktopMq = window.matchMedia('(min-width: 1100px)');
  function openSidebar() {
    if (desktopMq.matches) return;
    $('sidebar').classList.add('open');
    $('sidebarScrim').hidden = false;
    $('menuBtn').setAttribute('aria-expanded', 'true');
    const first = $('sidebar').querySelector('.nav-label');
    requestAnimationFrame(() => first && first.focus());
  }
  // Menu categories: opening one closes the others (keeps the menu short).
  document.querySelectorAll('#sidebar .nav-group').forEach(g => g.addEventListener('toggle', () => {
    if (g.open) document.querySelectorAll('#sidebar .nav-group[open]').forEach(o => { if (o !== g) o.open = false; });
  }));
  function closeSidebar() {
    const sb = $('sidebar');
    if (!sb.classList.contains('open')) return;
    sb.classList.remove('open');
    $('sidebarScrim').hidden = true;
    $('menuBtn').setAttribute('aria-expanded', 'false');
  }

  /* =========================================================
     GPS
     ========================================================= */
  function gpsErrorText(err) {
    if (!err) return 'Location is unavailable.';
    if (err.code === 1) return 'Location permission is blocked. Allow location access for this site in your browser or phone settings, then try again.';
    if (err.code === 2) return 'Your device could not determine its location (weak GPS signal or location services turned off).';
    if (err.code === 3) return 'Finding your location took too long. Move closer to a window or outdoors and try again.';
    return err.message || 'Location is unavailable.';
  }
  function getPosition() {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) { reject(new Error('Location is not available on this device or browser.')); return; }
      if (window.isSecureContext === false) { reject(new Error('Location needs a secure (https) connection.')); return; }
      // A very recent fix from the away-watch is as good as a new one and avoids waiting.
      if (lastWatchPosition && Date.now() - lastWatchPosition.timestamp < 10000 && lastWatchPosition.coords.accuracy <= 100) {
        resolve(lastWatchPosition);
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, err => reject(new Error(gpsErrorText(err))), { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
    });
  }
  async function reverseGeocode(lat, lng) {
    const fallback = { full: 'Address unavailable', short: 'Address unavailable', source: 'gps-only' };
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => controller && controller.abort(), 8000);
    try {
      const lang = encodeURIComponent((navigator.language || 'en').split(',')[0]);
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=${lang}`;
      const res = await fetch(url, { signal: controller ? controller.signal : undefined, headers: { Accept: 'application/json' } });
      if (!res.ok) return fallback;
      const data = await res.json();
      const a = data.address || {};
      const line1 = [a.house_number, a.road || a.pedestrian || a.footway || a.neighbourhood].filter(Boolean).join(' ');
      const city = a.city || a.town || a.village || a.hamlet || a.suburb || a.county || '';
      const stateZip = [a.state, a.postcode].filter(Boolean).join(' ');
      const short = [line1, city, stateZip].filter(Boolean).join(', ');
      const full = str(data.display_name);
      if (!full && !short) return fallback;
      return { full: full || short, short: short || full, source: 'gps-address' };
    } catch { return fallback; } finally { clearTimeout(timer); }
  }
  async function captureLocation() {
    const pos = await getPosition();
    const c = pos.coords;
    const lat = Number(c.latitude.toFixed(7));
    const lng = Number(c.longitude.toFixed(7));
    const addr = await reverseGeocode(lat, lng);
    return {
      latitude: lat, longitude: lng,
      accuracy: Math.round(c.accuracy),
      altitude: c.altitude == null ? null : Math.round(c.altitude),
      speed: c.speed == null ? null : Number(c.speed.toFixed(2)),
      heading: c.heading == null ? null : Math.round(c.heading),
      capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
      address: addr.full, shortAddress: addr.short, addressSource: addr.source,
      mapsUrl: `https://www.google.com/maps?q=${lat},${lng}`,
      appleMapsUrl: `https://maps.apple.com/?q=${lat},${lng}`,
      locked: true
    };
  }

  /* =========================================================
     Punch in / out / break
     ========================================================= */
  function setBusy(action) {
    busyAction = action;
    renderStatus();
  }
  async function punchIn() {
    if (busyAction) return;
    if (getActive()) { toast('You are already punched in.', 'error'); return; }
    const at = new Date().toISOString();
    setBusy('in');
    try {
      const loc = await captureLocation();
      if (getActive()) return;
      startShift(at, loc, null);
    } catch (err) {
      openGpsFail('in', err.message, at);
    } finally { setBusy(null); }
  }
  function startShift(at, loc, gpsIssue) {
    const s = {
      id: uid(), timeIn: at, punchInLocation: loc, timeOut: null, punchOutLocation: null,
      lockedLocation: !!loc, awayEvents: [], gpsExceptions: gpsIssue ? [gpsIssue] : [], breaks: [], createdAt: new Date().toISOString()
    };
    if (gpsIssue) s.gpsException = gpsIssue;
    shifts.unshift(s);
    saveShifts();
    renderAll();
    startAwayWatch();
    toast(loc ? 'Punched in · location saved' : 'Punched in without GPS');
  }
  async function punchOut() {
    if (busyAction) return;
    const active = getActive();
    if (!active) { toast('No running shift. Punch in first.', 'error'); return; }
    const at = new Date().toISOString();
    setBusy('out');
    try {
      const loc = await captureLocation();
      finishShift(at, loc, null);
    } catch (err) {
      openGpsFail('out', err.message, at);
    } finally { setBusy(null); }
  }
  function finishShift(at, loc, gpsIssue) {
    const active = getActive();
    if (!active) return;
    const b = openBreak(active);
    if (b) b.end = at;
    active.timeOut = at;
    active.punchOutLocation = loc;
    if (gpsIssue) {
      active.gpsExceptions = [...gpsIssues(active), gpsIssue];
      active.gpsException = gpsIssue;
    }
    stopAwayWatch();
    saveShifts();
    renderAll();
    toast(loc ? 'Punched out · shift saved' : 'Punched out without GPS');
  }
  function toggleBreak() {
    const active = getActive();
    if (!active) { toast('Punch in before starting a break.', 'error'); return; }
    const b = openBreak(active);
    if (b) {
      b.end = new Date().toISOString();
      toast('Break ended · timer running');
    } else {
      active.breaks.push({ id: uid(), start: new Date().toISOString(), end: null });
      toast('Break started');
    }
    saveShifts();
    renderAll();
  }

  function openGpsFail(mode, errorText, at) {
    gpsFail = { mode, at: at || null, error: errorText || '' };
    $('gpsFailTitle').textContent = mode === 'in' ? 'Location Unavailable at Punch In' : 'Location Unavailable at Punch Out';
    $('gpsFailText').textContent = errorText || 'Use this if your location cannot be read right now.';
    $('gpsFailContinueBtn').textContent = mode === 'in' ? 'Punch In Without GPS' : 'Punch Out Without GPS';
    $('gpsFailNote').value = '';
    openModal('gpsFailModal', '#gpsFailNote');
  }
  function continueWithoutGps() {
    const mode = gpsFail.mode;
    const now = new Date().toISOString();
    const at = gpsFail.at || now;
    const issue = {
      type: mode === 'in' ? 'punch_in_gps_failed' : 'punch_out_gps_failed',
      label: mode === 'in' ? 'GPS IN ISSUE' : 'GPS OUT ISSUE',
      systemMessage: 'GPS issue',
      userNote: str($('gpsFailNote').value).slice(0, 500),
      errorDetail: str(gpsFail.error),
      recordedAt: now
    };
    closeModal('gpsFailModal');
    if (mode === 'in') {
      if (getActive()) { toast('You are already punched in.', 'error'); return; }
      startShift(at, null, issue);
    } else {
      if (!getActive()) { toast('No running shift.', 'error'); return; }
      finishShift(at, null, issue);
    }
  }
  function retryGps() {
    const mode = gpsFail.mode;
    closeModal('gpsFailModal');
    if (mode === 'in') punchIn(); else punchOut();
  }

  /* ---------- Away-from-work watch ---------- */
  function startAwayWatch() {
    stopAwayWatch();
    const active = getActive();
    if (!active || !hasCoords(active.punchInLocation) || !settings.enableAwayWatch || !('geolocation' in navigator)) { hideAway(); return; }
    try {
      watchId = navigator.geolocation.watchPosition(onWatchPosition, () => { /* silent: user already granted at punch-in */ }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 60000 });
    } catch { watchId = null; }
  }
  function stopAwayWatch() {
    if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    hideAway();
  }
  function onWatchPosition(pos) {
    lastWatchPosition = { coords: pos.coords, timestamp: Date.now() };
    const active = getActive();
    if (!active || !hasCoords(active.punchInLocation)) { stopAwayWatch(); return; }
    const current = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy), capturedAt: new Date().toISOString() };
    const d = Math.round(distanceMeters(active.punchInLocation, current));
    active.lastDistanceFromWork = d;
    active.lastLocationCheck = current;
    const threshold = Math.max(settings.workRadiusMeters, (current.accuracy || 0) + 100);
    if (d > threshold) {
      $('awayAlert').hidden = false;
      $('awayDistance').textContent = `About ${d.toLocaleString()} m from where you punched in. Add a reason, or punch out if your shift has ended.`;
      if (Date.now() - lastAwayNotice > 10 * 60000) {
        lastAwayNotice = Date.now();
        sendNotification('Away from work location', `You appear to be ${d.toLocaleString()} m from your punch-in location.`);
      }
    } else hideAway();
    saveShifts();
  }
  function hideAway() { const el = $('awayAlert'); if (el) el.hidden = true; }
  function openReason() {
    if (!getActive()) { toast('No running shift.', 'error'); return; }
    selectedReason = '';
    document.querySelectorAll('[data-reason]').forEach(b => b.classList.remove('selected'));
    $('reasonNote').value = '';
    openModal('reasonModal');
  }
  function saveReason() {
    const active = getActive();
    if (!active) { closeModal('reasonModal'); return; }
    if (!selectedReason) { toast('Please choose a reason.', 'error'); return; }
    active.awayEvents.unshift({
      id: uid(), reason: selectedReason, note: str($('reasonNote').value).slice(0, 500),
      distanceMeters: active.lastDistanceFromWork ?? null, location: active.lastLocationCheck || null,
      recordedAt: new Date().toISOString()
    });
    saveShifts();
    closeModal('reasonModal');
    hideAway();
    renderHistory();
    toast('Reason saved with the shift');
  }

  /* ---------- Notifications ---------- */
  async function enableNotifications() {
    if (IOS_APP) { nativePost({ action: 'requestNotifications' }); return; } // answer arrives in onNotificationPermission
    if (!('Notification' in window)) {
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      showMessage(ios
        ? 'On iPhone and iPad, notifications work after you add the app to your Home Screen: tap Share → Add to Home Screen, open it from there, then turn on Notifications.'
        : 'This browser does not support notifications.', 'Notifications', 'warning');
      return;
    }
    if (Notification.permission === 'denied') {
      showMessage('Notifications are blocked for this site. Allow them in your browser or device settings, then try again.', 'Notifications', 'warning');
      return;
    }
    let permission = Notification.permission;
    if (permission !== 'granted') {
      try { permission = await Notification.requestPermission(); } catch { permission = 'denied'; }
    }
    if (permission === 'granted') {
      toast('Notifications are on');
      sendNotification('Notifications are on', 'You will be alerted if you move away from your work location during a shift.');
    } else {
      showMessage('Notifications were not enabled.', 'Notifications', 'warning');
    }
  }
  async function sendNotification(title, body) {
    if (IOS_APP) { nativePost({ action: 'notify', title: String(title), body: String(body) }); return; }
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const options = { body, icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', tag: 'worklog-alert' };
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) { await reg.showNotification(title, options); return; }
      new Notification(title, options); // desktop browsers without a service worker
    } catch { /* Android requires a service worker; ignore silently */ }
  }

  /* =========================================================
     Rendering
     ========================================================= */
  function renderAll() {
    syncRangeControls();
    renderStatus();
    renderDashboard();
    renderHistory();
    if (!$('reportModal').hidden) renderReport();
  }

  function renderClock() {
    const now = new Date();
    $('liveTime').textContent = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    $('liveDate').textContent = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  /** Buttons keep their icon; only the text label changes. */
  function setLabel(btn, text) {
    const label = btn.querySelector('.label');
    if (label) label.textContent = text; else btn.textContent = text;
  }

  function renderStatus() {
    const active = getActive();
    const onBreak = !!openBreak(active);
    const badge = $('statusBadge');
    badge.textContent = active ? (onBreak ? 'On Break' : 'Working') : 'Off Duty';
    badge.className = 'badge ' + (active ? (onBreak ? 'break' : 'on') : 'off');

    const inBtn = $('punchInBtn'), outBtn = $('punchOutBtn'), brBtn = $('breakBtn');
    inBtn.disabled = !!active || !!busyAction;
    outBtn.disabled = !active || !!busyAction;
    brBtn.disabled = !active || !!busyAction;
    setLabel(inBtn, busyAction === 'in' ? 'Locating…' : (active ? 'Punched In' : 'Punch In'));
    setLabel(outBtn, busyAction === 'out' ? 'Locating…' : 'Punch Out');
    setLabel(brBtn, onBreak ? 'End Break' : 'Start Break');
    inBtn.classList.toggle('is-busy', busyAction === 'in');
    outBtn.classList.toggle('is-busy', busyAction === 'out');
    brBtn.classList.toggle('on-break', onBreak);
    $('noGpsBtn').textContent = active ? 'Location not working? Punch out without GPS' : 'Location not working? Punch in without GPS';
    $('noGpsBtn').disabled = !!busyAction;

    const box = $('activeShiftBox');
    if (!active) {
      box.hidden = true;
      hideAway();
    } else {
      box.hidden = false;
      $('activeStart').textContent = fmtDateTime(active.timeIn);
      const loc = active.punchInLocation;
      $('activeAddress').textContent = loc ? locText(loc) : 'No GPS (marked on report)';
      const link = $('activeMapLink');
      const url = mapUrl(loc);
      link.hidden = !url;
      if (url) link.href = url;
    }
    renderLive();
  }

  function renderLive() {
    const active = getActive();
    const counter = $('liveCounter');
    const panel = document.querySelector('.clock-panel');
    if (active) {
      const e = autoEntry(active, Date.now());
      const onBreak = !!openBreak(active);
      counter.className = 'live-counter ' + (onBreak ? 'break' : 'on');
      if (panel) panel.dataset.state = onBreak ? 'break' : 'on';
      $('liveCounterLabel').textContent = onBreak ? 'On break' : 'Working';
      $('liveCounterTime').textContent = fmtTimer(e.workingMs);
      $('liveBreakTime').textContent = onBreak
        ? 'Break time is not counted. Tap End Break when you are back.'
        : 'Time worked on this shift. Breaks are not counted.';
      $('shiftFacts').hidden = false;
      $('factStarted').textContent = fmtTime(active.timeIn);
      $('factBreak').textContent = e.breakMs ? fmtTimer(e.breakMs) : 'None yet';
      $('factEarned').textContent = pay.hourlyRate > 0 ? '~' + money(cents(e.workingMs / HOUR_MS * pay.hourlyRate)) : 'Set your rate';
      $('activeBreakTime').textContent = fmtDur(e.breakMs);
      document.querySelectorAll('[data-live-working]').forEach(el => { el.textContent = fmtDur(e.workingMs); });
    } else {
      counter.className = 'live-counter off';
      if (panel) panel.dataset.state = 'off';
      $('liveCounterLabel').textContent = 'Off the clock';
      $('liveCounterTime').textContent = '0:00:00';
      $('liveBreakTime').textContent = 'Punch in when you start work. Your time, breaks and pay are tracked for you.';
      $('shiftFacts').hidden = true;
    }
    $('statToday').textContent = fmtDur(todayMs());
    $('statTodayHint').textContent = active ? 'Includes current shift' : 'Time worked today';
  }

  function syncRangeControls() {
    const p = getPeriod();
    document.querySelectorAll('[data-range="type"]').forEach(el => { el.value = range.type; });
    document.querySelectorAll('[data-range="weekStart"]').forEach(el => { el.value = String(range.weekStart); });
    document.querySelectorAll('[data-range="start"]').forEach(el => { el.value = toDateInput(p.start); });
    document.querySelectorAll('[data-range="end"]').forEach(el => { el.value = toDateInput(addDays(p.end, -1)); });
    document.querySelectorAll('[data-range-root]').forEach(el => el.classList.toggle('is-custom', range.type === 'custom'));
    document.querySelectorAll('[data-range-label]').forEach(el => { el.textContent = p.text; });
    document.querySelectorAll('[data-action="range-prev"], [data-action="range-next"]').forEach(el => { el.disabled = range.type === 'all'; });
  }

  function renderDashboard() {
    const sum = summarize(getPeriod());
    $('statPaidHours').textContent = fmtDur(sum.paidMs);
    const parts = [`${sum.counted.length} shift${sum.counted.length === 1 ? '' : 's'}`];
    if (sum.excludedCount) parts.push(`${sum.excludedCount} excluded`);
    $('statShiftCount').textContent = parts.join(' · ');
    $('statWages').textContent = money(sum.wages);
    $('statOvertime').textContent = sum.overtimeHours > 0 ? `${fmtHours(sum.overtimeHours)} h overtime` : (pay.hourlyRate > 0 ? `At ${money(pay.hourlyRate)}/hr` : 'Set your rate in Pay Setup');
    $('statTotal').textContent = money(sum.total);
    const adj = [];
    if (sum.tips) adj.push(`+${money(sum.tips)} tips`);
    if (sum.bonus) adj.push(`+${money(sum.bonus)} bonus`);
    if (sum.deductions) adj.push(`−${money(sum.deductions)} deductions`);
    $('statAdjustments').textContent = adj.length ? adj.join(' · ') : 'No tips, bonus or deductions added';
    const ps = $('payStatusText'), btn = $('recordPaymentBtn');
    if (!sum.counted.length) {
      ps.innerHTML = 'No finished shifts in this period yet.';
    } else if (!sum.unpaidCount) {
      ps.innerHTML = `<span class="paid-text">All paid</span> · you received ${money(sum.paidAmount)} for ${sum.paidCount} shift${sum.paidCount === 1 ? '' : 's'}`;
    } else {
      ps.innerHTML = `<span class="owed-text">${money(sum.unpaidAmount)} not paid yet</span> for ${sum.unpaidCount} shift${sum.unpaidCount === 1 ? '' : 's'}${sum.paidCount ? ` · ${money(sum.paidAmount)} already paid` : ''}`;
    }
    btn.disabled = !sum.unpaidCount;
    $('paidShiftsBtn').hidden = !sum.paidCount;
    renderLive();
  }

  function pillsFor(e) {
    const p = [];
    if (e.kind === 'manual') p.push('<span class="pill manual">Manual</span>');
    if (e.active) p.push('<span class="pill running">Running</span>');
    if (e.excluded) p.push('<span class="pill excluded">Excluded</span>');
    if (e.gps.length) p.push('<span class="pill gps">GPS issue</span>');
    if (e.edits.length) p.push(`<span class="pill edited">Edited${e.edits.length > 1 ? ' ×' + e.edits.length : ''}</span>`);
    if (!e.active && !e.excluded) p.push(e.paidOn ? '<span class="pill paid">Paid</span>' : '<span class="pill unpaid">Not paid</span>');
    return p.join('');
  }
  function locHtml(loc, emptyText) {
    if (!loc) return `<span class="muted">${escapeHtml(emptyText)}</span>`;
    const url = mapUrl(loc);
    const acc = Number.isFinite(Number(loc.accuracy)) ? ` <span class="muted">(±${Math.round(loc.accuracy)} m)</span>` : '';
    return `${escapeHtml(locText(loc))}${acc}${url ? ` · <a href="${escapeHtml(url)}" target="_blank" rel="noopener">Map ↗</a>` : ''}`;
  }

  function renderHistory() {
    const sum = summarize(getPeriod());
    const list = sum.entries.filter(e => historyFilter === 'all' || e.kind === historyFilter
      || (historyFilter === 'unpaid' && !e.active && !e.excluded && !e.paidOn)
      || (historyFilter === 'paid' && !e.active && !e.excluded && e.paidOn));
    const summary = $('historySummary');
    const countedHere = list.filter(e => !e.active && !e.excluded);
    const hrs = countedHere.reduce((s, e) => s + e.paidMs, 0);
    const amt = countedHere.reduce((s, e) => s + e.pay, 0);
    summary.textContent = `${sum.period.text} · ${list.length} shift${list.length === 1 ? '' : 's'} · ${fmtDur(hrs)} worked · ${money(amt)} earned (estimate)`;
    $('historyEmpty').hidden = list.length > 0;

    $('historyList').innerHTML = list.map(e => {
      const key = `${e.kind}:${e.id}`;
      const amount = e.active ? `<span data-live-working>${fmtDur(e.workingMs)}</span>` : money(e.excluded ? e.potentialPay : e.pay);
      const dur = e.active ? '<small>In progress</small>' : `<small>${fmtDur(e.paidMs)} worked</small>`;
      const rows = [];
      if (e.kind === 'auto') {
        const inIssue = e.gps.find(g => String(g.type || '').includes('punch_in'));
        const outIssue = e.gps.find(g => String(g.type || '').includes('punch_out'));
        rows.push(['In', locHtml(e.inLoc, inIssue ? 'No GPS — location unavailable' : '—')]);
        rows.push(['Out', e.active ? '<span class="muted">Still running</span>' : locHtml(e.outLoc, outIssue ? 'No GPS — location unavailable' : '—')]);
      } else {
        rows.push(['Employee', escapeHtml(e.employee || '—')]);
        rows.push(['Entered at', locHtml(e.inLoc, 'No location captured')]);
      }
      if (!e.active) {
        // Plain-language calculation so users can check every shift themselves.
        rows.push(['Time', `${fmtDur(e.grossMs)} on the clock${e.unpaidBreakMs ? ` − ${fmtDur(e.unpaidBreakMs)} unpaid break${e.autoDeducted ? ' (automatic)' : ''}` : ''} = <b>${fmtDur(e.paidMs)} worked</b>`]);
        if (e.breakMs && e.kind === 'auto') {
          rows.push(['Breaks', `${fmtDur(e.breakMs)} taken${e.paidBreakMs ? ` · ${fmtDur(e.paidBreakMs)} paid break` : ''}${e.unpaidBreakMs ? ` · ${fmtDur(e.unpaidBreakMs)} unpaid` : ''}`]);
        }
        if (e.excluded) {
          rows.push(['Pay', `Excluded from totals (would be ${money(e.potentialPay)})`]);
        } else if (pay.hourlyRate > 0) {
          rows.push(['Pay', e.overtimeHours > 0
            ? `${fmtDur(e.regularHours * HOUR_MS)} × ${money(pay.hourlyRate)}/h + ${fmtDur(e.overtimeHours * HOUR_MS)} overtime × ${money(cents(pay.hourlyRate * pay.overtimeMultiplier))}/h = <b>${money(e.pay)}</b>`
            : `${fmtDur(e.paidMs)} × ${money(pay.hourlyRate)}/h = <b>${money(e.pay)}</b>`]);
        } else {
          rows.push(['Pay', 'Set your hourly rate in Pay Setup to see pay.']);
        }
      } else if (e.breakMs) {
        rows.push(['Breaks', fmtDur(e.breakMs)]);
      }
      e.gps.forEach(g => {
        const where = String(g.type || '').includes('punch_in') ? 'Punch in' : 'Punch out';
        rows.push(['GPS', `${where}: location unavailable${g.userNote ? ' — ' + escapeHtml(g.userNote) : ''}`]);
      });
      e.away.forEach(a => rows.push(['Away', `${escapeHtml(a.reason || 'Reason')}${a.note ? ' — ' + escapeHtml(a.note) : ''}${a.distanceMeters ? ` (${Number(a.distanceMeters).toLocaleString()} m)` : ''}`]));
      if (e.notes) rows.push(['Notes', escapeHtml(e.notes)]);
      if (!e.active && !e.excluded) {
        const pmt = paymentFor(e.src);
        rows.push(['Payment', e.paidOn
          ? `<span class="paid-text">Paid on ${escapeHtml(fmtDate(e.paidOn + 'T12:00'))}</span>${pmt && pmt.amount ? ` · ${money(pmt.amount)} received${pmt.shifts.length > 1 ? ` for ${pmt.shifts.length} shifts` : ''}` : ''}${pmt && pmt.note ? ` · ${escapeHtml(pmt.note)}` : ''}`
          : '<span class="owed-text">Not paid yet</span>']);
      }
      if (e.edits.length) {
        const last = e.kind === 'auto' ? e.edits[0] : e.edits[e.edits.length - 1];
        const reason = e.kind === 'auto' ? last.note : last.reason;
        rows.push(['Last edit', `${escapeHtml(reason || 'Edited')} · ${fmtDateTime(last.editedAt)}`]);
      }
      return `<details class="shift-card kind-${e.kind}${e.excluded ? ' is-excluded' : ''}${e.active ? ' is-active' : ''}" data-key="${escapeHtml(key)}"${openCards.has(key) ? ' open' : ''}>
        <summary>
          <span class="shift-title">${escapeHtml(fmtDay(e.start))} ${pillsFor(e)}</span>
          <span class="shift-amount"><strong>${amount}</strong>${dur}</span>
          <span class="shift-sub">${escapeHtml(timeRange(e.start, e.end))}</span>
        </summary>
        <div class="shift-detail">
          ${rows.map(([k, v]) => `<div class="detail-row"><b>${k}</b><span>${v}</span></div>`).join('')}
          <div class="detail-actions">
            <button class="btn ghost btn-sm" type="button" data-action="${e.kind === 'auto' ? 'edit-shift' : 'edit-manual'}" data-id="${escapeHtml(e.id)}">Edit</button>
            ${e.active || e.excluded ? '' : (e.paidOn
              ? `<button class="btn ghost btn-sm" type="button" data-action="unmark-paid" data-key="${escapeHtml(key)}">Mark as not paid</button>`
              : `<button class="btn primary btn-sm" type="button" data-action="mark-paid" data-key="${escapeHtml(key)}">Mark as paid</button>`)}
          </div>
        </div>
      </details>`;
    }).join('');
    document.querySelectorAll('[data-history-filter]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.historyFilter === historyFilter)));
  }

  /* =========================================================
     Edit punch shift
     ========================================================= */
  let editingShiftId = null;
  function openEditShift(id) {
    const s = shifts.find(x => x.id === id);
    if (!s) { toast('Shift not found.', 'error'); return; }
    editingShiftId = id;
    $('editTimeIn').value = toLocalInput(s.timeIn);
    $('editTimeOut').value = s.timeOut ? toLocalInput(s.timeOut) : '';
    $('editNote').value = '';
    $('editShiftExclude').checked = isExcluded(s);
    openModal('editShiftModal', '#editTimeIn');
  }
  function saveShiftEdit() {
    const s = shifts.find(x => x.id === editingShiftId);
    if (!s) { closeModal('editShiftModal'); return; }
    // Inputs are minute-precision: keep the exact original timestamp when a field was not changed.
    const inVal = $('editTimeIn').value, outVal = $('editTimeOut').value;
    const newIn = inVal === toLocalInput(s.timeIn) ? s.timeIn : fromLocalInput(inVal);
    const newOut = !outVal ? null : (s.timeOut && outVal === toLocalInput(s.timeOut) ? s.timeOut : fromLocalInput(outVal));
    const note = str($('editNote').value).slice(0, 500);
    const excl = $('editShiftExclude').checked;
    const soon = Date.now() + 5 * 60000;
    if (!newIn) return showMessage('Enter a valid punch-in time.', 'Check the times');
    if ($('editTimeOut').value && !newOut) return showMessage('Enter a valid punch-out time, or leave it empty for a running shift.', 'Check the times');
    if ((newIn !== s.timeIn && new Date(newIn).getTime() > soon) || (newOut && newOut !== s.timeOut && new Date(newOut).getTime() > soon)) return showMessage('Times cannot be in the future.', 'Check the times');
    if (newOut && new Date(newOut) <= new Date(newIn)) return showMessage('Punch out must be after punch in.', 'Check the times');
    if (!newOut && shifts.some(x => x !== s && !x.timeOut)) return showMessage('Another shift is already running. Only one shift can be running at a time, so enter a punch-out time.', 'Check the times');
    const changed = newIn !== s.timeIn || newOut !== (s.timeOut || null) || excl !== isExcluded(s);
    if (!changed) { closeModal('editShiftModal'); return; }
    if (!note) { showMessage('Please enter a reason for this edit. It is shown on reports for transparency.', 'Reason required'); return; }
    const wasActive = !s.timeOut;
    s.editHistory = Array.isArray(s.editHistory) ? s.editHistory : [];
    s.editHistory.unshift({
      originalTimeIn: s.timeIn, originalTimeOut: s.timeOut || null, originalExcluded: isExcluded(s),
      newTimeIn: newIn, newTimeOut: newOut, newExcluded: excl, note, editedAt: new Date().toISOString()
    });
    s.timeIn = newIn;
    s.timeOut = newOut;
    s.excludeFromTotals = excl;
    s.excluded = excl;
    s.lastEditNote = note;
    s.lastEditedAt = s.editHistory[0].editedAt;
    if (newOut) { const b = openBreak(s); if (b) b.end = newOut; }
    saveShifts();
    closeModal('editShiftModal');
    if (wasActive !== !newOut) startAwayWatch();
    renderAll();
    toast('Shift updated');
  }
  async function deleteShift() {
    const s = shifts.find(x => x.id === editingShiftId);
    if (!s) return;
    const ok = await confirmAction({ title: 'Delete this shift?', text: `${fmtDay(s.timeIn)} · ${timeRange(s.timeIn, s.timeOut)}. This cannot be undone. Tip: use "Exclude from totals" to keep a visible record instead.`, okText: 'Delete Shift' });
    if (!ok) return;
    shifts = shifts.filter(x => x !== s);
    saveShifts();
    closeModal('editShiftModal');
    startAwayWatch();
    renderAll();
    toast('Shift deleted');
  }

  /* =========================================================
     Manual shifts (new + edit)
     ========================================================= */
  /** Day + start time + end time → exact start/end. An end time earlier than the start time means the shift ends the next day. */
  function manualTimes() {
    const date = $('manualDate').value, st = ($('manualStartTime').value || '').slice(0, 5), et = ($('manualEndTime').value || '').slice(0, 5);
    if (!parseDateInput(date) || !/^\d{2}:\d{2}$/.test(st) || !/^\d{2}:\d{2}$/.test(et)) return null;
    const overnight = et < st;
    const endDate = overnight ? toDateInput(addDays(parseDateInput(date), 1)) : date;
    const startLocal = `${date}T${st}`, endLocal = `${endDate}T${et}`;
    return { startLocal, endLocal, start: fromLocalInput(startLocal), end: fromLocalInput(endLocal), overnight };
  }
  function setManualTimes(startIso, endIso) {
    const s = toLocalInput(startIso), e = toLocalInput(endIso);
    $('manualDate').value = s.slice(0, 10);
    $('manualStartTime').value = s.slice(11, 16);
    $('manualEndTime').value = e.slice(11, 16);
  }

  function openManual(id) {
    const m = id ? manual.shifts.find(x => x.id === id) : null;
    if (id && !m) { toast('Manual shift not found.', 'error'); return; }
    manualEdit = { id: m ? m.id : null, location: m ? (m.manualPunchInLocation || null) : null, capturing: false };
    $('manualTitle').textContent = m ? 'Edit Shift' : 'Add a Shift';
    $('manualEmployee').value = m ? str(m.employee) : profile.employeeName;
    if (m) {
      setManualTimes(m.startTime, m.endTime);
    } else {
      // Default: today's date, an 8-hour shift ending now (rounded to 5 minutes).
      // Early in the morning (before 8 AM) the times wrap past midnight, but the date stays today.
      const end = new Date(); end.setSeconds(0, 0); end.setMinutes(end.getMinutes() - (end.getMinutes() % 5));
      setManualTimes(new Date(end.getTime() - 8 * HOUR_MS).toISOString(), end.toISOString());
      $('manualDate').value = toDateInput(new Date());
    }
    $('manualModal').querySelector('.more-options').open = !!m && (isExcluded(m) || str(m.employee) !== profile.employeeName);
    setManualBreak(m ? m.unpaidBreakMinutes : pay.unpaidBreakMinutes);
    $('manualNotes').value = m ? multiline(m.notes) : '';
    $('manualExclude').checked = m ? isExcluded(m) : false;
    $('manualReason').value = '';
    $('manualReasonField').hidden = !m;
    $('manualDeleteBtn').hidden = !m;
    updateManualDuration();
    renderManualLocation();
    openModal('manualModal', '#manualStartTime');
    if (!m) captureManualLocation(true);
  }
  // Break: a <select> of common lengths plus "Custom…", which shows a minutes box.
  function setManualBreak(min) {
    const sel = $('manualBreak');
    const v = String(Math.round(clampNum(min, 0, 1440, 0)));
    const preset = [...sel.options].some(o => o.value === v);
    sel.value = preset ? v : 'custom';
    $('manualBreakCustom').value = preset ? '' : v;
    syncManualBreakCustom(false);
  }
  function syncManualBreakCustom(focus) {
    const custom = $('manualBreak').value === 'custom';
    $('manualBreakCustomField').hidden = !custom;
    if (custom && focus) $('manualBreakCustom').focus();
  }
  function manualBreakMinutes() {
    const sel = $('manualBreak').value;
    return Math.round(clampNum(sel === 'custom' ? $('manualBreakCustom').value : sel, 0, 1440, 0));
  }
  function updateManualDuration() {
    const t = manualTimes();
    const out = $('manualDuration'), span = $('manualSpan');
    const brkMin = manualBreakMinutes();
    if (!t) { out.textContent = '—'; span.textContent = 'Choose the date and times.'; return; }
    const gross = new Date(t.end) - new Date(t.start);
    if (gross <= 0) { out.textContent = '—'; span.textContent = 'End time must be different from start time.'; return; }
    const brk = Math.min(gross, brkMin * 60000);
    out.textContent = fmtDur(gross - brk);
    const rate = pay.hourlyRate > 0 ? ` · about ${money(cents((gross - brk) / HOUR_MS * pay.hourlyRate))}` : '';
    span.textContent = `${fmtTime(t.start)} – ${fmtTime(t.end)}${t.overnight ? ' (ends next day)' : ''}${brk ? ` · ${fmtDur(brk)} break` : ''}${rate}`;
  }
  function renderManualLocation() {
    const box = $('manualLocationStatus');
    const wrap = box.closest('.location-box');
    if (manualEdit.capturing) { box.textContent = 'Detecting current location…'; wrap.classList.remove('ok'); return; }
    if (manualEdit.location) { box.textContent = locText(manualEdit.location); wrap.classList.add('ok'); }
    else { box.textContent = 'Not captured (optional)'; wrap.classList.remove('ok'); }
  }
  async function captureManualLocation(silent) {
    if (manualEdit.capturing) return;
    manualEdit.capturing = true;
    renderManualLocation();
    const forId = manualEdit.id;
    try {
      const loc = await captureLocation();
      if (manualEdit.id !== forId || $('manualModal').hidden) return;
      manualEdit.location = loc;
      if (!silent) toast('Location captured');
    } catch (err) {
      if (!silent) showMessage(err.message, 'Location unavailable', 'warning');
    } finally {
      manualEdit.capturing = false;
      if (!$('manualModal').hidden) renderManualLocation();
    }
  }
  function saveManual() {
    const employee = str($('manualEmployee').value).slice(0, 120) || profile.employeeName || 'Employee';
    const original = manualEdit.id ? manual.shifts.find(x => x.id === manualEdit.id) : null;
    const times = manualTimes();
    // Inputs are minute-precision: keep the exact original timestamp when a value was not changed.
    const start = !times ? null : (original && times.startLocal === toLocalInput(original.startTime) ? original.startTime : times.start);
    const end = !times ? null : (original && times.endLocal === toLocalInput(original.endTime) ? original.endTime : times.end);
    const brk = manualBreakMinutes();
    const notes = multiline($('manualNotes').value).slice(0, 1000);
    const excl = $('manualExclude').checked;
    if (!start || !end) return showMessage('Choose the day, the start time and the end time.', 'Check the times');
    const gross = new Date(end) - new Date(start);
    if (gross <= 0) return showMessage('The end time must be different from the start time.', 'Check the times');
    if (gross > 24 * HOUR_MS) return showMessage('A single shift cannot be longer than 24 hours. Split it into separate shifts.', 'Check the times');
    if (brk * 60000 >= gross) return showMessage('The unpaid break must be shorter than the shift.', 'Check the break');
    if ((!original || end !== original.endTime) && new Date(end).getTime() > Date.now() + 5 * 60000) return showMessage('Manual shifts cannot end in the future.', 'Check the times');

    if (!manualEdit.id) {
      manual.shifts.unshift({
        id: 'manual_shift_' + uid(), type: 'manual-working-shift', employee,
        startTime: start, endTime: end, unpaidBreakMinutes: brk, totalHours: (gross - brk * 60000) / HOUR_MS,
        notes, manualPunchInLocation: manualEdit.location, manualPunchOutLocation: manualEdit.location,
        excluded: excl, excludeFromTotals: excl, edits: [], createdAt: new Date().toISOString()
      });
      persistManual();
      closeModal('manualModal');
      renderAll();
      toast('Manual shift saved');
      return;
    }
    const m = manual.shifts.find(x => x.id === manualEdit.id);
    if (!m) { closeModal('manualModal'); return; }
    const reason = str($('manualReason').value).slice(0, 500);
    const changed = m.startTime !== start || m.endTime !== end || clampNum(m.unpaidBreakMinutes, 0, 1440, 0) !== brk
      || multiline(m.notes) !== notes || isExcluded(m) !== excl || str(m.employee) !== employee
      || (m.manualPunchInLocation || null) !== (manualEdit.location || null);
    if (!changed) { closeModal('manualModal'); return; }
    if (!reason) return showMessage('Please enter a reason for this edit. It is shown on reports for transparency.', 'Reason required');
    m.edits.push({
      originalStartTime: m.startTime, editedStartTime: start,
      originalEndTime: m.endTime, editedEndTime: end,
      originalNotes: m.notes || '', editedNotes: notes,
      originalExcluded: isExcluded(m), editedExcluded: excl,
      originalUnpaidBreakMinutes: clampNum(m.unpaidBreakMinutes, 0, 1440, 0), editedUnpaidBreakMinutes: brk,
      originalManualPunchInLocation: m.manualPunchInLocation || null, editedManualPunchInLocation: manualEdit.location || null,
      editedBy: profile.employeeName || employee, editedAt: new Date().toISOString(), reason
    });
    Object.assign(m, {
      employee, startTime: start, endTime: end, unpaidBreakMinutes: brk, notes,
      totalHours: (gross - brk * 60000) / HOUR_MS,
      manualPunchInLocation: manualEdit.location, manualPunchOutLocation: manualEdit.location,
      excluded: excl, excludeFromTotals: excl, updatedAt: new Date().toISOString()
    });
    persistManual();
    closeModal('manualModal');
    renderAll();
    toast('Manual shift updated');
  }
  async function deleteManual() {
    const m = manual.shifts.find(x => x.id === manualEdit.id);
    if (!m) return;
    const ok = await confirmAction({ title: 'Delete this manual shift?', text: `${fmtDay(m.startTime)} · ${timeRange(m.startTime, m.endTime)}. This cannot be undone. Tip: use "Exclude from totals" to keep a visible record instead.`, okText: 'Delete Shift' });
    if (!ok) return;
    manual.shifts = manual.shifts.filter(x => x !== m);
    persistManual();
    closeModal('manualModal');
    renderAll();
    toast('Manual shift deleted');
  }

  /* =========================================================
     Setup modals
     ========================================================= */
  function openReportSetup() {
    $('employeeName').value = profile.employeeName;
    $('storeName').value = profile.storeName;
    $('storeAddress').value = profile.storeAddress;
    $('addressSearchInput').value = '';
    $('addressResults').hidden = true;
    $('storeAddressStatus').textContent = 'Address search by OpenStreetMap Nominatim.';
    $('enableAwayWatch').checked = settings.enableAwayWatch;
    $('workRadiusMeters').value = String(settings.workRadiusMeters);
    pendingLogo = { ...logo };
    renderLogoChoice();
    openModal('reportSetupModal', '#employeeName');
  }
  let pendingLogo = null;
  function renderLogoChoice() {
    const l = pendingLogo || logo;
    document.querySelectorAll('input[name="logoMode"]').forEach(r => { r.checked = r.value === l.mode; });
    $('reportLogoPreview').src = logoSrc(l, str($('storeName').value) || profile.storeName);
  }
  function saveReportSetup() {
    profile.employeeName = str($('employeeName').value).slice(0, 120);
    profile.storeName = str($('storeName').value).slice(0, 120);
    profile.storeAddress = str($('storeAddress').value).slice(0, 300);
    settings.enableAwayWatch = $('enableAwayWatch').checked;
    settings.workRadiusMeters = Math.round(clampNum($('workRadiusMeters').value, 50, 5000, 250));
    if (pendingLogo) logo = { ...pendingLogo };
    if (logo.mode === 'custom' && !logo.customDataUrl) logo.mode = 'app';
    saveProfile(); saveSettings(); saveLogo();
    closeModal('reportSetupModal');
    startAwayWatch();
    renderAll();
    toast('Report setup saved');
  }
  async function searchAddress() {
    const q = str($('addressSearchInput').value);
    const results = $('addressResults');
    if (q.length < 4) { $('storeAddressStatus').textContent = 'Type at least 4 characters, then tap Search.'; return; }
    $('storeAddressStatus').textContent = 'Searching…';
    results.hidden = true;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('search failed');
      const data = await res.json();
      if (!Array.isArray(data) || !data.length) { $('storeAddressStatus').textContent = 'No address found. Try adding the city or ZIP code.'; return; }
      results.innerHTML = data.map(item => `<button type="button" data-address="${escapeHtml(str(item.display_name))}">${escapeHtml(str(item.display_name))}</button>`).join('');
      results.hidden = false;
      $('storeAddressStatus').textContent = 'Tap an address to use it.';
    } catch {
      $('storeAddressStatus').textContent = 'Address search is unavailable right now (check your connection). You can type the address directly.';
    }
  }
  async function storeFromGps() {
    $('storeAddressStatus').textContent = 'Detecting your current address…';
    try {
      const loc = await captureLocation();
      const addr = /address unavailable/i.test(loc.address) ? coordText(loc) : loc.address;
      $('storeAddress').value = addr;
      $('storeAddressStatus').textContent = 'Current GPS address added. Tap Save to keep it.';
    } catch (err) {
      $('storeAddressStatus').textContent = 'Location unavailable.';
      showMessage(err.message, 'Location unavailable', 'warning');
    }
  }
  function badgeSvg(name) {
    const label = str(name || 'Store').slice(0, 26) || 'Store';
    const initials = (label.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2) || 'S').toUpperCase();
    const xml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
    const short = label.length > 14 ? label.slice(0, 13) + '…' : label;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" rx="24" fill="#0f172a"/><circle cx="80" cy="66" r="40" fill="#1565d8"/><text x="80" y="80" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="36" font-weight="700" fill="#ffffff">${xml(initials)}</text><text x="80" y="136" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#e2e8f0">${xml(short)}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  function logoSrc(l = logo, storeName = profile.storeName) {
    if (l.mode === 'badge') return badgeSvg(storeName || 'Store');
    if (l.mode === 'custom' && l.customDataUrl) return l.customDataUrl;
    return APP_LOGO;
  }
  function downscaleImage(file, max = 400) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const r = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
          const w = Math.max(1, Math.round((img.naturalWidth || max) * r));
          const h = Math.max(1, Math.round((img.naturalHeight || max) * r));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL('image/png'));
        } catch (err) { reject(err); } finally { URL.revokeObjectURL(url); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be read. Please use a PNG or JPG file.')); };
      img.src = url;
    });
  }
  async function handleLogoUpload(ev) {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { showMessage('Please choose an image file (PNG or JPG).', 'Logo upload'); return; }
    if (file.size > 15 * 1024 * 1024) { showMessage('That image is larger than 15 MB. Please choose a smaller image.', 'Logo upload'); return; }
    try {
      const dataUrl = await downscaleImage(file);
      pendingLogo = { mode: 'custom', customDataUrl: dataUrl, customName: str(file.name).replace(/\.[^.]+$/, '') };
      renderLogoChoice();
      toast('Logo ready · tap Save to keep it');
    } catch (err) {
      showMessage(err.message || 'The logo could not be loaded.', 'Logo upload', 'error');
    }
  }

  function openPaySetup() {
    $('hourlyRate').value = pay.hourlyRate ? String(pay.hourlyRate) : '';
    $('showRateOnReport').checked = pay.showRateOnReport;
    $('overtimeThreshold').value = String(pay.overtimeThreshold);
    $('overtimeMultiplier').value = String(pay.overtimeMultiplier);
    $('paidBreakMinutes').value = String(pay.paidBreakMinutes);
    $('unpaidBreakMinutes').value = String(pay.unpaidBreakMinutes);
    $('tipsAmount').value = pay.tipsAmount ? String(pay.tipsAmount) : '';
    $('extraPayAmount').value = pay.extraPayAmount ? String(pay.extraPayAmount) : '';
    $('deductionAmount').value = pay.deductionAmount ? String(pay.deductionAmount) : '';
    $('showPayBreakdownOnReport').checked = pay.showPayBreakdownOnReport;
    openModal('paySetupModal', '#hourlyRate');
  }
  function savePaySetup() {
    const round2 = n => Math.round(n * 100) / 100;
    pay = {
      hourlyRate: round2(clampNum($('hourlyRate').value, 0, 100000, 0)),
      showRateOnReport: $('showRateOnReport').checked,
      overtimeThreshold: clampNum($('overtimeThreshold').value, 0, 168, 40),
      overtimeMultiplier: clampNum($('overtimeMultiplier').value, 1, 10, 1.5),
      paidBreakMinutes: Math.round(clampNum($('paidBreakMinutes').value, 0, 600, 0)),
      unpaidBreakMinutes: Math.round(clampNum($('unpaidBreakMinutes').value, 0, 600, 0)),
      tipsAmount: round2(clampNum($('tipsAmount').value, 0, 1e7, 0)),
      extraPayAmount: round2(clampNum($('extraPayAmount').value, 0, 1e7, 0)),
      deductionAmount: round2(clampNum($('deductionAmount').value, 0, 1e7, 0)),
      showPayBreakdownOnReport: $('showPayBreakdownOnReport').checked
    };
    savePay();
    closeModal('paySetupModal');
    renderAll();
    toast('Pay setup saved');
  }

  /* =========================================================
     Report
     ========================================================= */
  const REPORT_COLUMNS = [
    ['#', 4], ['Date', 9], ['Type', 7], ['Time', 12], ['Location', 25], ['Break', 7], ['Hours', 7], ['Pay', 8], ['Notes', 21]
  ];

  function reportNotes(e) {
    const n = [];
    if (e.excluded) n.push('<span class="r-pill excluded">Excluded</span>');
    e.gps.forEach(g => {
      const where = String(g.type || '').includes('punch_in') ? 'in' : 'out';
      n.push(`<span class="r-pill gps">GPS issue (${where})</span>${g.userNote ? `<span class="r-note">${escapeHtml(g.userNote)}</span>` : ''}`);
    });
    if (e.overtimeHours > 0) n.push(`<span class="r-note">Incl. ${fmtHours(e.overtimeHours)} h overtime</span>`);
    if (e.autoDeducted) n.push(`<span class="r-note">Automatic unpaid break</span>`);
    e.away.forEach(a => n.push(`<span class="r-note">Away: ${escapeHtml(a.reason || '')}${a.note ? ' — ' + escapeHtml(a.note) : ''}</span>`));
    if (e.notes) n.push(`<span class="r-note">${escapeHtml(e.notes)}</span>`);
    if (e.edits.length) n.push(`<span class="r-note">Edited ${e.edits.length}× (see edit history)</span>`);
    if (!e.excluded) n.push(e.paidOn ? `<span class="r-pill paid">Paid ${escapeHtml(fmtDate(e.paidOn + 'T12:00'))}</span>` : '<span class="r-pill unpaid">Not paid</span>');
    return n.join(' ') || '—';
  }
  function reportLoc(label, loc, emptyText) {
    if (!loc) return `<span class="r-loc"><b>${label}</b>${escapeHtml(emptyText)}</span>`;
    const url = mapUrl(loc);
    return `<span class="r-loc"><b>${label}</b>${escapeHtml(locText(loc))}${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Map</a>` : ''}</span>`;
  }

  /** Edit-history lines for a report (punch and manual shifts), oldest first. */
  function collectEdits(rows) {
    const edits = [];
    rows.forEach(e => {
      if (e.kind === 'auto') {
        e.edits.forEach(ed => edits.push({
          when: ed.editedAt, shift: fmtDate(e.start), type: 'Punch',
          change: `${fmtDateTime(ed.originalTimeIn)} – ${ed.originalTimeOut ? fmtDateTime(ed.originalTimeOut) : 'running'}${ed.newTimeIn ? ` → ${fmtDateTime(ed.newTimeIn)} – ${ed.newTimeOut ? fmtDateTime(ed.newTimeOut) : 'running'}` : ''}${ed.originalExcluded !== ed.newExcluded && ed.newExcluded != null ? (ed.newExcluded ? ' · excluded' : ' · included') : ''}`,
          reason: ed.note || 'Time adjusted'
        }));
      } else {
        e.edits.forEach(ed => edits.push({
          when: ed.editedAt, shift: fmtDate(e.start), type: 'Manual',
          change: `${fmtDateTime(ed.originalStartTime)} – ${fmtDateTime(ed.originalEndTime)} → ${fmtDateTime(ed.editedStartTime)} – ${fmtDateTime(ed.editedEndTime)}${ed.originalExcluded !== ed.editedExcluded && ed.editedExcluded != null ? (ed.editedExcluded ? ' · excluded' : ' · included') : ''}`,
          reason: ed.reason || 'No reason provided'
        }));
      }
    });
    edits.sort((a, b) => new Date(a.when) - new Date(b.when));
    return edits;
  }

  function buildReportHtml(sum, logoUrl, footerLogoUrl) {
    const p = sum.period;
    const rows = sum.entries.filter(e => !e.active).slice().sort((a, b) => a.start - b.start);
    const rowsHtml = rows.map((e, i) => {
      let location;
      if (e.kind === 'auto') {
        const inIssue = e.gps.some(g => String(g.type || '').includes('punch_in'));
        const outIssue = e.gps.some(g => String(g.type || '').includes('punch_out'));
        location = reportLoc('IN', e.inLoc, inIssue ? 'No GPS saved' : '—') + reportLoc('OUT', e.outLoc, outIssue ? 'No GPS saved' : '—');
      } else {
        location = `<span class="r-loc"><b>BY</b>${escapeHtml(e.employee || '—')}</span>` + reportLoc('AT', e.inLoc, 'No location captured');
      }
      const strike = e.excluded ? ' class="r-strike"' : '';
      return `<tr class="${e.excluded ? 'r-excluded' : ''}">
        <td data-label="#" class="num">${i + 1}</td>
        <td data-label="Date">${escapeHtml(fmtDate(e.start))}</td>
        <td data-label="Type"><span class="r-pill ${e.kind}">${e.kind === 'auto' ? 'Punch' : 'Manual'}</span></td>
        <td data-label="Time"><span${strike}>${escapeHtml(timeRange(e.start, e.end))}</span></td>
        <td data-label="Location">${location}</td>
        <td data-label="Break" class="num">${e.unpaidBreakMs || e.paidBreakMs ? fmtDur(e.unpaidBreakMs + e.paidBreakMs) : '—'}</td>
        <td data-label="Hours" class="num"><span${strike}>${fmtHours(e.paidMs / HOUR_MS)}</span></td>
        <td data-label="Pay" class="num">${e.excluded ? `<span class="r-strike">${money(e.potentialPay)}</span><br>${money(0)}` : money(e.pay)}</td>
        <td data-label="Notes">${reportNotes(e)}</td>
      </tr>`;
    }).join('') || `<tr><td class="r-empty" colspan="${REPORT_COLUMNS.length}">No completed shifts in this period.</td></tr>`;

    const edits = collectEdits(rows);

    const running = sum.entries.filter(e => e.active);
    const meta = [
      ['Employee', profile.employeeName || 'Not set'],
      ['Store', profile.storeName || '—'],
      ['Address', profile.storeAddress || 'Not set'],
      ['Period', `${p.label} · ${p.text}`],
      ['Generated', fmtDateTime(new Date())]
    ];
    if (pay.showRateOnReport) meta.push(['Hourly rate', `${money(pay.hourlyRate)}/hr`]);

    const breakdown = pay.showPayBreakdownOnReport ? `
      <div class="r-section">
        <h3>Pay Breakdown</h3>
        <div class="r-breakdown">
          <div><span>Regular hours</span><strong>${fmtHours(sum.regularHours)}</strong></div>
          <div><span>Regular pay</span><strong>${money(sum.regularPay)}</strong></div>
          <div><span>Overtime hours${pay.overtimeThreshold > 0 ? ` (after ${fmtHours(pay.overtimeThreshold).replace(/\.00$/, '')} h/week)` : ''}</span><strong>${fmtHours(sum.overtimeHours)}</strong></div>
          <div><span>Overtime pay (${pay.overtimeMultiplier}×)</span><strong>${money(sum.overtimePay)}</strong></div>
          <div><span>Paid breaks</span><strong>${fmtDur(sum.paidBreakMs)}</strong></div>
          <div><span>Unpaid breaks</span><strong>${fmtDur(sum.unpaidBreakMs)}</strong></div>
          <div><span>Estimated wages</span><strong>${money(sum.wages)}</strong></div>
          <div><span>Tips</span><strong>${money(sum.tips)}</strong></div>
          <div><span>Extra pay / bonus</span><strong>${money(sum.bonus)}</strong></div>
          <div><span>Deductions</span><strong>${sum.deductions ? '−' : ''}${money(sum.deductions)}</strong></div>
          <div class="r-total"><span>Estimated total</span><strong>${money(sum.total)}</strong></div>
          <div><span>Time on the clock</span><strong>${fmtDur(sum.grossMs)}</strong></div>
        </div>
      </div>` : '';

    const colgroup = REPORT_COLUMNS.map(([, w], i) => `<col style="width:${columnPx ? columnPx[i] + 'px' : w + '%'}">`).join('');
    const tableStyle = columnPx ? ` style="width:${columnPx.reduce((a, b) => a + b, 0)}px"` : '';

    return `<article class="work-report">
      <header class="r-head">
        <div class="r-brand">
          <img src="${escapeHtml(logoUrl)}" alt="Report logo">
          <div><h2>Work Report</h2><p>${escapeHtml(p.text)}</p></div>
        </div>
        <dl class="r-meta">${meta.map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>
      </header>

      <div class="r-tiles">
        <div class="r-tile"><span>Hours worked</span><strong>${fmtHours(sum.paidMs / HOUR_MS)}</strong><small>${fmtDur(sum.paidMs)}</small></div>
        <div class="r-tile"><span>Shifts counted</span><strong>${sum.counted.length}</strong><small>${sum.autoCount} punch · ${sum.manualCount} manual${sum.excludedCount ? ` · ${sum.excludedCount} excluded` : ''}</small></div>
        <div class="r-tile"><span>Estimated wages</span><strong>${money(sum.wages)}</strong><small>${sum.overtimeHours > 0 ? `incl. ${fmtHours(sum.overtimeHours)} h overtime` : 'No overtime'}</small></div>
        <div class="r-tile ${sum.unpaidCount ? 'owed' : ''}"><span>Payment status</span><strong>${sum.counted.length && !sum.unpaidCount ? 'All paid' : money(sum.unpaidAmount)}</strong><small>${sum.unpaidCount ? `Owed for ${sum.unpaidCount} shift${sum.unpaidCount === 1 ? '' : 's'} · ` : ''}${money(sum.paidAmount)} paid</small></div>
        <div class="r-tile accent"><span>Estimated total</span><strong>${money(sum.total)}</strong><small>Wages + tips + bonus − deductions</small></div>
      </div>

      ${breakdown}

      <div class="r-section">
        <h3>Shift Details</h3>
        <div class="r-table-wrap">
          <table class="r-table"${tableStyle}>
            <colgroup>${colgroup}</colgroup>
            <thead><tr>${REPORT_COLUMNS.map(([h]) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        ${running.length ? `<p class="r-note">${running.length} running shift${running.length > 1 ? 's are' : ' is'} not included until punched out.</p>` : ''}
      </div>

      ${edits.length ? `<div class="r-section">
        <h3>Edit History</h3>
        <table class="r-edits">
          <thead><tr><th>Edited</th><th>Shift</th><th>Type</th><th>Change</th><th>Reason</th></tr></thead>
          <tbody>${edits.map(ed => `<tr><td>${escapeHtml(fmtDateTime(ed.when))}</td><td>${escapeHtml(ed.shift)}</td><td>${ed.type}</td><td>${escapeHtml(ed.change)}</td><td>${escapeHtml(ed.reason)}</td></tr>`).join('')}</tbody>
        </table>
      </div>` : ''}

      <div class="r-sign">
        <div><span>Employee signature &amp; date</span></div>
        <div><span>Verified by &amp; date</span></div>
      </div>

      <footer class="r-foot">
        <img src="${escapeHtml(footerLogoUrl)}" alt="">
        <span>Generated with GPS Work Log Lite · Developed by ${DEVELOPER}</span>
      </footer>
      <p class="r-disclaimer">Pay amounts are estimates based on the settings entered in the app and are not an official payroll record.</p>
    </article>`;
  }

  function openReport() {
    closeSidebar();
    renderReport();
    openModal('reportModal');
  }
  function renderReport() {
    const preview = $('reportPreview');
    const scroll = preview.scrollTop;
    preview.innerHTML = buildReportHtml(summarize(getPeriod()), logoSrc(), FOOTER_LOGO);
    preview.scrollTop = scroll;
    attachColumnResizers();
  }
  function attachColumnResizers() {
    const table = $('reportPreview').querySelector('.r-table');
    if (!table || window.matchMedia('(max-width: 719px)').matches) return;
    const cols = [...table.querySelectorAll('col')];
    const ths = [...table.querySelectorAll('thead th')];
    const toPx = () => {
      if (columnPx) return;
      columnPx = ths.map(th => Math.round(th.getBoundingClientRect().width));
      applyPx();
    };
    const applyPx = () => {
      cols.forEach((c, i) => { c.style.width = columnPx[i] + 'px'; });
      table.style.width = columnPx.reduce((a, b) => a + b, 0) + 'px';
    };
    ths.forEach((th, i) => {
      const handle = document.createElement('span');
      handle.className = 'r-col-resizer r-no-print';
      handle.setAttribute('aria-hidden', 'true');
      handle.addEventListener('pointerdown', ev => {
        ev.preventDefault();
        toPx();
        const startX = ev.clientX, startW = columnPx[i];
        try { handle.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
        table.classList.add('r-resizing');
        const move = e2 => { columnPx[i] = Math.max(36, Math.round(startW + e2.clientX - startX)); applyPx(); };
        const up = () => {
          table.classList.remove('r-resizing');
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      });
      th.appendChild(handle);
    });
  }
  function resetColumns() { columnPx = null; renderReport(); toast('Columns reset'); }

  /** Converts pixel column widths to percentages so a printed page always fits. */
  function columnsToPercent(root) {
    const table = root.querySelector('.r-table');
    if (!table || !columnPx) return;
    const total = columnPx.reduce((a, b) => a + b, 0);
    table.querySelectorAll('col').forEach((c, i) => { c.style.width = (columnPx[i] / total * 100).toFixed(3) + '%'; });
    table.style.width = '100%';
  }
  function preparePrint() {
    if ($('reportModal').hidden) return;
    columnsToPercent($('reportPreview'));
    document.body.classList.add('printing-report');
  }
  function finishPrint() {
    if (!document.body.classList.contains('printing-report')) return;
    document.body.classList.remove('printing-report');
    if (!$('reportModal').hidden) renderReport();
  }
  function printReport() {
    preparePrint();
    if (IOS_APP) { nativePrintActive = true; nativePost({ action: 'print', jobName: 'GPS Work Log Report' }); return; } // native calls afterPrint()
    setTimeout(() => {
      try { window.print(); } catch { finishPrint(); showMessage('Printing is not available in this browser. Use Download HTML instead.', 'Print'); }
    }, 60);
  }
  // While the native iOS print sheet is open, WebKit may fire its own afterprint early; keep the print layout until iOS reports it closed.
  let nativePrintActive = false;
  window.__worklogNative = {
    afterPrint: () => { nativePrintActive = false; finishPrint(); },
    onNotificationPermission: granted => {
      if (granted) {
        toast('Notifications are on');
        sendNotification('Notifications are on', 'You will be alerted if you move away from your work location during a shift.');
      } else {
        showMessage('Notifications are off. To turn them on, open the iPhone Settings app → Work Log → Notifications.', 'Notifications', 'warning');
      }
    }
  };
  window.addEventListener('beforeprint', preparePrint);
  window.addEventListener('afterprint', () => { if (!nativePrintActive) finishPrint(); });
  async function toDataUrl(url) {
    if (url.startsWith('data:')) return url;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      return await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
    } catch { return new URL(url, location.href).href; }
  }
  async function standaloneReportHtml() {
    const sum = summarize(getPeriod());
    const [logoData, footerData] = await Promise.all([toDataUrl(logoSrc()), toDataUrl(FOOTER_LOGO)]);
    const holder = document.createElement('div');
    holder.innerHTML = buildReportHtml(sum, logoData, footerData);
    columnsToPercent(holder);
    let css = '';
    try { const res = await fetch('report.css'); if (res.ok) css = await res.text(); } catch { /* offline file:// */ }
    const cssTag = css ? `<style>${css}</style>` : `<link rel="stylesheet" href="${escapeHtml(new URL('report.css', location.href).href)}">`;
    const title = `Work Report ${toDateInput(sum.period.start)} to ${toDateInput(addDays(sum.period.end, -1))}`;
    return {
      title,
      fileName: `work-report_${toDateInput(sum.period.start)}_to_${toDateInput(addDays(sum.period.end, -1))}.html`,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>${cssTag}<style>body{margin:0;padding:16px;background:#e9eef4}@media print{body{padding:0;background:#fff}}</style></head><body>${holder.innerHTML}</body></html>`
    };
  }
  async function downloadReport() {
    try {
      const r = await standaloneReportHtml();
      await saveFile(r.fileName, r.html, 'text/html');
    } catch { showMessage('The report could not be downloaded.', 'Download', 'error'); }
  }
  async function shareReport() {
    const text = summaryText();
    try {
      const r = await buildReportPdf();
      if (IOS_APP) { nativePost({ action: 'share', text, name: r.fileName, mime: 'application/pdf', content: bytesToBase64(r.bytes), encoding: 'base64' }); return; }
      const file = typeof File === 'function' ? new File([r.bytes], r.fileName, { type: 'application/pdf' }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: r.title, text, files: [file] });
        return;
      }
      if (navigator.share) { await navigator.share({ title: r.title, text }); return; }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
    await copyText(text, 'Report summary copied');
  }


  /* =========================================================
     PDF export: a real PDF file built inside the app (vector text, no libraries).
     Works offline and identically on Android, iPhone/iPad and desktop.
     Letter landscape; one month (up to ~31 shifts) fits on one page; longer ranges
     continue with a repeated table header and "Page X of Y".
     ========================================================= */
  const PDF = { W: 792, H: 612, M: 28 };
  // Helvetica / Helvetica-Bold advance widths (1/1000 em) for ASCII 32–126 (standard AFM metrics).
  const HELV_W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const HELV_B_W = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  const WIN_ANSI = { '\u2013': 0x96, '\u2014': 0x97, '\u2022': 0x95, '\u2026': 0x85, '\u2018': 0x91, '\u2019': 0x92, '\u201C': 0x93, '\u201D': 0x94, '\u20AC': 0x80, '\u00A0': 0x20, '\u2212': 0x2D };
  function pdfCodes(text) {
    const out = [];
    for (const ch of String(text == null ? '' : text)) {
      if (WIN_ANSI[ch] != null) { out.push(WIN_ANSI[ch]); continue; }
      if (ch === '\u2192') { out.push(0x2D, 0x3E); continue; }
      const c = ch.codePointAt(0);
      out.push(c >= 32 && c < 256 && !(c >= 127 && c < 160) ? c : 0x3F);
    }
    return out;
  }
  function pdfCodeWidth(c, bold) {
    if (c >= 32 && c <= 126) return (bold ? HELV_B_W : HELV_W)[c - 32];
    if (c === 0x97 || c === 0x85) return 1000;
    if (c === 0x95) return 350;
    if (c === 0xB7 || c === 0x91 || c === 0x92) return 278;
    return 556;
  }
  function pdfWidth(codes, size, bold) { let w = 0; for (const c of codes) w += pdfCodeWidth(c, bold); return w * size / 1000; }
  function pdfFit(text, maxW, size, bold) {
    const codes = pdfCodes(text);
    if (pdfWidth(codes, size, bold) <= maxW) return codes;
    const ell = pdfCodeWidth(0x85, bold) * size / 1000;
    while (codes.length && pdfWidth(codes, size, bold) + ell > maxW) codes.pop();
    while (codes.length && codes[codes.length - 1] === 0x20) codes.pop();
    return codes.concat(0x85);
  }
  function pdfStr(codes) {
    let out = '(';
    for (const c of codes) out += (c === 0x28 || c === 0x29 || c === 0x5C) ? '\\' + String.fromCharCode(c) : String.fromCharCode(c);
    return out + ')';
  }
  function pdfRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => (v / 255).toFixed(3)).join(' ');
  }
  const pdfNum = v => String(Math.round(v * 100) / 100);

  class PdfPage {
    constructor() { this.ops = []; }
    rect(x, top, w, h, fill, stroke) {
      const y = PDF.H - top - h;
      if (fill) this.ops.push(`${pdfRgb(fill)} rg ${pdfNum(x)} ${pdfNum(y)} ${pdfNum(w)} ${pdfNum(h)} re f`);
      if (stroke) this.ops.push(`0.6 w ${pdfRgb(stroke)} RG ${pdfNum(x)} ${pdfNum(y)} ${pdfNum(w)} ${pdfNum(h)} re S`);
    }
    line(x1, top1, x2, top2, width, color) {
      this.ops.push(`${pdfNum(width)} w ${pdfRgb(color)} RG ${pdfNum(x1)} ${pdfNum(PDF.H - top1)} m ${pdfNum(x2)} ${pdfNum(PDF.H - top2)} l S`);
    }
    text(text, x, top, size, opt = {}) {
      const bold = !!opt.bold;
      const codes = opt.maxW ? pdfFit(text, opt.maxW, size, bold) : pdfCodes(text);
      const w = pdfWidth(codes, size, bold);
      const tx = opt.align === 'right' ? x - w : opt.align === 'center' ? x - w / 2 : x;
      const y = PDF.H - top - size * 0.78;
      const color = pdfRgb(opt.color || '#111827');
      this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${pdfNum(size)} Tf ${color} rg ${pdfNum(tx)} ${pdfNum(y)} Td ${pdfStr(codes)} Tj ET`);
      if (opt.strike) this.ops.push(`0.5 w ${color} RG ${pdfNum(tx)} ${pdfNum(y + size * 0.3)} m ${pdfNum(tx + w)} ${pdfNum(y + size * 0.3)} l S`);
      return w;
    }
    image(x, top, w, h) {
      this.ops.push(`q ${pdfNum(w)} 0 0 ${pdfNum(h)} ${pdfNum(x)} ${pdfNum(PDF.H - top - h)} cm /Im1 Do Q`);
    }
  }

  function latin1Bytes(str) {
    const b = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 255;
    return b;
  }
  function pdfAssemble(pages, jpeg) {
    const chunks = [];
    const offsets = [];
    let length = 0;
    const push = data => { const bytes = typeof data === 'string' ? latin1Bytes(data) : data; chunks.push(bytes); length += bytes.length; };
    const firstPage = jpeg ? 6 : 5;
    const objCount = firstPage - 1 + pages.length * 2;
    const pageIds = pages.map((_, i) => firstPage + i * 2);
    const obj = (id, body) => { offsets[id] = length; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };
    push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
    obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${pages.length} >>`));
    obj(3, () => push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    obj(4, () => push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
    if (jpeg) {
      obj(5, () => {
        push(`<< /Type /XObject /Subtype /Image /Width ${jpeg.w} /Height ${jpeg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.bytes.length} >>\nstream\n`);
        push(jpeg.bytes);
        push('\nendstream');
      });
    }
    pages.forEach((page, i) => {
      const pid = pageIds[i];
      const resources = `/Font << /F1 3 0 R /F2 4 0 R >>${jpeg ? ' /XObject << /Im1 5 0 R >>' : ''}`;
      obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF.W} ${PDF.H}] /Resources << ${resources} >> /Contents ${pid + 1} 0 R >>`));
      const stream = latin1Bytes(page.ops.join('\n'));
      obj(pid + 1, () => { push(`<< /Length ${stream.length} >>\nstream\n`); push(stream); push('\nendstream'); });
    });
    const xref = length;
    let table = `xref\n0 ${objCount + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= objCount; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${objCount + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(length);
    let pos = 0;
    chunks.forEach(c => { out.set(c, pos); pos += c.length; });
    return out;
  }
  /** The report logo as a white-background JPEG (PDF supports JPEG natively). Never fails: returns null. */
  function pdfLogo() {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(null), 4000);
      const img = new Image();
      img.onload = () => {
        try {
          const size = 160;
          const canvas = document.createElement('canvas');
          canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, size, size);
          const iw = img.naturalWidth || size, ih = img.naturalHeight || size;
          const r = Math.min(size / iw, size / ih);
          ctx.drawImage(img, (size - iw * r) / 2, (size - ih * r) / 2, iw * r, ih * r);
          const bin = atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          clearTimeout(timer);
          resolve({ bytes, w: size, h: size });
        } catch { clearTimeout(timer); resolve(null); }
      };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = logoSrc();
    });
  }
  function pdfLocation(e) {
    if (e.kind === 'manual') return `By ${e.employee || '—'} · ${e.inLoc ? locText(e.inLoc) : 'No location captured'}`;
    const inIssue = e.gps.some(g => String(g.type || '').includes('punch_in'));
    const outIssue = e.gps.some(g => String(g.type || '').includes('punch_out'));
    const inText = e.inLoc ? locText(e.inLoc) : (inIssue ? 'No GPS' : '—');
    const outText = e.outLoc ? locText(e.outLoc) : (outIssue ? 'No GPS' : '—');
    return inText === outText ? `In/Out: ${inText}` : `In: ${inText} · Out: ${outText}`;
  }
  function pdfNotes(e) {
    const n = [];
    if (e.excluded) n.push(`Excluded (was ${money(e.potentialPay)})`);
    e.gps.forEach(g => n.push(`GPS issue (${String(g.type || '').includes('punch_in') ? 'in' : 'out'})${g.userNote ? ': ' + g.userNote : ''}`));
    if (e.overtimeHours > 0) n.push(`Incl. ${fmtHours(e.overtimeHours)} h overtime`);
    if (e.autoDeducted) n.push('Automatic break');
    e.away.forEach(a => n.push(`Away: ${a.reason || ''}${a.note ? ' - ' + a.note : ''}`));
    if (e.notes) n.push(e.notes.replace(/\s+/g, ' '));
    if (e.edits.length) n.push(`Edited ${e.edits.length}x`);
    if (!e.excluded) n.push(e.paidOn ? `Paid ${fmtDate(e.paidOn + 'T12:00')}` : 'Not paid');
    return n.join(' · ') || '—';
  }
  function reportFileBase(period) {
    return `work-report_${toDateInput(period.start)}_to_${toDateInput(addDays(period.end, -1))}`;
  }

  async function buildReportPdf() {
    const sum = summarize(getPeriod());
    const p = sum.period;
    const logoImg = await pdfLogo();
    const M = PDF.M, CW = PDF.W - 2 * M, BOTTOM = PDF.H - M - 12;   // keep room for the page footer
    const C = { text: '#111827', muted: '#6b7280', line: '#e5e7eb', soft: '#f6f7f9', head: '#111827', green: '#047857', greenSoft: '#ecf8f2', zebra: '#fafafa', faded: '#8b939f' };
    const pages = [];
    let page, y;
    const newPage = continued => {
      page = new PdfPage();
      pages.push(page);
      y = M;
      if (continued) { page.text(`Work Report · ${p.text} (continued)`, M, y, 9, { bold: true }); y += 16; }
    };
    newPage(false);

    // Header: logo, title, period, details
    if (logoImg) page.image(M, y, 34, 34);
    const tx = logoImg ? M + 44 : M;
    page.text('Work Report', tx, y + 2, 16, { bold: true });
    page.text(p.text, tx, y + 22, 9, { color: C.muted });
    const meta = [['Employee', profile.employeeName || 'Not set'], ['Store', profile.storeName || '—'], ['Address', profile.storeAddress || 'Not set'], ['Period', p.label], ['Generated', fmtDateTime(new Date())]];
    if (pay.showRateOnReport) meta.push(['Hourly rate', `${money(pay.hourlyRate)}/hr`]);
    const colX = [M + CW * 0.46, M + CW * 0.73];
    meta.forEach(([k, v], i) => {
      const cx = colX[i % 2], cy = y + Math.floor(i / 2) * 11;
      page.text(k, cx, cy, 7, { color: C.muted });
      page.text(v, cx + 48, cy, 7.5, { bold: true, maxW: CW * 0.27 - 54 });
    });
    y += Math.max(36, Math.ceil(meta.length / 2) * 11 + 4);
    page.line(M, y, M + CW, y, 1.4, C.head);
    y += 8;

    // Summary tiles
    const tiles = [
      ['HOURS WORKED', fmtHours(sum.paidMs / HOUR_MS), fmtDur(sum.paidMs)],
      ['SHIFTS COUNTED', String(sum.counted.length), `${sum.autoCount} punch · ${sum.manualCount} manual${sum.excludedCount ? ` · ${sum.excludedCount} excluded` : ''}`],
      ['ESTIMATED WAGES', money(sum.wages), sum.overtimeHours > 0 ? `incl. ${fmtHours(sum.overtimeHours)} h overtime` : 'No overtime'],
      ['PAYMENT STATUS', sum.counted.length && !sum.unpaidCount ? 'All paid' : money(sum.unpaidAmount) + ' owed', `${money(sum.paidAmount)} paid · ${sum.unpaidCount} not paid`],
      ['ESTIMATED TOTAL', money(sum.total), 'Wages + tips + bonus − deductions']
    ];
    const tw = (CW - 4 * 8) / 5;
    tiles.forEach(([label, value, note], i) => {
      const x = M + i * (tw + 8), accent = i === 4;
      page.rect(x, y, tw, 34, accent ? C.greenSoft : C.soft);
      page.text(label, x + 8, y + 5, 6.5, { bold: true, color: C.muted });
      page.text(value, x + 8, y + 13, 12.5, { bold: true, color: accent ? C.green : (i === 3 && sum.unpaidCount ? '#b45309' : C.text), maxW: tw - 16 });
      page.text(note, x + 8, y + 26, 6.5, { color: C.muted, maxW: tw - 16 });
    });
    y += 34 + 8;

    // Pay breakdown
    if (pay.showPayBreakdownOnReport) {
      page.text('Pay Breakdown', M, y, 8.5, { bold: true });
      y += 13;
      const cells = [
        ['Regular hours', fmtHours(sum.regularHours)], ['Regular pay', money(sum.regularPay)],
        ['Overtime hours', fmtHours(sum.overtimeHours)],
        [`Overtime pay (${pay.overtimeMultiplier}×)`, money(sum.overtimePay)], ['Paid breaks', fmtDur(sum.paidBreakMs)], ['Unpaid breaks', fmtDur(sum.unpaidBreakMs)],
        ['Estimated wages', money(sum.wages)], ['Tips', money(sum.tips)], ['Extra pay / bonus', money(sum.bonus)],
        ['Deductions', (sum.deductions ? '−' : '') + money(sum.deductions)], ['Estimated total', money(sum.total)], ['Time on the clock', fmtDur(sum.grossMs)]
      ];
      const cw6 = CW / 6, ch = 12;
      cells.forEach(([k, v], i) => {
        const x = M + (i % 6) * cw6, cy = y + Math.floor(i / 6) * ch;
        if (i === 10) page.rect(x, cy, cw6, ch, C.greenSoft);
        page.rect(x, cy, cw6, ch, null, C.line);
        const vw = page.text(v, x + cw6 - 5, cy + 3, 6.8, { bold: true, align: 'right', color: i === 10 ? C.green : C.text });
        page.text(k, x + 5, cy + 3, 6.8, { color: C.muted, maxW: cw6 - vw - 14 });
      });
      y += 2 * ch + 10;
    }

    // Shift table
    const cols = REPORT_COLUMNS.map(([h, w]) => ({ h, w: CW * w / 100 }));
    let cx = M;
    cols.forEach(c => { c.x = cx; cx += c.w; });
    const rightCol = i => i === 0 || (i >= 5 && i <= 7);
    const tableHeader = () => {
      page.rect(M, y, CW, 13, C.head);
      cols.forEach((c, i) => page.text(c.h.toUpperCase(), rightCol(i) ? c.x + c.w - 4 : c.x + 4, y + 3.5, 6.5, { bold: true, color: '#ffffff', align: rightCol(i) ? 'right' : 'left', maxW: c.w - 6 }));
      y += 13;
    };
    page.text('Shift Details', M, y, 8.5, { bold: true });
    y += 13;
    tableHeader();
    const rows = sum.entries.filter(e => !e.active).slice().sort((a, b) => a.start - b.start);
    const ROW = 10.5;
    rows.forEach((e, i) => {
      if (y + ROW > BOTTOM) { newPage(true); tableHeader(); }
      if (i % 2 === 1) page.rect(M, y, CW, ROW, C.zebra);
      page.line(M, y + ROW, M + CW, y + ROW, 0.4, C.line);
      const color = e.excluded ? C.faded : C.text;
      const cell = (ci, text, opt = {}) => {
        const c = cols[ci];
        const right = rightCol(ci);
        page.text(text, right ? c.x + c.w - 4 : c.x + 4, y + 2.4, 7, Object.assign({ color, maxW: c.w - 8, align: right ? 'right' : 'left' }, opt));
      };
      cell(0, String(i + 1));
      cell(1, fmtDate(e.start));
      cell(2, e.kind === 'auto' ? 'Punch' : 'Manual', { bold: true, color: e.kind === 'auto' ? '#1e40af' : '#5b21b6' });
      cell(3, timeRange(e.start, e.end), { strike: e.excluded });
      cell(4, pdfLocation(e));
      cell(5, e.unpaidBreakMs || e.paidBreakMs ? fmtDur(e.unpaidBreakMs + e.paidBreakMs) : '—');
      cell(6, fmtHours(e.paidMs / HOUR_MS), { strike: e.excluded });
      cell(7, money(e.excluded ? 0 : e.pay), { bold: !e.excluded });
      cell(8, pdfNotes(e), { color: e.excluded ? C.faded : C.muted });
      y += ROW;
    });
    if (!rows.length) { page.text('No completed shifts in this period.', M + CW / 2, y + 6, 8, { align: 'center', color: C.muted }); y += 22; }
    else y += 4;
    const running = sum.entries.filter(e => e.active).length;
    if (running) {
      if (y + 12 > BOTTOM) newPage(true);
      page.text(`${running} running shift${running > 1 ? 's are' : ' is'} not included until punched out.`, M, y + 2, 7, { color: C.muted });
      y += 12;
    }

    // Edit history
    const edits = collectEdits(rows);
    if (edits.length) {
      if (y + 40 > BOTTOM) newPage(true);
      page.text('Edit History', M, y + 4, 8.5, { bold: true });
      y += 17;
      const ec = [[0, 0.16], [0.16, 0.10], [0.26, 0.07], [0.33, 0.47], [0.80, 0.20]];
      const eh = ['Edited', 'Shift', 'Type', 'Change', 'Reason'];
      const editHeader = () => { page.rect(M, y, CW, 12, C.soft); eh.forEach((h, i) => page.text(h, M + ec[i][0] * CW + 4, y + 3, 6.8, { bold: true })); y += 12; };
      editHeader();
      edits.forEach(ed => {
        if (y + ROW > BOTTOM) { newPage(true); editHeader(); }
        [fmtDateTime(ed.when), ed.shift, ed.type, ed.change, ed.reason].forEach((v, i) => page.text(v, M + ec[i][0] * CW + 4, y + 2.4, 6.8, { maxW: ec[i][1] * CW - 8 }));
        page.line(M, y + ROW, M + CW, y + ROW, 0.4, C.line);
        y += ROW;
      });
      y += 6;
    }

    // Signatures
    if (y + 30 > BOTTOM) newPage(true);
    y += 16;
    const sw = (CW - 40) / 2;
    page.line(M, y, M + sw, y, 0.8, C.text);
    page.line(M + sw + 40, y, M + CW, y, 0.8, C.text);
    page.text('Employee signature & date', M, y + 4, 7, { color: C.muted });
    page.text('Verified by & date', M + sw + 40, y + 4, 7, { color: C.muted });

    // Footer on every page
    pages.forEach((pg, i) => {
      pg.line(M, PDF.H - M - 4, M + CW, PDF.H - M - 4, 0.5, C.line);
      pg.text(`Generated with GPS Work Log Lite · Developed by ${DEVELOPER} · Pay amounts are estimates, not an official payroll record.`, M, PDF.H - M, 6.5, { color: C.muted, maxW: CW - 70 });
      pg.text(`Page ${i + 1} of ${pages.length}`, M + CW, PDF.H - M, 6.5, { color: C.muted, align: 'right' });
    });

    return { bytes: pdfAssemble(pages, logoImg), fileName: reportFileBase(p) + '.pdf', title: `Work Report ${p.text}`, pages: pages.length };
  }
  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  /** Saves binary files (PDF). In the iOS app the bytes go to the native share sheet as base64. */
  async function saveBinary(name, bytes, type) {
    if (IOS_APP) { nativePost({ action: 'save', name, mime: type, content: bytesToBase64(bytes), encoding: 'base64' }); return; }
    await saveFile(name, bytes, type);
  }
  async function downloadPdf() {
    closeModal('downloadModal');
    try {
      const r = await buildReportPdf();
      await saveBinary(r.fileName, r.bytes, 'application/pdf');
      toast(`PDF ready · ${r.pages} page${r.pages === 1 ? '' : 's'}`);
    } catch (err) {
      console.error(err);
      showMessage('The PDF could not be created. Try the Web page option instead.', 'Download', 'error');
    }
  }

  /* =========================================================
     Files: CSV, backup, restore, summary
     ========================================================= */
  async function saveFile(name, content, type) {
    if (IOS_APP) { nativePost({ action: 'save', name, mime: type, content: String(content) }); return; } // iOS share sheet → Save to Files
    const blob = new Blob([content], { type });
    const standaloneIOS = (window.navigator.standalone === true) && /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);
    if (standaloneIOS && typeof File === 'function' && navigator.canShare) {
      const file = new File([blob], name, { type });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // protect spreadsheets from formula injection
    return `"${s.replace(/"/g, '""')}"`;
  }
  function exportCsv() {
    const sum = summarize(getPeriod());
    const header = ['Type', 'Date', 'Start', 'End', 'Status', 'On clock (h)', 'Paid break (min)', 'Unpaid break (min)', 'Paid hours', 'Regular hours', 'Overtime hours', 'Estimated pay', 'Payment', 'Paid on', 'Employee', 'In / entry address', 'In latitude', 'In longitude', 'Out address', 'Out latitude', 'Out longitude', 'Notes'];
    const rows = sum.entries.slice().sort((a, b) => a.start - b.start).map(e => {
      const notes = [];
      e.gps.forEach(g => notes.push(`GPS issue at punch ${String(g.type || '').includes('punch_in') ? 'in' : 'out'}${g.userNote ? ': ' + g.userNote : ''}`));
      e.away.forEach(a => notes.push(`Away: ${a.reason || ''}${a.note ? ' - ' + a.note : ''}`));
      if (e.autoDeducted) notes.push('Automatic unpaid break');
      if (e.notes) notes.push(e.notes);
      e.edits.forEach(ed => notes.push(`Edited ${fmtDateTime(ed.editedAt)}: ${ed.note || ed.reason || ''}`));
      return [
        e.kind === 'auto' ? 'Punch' : 'Manual', toDateInput(new Date(e.start)),
        fmtDateTime(e.start), e.end ? fmtDateTime(e.end) : '',
        e.active ? 'Running' : (e.excluded ? 'Excluded' : 'Counted'),
        fmtHours(e.grossMs / HOUR_MS), Math.round(e.paidBreakMs / 60000), Math.round(e.unpaidBreakMs / 60000),
        fmtHours(e.paidMs / HOUR_MS), fmtHours(e.regularHours || 0), fmtHours(e.overtimeHours || 0),
        (e.active || e.excluded ? 0 : e.pay).toFixed(2),
        e.active || e.excluded ? '' : (e.paidOn ? 'Paid' : 'Not paid'), e.paidOn || '',
        e.employee || '',
        e.inLoc ? locText(e.inLoc) : '', e.inLoc ? e.inLoc.latitude : '', e.inLoc ? e.inLoc.longitude : '',
        e.outLoc ? locText(e.outLoc) : '', e.outLoc ? e.outLoc.latitude : '', e.outLoc ? e.outLoc.longitude : '',
        notes.join(' | ')
      ];
    });
    rows.push([]);
    rows.push(['Totals', sum.period.text, '', '', `${sum.counted.length} counted`, fmtHours(sum.grossMs / HOUR_MS), Math.round(sum.paidBreakMs / 60000), Math.round(sum.unpaidBreakMs / 60000), fmtHours(sum.paidMs / HOUR_MS), fmtHours(sum.regularHours), fmtHours(sum.overtimeHours), sum.wages.toFixed(2), `${sum.unpaidCount} not paid`, '', '', '', '', '', '', '', '', `Tips ${sum.tips.toFixed(2)} | Bonus ${sum.bonus.toFixed(2)} | Deductions ${sum.deductions.toFixed(2)} | Estimated total ${sum.total.toFixed(2)}`]);
    const csv = '﻿' + [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
    saveFile(`work-log_${toDateInput(sum.period.start)}_to_${toDateInput(addDays(sum.period.end, -1))}.csv`, csv, 'text/csv;charset=utf-8');
    toast(`CSV exported · ${sum.entries.length} record${sum.entries.length === 1 ? '' : 's'}`);
  }
  function backup() {
    const data = {
      app: 'GPS Work Log Lite', version: 4, appVersion: APP_VERSION, exportedAt: new Date().toISOString(),
      shifts, manualShifts: manual, settings, profile,
      hourlyRate: String(pay.hourlyRate), showRateOnReport: pay.showRateOnReport,
      payOptions: readJSON(KEYS.payOptions, {}),
      reportPeriodType: range.type, reportWeekStart: String(range.weekStart),
      customReportStart: range.start, customReportEnd: range.end,
      reportLogo: logo,
      payments
    };
    saveFile(`gps-work-log-backup_${toDateInput(new Date())}.json`, JSON.stringify(data, null, 2), 'application/json');
    toast('Backup downloaded · keep it somewhere safe');
  }
  function restoreFromFile(ev) {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => showMessage('The file could not be read.', 'Restore', 'error');
    reader.onload = async () => {
      let data;
      try { data = JSON.parse(String(reader.result)); } catch { showMessage('This is not a valid backup file.', 'Restore', 'error'); return; }
      const newShifts = normalizeShifts(Array.isArray(data) ? data : data && data.shifts);
      const newManual = normalizeManual(data && !Array.isArray(data) ? (data.manualShifts || { shifts: [] }) : { shifts: [] });
      if (!Array.isArray(data) && !(data && (Array.isArray(data.shifts) || data.manualShifts))) {
        showMessage('This file does not look like a GPS Work Log Lite backup.', 'Restore', 'error');
        return;
      }
      const ok = await confirmAction({
        title: 'Restore this backup?',
        text: `The backup has ${newShifts.length} punch shift${newShifts.length === 1 ? '' : 's'} and ${newManual.shifts.length} manual shift${newManual.shifts.length === 1 ? '' : 's'}. It will REPLACE all records currently on this device.`,
        okText: 'Replace & Restore'
      });
      if (!ok) return;
      stopAwayWatch();
      shifts = newShifts;
      manual = newManual;
      saveShifts(); persistManual();
      if (!Array.isArray(data)) {
        if (data.profile && typeof data.profile === 'object') write(KEYS.profile, data.profile);
        if (data.settings && typeof data.settings === 'object') write(KEYS.settings, data.settings);
        if (data.hourlyRate != null) write(KEYS.rate, String(data.hourlyRate));
        if (data.showRateOnReport != null) write(KEYS.showRate, data.showRateOnReport ? 'true' : 'false');
        if (data.payOptions && typeof data.payOptions === 'object') write(KEYS.payOptions, data.payOptions);
        if (PERIOD_TYPES.includes(data.reportPeriodType)) write(KEYS.periodType, data.reportPeriodType);
        if (data.reportWeekStart != null) write(KEYS.weekStart, String(data.reportWeekStart));
        if (data.customReportStart != null) write(KEYS.customStart, String(data.customReportStart));
        if (data.customReportEnd != null) write(KEYS.customEnd, String(data.customReportEnd));
        if (data.reportLogo && typeof data.reportLogo === 'object') write(KEYS.logo, data.reportLogo);
        write(KEYS.payments, Array.isArray(data.payments) ? data.payments : []);
      }
      settings = loadSettings(); profile = loadProfile(); pay = loadPay(); range = loadRange(); logo = loadLogo(); payments = loadPayments();
      startAwayWatch();
      renderAll();
      toast('Backup restored');
    };
    reader.readAsText(file);
  }
  async function clearAll() {
    const ok = await confirmAction({
      title: 'Clear all data?',
      text: 'This permanently deletes every shift, manual shift and setting on this device. Download a backup first if you may need them.',
      okText: 'Delete Everything'
    });
    if (!ok) return;
    stopAwayWatch();
    Object.entries(KEYS).forEach(([name, key]) => { if (name !== 'noticeSeen') { try { localStorage.removeItem(key); } catch { /* ignore */ } } });
    shifts = []; manual = { shifts: [] };
    settings = loadSettings(); profile = loadProfile(); pay = loadPay(); range = loadRange(); logo = loadLogo(); payments = loadPayments();
    columnPx = null;
    openCards.clear();
    renderAll();
    toast('All data cleared');
  }
  function summaryText() {
    const sum = summarize(getPeriod());
    const lines = [
      'GPS Work Log Lite — Summary',
      `Period: ${sum.period.label} (${sum.period.text})`,
      profile.employeeName ? `Employee: ${profile.employeeName}` : '',
      `Shifts counted: ${sum.counted.length} (${sum.autoCount} punch, ${sum.manualCount} manual)${sum.excludedCount ? `, ${sum.excludedCount} excluded` : ''}`,
      `Hours worked: ${fmtHours(sum.paidMs / HOUR_MS)} (${fmtDur(sum.paidMs)})`,
      sum.overtimeHours > 0 ? `Overtime: ${fmtHours(sum.overtimeHours)} h` : '',
      `Estimated wages: ${money(sum.wages)}`,
      sum.tips ? `Tips: ${money(sum.tips)}` : '',
      sum.bonus ? `Extra pay / bonus: ${money(sum.bonus)}` : '',
      sum.deductions ? `Deductions: -${money(sum.deductions)}` : '',
      `Estimated total: ${money(sum.total)}`,
      `Created: ${fmtDateTime(new Date())}`
    ];
    return lines.filter(Boolean).join('\n');
  }
  async function copyText(text, okMessage) {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMessage);
    } catch {
      showMessage(text, 'Copy this summary', 'success');
    }
  }

  /* ---------- Status checks ---------- */
  function openStatus() {
    const items = [];
    const active = getActive();
    if (active) {
      items.push(`A shift is running since ${fmtDateTime(active.timeIn)}.`);
      if (!active.punchInLocation) items.push('The running shift has no punch-in GPS, so away-from-work alerts are off for it.');
      else if (!settings.enableAwayWatch) items.push('Away-from-work alerts are turned off (Report Setup).');
      else items.push(`Away-from-work alerts are on (radius ${settings.workRadiusMeters} m) while the app is open.`);
      if (active.lastDistanceFromWork > settings.workRadiusMeters) items.push(`Last location check: about ${active.lastDistanceFromWork} m from the punch-in location.`);
    } else items.push('You are not on the clock.');
    const long = shifts.filter(s => s.timeOut && new Date(s.timeOut) - new Date(s.timeIn) > 12 * HOUR_MS).length;
    if (long) items.push(`${long} punch shift${long > 1 ? 's are' : ' is'} longer than 12 hours — check for a missed punch out.`);
    const noGps = shifts.filter(s => gpsIssues(s).length).length;
    if (noGps) items.push(`${noGps} shift${noGps > 1 ? 's have' : ' has'} a GPS issue note.`);
    const away = shifts.reduce((n, s) => n + (s.awayEvents || []).filter(e => !e.systemCreated).length, 0);
    if (away) items.push(`${away} away-from-work reason${away > 1 ? 's' : ''} saved.`);
    if (!pay.hourlyRate) items.push('No hourly rate set — pay shows $0. Set it in Pay Setup.');
    if (!profile.employeeName) items.push('No employee name set — add it in Report Setup.');
    items.push(`Records on this device: ${shifts.length} punch, ${manual.shifts.length} manual. Remember to back up.`);
    $('statusList').innerHTML = items.map(t => `<li>${escapeHtml(t)}</li>`).join('');
    openModal('statusModal');
  }

  /* ---------- Install ---------- */
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function updateInstallButton() {
    if (IOS_APP) { $('installBtn').hidden = true; return; }
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    $('installBtn').hidden = isStandalone() || !(deferredInstall || ios);
  }
  async function installApp() {
    if (deferredInstall) {
      deferredInstall.prompt();
      try { await deferredInstall.userChoice; } catch { /* ignore */ }
      deferredInstall = null;
      updateInstallButton();
      return;
    }
    showMessage('To install on iPhone or iPad: open this page in Safari, tap the Share button, then choose "Add to Home Screen".', 'Install App', 'success');
  }

  /* =========================================================
     Events
     ========================================================= */

  /* =========================================================
     Payments: record that shifts were paid
     ========================================================= */
  let paymentDraft = { keys: [], amountTouched: false };
  function openPayment(keys) {
    const sum = summarize(getPeriod());
    const list = keys
      ? allEntries().filter(e => keys.includes(`${e.kind}:${e.id}`) && !e.active && !e.excluded && !e.paidOn)
      : sum.counted.filter(e => !e.paidOn);
    // pay for entries outside the selected period comes from their own period summary
    const payOf = e => { const hit = sum.counted.find(c => c.kind === e.kind && c.id === e.id); return hit ? hit.pay : cents(e.paidMs / HOUR_MS * pay.hourlyRate); };
    if (!list.length) { toast('Nothing to mark as paid in this period.'); return; }
    paymentDraft = { keys: list.map(e => `${e.kind}:${e.id}`), amountTouched: false, pay: Object.fromEntries(list.map(e => [`${e.kind}:${e.id}`, payOf(e)])) };
    $('paymentList').innerHTML = list.sort((a, b) => a.start - b.start).map(e => {
      const key = `${e.kind}:${e.id}`;
      return `<label class="pay-row"><input type="checkbox" data-pay-key="${escapeHtml(key)}" checked />
        <span class="pay-row-main"><strong>${escapeHtml(fmtDay(e.start))}${e.kind === 'manual' ? ' <span class="pill manual">Manual</span>' : ''}</strong><small>${escapeHtml(timeRange(e.start, e.end))} · ${fmtDur(e.paidMs)}</small></span>
        <strong class="pay-row-amt">${money(paymentDraft.pay[key])}</strong></label>`;
    }).join('');
    $('paymentAll').checked = true;
    $('paymentAll').closest('label').hidden = list.length < 2;
    $('paymentDate').value = toDateInput(new Date());
    $('paymentNote').value = '';
    updatePaymentTotal();
    openModal('paymentModal', '#paymentDate');
  }
  function selectedPaymentKeys() {
    return [...document.querySelectorAll('#paymentList [data-pay-key]')].filter(c => c.checked).map(c => c.dataset.payKey);
  }
  function updatePaymentTotal() {
    const keys = selectedPaymentKeys();
    const total = cents(keys.reduce((a, k) => a + (paymentDraft.pay[k] || 0), 0));
    if (!paymentDraft.amountTouched) $('paymentAmount').value = total.toFixed(2);
    $('paymentSummary').textContent = `${keys.length} shift${keys.length === 1 ? '' : 's'} selected · estimated ${money(total)}`;
    $('savePaymentBtn').disabled = !keys.length;
    const all = document.querySelectorAll('#paymentList [data-pay-key]');
    $('paymentAll').checked = keys.length === all.length;
  }
  function savePayment() {
    const keys = selectedPaymentKeys();
    if (!keys.length) { showMessage('Select at least one shift.', 'Record payment'); return; }
    const date = $('paymentDate').value;
    if (!parseDateInput(date)) { showMessage('Choose the date you were paid.', 'Record payment'); return; }
    if (parseDateInput(date) > new Date()) { showMessage('The payment date cannot be in the future.', 'Record payment'); return; }
    const payment = {
      id: 'pay_' + uid(), date,
      amount: Math.round(clampNum($('paymentAmount').value, 0, 1e7, 0) * 100) / 100,
      note: str($('paymentNote').value).slice(0, 200),
      createdAt: new Date().toISOString(),
      shifts: keys
    };
    keys.forEach(k => { const rec = recordByKey(k); if (rec) rec.payment = { id: payment.id, paidOn: date }; });
    payments.push(payment);
    saveShifts(); persistManual(); savePayments();
    closeModal('paymentModal');
    renderAll();
    toast(`Marked ${keys.length} shift${keys.length === 1 ? '' : 's'} as paid`, 'success', { label: 'Undo', run: () => undoPayment(payment.id) });
  }
  // Removes a whole payment record and sets its shifts back to Not paid.
  function undoPayment(id) {
    const pmt = payments.find(p => p.id === id);
    if (!pmt) return;
    pmt.shifts.forEach(k => { const rec = recordByKey(k); if (rec && rec.payment && rec.payment.id === id) delete rec.payment; });
    payments = payments.filter(p => p !== pmt);
    saveShifts(); persistManual(); savePayments();
    renderAll();
    toast(`Back to Not paid (${pmt.shifts.length} shift${pmt.shifts.length === 1 ? '' : 's'})`);
  }
  async function unmarkPaid(key) {
    const rec = recordByKey(key);
    if (!rec || !rec.payment) return;
    const pmt = paymentFor(rec);
    const others = pmt ? pmt.shifts.filter(k => k !== key && recordByKey(k)).length : 0;
    const ok = await confirmAction({ title: 'Mark as not paid?', text: others ? `This shift will show as Not paid again. The other ${others} shift${others === 1 ? '' : 's'} in that payment stay Paid.` : 'This shift will show as Not paid again.', okText: 'Mark as not paid', danger: false });
    if (!ok) return;
    delete rec.payment;
    if (pmt) {
      pmt.shifts = pmt.shifts.filter(k => k !== key);
      if (!pmt.shifts.length) payments = payments.filter(p => p !== pmt);
    }
    saveShifts(); persistManual(); savePayments();
    renderAll();
    toast('Marked as not paid');
  }

  /* ---------- Bottom tab bar (phones) ---------- */
  function scrollToSection(selector) {
    const el = document.querySelector(selector);
    if (!el) return;
    const offset = (document.querySelector('.topbar') || { offsetHeight: 0 }).offsetHeight + 10;
    const top = selector === '.clock-panel' ? 0 : el.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }
  function updateTabs() {
    const history = document.querySelector('.history-panel');
    const inHistory = !!history && history.getBoundingClientRect().top < window.innerHeight * 0.45;
    document.querySelectorAll('.tabbar .tab').forEach(t => {
      const a = t.dataset.action;
      t.classList.toggle('active', (a === 'go-history' && inHistory) || (a === 'go-clock' && !inHistory));
    });
  }
  let tabFrame = 0;
  window.addEventListener('scroll', () => { if (!tabFrame) tabFrame = requestAnimationFrame(() => { tabFrame = 0; updateTabs(); }); }, { passive: true });

  const actions = {
    'punch-in': punchIn,
    'punch-out': punchOut,
    'toggle-break': toggleBreak,
    'no-gps': () => openGpsFail(getActive() ? 'out' : 'in', ''),
    'gps-retry': retryGps,
    'gps-continue': continueWithoutGps,
    'new-manual': () => openManual(null),
    'edit-manual': el => openManual(el.dataset.id),
    'save-manual': saveManual,
    'delete-manual': deleteManual,
    'manual-capture-location': () => captureManualLocation(false),
    'edit-shift': el => openEditShift(el.dataset.id),
    'save-shift-edit': saveShiftEdit,
    'delete-shift': deleteShift,
    'open-reason': openReason,
    'save-reason': saveReason,
    'open-report': openReport,
    'print-report': printReport,
    'download-report': () => openModal('downloadModal'),
    'download-pdf': downloadPdf,
    'record-payment': () => openPayment(null),
    'mark-paid': el => openPayment([el.dataset.key]),
    'unmark-paid': el => unmarkPaid(el.dataset.key),
    'save-payment': savePayment,
    'share-pdf': () => { closeModal('downloadModal'); shareReport(); },
    'download-html': () => { closeModal('downloadModal'); downloadReport(); },
    'download-csv': () => { closeModal('downloadModal'); exportCsv(); },
    'go-clock': () => scrollToSection('.clock-panel'),
    'go-history': () => scrollToSection('.history-panel'),
    'view-paid': () => { historyFilter = 'paid'; renderHistory(); scrollToSection('.history-panel'); },
    'open-menu': openSidebar,
    'share-report': shareReport,
    'reset-columns': resetColumns,
    'export-csv': exportCsv,
    'copy-summary': () => copyText(summaryText(), 'Summary copied'),
    'open-report-setup': openReportSetup,
    'save-report-setup': saveReportSetup,
    'address-search': searchAddress,
    'store-from-gps': storeFromGps,
    'open-pay-setup': openPaySetup,
    'save-pay-setup': savePaySetup,
    'enable-notifications': enableNotifications,
    'install': installApp,
    'backup': backup,
    'restore': () => $('restoreInput').click(),
    'open-status': openStatus,
    'open-terms': () => openModal('termsModal'),
    'accept-terms': () => { write(KEYS.noticeSeen, 'true'); closeModal('termsModal'); },
    'clear-all': clearAll,
    'confirm-ok': () => { const r = confirmResolver; confirmResolver = null; closeModal('confirmModal'); if (r) r(true); },
    'range-prev': () => shiftRange(-1),
    'range-next': () => shiftRange(1),
    'close-menu': closeSidebar
  };

  document.addEventListener('click', ev => {
    const t = ev.target;
    if (!(t instanceof Element)) return;

    const actionEl = t.closest('[data-action]');
    if (actionEl && !actionEl.disabled) {
      const fn = actions[actionEl.dataset.action];
      if (fn) {
        ev.preventDefault();
        if (actionEl.classList.contains('nav-item')) closeSidebar();
        fn(actionEl);
        return;
      }
    }
    const closer = t.closest('[data-close]');
    if (closer) { const m = closer.closest('.modal'); if (m) closeModal(m.id); return; }
    if (t.classList.contains('modal') && t.id !== 'termsModal') { closeModal(t.id); return; }

    const filter = t.closest('[data-history-filter]');
    if (filter) { historyFilter = filter.dataset.historyFilter; renderHistory(); return; }

    const reason = t.closest('[data-reason]');
    if (reason) {
      selectedReason = reason.dataset.reason;
      document.querySelectorAll('[data-reason]').forEach(b => b.classList.toggle('selected', b === reason));
      return;
    }
    const addr = t.closest('[data-address]');
    if (addr) {
      $('storeAddress').value = addr.dataset.address;
      $('addressResults').hidden = true;
      $('storeAddressStatus').textContent = 'Address selected. Tap Save to keep it.';
    }
  });

  $('menuBtn').addEventListener('click', () => ($('sidebar').classList.contains('open') ? closeSidebar() : openSidebar()));
  desktopMq.addEventListener ? desktopMq.addEventListener('change', closeSidebar) : desktopMq.addListener(closeSidebar);

  document.addEventListener('change', ev => {
    const t = ev.target;
    if (!(t instanceof Element)) return;
    const key = t.getAttribute('data-range');
    if (key) {
      if (key === 'type') {
        if (t.value === 'custom' && range.type !== 'custom') {
          const p = getPeriod();
          range.start = toDateInput(p.start);
          range.end = toDateInput(addDays(p.end, -1));
        }
        range.type = PERIOD_TYPES.includes(t.value) ? t.value : 'weekly';
      } else if (key === 'weekStart') {
        range.weekStart = Math.round(clampNum(t.value, 0, 6, 0));
      } else if (key === 'start' || key === 'end') {
        if (!parseDateInput(t.value)) { syncRangeControls(); return; }
        if (range.type !== 'custom') {
          const p = getPeriod();
          range.start = toDateInput(p.start);
          range.end = toDateInput(addDays(p.end, -1));
          range.type = 'custom';
        }
        range[key] = t.value;
        const s = parseDateInput(range.start), e = parseDateInput(range.end);
        if (s && e && e < s) { if (key === 'start') range.end = range.start; else range.start = range.end; }
      }
      saveRange();
      renderAll();
      return;
    }
    if (t.name === 'logoMode') {
      pendingLogo = { ...(pendingLogo || logo), mode: t.value };
      if (t.value === 'custom' && !pendingLogo.customDataUrl) toast('Upload an image to use as your logo');
      renderLogoChoice();
    }
  });
  $('paymentList').addEventListener('change', updatePaymentTotal);
  $('paymentAll').addEventListener('change', () => {
    document.querySelectorAll('#paymentList [data-pay-key]').forEach(c => { c.checked = $('paymentAll').checked; });
    updatePaymentTotal();
  });
  $('paymentAmount').addEventListener('input', () => { paymentDraft.amountTouched = true; });
  ['manualDate', 'manualStartTime', 'manualEndTime', 'manualBreak', 'manualBreakCustom'].forEach(id => {
    $(id).addEventListener('input', updateManualDuration);
    $(id).addEventListener('change', updateManualDuration);
  });
  $('manualBreak').addEventListener('change', () => syncManualBreakCustom(true));
  $('storeName').addEventListener('input', () => { if ((pendingLogo || logo).mode === 'badge') renderLogoChoice(); });
  $('addressSearchInput').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); searchAddress(); } });
  $('logoUploadInput').addEventListener('change', handleLogoUpload);
  $('restoreInput').addEventListener('change', restoreFromFile);
  $('historyList').addEventListener('toggle', ev => {
    const card = ev.target;
    if (!(card instanceof HTMLDetailsElement) || !card.dataset.key) return;
    if (card.open) openCards.add(card.dataset.key); else openCards.delete(card.dataset.key);
  }, true);

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      const top = topModal();
      if (top && top !== 'termsModal') { ev.preventDefault(); closeModal(top); return; }
      closeSidebar();
      return;
    }
    if (ev.key === 'Tab') {
      const top = topModal();
      const root = top ? $(top) : ($('sidebar').classList.contains('open') ? $('sidebar') : null);
      if (!root) return;
      const f = visibleFocusables(root);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (ev.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { ev.preventDefault(); first.focus(); }
    }
  });

  // Keep data in sync when the app is open in two tabs.
  window.addEventListener('storage', ev => {
    if (!ev.key || Object.values(KEYS).includes(ev.key)) {
      shifts = normalizeShifts(readJSON(KEYS.shifts, []));
      manual = normalizeManual(readJSON(KEYS.manual, { shifts: [] }));
      settings = loadSettings(); profile = loadProfile(); pay = loadPay(); range = loadRange(); logo = loadLogo(); payments = loadPayments();
      startAwayWatch();
      renderAll();
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { renderClock(); renderAll(); } });
  window.addEventListener('pageshow', ev => { if (ev.persisted) renderAll(); });

  window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); deferredInstall = ev; updateInstallButton(); });
  window.addEventListener('appinstalled', () => { deferredInstall = null; updateInstallButton(); toast('App installed'); });

  /* =========================================================
     Start
     ========================================================= */
  $('footerYear').textContent = String(new Date().getFullYear());
  $('footerVersion').textContent = APP_VERSION;
  renderClock();
  renderAll();
  startAwayWatch();
  updateInstallButton();
  setInterval(() => { renderClock(); renderLive(); }, 1000);
  let lastDay = new Date().toDateString();
  setInterval(() => { const d = new Date().toDateString(); if (d !== lastDay) { lastDay = d; renderAll(); } }, 30000);

  // App shortcuts (manifest "shortcuts"): ?open=report | manual | pay
  const shortcut = new URLSearchParams(location.search).get('open');
  if (shortcut) {
    try { history.replaceState(null, '', location.pathname); } catch { /* ignore */ }
    if (shortcut === 'report') openReport();
    else if (shortcut === 'manual') openManual(null);
    else if (shortcut === 'pay') openPaySetup();
  }

  if (readStr(KEYS.noticeSeen, '') !== 'true') openModal('termsModal');
  else if (getActive()) toast('Shift timer resumed from your punch-in time');

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('./service-worker.js').catch(() => { /* offline support unavailable */ }); });
  }
})();
