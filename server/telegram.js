import { Student, Lead, Booking, Reminder, availableGroups, createStudent, createLeadWithReminder, syncLeadReminder } from './index.js';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { contractNumber, contractTariff, renderContractPdf, validateContractInput } from './contracts.js';

const BotDraft = mongoose.model('BotDraft', new mongoose.Schema({ chatId: { type: String, unique: true, required: true }, state: mongoose.Schema.Types.Mixed }, { timestamps: true }));
const BotSetting = mongoose.model('BotSetting', new mongoose.Schema({ key: { type: String, unique: true, required: true } }, { timestamps: true }));
const getSession = async chatId => (await BotDraft.findOne({ chatId }).lean())?.state;
const saveSession = (chatId, state) => BotDraft.updateOne({ chatId }, { $set: { state } }, { upsert: true });
const clearSession = chatId => BotDraft.deleteOne({ chatId });
const token = () => process.env.TELEGRAM_BOT_TOKEN;
const owner = () => String(process.env.TELEGRAM_OWNER_CHAT_ID || '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const button = (text, callback_data) => ({ text, callback_data });
const keyboard = rows => ({ inline_keyboard: rows });
const menuRow = [button('🏠 Меню', 'home')];
const menuKeyboard = { keyboard: [[{ text: '🏠 Меню' }], [{ text: '👥 Ученики' }, { text: '✦ Лиды' }], [{ text: '🔖 Бронирование' }, { text: '🔔 Напоминания' }], [{ text: '📄 Договоры' }]], is_persistent: true, resize_keyboard: true };
async function api(method, data) {
  const response = await fetch(`https://api.telegram.org/bot${token()}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const body = await response.json(); if (!body.ok) throw new Error(`${method}: ${body.description}`); return body.result;
}
async function sendPdf(chatId, pdf, filename) {
  const form = new FormData();
  form.set('chat_id', chatId);
  form.set('document', new Blob([pdf], { type: 'application/pdf' }), filename);
  const response = await fetch(`https://api.telegram.org/bot${token()}/sendDocument`, { method: 'POST', body: form });
  const body = await response.json();
  if (!body.ok) throw new Error(`sendDocument: ${body.description}`);
}
const send = (chat_id, text, rows = []) => api('sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup: keyboard(rows) });
const sendMenu = (chat_id, text) => api('sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup: menuKeyboard });
const present = async (chatId, text, rows, messageId) => {
  if (messageId) {
    try { return await api('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', reply_markup: keyboard(rows) }); }
    catch (error) { if (!String(error.message).includes('message is not modified')) return send(chatId, text, rows); }
  }
  return send(chatId, text, rows);
};
const answer = callback_query_id => api('answerCallbackQuery', { callback_query_id }).catch(() => {});
const week = joinedAt => Math.max(1, Math.floor((Date.now() - Date.parse(joinedAt + 'T00:00:00Z')) / 604800000) + 1);
const money = amount => `${new Intl.NumberFormat('ru-RU').format(amount)} ₸`;
const tariff = format => format === 'group' ? 120000 : 250000;
const groupKey = name => crypto.createHash('sha256').update(name).digest('hex').slice(0, 12);
const parseAmount = value => {
  const normalized = value.replace(/\s/g, '');
  return /^\d+$/.test(normalized) ? Number(normalized) : NaN;
};
const currentYear = () => Number(new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'Asia/Almaty' }).format(new Date()));
const almatyDate = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Almaty' }).format(new Date());
const dateTimeLabel = date => new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty' }).format(date);
const callTimeLabel = date => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Almaty' }).format(date);
const reminderKinds = { call: 'Созвон', write: 'Написать', other: 'Другое' };
export function localToUtc(day, hour, minute) {
  const [y, m, d] = day.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d, hour, minute);
  let result = target;
  const formatter = new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Almaty' });
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(formatter.formatToParts(new Date(result)).map(x => [x.type, Number(x.value)]));
    const observed = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    result += target - observed;
  }
  const p = Object.fromEntries(formatter.formatToParts(new Date(result)).map(x => [x.type, Number(x.value)]));
  return p.year === y && p.month === m && p.day === d && p.hour === hour && p.minute === minute ? new Date(result) : null;
}
function monthOffset(month, offset) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
}
function calendarRows(month, prefix = 'rem') {
  const [year, number] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const rows = [[button('Пн', 'rem_ignore'), button('Вт', 'rem_ignore'), button('Ср', 'rem_ignore'), button('Чт', 'rem_ignore'), button('Пт', 'rem_ignore'), button('Сб', 'rem_ignore'), button('Вс', 'rem_ignore')]];
  for (let start = 0; start < offset + days; start += 7) {
    const row = [];
    for (let cell = start; cell < start + 7; cell++) {
      const day = cell - offset + 1;
      const iso = `${month}-${String(day).padStart(2, '0')}`;
      row.push(day < 1 || day > days || iso < almatyDate() ? button('·', 'rem_ignore') : button(String(day), `${prefix}_day:${iso}`));
    }
    rows.push(row);
  }
  const navigation = [];
  if (month > almatyDate().slice(0, 7)) navigation.push(button('←', `${prefix}_month:${monthOffset(month, -1)}`));
  navigation.push(button(new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first), 'rem_ignore'));
  if (month < monthOffset(almatyDate().slice(0, 7), 23)) navigation.push(button('→', `${prefix}_month:${monthOffset(month, 1)}`));
  rows.unshift(navigation);
  return rows;
}
async function showReminderCalendar(chatId, session, month = almatyDate().slice(0, 7), messageId) {
  session.step = 'reminderDate'; session.month = month; await saveSession(chatId, session);
  return present(chatId, `📅 Выберите день для напоминания по лиду <b>${esc(session.leadName)}</b>\nЧасовой пояс: Алматы`, [...calendarRows(month), [button('Отмена', `lead:${session.leadId}`)]], messageId);
}
async function showReminderHours(chatId, session, messageId) {
  session.step = 'reminderHour'; await saveSession(chatId, session);
  const rows = Array.from({ length: 6 }, (_, i) => Array.from({ length: 4 }, (_, j) => button(`${String(i * 4 + j).padStart(2, '0')}:00`, `rem_hour:${i * 4 + j}`)));
  rows.push([button('← Календарь', `rem_month:${session.date.slice(0, 7)}`)]);
  return present(chatId, `🕐 ${esc(session.date)} · выберите час (Алматы)`, rows, messageId);
}
async function showReminderMinutes(chatId, session, messageId) {
  session.step = 'reminderMinute'; await saveSession(chatId, session);
  const rows = Array.from({ length: 3 }, (_, i) => Array.from({ length: 4 }, (_, j) => button(`${String(session.hour).padStart(2, '0')}:${String((i * 4 + j) * 5).padStart(2, '0')}`, `rem_minute:${(i * 4 + j) * 5}`)));
  rows.push([button('← Часы', 'rem_back_hours')]);
  return present(chatId, `🕐 ${esc(session.date)} · выберите точное время (шаг 5 минут)`, rows, messageId);
}
async function showLeadCalendar(chatId, session, month = almatyDate().slice(0, 7), messageId) {
  session.step = 'leadDate'; session.month = month; await saveSession(chatId, session);
  return present(chatId, `📅 Когда ${session.kind === 'call' ? 'созвониться с' : 'написать'} <b>${esc(session.data.name)}</b>?\nВыберите дату по времени Алматы.`, calendarRows(month, 'lead'), messageId);
}
async function showLeadHours(chatId, session, messageId) {
  session.step = 'leadHour'; await saveSession(chatId, session);
  const rows = Array.from({ length: 6 }, (_, i) => Array.from({ length: 4 }, (_, j) => button(`${String(i * 4 + j).padStart(2, '0')}:00`, `lead_hour:${i * 4 + j}`)));
  rows.push([button('← Календарь', `lead_month:${session.date.slice(0, 7)}`)]);
  return present(chatId, `🕐 ${esc(session.date)} · выберите час (Алматы)`, rows, messageId);
}
async function showLeadMinutes(chatId, session, messageId) {
  session.step = 'leadMinute'; await saveSession(chatId, session);
  const rows = Array.from({ length: 3 }, (_, i) => Array.from({ length: 4 }, (_, j) => button(`${String(session.hour).padStart(2, '0')}:${String((i * 4 + j) * 5).padStart(2, '0')}`, `lead_minute:${(i * 4 + j) * 5}`)));
  rows.push([button('← Часы', 'lead_back_hours')]);
  return present(chatId, `🕐 ${esc(session.date)} · выберите время (шаг 5 минут)`, rows, messageId);
}
async function showReminderAlert(chatId, session, messageId) {
  session.step = 'reminderAlert'; await saveSession(chatId, session);
  if (session.kind === 'call') return present(chatId, `📞 Созвон с <b>${esc(session.leadName)}</b>\n${dateTimeLabel(localToUtc(session.date, session.hour, session.minute))} (Алматы)\n\nЗа 30 минут бот пришлёт имя, номер и отдельный текст для клиента. В момент созвона придёт второе напоминание.${localToUtc(session.date, session.hour, session.minute).getTime() - Date.now() < 30 * 60_000 ? '\n\nДо созвона меньше 30 минут: первое уведомление придёт сразу.' : ''}`, [[button('Создать напоминание', 'rem_alert:30')], [button('← Время', 'rem_back_minutes')]], messageId);
  return present(chatId, `🔔 ${esc(session.leadName)} · ${reminderKinds[session.kind]}\n${dateTimeLabel(localToUtc(session.date, session.hour, session.minute))} (Алматы)\n\nКогда прислать уведомление?`, [[button('В выбранное время', 'rem_alert:0')], [button('За 30 минут и в выбранное время', 'rem_alert:30')], [button('← Время', 'rem_back_minutes')]], messageId);
}
async function beginReminder(chatId, leadId) {
  const lead = await Lead.findById(leadId).lean();
  if (!lead) return send(chatId, 'Лид не найден.', [[button('← Лиды', 'leads')]]);
  await saveSession(chatId, { type: 'reminder', step: 'reminderKind', leadId: String(lead._id), leadName: lead.name });
  return send(chatId, `⏰ Что напомнить по лиду <b>${esc(lead.name)}</b>?`, [[button('📞 Созвон', 'rem_kind:call')], [button('💬 Написать', 'rem_kind:write')], [button('✍️ Другое', 'rem_kind:other')], [button('Отмена', `lead:${leadId}`)]]);
}
async function listReminders(chatId, leadId) {
  const lead = await Lead.findById(leadId).lean();
  if (!lead) return send(chatId, 'Лид не найден.', [[button('← Лиды', 'leads')]]);
  const items = await Reminder.find({ leadId, cancelledAt: null, sentAt: null }).sort({ dueAt: 1 }).limit(20).lean();
  const rows = items.map(item => [button(`✕ ${reminderKinds[item.kind]} · ${dateTimeLabel(item.dueAt)}`, `rem_cancel:${item._id}`)]);
  rows.push([button('＋ Новое напоминание', `rem_new:${leadId}`)], [button('← Лид', `lead:${leadId}`)]);
  return send(chatId, `<b>Напоминания · ${esc(lead.name)}</b>\n${items.length ? 'Нажмите на напоминание, чтобы отменить его:' : 'Активных напоминаний нет.'}`, rows);
}
async function allReminders(chatId) {
  const items = await Reminder.find({ chatId, cancelledAt: null, sentAt: null }).sort({ dueAt: 1 }).limit(20).populate('leadId', 'name').lean();
  const rows = items.filter(item => item.leadId).map(item => [button(`${reminderKinds[item.kind]} · ${item.leadId.name} · ${dateTimeLabel(item.dueAt)}`, `rem_list:${item.leadId._id}`)]);
  rows.push(menuRow);
  return send(chatId, `<b>🔔 Ближайшие напоминания</b>\n${items.length ? 'Выберите лида для управления:' : 'Пока нет запланированных напоминаний.'}`, rows);
}
function parseShortDate(value) {
  const match = /^(\d{2})\.(\d{2})$/.exec(value);
  if (!match) return null;
  const iso = `${currentYear()}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}
async function showGroupOptions(chatId, session, page = 0) {
  const groups = await availableGroups();
  session.groups = groups;
  session.step = 'groupChoice';
  await saveSession(chatId, session);
  const pages = Math.max(1, Math.ceil(groups.length / 8));
  const currentPage = Math.min(Math.max(page, 0), pages - 1);
  const rows = groups.slice(currentPage * 8, currentPage * 8 + 8).map((group, i) => [button(`${group._id.slice(0, 36)} · ${group.count}/4`, `group_pick:${currentPage * 8 + i}`)]);
  if (pages > 1) {
    const navigation = [];
    if (currentPage > 0) navigation.push(button('← Назад', `group_page:${currentPage - 1}`));
    if (currentPage + 1 < pages) navigation.push(button('Далее →', `group_page:${currentPage + 1}`));
    rows.push(navigation);
  }
  rows.push([button('＋ Новая группа', 'group_new')]);
  await send(chatId, groups.length ? 'Выберите группу со свободным местом. Число справа показывает заполненность:' : 'Свободных групп пока нет. Создайте новую:', rows);
}
async function startStudentDetails(chatId, session, format, groupName = '') {
  session.data.format = format;
  session.data.groupName = groupName;
  session.step = 'planWeek';
  await saveSession(chatId, session);
  await send(chatId, 'Какая сейчас неделя <b>по программе обучения</b>? Введите число, например 2. Это значение можно позже изменить в CRM.');
}
async function askPrice(chatId, session) {
  session.step = 'priceChoice';
  await saveSession(chatId, session);
  const standard = tariff(session.data.format);
  await send(chatId, `Стоимость обучения по тарифу — <b>${money(standard)}</b>. Если ученик пришёл со скидкой, укажите другую сумму.`, [[button(`По тарифу · ${money(standard)}`, 'price_tariff')], [button('Скидка / другая сумма', 'price_custom')]]);
}
async function askPayment(chatId, session) {
  session.data.paidAmount = session.data.tuitionPrice;
  return finishStudent(chatId, session);
}
async function finishStudent(chatId, session) {
  try { await createStudent(session.data); }
  catch (error) {
    await send(chatId, esc(error.message));
    if (session.data.format === 'group') return showGroupOptions(chatId, session);
    return;
  }
  if (session.bookingId) await Booking.updateOne({ _id: session.bookingId, status: 'reserved' }, { $set: { status: 'converted' } }).catch(error => console.error('Telegram booking conversion:', error.message));
  await clearSession(chatId);
  const paid = session.data.paidAmount ?? session.data.tuitionPrice;
  await send(chatId, `✅ Ученик ${esc(session.data.name)} добавлен.\n\n📖 Неделя по программе: ${session.data.planWeek}\n💳 Стоимость: ${money(session.data.tuitionPrice)}\n💰 Оплачено: ${money(paid)}`, [[button('👥 Ученики', 'students')], menuRow]);
}

async function home(chatId) {
  const [students, leads, bookings] = await Promise.all([Student.countDocuments({ status: 'active' }), Lead.countDocuments({ status: { $nin: ['won', 'lost'] } }), Booking.countDocuments({ status: 'reserved' })]);
  await sendMenu(chatId, `<b>Abylai CRM</b>\n\n👥 Активных учеников: <b>${students}</b>\n✦ Лидов в работе: <b>${leads}</b>\n🔖 Броней: <b>${bookings}</b>\n\nВсе разделы доступны на клавиатуре ниже.`);
}
async function contractsMenu(chatId) {
  return send(chatId, '<b>📄 Договоры</b>\nВыберите шаблон. Я спрошу ФИО, ИИН, e-mail и телефон заказчика, затем отправлю готовый PDF.', [[button('👥 Группа', 'contract_format:group'), button('👤 Индивидуально', 'contract_format:individual')], menuRow]);
}
async function finishContract(chatId, session) {
  try {
    const input = validateContractInput(session.data);
    const { pdf, filename } = await renderContractPdf(input, contractNumber());
    await sendPdf(chatId, pdf, filename);
    await clearSession(chatId);
    return send(chatId, '✅ Договор готов. PDF можно открыть или скачать выше.', [[button('📄 Ещё договор', 'contracts')], menuRow]);
  } catch (error) {
    return send(chatId, `Не удалось создать договор: ${esc(error.message)}. Проверьте данные или отправьте /cancel.`);
  }
}
async function studentsMenu(chatId) {
  const count = await Student.countDocuments({ status: 'active' });
  return send(chatId, `<b>👥 Ученики</b>\nСейчас обучаются: <b>${count}</b>\n\nЧто хотите сделать?`, [[button('Посмотреть учеников', 'student_collections')], [button('＋ Добавить ученика', 'add_student')], menuRow]);
}
async function studentCollections(chatId) {
  const [groups, individuals] = await Promise.all([
    Student.distinct('groupName', { status: 'active', format: 'group', groupName: { $ne: '' } }),
    Student.countDocuments({ status: 'active', format: 'individual' })
  ]);
  return send(chatId, '<b>Действующие ученики</b>\nВыберите формат обучения:', [[button(`👥 Группы · ${groups.length}`, 'student_groups:0')], [button(`👤 Индивидуальные · ${individuals}`, 'student_individuals:0')], [button('← Ученики', 'students')], menuRow]);
}
async function studentGroups(chatId, page = 0) {
  const groups = await Student.aggregate([{ $match: { status: 'active', format: 'group', groupName: { $ne: '' } } }, { $group: { _id: '$groupName', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]);
  const pages = Math.max(1, Math.ceil(groups.length / 8));
  const current = Math.min(Math.max(page, 0), pages - 1);
  const rows = groups.slice(current * 8, current * 8 + 8).map(group => [button(`${group._id.slice(0, 34)} · ${group.count} ${group.count === 1 ? 'ученик' : 'ученика'}`, `group_view:${groupKey(group._id)}:${current}`)]);
  const nav = [];
  if (current > 0) nav.push(button('← Предыдущие', `student_groups:${current - 1}`));
  if (current + 1 < pages) nav.push(button('Следующие →', `student_groups:${current + 1}`));
  if (nav.length) rows.push(nav);
  rows.push([button('← Форматы', 'student_collections')], menuRow);
  return send(chatId, groups.length ? `<b>Группы</b> · страница ${current + 1}/${pages}\nВыберите группу:` : '<b>Группы</b>\nДействующих групп пока нет.', rows);
}
async function groupStudents(chatId, key, page = 0) {
  const groups = await Student.distinct('groupName', { status: 'active', format: 'group', groupName: { $ne: '' } });
  const name = groups.find(group => groupKey(group) === key);
  if (!name) return studentGroups(chatId, page);
  const items = await Student.find({ status: 'active', format: 'group', groupName: name }).sort({ name: 1 }).lean();
  const rows = items.map(student => [button(`${student.name} · ${student.planWeek ? `${student.planWeek} нед. по программе` : `${week(student.joinedAt)} нед. с начала`}`, `student:${student._id}:g:${key}:${page}`)]);
  rows.push([button('← Группы', `student_groups:${page}`)], menuRow);
  return send(chatId, `<b>Группа «${esc(name)}»</b>\n${items.length} из 4 мест занято. Выберите ученика:`, rows);
}
async function individualStudents(chatId, page = 0) {
  const query = { status: 'active', format: 'individual' };
  const count = await Student.countDocuments(query);
  const pages = Math.max(1, Math.ceil(count / 10));
  const current = Math.min(Math.max(page, 0), pages - 1);
  const items = await Student.find(query).sort({ name: 1 }).skip(current * 10).limit(10).lean();
  const rows = items.map(student => [button(`${student.name} · ${student.planWeek ? `${student.planWeek} нед. по программе` : `${week(student.joinedAt)} нед. с начала`}`, `student:${student._id}:i:${current}`)]);
  const nav = [];
  if (current > 0) nav.push(button('← Предыдущие', `student_individuals:${current - 1}`));
  if (current + 1 < pages) nav.push(button('Следующие →', `student_individuals:${current + 1}`));
  if (nav.length) rows.push(nav);
  rows.push([button('← Форматы', 'student_collections')], menuRow);
  return send(chatId, count ? `<b>Индивидуальные ученики</b> · страница ${current + 1}/${pages}\nВыберите ученика:` : '<b>Индивидуальные ученики</b>\nПока никого нет.', rows);
}
async function leadsMenu(chatId) {
  const count = await Lead.countDocuments({ status: { $nin: ['won', 'lost'] } });
  return send(chatId, `<b>✦ Лиды</b>\nВ работе: <b>${count}</b>\n\nЧто хотите сделать?`, [[button('Посмотреть лидов', 'leads_view:0')], [button('＋ Создать лида', 'add_lead')], menuRow]);
}
async function listLeads(chatId, page = 0) {
  const query = { status: { $nin: ['won', 'lost'] } };
  const count = await Lead.countDocuments(query);
  const pages = Math.max(1, Math.ceil(count / 10));
  const current = Math.min(Math.max(page, 0), pages - 1);
  const items = await Lead.find(query).sort({ createdAt: -1 }).skip(current * 10).limit(10).lean();
  const labels = { new: 'Новый', contacted: 'Связались', thinking: 'Думает' };
  const rows = items.map(lead => [button(`${lead.name} · ${labels[lead.status] || lead.status}`, `lead:${lead._id}:${current}`)]);
  const nav = [];
  if (current > 0) nav.push(button('← Предыдущие', `leads_view:${current - 1}`));
  if (current + 1 < pages) nav.push(button('Следующие →', `leads_view:${current + 1}`));
  if (nav.length) rows.push(nav);
  rows.push([button('＋ Создать лида', 'add_lead')], [button('← Лиды', 'leads')], menuRow);
  return send(chatId, count ? `<b>Лиды в работе</b> · страница ${current + 1}/${pages}\nВыберите лида:` : '<b>Лиды в работе</b>\nПока никого нет.', rows);
}
async function listBookings(chatId) {
  const items = await Booking.find({ status: 'reserved' }).sort({ followUpAt: 1 }).limit(30).lean();
  const rows = items.map(x => [button(`${x.name} · ${money(x.amount)} · ${x.followUpAt}`, `booking:${x._id}`)]);
  rows.push([button('＋ Добавить бронь', 'add_booking')], menuRow);
  return send(chatId, items.length ? '<b>Активные бронирования</b>\nВыберите бронь:' : '<b>Бронирование</b>\nПока активных броней нет.', rows);
}
async function bookingDetails(chatId, id) {
  const x = await Booking.findById(id).lean();
  if (!x) return send(chatId, 'Бронь не найдена.', [[button('← Бронирование', 'bookings')]]);
  return send(chatId, `<b>🔖 ${esc(x.name)}</b>\n\nСумма брони: <b>${money(x.amount)}</b>\n📅 Следующий контакт: <b>${esc(x.followUpAt)}</b>${x.expectedStartAt ? `\n🎓 Планируемый старт: ${esc(x.expectedStartAt)}` : ''}${x.phone ? `\n📞 ${esc(x.phone)}` : ''}${x.telegram ? `\n💬 ${esc(x.telegram)}` : ''}${x.notes ? `\n\n📝 ${esc(x.notes)}` : ''}`, [[button('Изменить сумму', `book_edit_amount:${id}`), button('Перенести контакт', `book_edit_date:${id}`)], ...(x.status === 'reserved' ? [[button('Добавить в ученики', `book_convert:${id}`)]] : []), [button('← Бронирование', 'bookings')], menuRow]);
}
async function showBookingCalendar(chatId, session, month = almatyDate().slice(0, 7), messageId) {
  session.step = 'bookingDate'; session.month = month; await saveSession(chatId, session);
  const label = session.type === 'bookingEdit' ? 'нового контакта' : session.dateField === 'followUpAt' ? 'следующего контакта' : 'планируемого старта';
  const back = session.type === 'bookingEdit' ? `booking:${session.bookingId}` : 'bookings';
  return present(chatId, `📅 Выберите дату ${label} для <b>${esc(session.data?.name || session.bookingName)}</b>`, [...calendarRows(month, 'book'), ...(session.type === 'booking' && session.dateField === 'expectedStartAt' ? [[button('Пока не знаю', 'book_skip_start')]] : []), [button('Отмена', back)]], messageId);
}
async function finishBooking(chatId, session) {
  try {
    const booking = await Booking.create(session.data);
    await clearSession(chatId);
    return send(chatId, `✅ Бронь ${esc(booking.name)} сохранена.\nСумма: ${money(booking.amount)}\nСледующий контакт: ${esc(booking.followUpAt)}\n\nВ день контакта пришлю напоминание в 10:00 (Алматы).`, [[button('Открыть бронь', `booking:${booking._id}`)], [button('← Бронирование', 'bookings')]]);
  } catch (error) { return send(chatId, esc(error.message)); }
}
async function studentDetails(chatId, id, back = 'students') {
  const x = await Student.findById(id).lean(); if (!x) return send(chatId, 'Ученик не найден.', [[button('← Ученики', 'students')]]);
  const paid = x.paidAmount ?? ((x.payments || []).length ? x.payments.reduce((sum, payment) => sum + payment.amount, 0) : x.tuitionPrice ?? tariff(x.format));
  const backLabel = back.startsWith('group_view:') ? '← Группа' : back.startsWith('student_individuals:') ? '← Индивидуальные' : '← Ученики';
  const context = back.startsWith('group_view:') ? `:g:${back.slice(11)}` : back.startsWith('student_individuals:') ? `:i:${back.slice(20)}` : '';
  await send(chatId, `<b>${esc(x.name)}</b>\n\n📅 Старт: ${esc(x.joinedAt)}\n📖 Неделя по программе: <b>${x.planWeek || 'не указана'}</b>\n🗓 С даты старта: ${week(x.joinedAt)} нед.\n🎓 ${x.format === 'group' ? `Группа: ${esc(x.groupName)}` : 'Индивидуальное обучение'}\n💳 Стоимость: ${money(x.tuitionPrice ?? tariff(x.format))}\n💰 Оплачено: ${money(paid)}${x.phone ? `\n📞 ${esc(x.phone)}` : ''}${x.telegram ? `\n💬 ${esc(x.telegram)}` : ''}${x.notes ? `\n\n📝 ${esc(x.notes)}` : ''}`, [[button('Изменить стоимость', `student_edit_price:${id}${context}`), button('Изменить оплату', `student_edit_paid:${id}${context}`)], [button(backLabel, back)], menuRow]);
}
async function leadDetails(chatId, id, page = 0) {
  const x = await Lead.findById(id).lean(); if (!x) return send(chatId, 'Лид не найден.', [[button('← Лиды', 'leads')]]);
  const labels = { new:'Новый', contacted:'Связались', thinking:'Думает', won:'Ученик', lost:'Потерян' };
  const next = await Reminder.findOne({ leadId: id, cancelledAt: null, sentAt: null }).sort({ dueAt: 1 }).lean();
  await send(chatId, `<b>${esc(x.name)}</b>\n\nСтатус: <b>${labels[x.status]}</b>${x.phone ? `\n📞 ${esc(x.phone)}` : ''}${x.thinkingUntil ? `\n⏳ Думает до: ${esc(x.thinkingUntil)}` : ''}${next ? `\n🔔 Ближайшее: ${esc(reminderKinds[next.kind])}, ${dateTimeLabel(next.dueAt)}` : ''}${x.notes ? `\n\n📝 ${esc(x.notes)}` : ''}`, [[button('⏰ Напоминания', `rem_list:${id}`)], [button('Связались', `status:${id}:contacted`), button('Думает', `status:${id}:thinking`)], [button('Успешно', `status:${id}:won`), button('Потерян', `status:${id}:lost`)], [button('← Список лидов', `leads_view:${page}`)], menuRow]);
}
async function startAdd(chatId, type) {
  await saveSession(chatId, { type, step: 'name', data: {} });
  await send(chatId, `Добавляем ${type === 'student' ? 'ученика' : type === 'booking' ? 'бронь' : 'лида'}.\n\nВведите имя. Для отмены — /cancel`);
}
async function handleInput(chatId, text) {
  const s = await getSession(chatId); if (!s) return home(chatId);
  const value = text.trim().slice(0, 200);
  if (!value) return send(chatId, 'Введите значение или /cancel.');
  if (s.type === 'contract') {
    if (s.step === 'name') {
      if (value.length < 5 || !/^[\p{L}\s'’.-]+$/u.test(value)) return send(chatId, 'Введите полное ФИО заказчика.');
      s.data.name = value; s.step = 'iin'; await saveSession(chatId, s); return send(chatId, 'ИИН заказчика — 12 цифр:');
    }
    if (s.step === 'iin') {
      if (!/^\d{12}$/.test(value.replace(/\s/g, ''))) return send(chatId, 'ИИН должен содержать ровно 12 цифр.');
      s.data.iin = value.replace(/\s/g, ''); s.step = 'email'; await saveSession(chatId, s); return send(chatId, 'E-mail заказчика:');
    }
    if (s.step === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return send(chatId, 'Введите корректный e-mail.');
      s.data.email = value; s.step = 'phone'; await saveSession(chatId, s); return send(chatId, 'Телефон заказчика:');
    }
    if (s.step === 'phone') {
      if (!/^\+?[\d\s()-]+$/.test(value) || value.replace(/\D/g, '').length < 10) return send(chatId, 'Введите телефон с кодом страны, например +7 775 000 00 00.');
      s.data.phone = value; s.step = 'priceChoice'; await saveSession(chatId, s);
      return send(chatId, `Стоимость договора: ${money(contractTariff(s.data.format))}. Оставить тариф или указать сумму со скидкой?`, [[button(`Тариф · ${money(contractTariff(s.data.format))}`, 'contract_price:tariff')], [button('✏️ Другая сумма', 'contract_price:custom')], menuRow]);
    }
    if (s.step === 'priceInput') {
      const price = parseAmount(value);
      if (!Number.isSafeInteger(price) || price < 1 || price > 100000000) return send(chatId, 'Введите сумму от 1 до 100 000 000 тенге.');
      s.data.price = price; return finishContract(chatId, s);
    }
    return send(chatId, 'Выберите вариант кнопками выше или отправьте /cancel.');
  }
  if (s.type === 'reminder') {
    if (s.step === 'reminderNote') { s.note = value; return showReminderCalendar(chatId, s); }
    return send(chatId, 'Выберите дату и время кнопками выше или отправьте /cancel.');
  }
  if (s.type === 'lead' && s.step === 'leadPhoneForCall') {
    if (value === '-') return send(chatId, 'Для напоминания о созвоне нужен номер клиента. Введите телефон:');
    s.data.phone = value; return showLeadCalendar(chatId, s);
  }
  if (s.type === 'studentEdit') {
    const amount = parseAmount(value);
    const x = await Student.findById(s.studentId);
    if (!x) { await clearSession(chatId); return send(chatId, 'Ученик не найден.'); }
    const oldPrice = x.tuitionPrice ?? tariff(x.format);
    const oldPaid = x.paidAmount ?? ((x.payments || []).length ? x.payments.reduce((sum, payment) => sum + payment.amount, 0) : oldPrice);
    const ceiling = s.field === 'paidAmount' ? oldPrice : 100000000;
    if (!Number.isInteger(amount) || amount < 0 || amount > ceiling || (s.field === 'tuitionPrice' && oldPaid !== oldPrice && amount < oldPaid)) return send(chatId, `Введите сумму от 0 до ${money(ceiling)}. Стоимость не может быть ниже уже оплаченной суммы.`);
    x[s.field] = amount;
    if (s.field === 'tuitionPrice' && oldPaid === oldPrice) x.paidAmount = amount;
    await x.save(); await clearSession(chatId); return studentDetails(chatId, s.studentId, s.back || 'students');
  }
  if (s.type === 'bookingEdit') {
    if (s.step === 'amount') {
      const amount = parseAmount(value);
      if (!Number.isInteger(amount) || amount < 0 || amount > 100000000) return send(chatId, 'Введите сумму брони числом в тенге.');
      await Booking.updateOne({ _id: s.bookingId, status: 'reserved' }, { $set: { amount } }); await clearSession(chatId); return bookingDetails(chatId, s.bookingId);
    }
    return send(chatId, 'Выберите дату в календаре выше или отправьте /cancel.');
  }
  if (s.step === 'name') { s.data.name = value; s.step = s.type === 'student' ? 'joinedAt' : 'phone'; await saveSession(chatId, s); return send(chatId, s.type === 'student' ? `Дата начала обучения в формате ДД.ММ (например, 26.11). Год подставлю автоматически: ${currentYear()}.` : 'Телефон (или «-», если нет):'); }
  if (s.type === 'booking') {
    if (s.step === 'phone') { s.data.phone = value === '-' ? '' : value; s.step = 'amount'; await saveSession(chatId, s); return send(chatId, 'Сумма брони в тенге (например, 20000):'); }
    if (s.step === 'amount') {
      const amount = parseAmount(value);
      if (!Number.isInteger(amount) || amount < 0 || amount > 100000000) return send(chatId, 'Введите сумму брони числом в тенге.');
      s.data.amount = amount; s.dateField = 'followUpAt'; return showBookingCalendar(chatId, s);
    }
    if (s.step === 'notes') { s.data.notes = value === '-' ? '' : value; return finishBooking(chatId, s); }
    return send(chatId, 'Выберите дату в календаре выше или отправьте /cancel.');
  }
  if (s.type === 'student') {
    if (s.step === 'joinedAt') {
      const joinedAt = parseShortDate(value);
      if (!joinedAt) return send(chatId, 'Нужна дата в формате ДД.ММ, например 26.11. Проверьте число и месяц.');
      s.data.joinedAt = joinedAt; s.step = 'format'; await saveSession(chatId, s); return send(chatId, 'Формат обучения:', [[button('Группа', 'format:group'), button('Индивидуально', 'format:individual')]]);
    }
    if (s.step === 'groupName') {
      return startStudentDetails(chatId, s, 'group', value);
    }
    if (s.step === 'planWeek') {
      const planWeek = Number(value);
      if (!/^\d+$/.test(value) || !Number.isInteger(planWeek) || planWeek < 1 || planWeek > 104) return send(chatId, 'Введите номер недели по программе числом от 1 до 104.');
      s.data.planWeek = planWeek;
      return askPrice(chatId, s);
    }
    if (s.step === 'priceInput') {
      const amount = parseAmount(value);
      if (!Number.isInteger(amount) || amount < 0 || amount > 100000000) return send(chatId, 'Введите согласованную стоимость числом в тенге, например 100000.');
      s.data.tuitionPrice = amount;
      return askPayment(chatId, s);
    }
    if (s.step === 'paymentAmount') {
      const amount = parseAmount(value);
      if (!Number.isInteger(amount) || amount < 1 || amount > s.data.tuitionPrice) return send(chatId, `Введите сумму оплаты от 1 до ${money(s.data.tuitionPrice)}.`);
      s.data.initialPaidAmount = amount;
      s.step = 'paymentDate'; await saveSession(chatId, s);
      return send(chatId, `Дата оплаты в формате ДД.ММ (например, 26.11). Год: ${currentYear()}.`);
    }
    if (s.step === 'paymentDate') {
      const paidAt = parseShortDate(value);
      if (!paidAt) return send(chatId, 'Нужна дата оплаты в формате ДД.ММ, например 26.11.');
      s.data.payments = [{ amount: s.data.initialPaidAmount, paidAt }];
      delete s.data.initialPaidAmount;
      return finishStudent(chatId, s);
    }
    return send(chatId, 'Продолжите выбор кнопкой выше или отправьте /cancel.');
  } else {
    if (s.step === 'phone') { s.data.phone = value === '-' ? '' : value; s.step = 'notes'; await saveSession(chatId, s); return send(chatId, 'Заметка о лиде (или «-», если нет):'); }
    if (s.step === 'notes') { s.data.notes = value === '-' ? '' : value; s.step = 'leadAction'; await saveSession(chatId, s); return send(chatId, `Что запланировано для <b>${esc(s.data.name)}</b>?\nВыберите действие, затем дату и время. Напоминание добавится автоматически вместе с лидом.`, [[button('📞 Созвон', 'lead_kind:call')], [button('💬 Написать', 'lead_kind:write')]]); }
    return send(chatId, 'Продолжите выбор кнопками выше или отправьте /cancel.');
  }
}
export async function handleTelegramUpdate(update) {
  if (!token() || !owner()) return;
  const message = update.message; const callback = update.callback_query;
  const chatId = String(message?.chat?.id ?? callback?.message?.chat?.id ?? '');
  if (!chatId || chatId !== owner()) { if (callback) await answer(callback.id); return; }
  if (callback) {
    await answer(callback.id);
    const data = callback.data || '';
    if (data === 'home') { await clearSession(chatId); return home(chatId); }
    if (data === 'contracts') { await clearSession(chatId); return contractsMenu(chatId); }
    if (data.startsWith('contract_format:')) {
      const format = data.slice(16);
      if (!['group', 'individual'].includes(format)) return;
      await saveSession(chatId, { type: 'contract', step: 'name', data: { format } });
      return send(chatId, `Договор: <b>${format === 'group' ? 'Группа' : 'Индивидуально'}</b>\n\nВведите ФИО заказчика. Для отмены — /cancel.`);
    }
    if (data.startsWith('contract_price:')) {
      const s = await getSession(chatId);
      if (s?.type !== 'contract' || s.step !== 'priceChoice') return contractsMenu(chatId);
      if (data === 'contract_price:tariff') { s.data.price = contractTariff(s.data.format); return finishContract(chatId, s); }
      if (data === 'contract_price:custom') { s.step = 'priceInput'; await saveSession(chatId, s); return send(chatId, 'Введите согласованную стоимость в тенге:'); }
      return;
    }
    if (data === 'students') { await clearSession(chatId); return studentsMenu(chatId); }
    if (data === 'student_collections') return studentCollections(chatId);
    if (data.startsWith('student_groups:')) return studentGroups(chatId, Number(data.slice(15)) || 0);
    if (data.startsWith('student_individuals:')) return individualStudents(chatId, Number(data.slice(20)) || 0);
    if (data.startsWith('group_view:')) {
      const [, key, page] = data.split(':');
      if (!/^[a-f0-9]{12}$/.test(key)) return studentGroups(chatId);
      return groupStudents(chatId, key, Number(page) || 0);
    }
    if (data === 'leads') { await clearSession(chatId); return leadsMenu(chatId); }
    if (data.startsWith('leads_view:')) return listLeads(chatId, Number(data.slice(11)) || 0);
    if (data === 'bookings') { await clearSession(chatId); return listBookings(chatId); }
    if (data === 'rem_all') { await clearSession(chatId); return allReminders(chatId); }
    if (data === 'add_student') return startAdd(chatId, 'student');
    if (data === 'add_lead') return startAdd(chatId, 'lead');
    if (data === 'add_booking') return startAdd(chatId, 'booking');
    if (data.startsWith('student:')) {
      const [, id, scope, key, page] = data.split(':');
      if (!/^[a-f0-9]{24}$/.test(id)) return studentsMenu(chatId);
      const back = scope === 'g' && /^[a-f0-9]{12}$/.test(key) ? `group_view:${key}:${Number(page) || 0}` : scope === 'i' ? `student_individuals:${Number(key) || 0}` : 'students';
      return studentDetails(chatId, id, back);
    }
    if (data.startsWith('lead:')) {
      const [, id, page] = data.split(':');
      if (!/^[a-f0-9]{24}$/.test(id)) return leadsMenu(chatId);
      return leadDetails(chatId, id, Number(page) || 0);
    }
    if (data.startsWith('booking:')) return bookingDetails(chatId, data.slice(8));
    if (data.startsWith('student_edit_')) {
      const [action, id, scope, value, page] = data.split(':');
      if (!['student_edit_price', 'student_edit_paid'].includes(action) || !/^[a-f0-9]{24}$/.test(id)) return;
      const x = await Student.findById(id).lean(); if (!x) return send(chatId, 'Ученик не найден.');
      const field = action === 'student_edit_price' ? 'tuitionPrice' : 'paidAmount';
      const back = scope === 'g' && /^[a-f0-9]{12}$/.test(value) ? `group_view:${value}:${Number(page) || 0}` : scope === 'i' ? `student_individuals:${Number(value) || 0}` : 'students';
      await saveSession(chatId, { type: 'studentEdit', step: 'amount', studentId: id, field, back });
      return send(chatId, `Введите новую ${field === 'tuitionPrice' ? 'стоимость обучения' : 'оплаченную сумму'} для ${esc(x.name)} в тенге. Сейчас: ${money(field === 'tuitionPrice' ? x.tuitionPrice ?? tariff(x.format) : x.paidAmount ?? x.tuitionPrice ?? tariff(x.format))}.`);
    }
    if (data.startsWith('book_edit_amount:') || data.startsWith('book_edit_date:')) {
      const id = data.slice(data.lastIndexOf(':') + 1);
      const x = await Booking.findById(id).lean(); if (!x || x.status !== 'reserved') return send(chatId, 'Активная бронь не найдена.');
      const amount = data.startsWith('book_edit_amount:');
      const session = { type: 'bookingEdit', step: amount ? 'amount' : 'bookingDate', bookingId: id, bookingName: x.name, dateField: 'followUpAt' };
      await saveSession(chatId, session);
      return amount ? send(chatId, `Новая сумма брони для ${esc(x.name)} в тенге. Сейчас: ${money(x.amount)}.`) : showBookingCalendar(chatId, session, x.followUpAt >= almatyDate() ? x.followUpAt.slice(0, 7) : almatyDate().slice(0, 7));
    }
    if (data.startsWith('book_convert:')) {
      const id = data.slice(13);
      const x = await Booking.findById(id).lean(); if (!x || x.status !== 'reserved') return send(chatId, 'Активная бронь не найдена.');
      await saveSession(chatId, { type: 'student', step: 'joinedAt', bookingId: id, data: { name: x.name, phone: x.phone, telegram: x.telegram, notes: x.notes } });
      return send(chatId, `Добавляем ${esc(x.name)} в ученики. Введите дату начала обучения в формате ДД.ММ. Год: ${currentYear()}.`);
    }
    if (data.startsWith('book_month:')) {
      const s = await getSession(chatId); if (!['booking', 'bookingEdit'].includes(s?.type)) return home(chatId);
      const month = data.slice(11);
      if (!/^\d{4}-\d{2}$/.test(month) || month < almatyDate().slice(0, 7) || month > monthOffset(almatyDate().slice(0, 7), 23)) return;
      return showBookingCalendar(chatId, s, month, callback.message?.message_id);
    }
    if (data.startsWith('book_day:')) {
      const s = await getSession(chatId); if (!['booking', 'bookingEdit'].includes(s?.type) || s.step !== 'bookingDate') return home(chatId);
      const day = data.slice(9);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < almatyDate() || day.slice(0, 7) !== s.month || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return;
      if (s.type === 'bookingEdit') {
        await Booking.updateOne({ _id: s.bookingId, status: 'reserved' }, { $set: { followUpAt: day, notifiedAt: '' } });
        await clearSession(chatId); return bookingDetails(chatId, s.bookingId);
      }
      s.data[s.dateField] = day;
      if (s.dateField === 'followUpAt') { s.dateField = 'expectedStartAt'; return showBookingCalendar(chatId, s, day.slice(0, 7), callback.message?.message_id); }
      s.step = 'notes'; await saveSession(chatId, s); return send(chatId, 'Заметка о брони (или «-», если нет):');
    }
    if (data === 'book_skip_start') {
      const s = await getSession(chatId); if (s?.type !== 'booking' || s.dateField !== 'expectedStartAt') return home(chatId);
      s.step = 'notes'; await saveSession(chatId, s); return send(chatId, 'Заметка о брони (или «-», если нет):');
    }
    if (data.startsWith('lead_kind:')) {
      const s = await getSession(chatId); if (s?.type !== 'lead' || s.step !== 'leadAction') return home(chatId);
      const kind = data.slice(10); if (!['call', 'write'].includes(kind)) return;
      s.kind = kind;
      if (kind === 'call' && !s.data.phone) { s.step = 'leadPhoneForCall'; await saveSession(chatId, s); return send(chatId, 'Для напоминания о созвоне нужен номер клиента. Введите телефон:'); }
      return showLeadCalendar(chatId, s);
    }
    if (data.startsWith('lead_month:')) {
      const s = await getSession(chatId); if (s?.type !== 'lead') return home(chatId);
      const month = data.slice(11);
      if (!/^\d{4}-\d{2}$/.test(month) || month < almatyDate().slice(0, 7) || month > monthOffset(almatyDate().slice(0, 7), 23)) return;
      return showLeadCalendar(chatId, s, month, callback.message?.message_id);
    }
    if (data.startsWith('lead_day:')) {
      const s = await getSession(chatId); if (s?.type !== 'lead' || s.step !== 'leadDate') return home(chatId);
      const day = data.slice(9);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < almatyDate() || day.slice(0, 7) !== s.month || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return;
      s.date = day; return showLeadHours(chatId, s, callback.message?.message_id);
    }
    if (data.startsWith('lead_hour:')) {
      const s = await getSession(chatId); if (s?.type !== 'lead' || s.step !== 'leadHour') return home(chatId);
      const hour = Number(data.slice(10)); if (!Number.isInteger(hour) || hour < 0 || hour > 23) return;
      s.hour = hour; return showLeadMinutes(chatId, s, callback.message?.message_id);
    }
    if (data === 'lead_back_hours') {
      const s = await getSession(chatId); if (s?.type !== 'lead') return home(chatId);
      return showLeadHours(chatId, s, callback.message?.message_id);
    }
    if (data.startsWith('lead_minute:')) {
      const s = await getSession(chatId); if (s?.type !== 'lead' || s.step !== 'leadMinute') return home(chatId);
      const minute = Number(data.slice(12)); if (!Number.isInteger(minute) || minute < 0 || minute > 55 || minute % 5) return;
      const dueAt = localToUtc(s.date, s.hour, minute);
      if (!dueAt || dueAt <= new Date()) return send(chatId, 'Это время уже прошло. Выберите более поздний час:', [[button('← Часы', 'lead_back_hours')], [button('← Календарь', `lead_month:${s.date.slice(0, 7)}`)]]);
      const nextContactAt = `${s.date}T${String(s.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
      try {
        const lead = await createLeadWithReminder({ ...s.data, nextAction: s.kind, nextContactAt });
        await clearSession(chatId);
        return send(chatId, `✅ Лид <b>${esc(lead.name)}</b> добавлен.\n🔔 ${s.kind === 'call' ? 'Созвон' : 'Написать'} · ${dateTimeLabel(dueAt)} (Алматы)${s.kind === 'call' ? '\nНапомню за 30 минут и в момент созвона.' : '\nНапомню в выбранное время.'}`, [[button('Карточка лида', `lead:${lead._id}`)], menuRow]);
      } catch (error) {
        console.error('Lead creation:', error);
        return send(chatId, `Не получилось сохранить лида и напоминание: ${esc(error.message)}. Выберите время ещё раз.`, [[button('← Часы', 'lead_back_hours')], [button('← Календарь', `lead_month:${s.date.slice(0, 7)}`)]]);
      }
    }
    if (data === 'rem_ignore') return;
    if (data.startsWith('rem_list:')) return listReminders(chatId, data.slice(9));
    if (data.startsWith('rem_new:')) return beginReminder(chatId, data.slice(8));
    if (data.startsWith('rem_cancel:')) {
      const id = data.slice(11);
      const item = await Reminder.findOne({ _id: id, chatId, cancelledAt: null, sentAt: null }).lean();
      if (!item) return send(chatId, 'Напоминание уже выполнено или отменено.');
      return send(chatId, `Отменить напоминание «${reminderKinds[item.kind]}» на ${dateTimeLabel(item.dueAt)}?`, [[button('Да, отменить', `rem_confirm_cancel:${id}`)], [button('Оставить', `rem_list:${item.leadId}`)]]);
    }
    if (data.startsWith('rem_confirm_cancel:')) {
      const item = await Reminder.findOneAndUpdate({ _id: data.slice(19), chatId, sentAt: null, cancelledAt: null }, { $set: { cancelledAt: new Date() } }, { new: true });
      if (!item) return send(chatId, 'Напоминание уже выполнено или отменено.');
      if (item.source === 'crm') await Lead.updateOne({ _id: item.leadId }, { $set: { nextAction: 'none', nextContactAt: '' } });
      await send(chatId, 'Напоминание отменено.');
      return listReminders(chatId, String(item.leadId));
    }
    if (data.startsWith('rem_kind:')) {
      const s = await getSession(chatId); if (s?.type !== 'reminder' || s.step !== 'reminderKind') return home(chatId);
      const kind = data.slice(9); if (!reminderKinds[kind]) return;
      s.kind = kind;
      if (kind === 'other') { s.step = 'reminderNote'; await saveSession(chatId, s); return send(chatId, 'Что именно напомнить? Напишите короткий текст:'); }
      return showReminderCalendar(chatId, s);
    }
    if (data.startsWith('rem_month:')) {
      const s = await getSession(chatId); if (s?.type !== 'reminder') return home(chatId);
      const month = data.slice(10);
      if (!/^\d{4}-\d{2}$/.test(month) || month < almatyDate().slice(0, 7) || month > monthOffset(almatyDate().slice(0, 7), 23)) return;
      return showReminderCalendar(chatId, s, month, callback.message?.message_id);
    }
    if (data.startsWith('rem_day:')) {
      const s = await getSession(chatId); if (s?.type !== 'reminder' || s.step !== 'reminderDate') return home(chatId);
      const day = data.slice(8);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < almatyDate() || day.slice(0, 7) !== s.month || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return;
      s.date = day; return showReminderHours(chatId, s, callback.message?.message_id);
    }
    if (data.startsWith('rem_hour:')) {
      const s = await getSession(chatId); if (s?.type !== 'reminder' || s.step !== 'reminderHour') return home(chatId);
      const hour = Number(data.slice(9)); if (!Number.isInteger(hour) || hour < 0 || hour > 23) return;
      s.hour = hour; return showReminderMinutes(chatId, s, callback.message?.message_id);
    }
    if (data === 'rem_back_hours') {
      const s = await getSession(chatId); if (s?.type !== 'reminder') return home(chatId);
      return showReminderHours(chatId, s, callback.message?.message_id);
    }
    if (data === 'rem_back_minutes') {
      const s = await getSession(chatId); if (s?.type !== 'reminder') return home(chatId);
      return showReminderMinutes(chatId, s, callback.message?.message_id);
    }
    if (data.startsWith('rem_minute:')) {
      const s = await getSession(chatId); if (s?.type !== 'reminder' || s.step !== 'reminderMinute') return home(chatId);
      const minute = Number(data.slice(11)); if (!Number.isInteger(minute) || minute < 0 || minute > 55 || minute % 5) return;
      s.minute = minute;
      const dueAt = localToUtc(s.date, s.hour, minute);
      if (!dueAt || dueAt <= new Date()) return send(chatId, 'Это время уже прошло. Выберите более позднее время:', [[button('← Выбрать час', 'rem_back_hours')], [button('← Календарь', `rem_month:${s.date.slice(0, 7)}`)]]);
      return showReminderAlert(chatId, s, callback.message?.message_id);
    }
    if (data.startsWith('rem_alert:')) {
      const s = await getSession(chatId); if (s?.type !== 'reminder' || s.step !== 'reminderAlert') return home(chatId);
      const before = s.kind === 'call' ? 30 : Number(data.slice(10)); if (![0, 30].includes(before)) return;
      const dueAt = localToUtc(s.date, s.hour, s.minute);
      if (!dueAt || dueAt <= new Date()) return send(chatId, 'Выбранное время уже прошло. Создайте напоминание на другое время.', [[button('← Календарь', `rem_month:${s.date.slice(0, 7)}`)]]);
      const preAlertAt = before ? new Date(dueAt.getTime() - 30 * 60_000) : null;
      await Reminder.create({ leadId: s.leadId, chatId, kind: s.kind, note: s.note || '', dueAt, preAlertAt });
      await clearSession(chatId);
      await send(chatId, `✅ Напоминание создано.\n\n${reminderKinds[s.kind]} · <b>${esc(s.leadName)}</b>\n📅 ${dateTimeLabel(dueAt)} (Алматы)${preAlertAt ? preAlertAt <= new Date() ? '\n🔔 Первое уведомление придёт сразу' : '\n🔔 Дополнительно за 30 минут' : ''}${s.kind === 'call' ? '\n✉️ Отдельно придёт готовый текст для клиента' : ''}`, [[button('🔔 Все напоминания', 'rem_all')], [button('← Лид', `lead:${s.leadId}`)]]);
      return;
    }
    if (data.startsWith('status:')) {
      const [, id, status] = data.split(':');
      if (['contacted','thinking','won','lost'].includes(status)) {
        const lead = await Lead.findByIdAndUpdate(id, { status, ...(['won', 'lost'].includes(status) ? { nextAction: 'none', nextContactAt: '' } : {}) }, { new: true });
        if (lead) await syncLeadReminder(lead);
      }
      return leadDetails(chatId, id);
    }
    if (data.startsWith('format:')) {
      const s = await getSession(chatId); if (!s || s.type !== 'student' || s.step !== 'format') return home(chatId);
      if (data === 'format:individual') return startStudentDetails(chatId, s, 'individual');
      if (data === 'format:group') return showGroupOptions(chatId, s);
    }
    if (data.startsWith('group_page:')) {
      const s = await getSession(chatId); if (!s || s.type !== 'student' || s.step !== 'groupChoice') return home(chatId);
      return showGroupOptions(chatId, s, Number(data.slice(11)) || 0);
    }
    if (data === 'group_new') {
      const s = await getSession(chatId); if (!s || s.type !== 'student' || s.step !== 'groupChoice') return home(chatId);
      s.step = 'groupName'; await saveSession(chatId, s); return send(chatId, 'Введите название новой группы:');
    }
    if (data.startsWith('group_pick:')) {
      const s = await getSession(chatId); if (!s || s.type !== 'student' || s.step !== 'groupChoice') return home(chatId);
      const group = s.groups?.[Number(data.slice(11))];
      if (!group) return showGroupOptions(chatId, s);
      return startStudentDetails(chatId, s, 'group', group._id);
    }
    if (data.startsWith('price_')) {
      const s = await getSession(chatId); if (!s || s.type !== 'student' || s.step !== 'priceChoice') return home(chatId);
      if (data === 'price_tariff') { s.data.tuitionPrice = tariff(s.data.format); return askPayment(chatId, s); }
      if (data === 'price_custom') { s.step = 'priceInput'; await saveSession(chatId, s); return send(chatId, 'Введите согласованную стоимость в тенге, например 100000:'); }
    }
    if (data.startsWith('payment_')) {
      const s = await getSession(chatId); if (!s || s.type !== 'student' || s.step !== 'paymentChoice') return home(chatId);
      if (data === 'payment_unpaid') { s.data.payments = []; return finishStudent(chatId, s); }
      if (data === 'payment_partial') { s.step = 'paymentAmount'; await saveSession(chatId, s); return send(chatId, 'Сколько уже оплачено? Введите сумму в тенге:'); }
      if (data === 'payment_full') {
        if (s.data.tuitionPrice === 0) { s.data.payments = []; return finishStudent(chatId, s); }
        s.data.initialPaidAmount = s.data.tuitionPrice; s.step = 'paymentDate'; await saveSession(chatId, s);
        return send(chatId, `Дата оплаты в формате ДД.ММ (например, 26.11). Год: ${currentYear()}.`);
      }
    }
    return;
  }
  if (!message?.text) return;
  const text = message.text.trim();
  if (text === '🏠 Меню') { await clearSession(chatId); return home(chatId); }
  if (text === '👥 Ученики') { await clearSession(chatId); return studentsMenu(chatId); }
  if (text === '✦ Лиды') { await clearSession(chatId); return leadsMenu(chatId); }
  if (text === '🔖 Бронирование') { await clearSession(chatId); return listBookings(chatId); }
  if (text === '🔔 Напоминания') { await clearSession(chatId); return allReminders(chatId); }
  if (text === '📄 Договоры' || text === '/contracts') { await clearSession(chatId); return contractsMenu(chatId); }
  if (text === '/cancel') { await clearSession(chatId); return home(chatId); }
  if (text === '/start' || text === '/menu') { await clearSession(chatId); return home(chatId); }
  if (text === '/students') { await clearSession(chatId); return studentsMenu(chatId); }
  if (text === '/leads') { await clearSession(chatId); return leadsMenu(chatId); }
  if (text === '/bookings') { await clearSession(chatId); return listBookings(chatId); }
  if (text === '/reminders') { await clearSession(chatId); return allReminders(chatId); }
  if (text === '/addstudent') return startAdd(chatId, 'student');
  if (text === '/addlead') return startAdd(chatId, 'lead');
  if (text === '/addbooking') return startAdd(chatId, 'booking');
  return handleInput(chatId, text);
}
export async function setupTelegram() {
  if (!token() || !process.env.PUBLIC_URL || !process.env.TELEGRAM_WEBHOOK_SECRET) return;
  await api('setWebhook', { url: `${process.env.PUBLIC_URL.replace(/\/$/, '')}/api/telegram/webhook`, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'] });
  await api('setMyCommands', { commands: [{ command:'start', description:'Открыть меню' }, { command:'menu', description:'Главное меню' }, { command:'students', description:'Ученики' }, { command:'leads', description:'Лиды' }, { command:'bookings', description:'Бронирование' }, { command:'reminders', description:'Ближайшие напоминания' }, { command:'contracts', description:'Создать договор PDF' }, { command:'addstudent', description:'Добавить ученика' }, { command:'addlead', description:'Добавить лида' }, { command:'addbooking', description:'Добавить бронь' }] });
  if (owner()) {
    await api('setChatMenuButton', { chat_id: Number(owner()), menu_button: { type: 'commands' } }).catch(error => console.error('Telegram menu button:', error.message));
    try {
      await BotSetting.create({ key: 'persistent-main-menu-v2' });
      try { await home(owner()); }
      catch (error) { await BotSetting.deleteOne({ key: 'persistent-main-menu-v2' }); throw error; }
    } catch (error) { if (error.code !== 11000) throw error; }
  }
  console.log('Telegram webhook ready');
}
let workerRunning = false;
async function deliverReminders() {
  if (workerRunning || !token() || !owner()) return;
  workerRunning = true;
  try {
    for (const stage of ['pre', 'due']) {
      for (let i = 0; i < 20; i++) {
        const now = new Date();
        const filter = { chatId: owner(), cancelledAt: null, sentAt: null, $and: [{ $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] }] };
        if (stage === 'pre') {
          Object.assign(filter, { preSentAt: null, dueAt: { $gt: now } });
          filter.$and.push({ $or: [{ preAlertAt: { $lte: now } }, { kind: 'call', dueAt: { $lte: new Date(now.getTime() + 30 * 60_000) } }] });
        }
        else filter.dueAt = { $lte: now };
        const item = await Reminder.findOneAndUpdate(filter, { $set: { lockedUntil: new Date(Date.now() + 120_000) } }, { sort: { dueAt: 1 }, new: true });
        if (!item) break;
        try {
          const lead = await Lead.findById(item.leadId).lean();
          const name = lead?.name || 'Лид удалён';
          const action = item.kind === 'call' ? 'Созвон' : item.kind === 'write' ? 'Написать лиду' : item.note || 'Действие по лиду';
          if (!(stage === 'pre' && item.kind === 'call' && item.preNoticeSentAt)) {
            const timing = stage === 'pre' && item.kind === 'call' ? `🔔 Созвон через ${Math.max(1, Math.round((item.dueAt.getTime() - Date.now()) / 60_000))} мин` : `${stage === 'pre' ? '🔔 Скоро' : '⏰ Сейчас'}: <b>${esc(action)}</b>`;
            await send(item.chatId, `${timing}\n👤 ${esc(name)}\n📞 ${lead?.phone ? esc(lead.phone) : 'Номер не указан'}\n📅 ${dateTimeLabel(item.dueAt)} (Алматы)${lead?.telegram ? `\n💬 ${esc(lead.telegram)}` : ''}${item.kind !== 'other' && item.note ? `\n📝 ${esc(item.note)}` : ''}`, lead ? [[button('Открыть лида', `lead:${lead._id}`)]] : []);
            if (stage === 'pre' && item.kind === 'call') await Reminder.updateOne({ _id: item._id }, { $set: { preNoticeSentAt: new Date() } });
          }
          if (stage === 'pre' && item.kind === 'call' && lead) {
            const firstName = lead.name.trim().split(/\s+/)[0];
            await send(item.chatId, esc(`Приветствую ещё раз, ${firstName}! Напоминаю, что у нас созвон в ${callTimeLabel(item.dueAt)}. Буду на связи!`));
          }
          await Reminder.updateOne({ _id: item._id }, { $set: stage === 'pre' ? { preSentAt: new Date(), lockedUntil: null } : { sentAt: new Date(), lockedUntil: null } });
        } catch (error) {
          await Reminder.updateOne({ _id: item._id }, { $set: { lockedUntil: new Date(Date.now() + 60_000) } });
          console.error('Telegram reminder:', error.message);
        }
      }
    }
    if (new Date() >= localToUtc(almatyDate(), 10, 0)) {
      for (let i = 0; i < 20; i++) {
        const today = almatyDate();
        const item = await Booking.findOneAndUpdate({ status: 'reserved', followUpAt: { $lte: today }, notifiedAt: '' }, { $set: { notifiedAt: new Date().toISOString() } }, { sort: { followUpAt: 1 }, new: true });
        if (!item) break;
        try {
          await send(owner(), `🔖 <b>Связаться по брони</b>\n👤 ${esc(item.name)}\n💰 Бронь: ${money(item.amount)}\n📅 Контакт: ${esc(item.followUpAt)}${item.expectedStartAt ? `\n🎓 Планируемый старт: ${esc(item.expectedStartAt)}` : ''}${item.phone ? `\n📞 ${esc(item.phone)}` : ''}${item.telegram ? `\n💬 ${esc(item.telegram)}` : ''}`, [[button('Открыть бронь', `booking:${item._id}`)]]);
        } catch (error) {
          await Booking.updateOne({ _id: item._id, notifiedAt: item.notifiedAt }, { $set: { notifiedAt: '' } });
          console.error('Telegram booking reminder:', error.message);
          break;
        }
      }
    }
  } catch (error) { console.error('Reminder worker:', error.message); }
  finally { workerRunning = false; }
}
export function startReminderWorker() {
  deliverReminders();
  setInterval(deliverReminders, 20_000).unref();
}
