import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleTelegramUpdate, setupTelegram, startReminderWorker, localToUtc } from './telegram.js';
import { contractNumber, renderContractPdf } from './contracts.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

const studentSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, default: '', trim: true },
  telegram: { type: String, default: '', trim: true },
  joinedAt: { type: String, required: true },
  format: { type: String, enum: ['group', 'individual'], required: true },
  groupName: { type: String, default: '', trim: true },
  status: { type: String, enum: ['active', 'completed'], default: 'active' },
  planWeek: { type: Number, min: 1, max: 104, default: null },
  tuitionPrice: { type: Number, min: 0 },
  paidAmount: { type: Number, min: 0, default: null },
  payments: { type: [{ amount: { type: Number, required: true, min: 1 }, paidAt: { type: String, required: true } }], default: [] },
  notes: { type: String, default: '', trim: true }
}, { timestamps: true });
const leadSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, default: '', trim: true },
  telegram: { type: String, default: '', trim: true },
  source: { type: String, default: '', trim: true },
  status: { type: String, enum: ['new', 'contacted', 'thinking', 'won', 'lost'], default: 'new' },
  nextAction: { type: String, enum: ['none', 'call', 'write'], default: 'none' },
  nextContactAt: { type: String, default: '' },
  closeReason: { type: String, default: '', trim: true },
  closedAt: { type: Date, default: null },
  thinkingUntil: { type: String, default: '' },
  lastContactAt: { type: String, default: '' },
  notes: { type: String, default: '', trim: true }
}, { timestamps: true });
const bookingSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, default: '', trim: true },
  telegram: { type: String, default: '', trim: true },
  amount: { type: Number, required: true, min: 0 },
  followUpAt: { type: String, required: true, index: true },
  expectedStartAt: { type: String, default: '' },
  format: { type: String, enum: ['group', 'individual', 'undecided'], default: 'undecided' },
  groupName: { type: String, default: '', trim: true },
  status: { type: String, enum: ['reserved', 'converted', 'cancelled'], default: 'reserved' },
  notifiedAt: { type: String, default: '' },
  notes: { type: String, default: '', trim: true }
}, { timestamps: true });
export const Student = mongoose.model('Student', studentSchema);
export const Lead = mongoose.model('Lead', leadSchema);
export const Booking = mongoose.model('Booking', bookingSchema);
const reminderSchema = new mongoose.Schema({
  leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
  chatId: { type: String, required: true },
  kind: { type: String, enum: ['call', 'write', 'other'], required: true },
  source: { type: String, enum: ['manual', 'crm'], default: 'manual' },
  note: { type: String, default: '' },
  dueAt: { type: Date, required: true, index: true },
  preAlertAt: { type: Date, default: null },
  preNoticeSentAt: { type: Date, default: null },
  preSentAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  lockedUntil: { type: Date, default: null }
}, { timestamps: true });
reminderSchema.index({ sentAt: 1, cancelledAt: 1, dueAt: 1 });
export const Reminder = mongoose.model('Reminder', reminderSchema);

function safeEqual(a, b) {
  const x = Buffer.from(a || ''); const y = Buffer.from(b || '');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const loginAttempts = new Map();
app.post('/api/login', (req, res) => {
  const ip = req.ip;
  const current = loginAttempts.get(ip) || { count: 0, until: 0 };
  if (current.until > Date.now()) return res.status(429).json({ error: 'Слишком много попыток. Повторите позже.' });
  if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET || !safeEqual(req.body?.password, process.env.ADMIN_PASSWORD)) {
    const count = current.count + 1;
    loginAttempts.set(ip, { count, until: count >= 5 ? Date.now() + 15 * 60_000 : 0 });
    return res.status(401).json({ error: 'Неверный пароль' });
  }
  loginAttempts.delete(ip);
  const token = jwt.sign({ role: 'owner' }, process.env.SESSION_SECRET, { expiresIn: '30d' });
  res.cookie('crm_session', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 30 * 86400_000 });
  res.json({ ok: true });
});
app.post('/api/logout', (_req, res) => { res.clearCookie('crm_session'); res.json({ ok: true }); });
function auth(req, res, next) {
  try { const user = jwt.verify(req.cookies.crm_session, process.env.SESSION_SECRET); if (user.role === 'owner') return next(); } catch {}
  res.status(401).json({ error: 'Требуется вход' });
}
app.get('/api/me', auth, (_req, res) => res.json({ ok: true }));
app.get('/api/health', (_req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ ok: mongoose.connection.readyState === 1 }));

function normalizeDate(value) {
  if (!value) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;
  return value;
}
function normalizeLocalDateTime(value) {
  if (!value) return '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const dueAt = localToUtc(value.slice(0, 10), Number(value.slice(11, 13)), Number(value.slice(14, 16)));
  return dueAt ? value : null;
}
function trim(value, max = 2000) { return String(value ?? '').trim().slice(0, max); }
function studentInput(body) {
  const joinedAt = normalizeDate(body.joinedAt);
  if (!trim(body.name, 120) || !joinedAt || !['group', 'individual'].includes(body.format)) throw new Error('Укажите имя, дату старта и формат обучения');
  if (body.format === 'group' && !trim(body.groupName, 120)) throw new Error('Укажите название группы');
  const planWeek = body.planWeek === '' || body.planWeek == null ? null : Number(body.planWeek);
  if (planWeek !== null && (!Number.isInteger(planWeek) || planWeek < 1 || planWeek > 104)) throw new Error('Неделя по программе должна быть числом от 1 до 104');
  const tuitionPrice = body.tuitionPrice === '' || body.tuitionPrice == null ? (body.format === 'group' ? 120000 : 250000) : Number(body.tuitionPrice);
  if (!Number.isInteger(tuitionPrice) || tuitionPrice < 0 || tuitionPrice > 100000000) throw new Error('Проверьте стоимость обучения');
  if (body.payments != null && !Array.isArray(body.payments)) throw new Error('Проверьте список оплат');
  const paidAmount = body.paidAmount === '' || body.paidAmount == null ? (Array.isArray(body.payments) ? body.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0) : tuitionPrice) : Number(body.paidAmount);
  if (!Number.isInteger(paidAmount) || paidAmount < 0 || paidAmount > tuitionPrice) throw new Error('Оплаченная сумма должна быть от 0 до стоимости обучения');
  if ((body.payments || []).length > 100) throw new Error('Слишком много оплат в одной карточке');
  const payments = (body.payments || []).map(payment => {
    const amount = Number(payment.amount), paidAt = normalizeDate(payment.paidAt);
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000000 || !paidAt) throw new Error('Укажите сумму и дату каждой оплаты');
    return { amount, paidAt };
  });
  if (payments.reduce((sum, payment) => sum + payment.amount, 0) > tuitionPrice) throw new Error('Сумма оплат превышает согласованную стоимость');
  const data = { name: trim(body.name, 120), phone: trim(body.phone, 80), telegram: trim(body.telegram, 80), joinedAt, format: body.format, groupName: body.format === 'group' ? trim(body.groupName, 120) : '', status: ['active', 'completed'].includes(body.status) ? body.status : 'active', planWeek, tuitionPrice, paidAmount, notes: trim(body.notes) };
  if (Array.isArray(body.payments)) data.payments = payments;
  return data;
}
export async function availableGroups() {
  return Student.aggregate([
    { $match: { status: 'active', format: 'group', groupName: { $ne: '' } } },
    { $group: { _id: '$groupName', count: { $sum: 1 } } },
    { $match: { count: { $lt: 4 } } },
    { $sort: { _id: 1 } }
  ]);
}
async function assertGroupCapacity(data, excludeId) {
  if (data.format !== 'group' || data.status !== 'active') return;
  const query = { format: 'group', status: 'active', groupName: data.groupName };
  if (excludeId) query._id = { $ne: excludeId };
  if (await Student.countDocuments(query) >= 4) throw new Error('В этой группе уже 4 ученика. Выберите другую группу.');
}
export async function createStudent(body) {
  const data = studentInput(body);
  await assertGroupCapacity(data);
  return Student.create(data);
}
function leadInput(body, existing = null) {
  if (!trim(body.name, 120)) throw new Error('Укажите имя лида');
  const thinkingUntil = normalizeDate(body.thinkingUntil), lastContactAt = normalizeDate(body.lastContactAt);
  if (thinkingUntil === null || lastContactAt === null) throw new Error('Проверьте даты');
  const status = ['new','contacted','thinking','won','lost'].includes(body.status) ? body.status : 'new';
  const nextAction = ['call', 'write'].includes(body.nextAction) ? body.nextAction : 'none';
  const nextContactAt = normalizeLocalDateTime(body.nextContactAt);
  const closeReason = status === 'lost' ? trim(body.closeReason, 500) : '';
  if (status === 'lost' && existing?.status !== 'lost' && !closeReason) throw new Error('Укажите причину закрытия лида');
  if (!existing && nextAction === 'none') throw new Error('Выберите следующее действие и время напоминания');
  if (!existing && ['won', 'lost'].includes(status)) throw new Error('Новый лид должен быть активным, чтобы создать напоминание');
  if (nextContactAt === null || (nextAction !== 'none' && !nextContactAt)) throw new Error('Укажите дату и точное время следующего действия');
  if (nextAction === 'call' && !trim(body.phone, 80)) throw new Error('Для напоминания о созвоне укажите номер клиента');
  if (nextAction !== 'none' && !['won', 'lost'].includes(status)) {
    if (!process.env.TELEGRAM_OWNER_CHAT_ID) throw new Error('Telegram-бот не подключён к чату владельца');
    const dueAt = localToUtc(nextContactAt.slice(0, 10), Number(nextContactAt.slice(11, 13)), Number(nextContactAt.slice(14, 16)));
    if (dueAt <= new Date() && (nextContactAt !== existing?.nextContactAt || nextAction !== existing?.nextAction)) throw new Error('Выберите будущее время для следующего действия');
  }
  return { name: trim(body.name, 120), phone: trim(body.phone, 80), telegram: trim(body.telegram, 80), source: trim(body.source, 120), status, thinkingUntil, lastContactAt, nextAction, nextContactAt: nextAction === 'none' ? '' : nextContactAt, closeReason, closedAt: status === 'lost' ? existing?.status === 'lost' ? existing.closedAt || new Date() : new Date() : null, notes: trim(body.notes) };
}
export async function syncLeadReminder(lead) {
  const filter = { leadId: lead._id, source: 'crm', sentAt: null, cancelledAt: null };
  const active = await Reminder.findOne(filter).sort({ createdAt: -1 });
  if (['won', 'lost'].includes(lead.status)) {
    await Reminder.updateMany({ leadId: lead._id, sentAt: null, cancelledAt: null }, { $set: { cancelledAt: new Date() } });
    return;
  }
  if (!lead.nextContactAt || !['call', 'write'].includes(lead.nextAction)) {
    if (active) await Reminder.updateMany(filter, { $set: { cancelledAt: new Date() } });
    return;
  }
  const dueAt = localToUtc(lead.nextContactAt.slice(0, 10), Number(lead.nextContactAt.slice(11, 13)), Number(lead.nextContactAt.slice(14, 16)));
  if (!dueAt || dueAt <= new Date()) return;
  if (active?.kind === lead.nextAction && active.dueAt.getTime() === dueAt.getTime()) return;
  if (active) await Reminder.updateMany(filter, { $set: { cancelledAt: new Date() } });
  await Reminder.create({ leadId: lead._id, chatId: String(process.env.TELEGRAM_OWNER_CHAT_ID), kind: lead.nextAction, source: 'crm', dueAt, preAlertAt: lead.nextAction === 'call' ? new Date(dueAt.getTime() - 30 * 60_000) : null });
}
export async function createLeadWithReminder(body) {
  const lead = await Lead.create(leadInput(body));
  try {
    await syncLeadReminder(lead);
    return lead;
  } catch (error) {
    await Reminder.deleteMany({ leadId: lead._id, source: 'crm' });
    await Lead.deleteOne({ _id: lead._id });
    throw error;
  }
}
function bookingInput(body) {
  const followUpAt = normalizeDate(body.followUpAt), expectedStartAt = normalizeDate(body.expectedStartAt);
  const amount = Number(body.amount);
  if (!trim(body.name, 120) || !followUpAt) throw new Error('Укажите имя и дату следующего контакта');
  if (expectedStartAt === null || !Number.isInteger(amount) || amount < 0 || amount > 100000000) throw new Error('Проверьте сумму брони и даты');
  const format = ['group', 'individual', 'undecided'].includes(body.format) ? body.format : 'undecided';
  return { name: trim(body.name, 120), phone: trim(body.phone, 80), telegram: trim(body.telegram, 80), amount, followUpAt, expectedStartAt, format, groupName: format === 'group' ? trim(body.groupName, 120) : '', status: ['reserved', 'converted', 'cancelled'].includes(body.status) ? body.status : 'reserved', notes: trim(body.notes) };
}
function handler(fn) { return (req, res) => Promise.resolve(fn(req, res)).catch(err => res.status(err.name === 'CastError' ? 404 : 400).json({ error: err.message || 'Ошибка' })); }
app.get('/api/students', auth, handler(async (_req, res) => res.json(await Student.find().sort({ status: 1, joinedAt: -1, createdAt: -1 }).lean())));
app.post('/api/students', auth, handler(async (req, res) => res.status(201).json(await createStudent(req.body))));
app.put('/api/students/:id', auth, handler(async (req, res) => {
  const data = studentInput(req.body);
  await assertGroupCapacity(data, req.params.id);
  const item = await Student.findByIdAndUpdate(req.params.id, data, { new: true, runValidators: true });
  if (!item) return res.status(404).json({ error: 'Ученик не найден' }); res.json(item);
}));
app.get('/api/leads', auth, handler(async (_req, res) => res.json(await Lead.find().sort({ createdAt: -1 }).lean())));
app.post('/api/leads', auth, handler(async (req, res) => {
  const lead = await createLeadWithReminder(req.body);
  res.status(201).json(lead);
}));
app.put('/api/leads/:id', auth, handler(async (req, res) => {
  const existing = await Lead.findById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Лид не найден' });
  const item = await Lead.findByIdAndUpdate(req.params.id, leadInput(req.body, existing), { new: true, runValidators: true });
  await syncLeadReminder(item);
  res.json(item);
}));
app.post('/api/leads/:id/convert', auth, handler(async (req, res) => {
  const lead = await Lead.findById(req.params.id); if (!lead) return res.status(404).json({ error: 'Лид не найден' });
  const student = await createStudent({ ...req.body, name: lead.name, phone: lead.phone, telegram: lead.telegram, notes: lead.notes });
  lead.status = 'won'; lead.nextAction = 'none'; lead.nextContactAt = '';
  await lead.save(); await syncLeadReminder(lead); res.status(201).json(student);
}));
app.get('/api/bookings', auth, handler(async (_req, res) => res.json(await Booking.find().sort({ status: 1, followUpAt: 1, createdAt: -1 }).lean())));
app.post('/api/bookings', auth, handler(async (req, res) => res.status(201).json(await Booking.create({ ...bookingInput(req.body), status: 'reserved' }))));
app.put('/api/bookings/:id', auth, handler(async (req, res) => {
  const existing = await Booking.findById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Бронь не найдена' });
  const data = bookingInput(req.body);
  if (existing.status === 'converted') data.status = 'converted';
  if (existing.followUpAt !== data.followUpAt || (existing.status !== 'reserved' && data.status === 'reserved')) data.notifiedAt = '';
  const item = await Booking.findByIdAndUpdate(req.params.id, data, { new: true, runValidators: true });
  res.json(item);
}));
app.post('/api/bookings/:id/convert', auth, handler(async (req, res) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Бронь не найдена' });
  if (booking.status !== 'reserved') throw new Error('В ученики можно перевести только активную бронь');
  const student = await createStudent({ ...req.body, name: booking.name, phone: booking.phone, telegram: booking.telegram, notes: req.body.notes ?? booking.notes });
  booking.status = 'converted'; await booking.save(); res.status(201).json(student);
}));
app.post('/api/contracts', auth, handler(async (req, res) => {
  const { pdf, filename } = await renderContractPdf(req.body, contractNumber());
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="contract.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`, 'Cache-Control': 'no-store' });
  res.send(pdf);
}));
app.post('/api/telegram/webhook', (req, res) => {
  if (!process.env.TELEGRAM_WEBHOOK_SECRET || !safeEqual(req.get('x-telegram-bot-api-secret-token'), process.env.TELEGRAM_WEBHOOK_SECRET)) return res.status(403).end();
  res.json({ ok: true }); handleTelegramUpdate(req.body).catch(err => console.error('Telegram update:', err));
});

const dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(dirname, '../dist')));
app.get('*', (req, res) => res.sendFile(path.join(dirname, '../dist/index.html')));
const port = Number(process.env.PORT || 3000);
if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
app.listen(port, '0.0.0.0', () => console.log(`CRM listening on ${port}`));
setupTelegram().catch(err => console.error('Telegram setup:', err.message));
startReminderWorker();
