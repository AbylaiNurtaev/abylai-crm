import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LayoutDashboard, GraduationCap, UsersRound, Plus, Search, ArrowUpRight, ArrowLeft, ArrowRightLeft, CalendarDays, ChevronRight, X, Menu, LogOut, MessageCircle, Filter, BookOpen, Check, RefreshCw, Wallet, BookmarkCheck, FileText } from 'lucide-react';
import './style.css';
import Contracts from './Contracts.jsx';

const api = async (url, options = {}) => {
  const response = await fetch('/api' + url, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Не удалось выполнить запрос');
  return body;
};
const dateLabel = value => value ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value + 'T12:00:00')) : '—';
const nextContactLabel = value => value ? `${dateLabel(value.slice(0, 10))}, ${value.slice(11, 16)}` : 'Не назначено';
const nextActionLabel = { call: 'Созвон', write: 'Написать' };
const week = value => Math.max(1, Math.floor((Date.now() - Date.parse(value + 'T00:00:00Z')) / 604800000) + 1);
const tariff = format => format === 'individual' ? 250000 : 120000;
const money = amount => `${new Intl.NumberFormat('ru-RU').format(Number(amount) || 0)} ₸`;
const paidFor = student => student.paidAmount != null ? Number(student.paidAmount) : (student.payments || []).length ? student.payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0) : Number(student.tuitionPrice ?? tariff(student.format));
const countLabel = (count, one, few, many) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? one : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? few : many}`;
const almatyDate = date => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map(x => [x.type, x.value]));
const almatyToday = date => { const p = almatyDate(date); return `${p.year}-${p.month}-${p.day}`; };
const almatyDateTime = date => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const shiftMonth = (key, offset) => { const [year, month] = key.split('-').map(Number); return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7); };
const leadLabels = { new: 'Новый', contacted: 'Связались', thinking: 'Думает', won: 'Ученик', lost: 'Закрыт' };
const bookingLabels = { reserved: 'Бронь', converted: 'Стал учеником', cancelled: 'Отменена' };
const initials = name => name?.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase() || '?';
const emptyStudent = () => ({ name: '', phone: '', telegram: '', joinedAt: almatyToday(new Date()), format: 'group', groupName: '', status: 'active', planWeek: 1, tuitionPrice: 120000, paidAmount: 120000, notes: '' });
const emptyLead = () => ({ name: '', phone: '', status: 'new', nextAction: '', nextContactAt: '', thinkingUntil: '', notes: '' });
const emptyBooking = () => ({ name: '', phone: '', telegram: '', amount: '', followUpAt: almatyToday(new Date()), expectedStartAt: '', format: 'undecided', groupName: '', status: 'reserved', notes: '' });

function App() {
  const [authed, setAuthed] = useState(null);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [section, setSection] = useState('overview');
  const [students, setStudents] = useState([]);
  const [leads, setLeads] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [now, setNow] = useState(new Date());
  const [selectedRevenueMonth, setSelectedRevenueMonth] = useState(() => almatyToday(new Date()).slice(0, 7) < '2026-11' ? '2026-11' : almatyToday(new Date()).slice(0, 7));
  const previousCurrentMonth = useRef(almatyToday(new Date()).slice(0, 7));
  const [studentCard, setStudentCard] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const [transferError, setTransferError] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [notice, setNotice] = useState(null);
  const [leadAction, setLeadAction] = useState(null);
  const [leadActionError, setLeadActionError] = useState('');
  const [leadActionSaving, setLeadActionSaving] = useState(false);

  async function load() {
    setLoading(true);
    try { const [s, l, b] = await Promise.all([api('/students'), api('/leads'), api('/bookings')]); setStudents(s); setLeads(l); setBookings(b); }
    catch (err) { if (err.message === 'Требуется вход') setAuthed(false); else setFormError(err.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { api('/me').then(() => { setAuthed(true); load(); }).catch(() => setAuthed(false)); }, []);
  useEffect(() => { setQuery(''); setFilter(section === 'leads' ? 'active' : 'all'); setMobileMenu(false); setStudentCard(null); }, [section]);
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer); }, []);
  useEffect(() => { const currentMonth = almatyToday(now).slice(0, 7); if (previousCurrentMonth.current !== currentMonth) { const previous = previousCurrentMonth.current; setSelectedRevenueMonth(month => month === previous ? currentMonth : month); previousCurrentMonth.current = currentMonth; } }, [now]);
  async function login(e) { e.preventDefault(); setLoginError(''); try { await api('/login', { method: 'POST', body: JSON.stringify({ password }) }); setAuthed(true); setPassword(''); load(); } catch (err) { setLoginError(err.message); } }
  async function logout() { await api('/logout', { method: 'POST' }); setAuthed(false); }
  function openModal(kind, item = null, convertFrom = null, groupName = '') {
    setFormError(''); setModal({ kind, item, convertFrom });
    if (kind === 'student') {
      if (item) setForm({ ...item, payments: undefined, planWeek: item.planWeek ?? '', tuitionPrice: item.tuitionPrice ?? tariff(item.format), paidAmount: paidFor(item) });
      else if (convertFrom) {
        const format = convertFrom._source === 'booking' && convertFrom.format !== 'undecided' ? convertFrom.format : 'group';
        const price = tariff(format);
        setForm({ ...emptyStudent(), name: convertFrom.name, phone: convertFrom.phone, telegram: convertFrom.telegram, notes: convertFrom.notes, joinedAt: convertFrom.expectedStartAt || almatyToday(new Date()), format, groupName: convertFrom._source === 'booking' ? convertFrom.groupName || '' : '', tuitionPrice: price, paidAmount: price });
      } else setForm({ ...emptyStudent(), groupName });
    } else setForm(item ? { ...item } : kind === 'booking' ? emptyBooking() : emptyLead());
  }
  async function save(e) {
    e.preventDefault(); setSaving(true); setFormError('');
    try {
      if (modal.convertFrom) await api(`/${modal.convertFrom._source === 'booking' ? 'bookings' : 'leads'}/${modal.convertFrom._id}/convert`, { method: 'POST', body: JSON.stringify(form) });
      else if (modal.item) await api(`/${modal.kind === 'student' ? 'students' : modal.kind === 'booking' ? 'bookings' : 'leads'}/${modal.item._id}`, { method: 'PUT', body: JSON.stringify(form) });
      else await api(`/${modal.kind === 'student' ? 'students' : modal.kind === 'booking' ? 'bookings' : 'leads'}`, { method: 'POST', body: JSON.stringify(form) });
      setModal(null); await load();
      if (modal.convertFrom) setSection('students');
    } catch (err) { setFormError(err.message); } finally { setSaving(false); }
  }
  function openLeadAction(mode, lead) {
    setModal(null); setLeadActionError('');
    setLeadAction({ mode, lead, nextAction: ['call', 'write'].includes(lead.nextAction) ? lead.nextAction : lead.phone ? 'call' : 'write', nextContactAt: lead.nextContactAt || '', phone: lead.phone || '', closeReason: '' });
  }
  async function saveLeadAction(e) {
    e.preventDefault(); setLeadActionSaving(true); setLeadActionError('');
    const { mode, lead, nextAction, nextContactAt, phone, closeReason } = leadAction;
    try {
      const body = mode === 'close'
        ? { ...lead, status: 'lost', nextAction: 'none', nextContactAt: '', closeReason: closeReason.trim() }
        : { ...lead, status: mode === 'reopen' ? 'contacted' : lead.status, nextAction, nextContactAt, phone, closeReason: '' };
      await api(`/leads/${lead._id}`, { method: 'PUT', body: JSON.stringify(body) });
      setNotice({ section: 'leads', message: mode === 'close' ? `${lead.name} закрыт. Напоминания отменены.` : mode === 'reopen' ? `${lead.name} снова в работе. Контакт запланирован.` : `Контакт с ${lead.name} перенесён. Напоминание обновлено.` });
      setLeadAction(null); setSection('leads'); await load();
    } catch (err) { setLeadActionError(err.message); } finally { setLeadActionSaving(false); }
  }
  function setStudentFormat(format) {
    setForm(previous => { const price = Number(previous.tuitionPrice) === tariff(previous.format) ? tariff(format) : previous.tuitionPrice; return { ...previous, format, groupName: format === 'group' ? previous.groupName : '', tuitionPrice: price, paidAmount: Number(previous.paidAmount) === Number(previous.tuitionPrice) ? price : previous.paidAmount }; });
  }
  function startTransfer(student) { setTransfer({ student, mode: openGroups.some(name => name !== student.groupName) ? 'existing' : 'new', groupName: '', newName: '' }); setTransferError(''); }
  async function saveTransfer(e) {
    e.preventDefault();
    const destination = (transfer.mode === 'new' ? transfer.newName : transfer.groupName).trim();
    if (!destination || destination === transfer.student.groupName) { setTransferError('Выберите другую группу.'); return; }
    setTransferring(true); setTransferError('');
    try {
      await api(`/students/${transfer.student._id}`, { method: 'PUT', body: JSON.stringify({ ...transfer.student, paidAmount: paidFor(transfer.student), groupName: destination }) });
      setNotice({ section: 'students', message: `${transfer.student.name} перенесён в группу «${destination}».` });
      setTransfer(null); setStudentCard(null); await load();
    } catch (err) { setTransferError(err.message); } finally { setTransferring(false); }
  }
  const active = students.filter(x => x.status === 'active');
  const openLeads = leads.filter(x => !['won', 'lost'].includes(x.status)).sort((a, b) => (a.nextContactAt || '9999').localeCompare(b.nextContactAt || '9999'));
  const activeBookings = bookings.filter(x => x.status === 'reserved');
  const revenue = useMemo(() => {
    const [year, month] = selectedRevenueMonth.split('-').map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const weeks = Array.from({ length: 4 }, (_, index) => ({ start: index * 7 + 1, end: index === 3 ? days : index * 7 + 7, group: 0, individual: 0, count: 0, sales: 0 }));
    for (const student of students) {
      if (student.joinedAt?.slice(0, 7) === selectedRevenueMonth) {
        const week = weeks[Math.min(3, Math.floor((Number(student.joinedAt.slice(8, 10)) - 1) / 7))];
        if (week) { week[student.format === 'individual' ? 'individual' : 'group'] += paidFor(student); week.count += 1; }
      }
    }
    for (const week of weeks) week.sales = week.group + week.individual;
    const totals = weeks.reduce((total, week) => ({ group: total.group + week.group, individual: total.individual + week.individual, count: total.count + week.count, sales: total.sales + week.sales }), { group: 0, individual: 0, count: 0, sales: 0 });
    return { weeks, totals };
  }, [students, selectedRevenueMonth]);
  const selectedDate = new Date(`${selectedRevenueMonth}-01T12:00:00Z`);
  const monthYear = `${new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' }).format(selectedDate)} ${selectedRevenueMonth.slice(0, 4)}`;
  const filteredStudents = useMemo(() => students.filter(x => (filter === 'all' || (filter === 'active' && x.status === 'active') || (filter === 'group' && x.format === 'group') || (filter === 'individual' && x.format === 'individual') || (filter === 'completed' && x.status === 'completed')) && `${x.name} ${x.phone} ${x.groupName}`.toLowerCase().includes(query.toLowerCase())), [students, filter, query]);
  const groupCounts = useMemo(() => students.reduce((counts, student) => { if (student.format === 'group' && student.status === 'active') counts[student.groupName] = (counts[student.groupName] || 0) + 1; return counts; }, {}), [students]);
  const openGroups = [...new Set(students.filter(student => student.format === 'group').map(student => student.groupName))].filter(name => name && (groupCounts[name] || 0) < 4).sort((a, b) => a.localeCompare(b, 'ru'));
  const almatyNow = almatyDateTime(now);
  const filteredLeads = useMemo(() => leads.filter(x => {
    const activeLead = !['won', 'lost'].includes(x.status);
    const matchesFilter = filter === 'all' || filter === 'active' && activeLead || filter === 'due' && activeLead && x.nextContactAt && x.nextContactAt <= almatyNow || filter === 'call' && activeLead && x.nextAction === 'call' || filter === 'write' && activeLead && x.nextAction === 'write' || filter === 'unscheduled' && activeLead && !x.nextContactAt || filter === 'lost' && x.status === 'lost';
    return matchesFilter && `${x.name} ${x.phone} ${x.notes || ''} ${x.closeReason || ''}`.toLowerCase().includes(query.toLowerCase());
  }).sort((a, b) => (a.nextContactAt || '9999').localeCompare(b.nextContactAt || '9999')), [leads, filter, query, almatyNow]);
  const filteredBookings = useMemo(() => bookings.filter(x => (filter === 'all' || x.status === filter) && `${x.name} ${x.phone} ${x.telegram} ${x.groupName}`.toLowerCase().includes(query.toLowerCase())), [bookings, filter, query]);
  const nav = [
    { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
    { id: 'students', label: 'Ученики', icon: GraduationCap, count: active.length },
    { id: 'leads', label: 'Лиды', icon: UsersRound, count: openLeads.length },
    { id: 'bookings', label: 'Бронирование', icon: BookmarkCheck, count: activeBookings.length },
    { id: 'contracts', label: 'Договоры', icon: FileText }
  ];
  const titles = { overview: ['Обзор', 'Всё важное по обучению в одном месте'], students: ['Ученики', 'Действующие ученики и прогресс обучения'], leads: ['Лиды', 'Контакты, статусы и заметки по общению'], bookings: ['Бронирование', 'Забронированные места и следующие контакты'], contracts: ['Договоры', 'Создание PDF по вашим шаблонам'] };

  if (authed === null) return <div className="splash"><div className="brand-mark">A<span>.</span></div><span>Загрузка CRM…</span></div>;
  if (!authed) return <div className="login-page"><div className="login-glow"/><div className="login-card"><div className="brand-row"><div className="brand-mark">A<span>.</span></div><div><strong>Abylai CRM</strong><small>Пространство обучения</small></div></div><div className="login-icon"><GraduationCap size={28}/></div><h1>Добро пожаловать</h1><p>Войдите, чтобы работать с учениками и лидами.</p><form onSubmit={login}><label>Пароль доступа</label><input type="password" autoComplete="current-password" placeholder="Введите пароль" value={password} onChange={e => setPassword(e.target.value)} required autoFocus/>{loginError && <div className="error">{loginError}</div>}<button className="primary full" type="submit">Войти <ArrowUpRight size={17}/></button></form><div className="login-foot">Закрытая CRM · доступ только владельцу</div></div></div>;
  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
      <div className="sidebar-head"><div className="brand-mark">A<span>.</span></div><div><strong>Abylai CRM</strong><small>Workspace</small></div><button className="icon-button close-menu" onClick={() => setMobileMenu(false)} aria-label="Закрыть меню"><X size={20}/></button></div>
      <div className="side-caption">РАБОЧЕЕ ПРОСТРАНСТВО</div>
      <nav>{nav.map(item => <button key={item.id} className={`nav-item ${section === item.id ? 'selected' : ''}`} onClick={() => setSection(item.id)}><item.icon size={19}/><span>{item.label}</span>{item.count !== undefined && <em>{item.count}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="telegram-card"><div className="telegram-icon"><MessageCircle size={19}/></div><strong>CRM в Telegram</strong><p>Управляйте учениками, лидами и бронями с телефона.</p><a href="https://t.me/abylai_crm_bot" target="_blank" rel="noreferrer">Открыть бота <ArrowUpRight size={15}/></a></div><button className="profile" onClick={logout}><div className="profile-avatar">A</div><div><strong>Владелец</strong><small>Администратор</small></div><LogOut size={17}/></button></div>
    </aside>
    {mobileMenu && <div className="menu-backdrop" onClick={() => setMobileMenu(false)}/>}
    <div className="main-area"><header className="topbar"><button className="icon-button menu-toggle" onClick={() => setMobileMenu(true)} aria-label="Открыть меню"><Menu size={21}/></button><div className="breadcrumbs">Рабочее пространство <ChevronRight size={15}/> <strong>{titles[section][0]}</strong></div><div className="top-actions"><span className="today"><CalendarDays size={16}/>{new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}</span><button className="icon-button refresh" onClick={load} aria-label="Обновить"><RefreshCw size={18} className={loading ? 'spin' : ''}/></button><div className="top-avatar">A</div></div></header>
      <main className="content"><div className="page-head"><div><div className="eyebrow"><span/> ОБУЧЕНИЕ · CRM</div><h1>{titles[section][0]}</h1><p>{titles[section][1]}</p></div>{section !== 'overview' && section !== 'contracts' && <button className="primary add-button" onClick={() => openModal(section === 'students' ? 'student' : section === 'bookings' ? 'booking' : 'lead')}><Plus size={18}/><span>Добавить {section === 'students' ? 'ученика' : section === 'bookings' ? 'бронь' : 'лида'}</span></button>}</div>
      {section === 'overview' && <><RevenueChart weeks={revenue.weeks} totals={revenue.totals} monthYear={monthYear} selectedMonth={selectedRevenueMonth} onMonthChange={setSelectedRevenueMonth}/>
        <div className="stats-grid overview-stats"><Stat icon={GraduationCap} label="Активные ученики" value={active.length} color="purple" foot="На обучении сейчас" onClick={() => setSection('students')}/><Stat icon={UsersRound} label="Лиды в работе" value={openLeads.length} color="orange" foot="Ожидают внимания" onClick={() => setSection('leads')}/><Stat icon={BookmarkCheck} label="Бронирования" value={activeBookings.length} color="green" foot="Следующий контакт запланирован" onClick={() => setSection('bookings')}/></div>
        <div className="overview-grid"><section className="panel"><PanelHead title="Ученики" subtitle="Последние присоединившиеся" action={() => setSection('students')}/>{active.length ? active.slice(0, 5).map(x => <div className="mini-row" key={x._id} onClick={() => openModal('student', x)}><Avatar name={x.name}/><div className="mini-main"><strong>{x.name}</strong><small>{x.format === 'group' ? x.groupName : 'Индивидуально'}</small></div><span className="week-pill">{x.planWeek ? `План: ${x.planWeek} нед.` : 'План: —'}</span><ChevronRight size={17}/></div>) : <Empty type="students" onAdd={() => openModal('student')}/>}</section><section className="panel"><PanelHead title="Ближайшие контакты" subtitle="Лиды в работе по дате следующего шага" action={() => setSection('leads')}/>{openLeads.length ? openLeads.slice(0, 5).map(x => <div className="mini-row" key={x._id} onClick={() => openModal('lead', x)}><Avatar name={x.name} variant="warm"/><div className="mini-main"><strong>{x.name}</strong><small>{x.nextContactAt ? `${nextActionLabel[x.nextAction] || 'Контакт'} · ${nextContactLabel(x.nextContactAt)}` : x.phone || 'Новый контакт'}</small></div><Status status={x.status}/><ChevronRight size={17}/></div>) : <Empty type="leads" onAdd={() => openModal('lead')}/>}</section></div></>}
      {section === 'contracts' && <Contracts/>}
      {section !== 'overview' && section !== 'contracts' && <section className="panel list-panel"><div className="list-tools"><div className="search-field"><Search size={18}/><input value={query} onChange={e => { setQuery(e.target.value); setStudentCard(null); }} placeholder={section === 'students' ? 'Поиск по имени, телефону, группе...' : section === 'bookings' ? 'Поиск по бронированиям...' : 'Поиск по имени или контакту...'}/></div><div className="filter-mark"><Filter size={17}/></div><div className="filter-tabs">{(section === 'students' ? [['all','Все'],['active','Активные'],['group','Группа'],['individual','Индивидуально'],['completed','Завершили']] : section === 'bookings' ? [['all','Все'],['reserved','Активные'],['converted','Стали учениками'],['cancelled','Отменены']] : [['active','В работе'],['due','Пора связаться'],['call','Созвоны'],['write','Написать'],['unscheduled','Без даты'],['lost','Закрыты'],['all','Все']]).map(([value, label]) => <button className={filter === value ? 'active' : ''} key={value} onClick={() => { setFilter(value); setStudentCard(null); }}>{label}</button>)}</div></div>
        {notice?.section === section && <div className="inline-notice"><Check size={16}/>{notice.message}<button onClick={() => setNotice(null)} aria-label="Закрыть уведомление"><X size={15}/></button></div>}
        {section === 'students' ? <StudentWorkspace students={filteredStudents} groupCounts={groupCounts} selected={studentCard} onSelect={setStudentCard} onEdit={student => openModal('student', student)} onTransfer={startTransfer} onAdd={groupName => openModal('student', null, null, groupName)} search={Boolean(query || filter !== 'all')}/> : section === 'bookings' ? <BookingWorkspace bookings={filteredBookings} onEdit={booking => openModal('booking', booking)} onConvert={booking => openModal('student', null, { ...booking, _source: 'booking' })} onAdd={() => openModal('booking')} search={Boolean(query || filter !== 'all')}/> : <>
          <div className="lead-grid">{filteredLeads.map(x => {
            const closed = ['lost', 'won'].includes(x.status);
            const overdue = !closed && x.nextContactAt && x.nextContactAt <= almatyNow;
            return <article className={`lead-card ${overdue ? 'lead-card-overdue' : ''}`} key={x._id}>
              <div className="lead-card-top"><Avatar name={x.name} variant="warm"/><div className="lead-card-person"><strong>{x.name}</strong><small>{x.phone || 'Без телефона'}</small></div><Status status={x.status}/></div>
              <div className="lead-card-plan">
                <span>{closed ? x.status === 'lost' ? 'Причина закрытия' : 'Статус' : 'Следующий контакт'}</span>
                <strong>{closed ? x.status === 'lost' ? x.closeReason || 'Причина не указана' : 'Переведён в ученики' : x.nextContactAt ? `${nextActionLabel[x.nextAction] || 'Контакт'} · ${nextContactLabel(x.nextContactAt)}` : 'Время не назначено'}</strong>
                {overdue && <em>Пора связаться</em>}
              </div>
              {x.notes && <p className="lead-card-note">{x.notes}</p>}
              <div className="lead-card-actions">
                <button type="button" onClick={() => openModal('lead', x)}>Карточка</button>
                {!closed && <><button type="button" className="lead-action-plan" onClick={() => openLeadAction('reschedule', x)}><CalendarDays size={15}/> Перенести</button><button type="button" className="lead-action-close" onClick={() => openLeadAction('close', x)}>Закрыть</button></>}
                {x.status === 'lost' && <button type="button" className="lead-action-plan" onClick={() => openLeadAction('reopen', x)}>Вернуть в работу</button>}
              </div>
            </article>;
          })}</div>
          {!filteredLeads.length && <Empty type="leads" search={Boolean(query || filter !== 'active')} onAdd={() => openModal('lead')}/>}
        </>}
        <div className="list-footer">Показано {section === 'students' ? filteredStudents.length : section === 'bookings' ? filteredBookings.length : filteredLeads.length} из {section === 'students' ? students.length : section === 'bookings' ? bookings.length : leads.length}</div></section>}
      </main>
    </div>
    <nav className="mobile-nav">{nav.map(item => <button key={item.id} onClick={() => setSection(item.id)} className={section === item.id ? 'selected' : ''}><item.icon size={20}/><span>{item.id === 'bookings' ? 'Брони' : item.label}</span></button>)}</nav>
    {modal && <div className="modal-shade" onMouseDown={e => { if (e.target === e.currentTarget) setModal(null); }}><div className={`modal ${modal.kind === 'lead' ? 'lead-modal' : ''}`}><div className="modal-top"><div><div className="eyebrow"><span/> {modal.kind === 'student' ? 'УЧЕНИК' : modal.kind === 'booking' ? 'БРОНИРОВАНИЕ' : 'ЛИД'}</div><h2>{modal.convertFrom ? 'Перевести в ученики' : modal.item ? 'Редактировать' : modal.kind === 'booking' ? 'Новая бронь' : `Новый ${modal.kind === 'student' ? 'ученик' : 'лид'}`}</h2><p>{modal.kind === 'student' ? 'Данные об обучении и оплате' : modal.kind === 'booking' ? 'Бронь и следующий контакт' : 'Контакт, следующий шаг и заметки'}</p></div><button className="icon-button" onClick={() => setModal(null)} aria-label="Закрыть"><X size={20}/></button></div><form onSubmit={save}><div className="modal-body"><div className="field"><label>Имя и фамилия <b>*</b></label><input value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Например, Айдана Садыкова" required disabled={Boolean(modal.convertFrom)}/></div><div className={`field-grid ${modal.kind === 'lead' ? 'lead-contact-grid' : ''}`}><div className="field"><label>Телефон {modal.kind === 'lead' && form.nextAction === 'call' ? <b>*</b> : null}</label><input type="tel" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="+7 777 000 00 00" required={modal.kind === 'lead' && form.nextAction === 'call'} disabled={Boolean(modal.convertFrom)}/></div>{modal.kind !== 'lead' && <div className="field"><label>Telegram</label><input value={form.telegram || ''} onChange={e => setForm({ ...form, telegram: e.target.value })} placeholder="@username" disabled={Boolean(modal.convertFrom)}/></div>}</div>
          {modal.kind === 'student' ? <>
            <div className="field-grid"><div className="field"><label>Дата начала <b>*</b></label><input type="date" value={form.joinedAt || ''} onChange={e => setForm({ ...form, joinedAt: e.target.value })} required/></div><div className="field"><label>Неделя по программе {modal.item ? '' : <b>*</b>}</label><input type="number" min="1" max="104" value={form.planWeek ?? ''} onChange={e => setForm({ ...form, planWeek: e.target.value })} placeholder="Например, 2" required={!modal.item}/></div></div>
            {form.joinedAt && <div className="week-info"><CalendarDays size={17}/> С даты старта: {week(form.joinedAt)} неделя · по программе: {form.planWeek || '—'}</div>}
            <div className="field"><label>Статус</label><select value={form.status || 'active'} onChange={e => setForm({ ...form, status: e.target.value })}><option value="active">Обучается</option><option value="completed">Завершил</option></select></div>
            <div className="field"><label>Формат обучения <b>*</b></label><div className="choice-row"><button type="button" className={form.format === 'group' ? 'chosen' : ''} onClick={() => setStudentFormat('group')}><UsersRound size={18}/> Группа</button><button type="button" className={form.format === 'individual' ? 'chosen' : ''} onClick={() => setStudentFormat('individual')}><BookOpen size={18}/> Индивидуально</button></div><small className="field-hint">Тариф: {money(tariff(form.format))}. При скидке укажите согласованную стоимость.</small></div>
            {form.format === 'group' && <div className="field"><label>Название группы <b>*</b></label><input list="available-groups" value={form.groupName || ''} onChange={e => setForm({ ...form, groupName: e.target.value })} placeholder="Выберите группу или введите новую" required/><datalist id="available-groups">{openGroups.map(name => <option value={name} key={name}/>)}</datalist><small className="field-hint">В группе может быть до 4 активных учеников.</small></div>}
            <div className="field-grid"><div className="field"><label>Стоимость обучения, ₸ <b>*</b></label><input type="number" min="0" max="100000000" value={form.tuitionPrice ?? ''} onChange={e => setForm(previous => ({ ...previous, tuitionPrice: e.target.value, paidAmount: Number(previous.paidAmount) === Number(previous.tuitionPrice) ? e.target.value : previous.paidAmount }))} required/></div><div className="field"><label>Оплачено, ₸ <b>*</b></label><input type="number" min="0" max={form.tuitionPrice || 100000000} value={form.paidAmount ?? ''} onChange={e => setForm({ ...form, paidAmount: e.target.value })} required/></div></div><div className="payment-summary"><Check size={16}/> При добавлении ученика полная оплата подставляется автоматически. Обе суммы можно изменить в карточке.</div>
          </> : modal.kind === 'booking' ? <>
            <div className="field-grid"><div className="field"><label>Сумма брони, ₸ <b>*</b></label><input type="number" min="0" max="100000000" value={form.amount ?? ''} onChange={e => setForm({ ...form, amount: e.target.value })} placeholder="Например, 20000" required/></div><div className="field"><label>Статус</label><select value={form.status || 'reserved'} onChange={e => setForm({ ...form, status: e.target.value })}><option value="reserved">Активная бронь</option><option value="cancelled">Отменена</option>{form.status === 'converted' && <option value="converted">Стал учеником</option>}</select></div></div>
            <div className="field-grid"><div className="field"><label>Следующий контакт <b>*</b></label><input type="date" value={form.followUpAt || ''} onChange={e => setForm({ ...form, followUpAt: e.target.value })} required/><small className="field-hint">Бот напомнит в этот день в 10:00 по Алматы.</small></div><div className="field"><label>Планируемый старт</label><input type="date" value={form.expectedStartAt || ''} onChange={e => setForm({ ...form, expectedStartAt: e.target.value })}/></div></div>
            <div className="field-grid"><div className="field"><label>Предполагаемый формат</label><select value={form.format || 'undecided'} onChange={e => setForm({ ...form, format: e.target.value, groupName: e.target.value === 'group' ? form.groupName : '' })}><option value="undecided">Пока не выбран</option><option value="group">Группа</option><option value="individual">Индивидуально</option></select></div>{form.format === 'group' && <div className="field"><label>Группа</label><input value={form.groupName || ''} onChange={e => setForm({ ...form, groupName: e.target.value })} placeholder="Например, Поток - 3"/></div>}</div>
          </> : <><div className="field"><label>Статус</label><select value={form.status || 'new'} disabled={['won', 'lost'].includes(modal.item?.status)} onChange={e => setForm({ ...form, status: e.target.value })}>{Object.entries(leadLabels).filter(([value]) => !['won', 'lost'].includes(value) || form.status === value).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div>{form.status === 'lost' && <div className="lead-close-info"><strong>Причина закрытия</strong><p>{form.closeReason || 'Не указана'}</p></div>}{!['won', 'lost'].includes(form.status) && <div className="lead-schedule"><div className="lead-schedule-title"><CalendarDays size={19}/><div><strong>Следующее действие</strong><small>Бот напомнит в выбранное время по Алматы</small></div></div><div className="field"><label>Что планируется?</label><select value={form.nextAction || (modal.item ? 'none' : '')} onChange={e => setForm({ ...form, nextAction: e.target.value, nextContactAt: e.target.value === 'none' ? '' : form.nextContactAt })} required={!modal.item}>{!modal.item && <option value="" disabled>Выберите действие</option>}{modal.item && <option value="none">Пока не назначено</option>}<option value="call">Созвон</option><option value="write">Написать клиенту</option></select></div>{form.nextAction && form.nextAction !== 'none' && <div className="field"><label>Дата и время <b>*</b></label><input type="datetime-local" value={form.nextContactAt || ''} onChange={e => setForm({ ...form, nextContactAt: e.target.value })} required/><small className="field-hint">{form.nextAction === 'call' ? 'За 30 минут бот пришлёт имя, номер и готовый текст для клиента.' : 'Бот напомнит в выбранное время.'}</small></div>}</div>}{form.status === 'thinking' && <div className="field"><label>Думает до</label><input type="date" value={form.thinkingUntil || ''} onChange={e => setForm({ ...form, thinkingUntil: e.target.value })}/></div>}</>}
          <div className={`field ${modal.kind === 'lead' ? 'lead-notes' : ''}`}><label>Заметки</label><textarea rows={modal.kind === 'lead' ? 5 : 4} value={form.notes || ''} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder={modal.kind === 'booking' ? 'Что договорились, когда человек будет готов...' : modal.kind === 'student' ? 'Дополнительная информация об ученике...' : 'Итог разговора, вопросы, следующий шаг...'}/></div>{formError && <div className="error">{formError}</div>}</div><div className="modal-foot">{modal.kind === 'lead' && modal.item && !['won','lost'].includes(modal.item.status) && <><button type="button" className="lead-modal-action" onClick={() => openLeadAction('reschedule', modal.item)}>Перенести</button><button type="button" className="lead-modal-action close" onClick={() => openLeadAction('close', modal.item)}>Закрыть лида</button></>}{modal.kind === 'lead' && modal.item?.status === 'lost' && <button type="button" className="lead-modal-action" onClick={() => openLeadAction('reopen', modal.item)}>Вернуть в работу</button>}{modal.kind === 'lead' && modal.item && !['won','lost'].includes(modal.item.status) && <button type="button" className="text-action" onClick={() => openModal('student', null, modal.item)}>Перевести в ученики <ArrowUpRight size={15}/></button>}{modal.kind === 'booking' && modal.item?.status === 'reserved' && <button type="button" className="text-action" onClick={() => openModal('student', null, { ...modal.item, _source: 'booking' })}>Добавить в ученики <ArrowUpRight size={15}/></button>}<button type="button" className="secondary" onClick={() => setModal(null)}>Отмена</button><button className="primary" disabled={saving} type="submit"><Check size={17}/>{saving ? 'Сохраняю…' : modal.item ? 'Сохранить' : 'Добавить'}</button></div></form></div></div>}
    {leadAction && <div className="modal-shade" onMouseDown={e => { if (e.target === e.currentTarget) setLeadAction(null); }}><div className="modal lead-action-modal">
      <div className="modal-top"><div><div className="eyebrow"><span/> ЛИД · {leadAction.mode === 'close' ? 'ЗАКРЫТИЕ' : 'СЛЕДУЮЩИЙ КОНТАКТ'}</div><h2>{leadAction.mode === 'close' ? 'Закрыть лида' : leadAction.mode === 'reopen' ? 'Вернуть в работу' : 'Перенести контакт'}</h2><p>{leadAction.lead.name}</p></div><button type="button" className="icon-button" onClick={() => setLeadAction(null)} aria-label="Закрыть"><X size={20}/></button></div>
      <form onSubmit={saveLeadAction}><div className="modal-body">
        {leadAction.mode === 'close' ? <><p className="lead-action-intro">Лид исчезнет из списка «В работе», а будущие напоминания по нему отменятся.</p><div className="field"><label>Почему не берёт обучение? <b>*</b></label><textarea rows="4" maxLength="500" value={leadAction.closeReason} onChange={e => setLeadAction({ ...leadAction, closeReason: e.target.value })} placeholder="Например, не подходит стоимость или пока не готов начать" required/></div></> : <><p className="lead-action-intro">Выберите новый день и время в календаре. Бот обновит напоминание автоматически.</p><div className="field"><label>Следующее действие <b>*</b></label><select value={leadAction.nextAction} onChange={e => setLeadAction({ ...leadAction, nextAction: e.target.value })}><option value="call">Созвон</option><option value="write">Написать клиенту</option></select></div>{leadAction.nextAction === 'call' && <div className="field"><label>Телефон клиента <b>*</b></label><input type="tel" value={leadAction.phone} onChange={e => setLeadAction({ ...leadAction, phone: e.target.value })} required/></div>}<div className="field"><label>Новая дата и время <b>*</b></label><input type="datetime-local" min={almatyNow} value={leadAction.nextContactAt} onChange={e => setLeadAction({ ...leadAction, nextContactAt: e.target.value })} required/><small className="field-hint">Время по Алматы. Для созвона бот напомнит за 30 минут.</small></div></>}
        {leadActionError && <div className="error">{leadActionError}</div>}
      </div><div className="modal-foot"><button type="button" className="secondary" onClick={() => setLeadAction(null)}>Отмена</button><button className={`primary ${leadAction.mode === 'close' ? 'danger-primary' : ''}`} type="submit" disabled={leadActionSaving}><Check size={16}/>{leadActionSaving ? 'Сохраняю…' : leadAction.mode === 'close' ? 'Закрыть лида' : leadAction.mode === 'reopen' ? 'Вернуть в работу' : 'Перенести'}</button></div></form>
    </div></div>}
    {transfer && <div className="modal-shade" onMouseDown={e => { if (e.target === e.currentTarget) setTransfer(null); }}><div className="modal transfer-modal"><div className="modal-top"><div><div className="eyebrow"><span/> ПЕРЕНОС УЧЕНИКА</div><h2>{transfer.student.name}</h2><p>Сейчас в группе «{transfer.student.groupName}»</p></div><button className="icon-button" onClick={() => setTransfer(null)} aria-label="Закрыть"><X size={20}/></button></div><form onSubmit={saveTransfer}><div className="modal-body"><div className="transfer-intro"><ArrowRightLeft size={20}/><span>Выберите группу со свободным местом или создайте новую. Данные об обучении и оплатах сохранятся.</span></div><div className="choice-row transfer-choices"><button type="button" disabled={!openGroups.some(name => name !== transfer.student.groupName)} className={transfer.mode === 'existing' ? 'chosen' : ''} onClick={() => setTransfer({ ...transfer, mode: 'existing' })}><UsersRound size={18}/> Существующая</button><button type="button" className={transfer.mode === 'new' ? 'chosen' : ''} onClick={() => setTransfer({ ...transfer, mode: 'new' })}><Plus size={18}/> Новая группа</button></div>{transfer.mode === 'existing' ? <div className="field"><label>Куда перенести <b>*</b></label><select value={transfer.groupName} onChange={e => setTransfer({ ...transfer, groupName: e.target.value })} required><option value="">Выберите группу</option>{openGroups.filter(name => name !== transfer.student.groupName).map(name => <option value={name} key={name}>{name} · {groupCounts[name] || 0}/4</option>)}</select></div> : <div className="field"><label>Название новой группы <b>*</b></label><input value={transfer.newName} onChange={e => setTransfer({ ...transfer, newName: e.target.value })} placeholder="Например, Поток - 3" required/></div>}{transferError && <div className="error">{transferError}</div>}</div><div className="modal-foot"><button type="button" className="secondary" onClick={() => setTransfer(null)}>Отмена</button><button className="primary" disabled={transferring} type="submit"><ArrowRightLeft size={16}/>{transferring ? 'Переношу…' : 'Перенести'}</button></div></form></div></div>}
  </div>;
}
function RevenueChart({ weeks, totals, monthYear, selectedMonth, onMonthChange }) {
  const peak = Math.max(1, ...weeks.map(week => week.sales));
  const [year, month] = selectedMonth.split('-').map(Number);
  const monthInDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1))).replace(/^\d+\s*/, '');
  return <section className="revenue-overview" aria-label="Доход по неделям">
    <div className="revenue-header"><div><span className="revenue-kicker"><Wallet size={15}/> ФИНАНСЫ · ОБЗОР</span><h2>Заработано за {monthYear}</h2><p>По полученной сумме от учеников с датой старта в выбранном месяце. Скидки учтены.</p></div><div className="revenue-header-side"><div className="revenue-month-picker"><button type="button" aria-label="Предыдущий месяц" disabled={selectedMonth <= '2026-11'} onClick={() => onMonthChange(shiftMonth(selectedMonth, -1))}><ArrowLeft size={16}/></button><strong>{monthYear}</strong><button type="button" aria-label="Следующий месяц" onClick={() => onMonthChange(shiftMonth(selectedMonth, 1))}><ChevronRight size={17}/></button></div><div className="revenue-big"><strong>{money(totals.sales)}</strong><span>{countLabel(totals.count, 'ученик', 'ученика', 'учеников')} с датой старта в этом месяце</span></div></div></div>
    <div className="revenue-content"><div className="revenue-breakdown"><div><span><i className="revenue-dot group"/> Групповое обучение</span><strong>{money(totals.group)}</strong></div><div><span><i className="revenue-dot individual"/> Индивидуальное</span><strong>{money(totals.individual)}</strong></div></div><div className="revenue-chart"><div className="revenue-chart-title"><strong>Доход по неделям · {monthYear}</strong><span><i className="revenue-dot sales"/> Получено от учеников</span></div><div className="revenue-chart-plot">{weeks.map((week, index) => <div className="revenue-month" key={week.start}><div className="revenue-bars"><div className="revenue-bar sales" style={{ height: `${week.sales ? Math.max(3, week.sales / peak * 100) : 2}%` }} title={`Неделя ${index + 1}, ${week.start}–${week.end} ${monthInDate}: ${money(week.sales)}`}/></div><span>{week.start}–{week.end}</span></div>)}</div></div></div>
    <div className="revenue-week-list"><div className="revenue-week-list-title"><strong>По неделям</strong><span>Полученная сумма по дате старта</span></div><div className="revenue-week-grid">{weeks.map((week, index) => <div className="revenue-week-card" key={week.start}><span>НЕДЕЛЯ {index + 1} · {week.start}–{week.end} {monthInDate}</span><strong>{money(week.sales)}</strong><small>Группа {money(week.group)} · Инд. {money(week.individual)}</small></div>)}</div></div>
  </section>;
}
function StudentWorkspace({ students, groupCounts, selected, onSelect, onEdit, onTransfer, onAdd, search }) {
  if (!students.length) return <Empty type="students" search={search} onAdd={() => onAdd('')}/>;
  const groups = new Map();
  const individuals = [];
  for (const student of students) {
    if (student.format === 'group') groups.set(student.groupName, [...(groups.get(student.groupName) || []), student]);
    else individuals.push(student);
  }
  const groupNames = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'ru'));
  const chosenGroup = selected?.type === 'group' ? groups.get(selected.name) : null;
  const chosenIndividual = selected?.type === 'individual' ? individuals.find(student => student._id === selected.id) : null;
  if (chosenGroup || chosenIndividual) {
    const members = chosenGroup ? [...chosenGroup].sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.name.localeCompare(b.name, 'ru')) : [chosenIndividual];
    const activeCount = chosenGroup ? groupCounts[selected.name] || 0 : 0;
    return <div className="student-detail"><button className="student-back" onClick={() => onSelect(null)}><ArrowLeft size={17}/> Все ученики</button><div className="student-detail-head"><div className={`collection-icon ${chosenGroup ? '' : 'individual'}`}>{chosenGroup ? <UsersRound size={27}/> : <BookOpen size={27}/>}</div><div><span className="collection-kicker">{chosenGroup ? 'ГРУППОВОЕ ОБУЧЕНИЕ' : 'ИНДИВИДУАЛЬНОЕ ОБУЧЕНИЕ'}</span><h2>{chosenGroup ? selected.name : chosenIndividual.name}</h2><p>{chosenGroup ? `${activeCount} из 4 мест занято · ${countLabel(members.length, 'ученик', 'ученика', 'учеников')} в списке` : 'Личная карточка ученика'}</p></div>{chosenGroup && activeCount < 4 && <button className="secondary detail-add" onClick={() => onAdd(selected.name)}><Plus size={16}/> Добавить ученика</button>}</div><div className={`student-member-grid ${chosenGroup ? '' : 'single'}`}>{members.map(student => <StudentProfile key={student._id} student={student} onEdit={() => onEdit(student)} onTransfer={student.format === 'group' ? () => onTransfer(student) : null}/>)}</div></div>;
  }
  return <div className="student-directory"><div className="directory-caption"><div><strong>Группы и индивидуальные ученики</strong><span>{countLabel(groupNames.length, 'группа', 'группы', 'групп')} · {countLabel(individuals.length, 'индивидуальный ученик', 'индивидуальных ученика', 'индивидуальных учеников')}</span></div></div><div className="student-collection-grid">{groupNames.map(name => {
    const members = groups.get(name);
    const count = groupCounts[name] || 0;
    return <button className="student-collection" key={`group:${name}`} onClick={() => onSelect({ type: 'group', name })}><div className="collection-top"><div className="collection-icon"><UsersRound size={23}/></div><span className={`capacity-chip ${count >= 4 ? 'full' : ''}`}>{count}/4 места</span></div><span className="collection-kicker">ГРУППА</span><strong>{name}</strong><div className="collection-members"><div className="avatar-stack">{members.slice(0, 4).map(student => <span key={student._id}>{initials(student.name)}</span>)}</div><small>{members.map(student => student.name).slice(0, 3).join(', ')}{members.length > 3 ? ` и ещё ${members.length - 3}` : ''}</small></div><div className="collection-bottom"><span>Открыть группу</span><ChevronRight size={18}/></div></button>;
  })}{individuals.map(student => <button className="student-collection individual-collection" key={student._id} onClick={() => onSelect({ type: 'individual', id: student._id })}><div className="collection-top"><div className="collection-icon individual"><BookOpen size={23}/></div><Status status={student.status}/></div><span className="collection-kicker">ИНДИВИДУАЛЬНО</span><strong>{student.name}</strong><div className="individual-summary"><Avatar name={student.name}/><div><span>{student.planWeek ? `${student.planWeek} неделя по программе` : 'Неделя по программе не указана'}</span><small>Старт · {dateLabel(student.joinedAt)}</small></div></div><div className="collection-bottom"><span>Открыть ученика</span><ChevronRight size={18}/></div></button>)}</div></div>;
}
function StudentProfile({ student, onEdit, onTransfer }) {
  const paid = paidFor(student);
  return <article className="student-profile"><div className="profile-head"><Avatar name={student.name}/><div><strong>{student.name}</strong><small>{student.phone || student.telegram || 'Контакт не указан'}</small></div><Status status={student.status}/></div><div className="profile-facts"><div><small>ПО ПРОГРАММЕ</small><strong>{student.planWeek ? `${student.planWeek} неделя` : 'Не указана'}</strong></div><div><small>С ДАТЫ СТАРТА</small><strong>{week(student.joinedAt)} неделя</strong></div><div><small>ДАТА СТАРТА</small><strong>{dateLabel(student.joinedAt)}</strong></div><div><small>СТОИМОСТЬ</small><strong>{money(student.tuitionPrice ?? tariff(student.format))}</strong></div></div><div className="profile-paid">Получено: <strong>{money(paid)}</strong></div><div className="profile-actions"><button onClick={onEdit}>Открыть карточку <ArrowUpRight size={16}/></button>{onTransfer && <button onClick={onTransfer}><ArrowRightLeft size={16}/> Перенести</button>}</div></article>;
}
function BookingWorkspace({ bookings, onEdit, onConvert, onAdd, search }) {
  if (!bookings.length) return <Empty type="bookings" search={search} onAdd={onAdd}/>;
  return <div className="booking-workspace"><div className="directory-caption"><div><strong>Забронированные места</strong><span>Сумма брони и дата следующего контакта</span></div></div><div className="booking-grid">{bookings.map(booking => <article className="booking-card" key={booking._id}><div className="booking-card-head"><div className="booking-avatar"><BookmarkCheck size={22}/></div><Status status={booking.status}/></div><h3>{booking.name}</h3><p>{booking.phone || booking.telegram || 'Контакт не указан'}</p><div className="booking-card-facts"><div><small>СУММА БРОНИ</small><strong>{money(booking.amount)}</strong></div><div><small>СЛЕДУЮЩИЙ КОНТАКТ</small><strong>{dateLabel(booking.followUpAt)}</strong></div><div><small>ПЛАНИРУЕМЫЙ СТАРТ</small><strong>{dateLabel(booking.expectedStartAt)}</strong></div><div><small>ФОРМАТ</small><strong>{booking.format === 'group' ? booking.groupName || 'Группа' : booking.format === 'individual' ? 'Индивидуально' : 'Не выбран'}</strong></div></div>{booking.notes && <p className="booking-note">{booking.notes}</p>}<div className="booking-actions"><button onClick={() => onEdit(booking)}>Открыть бронь</button>{booking.status === 'reserved' && <button onClick={() => onConvert(booking)}>Добавить в ученики <ArrowUpRight size={15}/></button>}</div></article>)}</div></div>;
}
function Avatar({ name, variant }) { return <div className={`avatar ${variant || ''}`}>{initials(name)}</div>; }
function Status({ status }) { const label = status === 'active' ? 'Обучается' : status === 'completed' ? 'Завершил' : bookingLabels[status] || leadLabels[status] || status; return <span className={`status status-${status}`}><i/>{label}</span>; }
function Stat({ icon: Icon, label, value, color, foot, onClick, wide }) { const Element = onClick ? 'button' : 'div'; return <Element className={`stat ${wide ? 'stat-money' : ''}`} onClick={onClick}><div className={`stat-icon ${color}`}><Icon size={20}/></div><div className="stat-number">{value}{onClick && <ArrowUpRight size={18}/>}</div><strong>{label}</strong><small>{foot}</small></Element>; }
function PanelHead({ title, subtitle, action }) { return <div className="panel-head"><div><h3>{title}</h3><p>{subtitle}</p></div><button onClick={action}>Все <ArrowUpRight size={15}/></button></div>; }
function Empty({ type, onAdd, search }) { return <div className="empty"><div className="empty-icon">{type === 'students' ? <GraduationCap size={25}/> : type === 'bookings' ? <BookmarkCheck size={25}/> : <UsersRound size={25}/>}</div><strong>{search ? 'Ничего не найдено' : type === 'students' ? 'Пока нет учеников' : type === 'bookings' ? 'Пока нет бронирований' : 'Пока нет лидов'}</strong><p>{search ? 'Попробуйте другой запрос или фильтр.' : type === 'students' ? 'Добавьте первого ученика и отслеживайте его неделю обучения.' : type === 'bookings' ? 'Добавьте бронь, чтобы сохранить сумму и дату следующего контакта.' : 'Добавьте первый контакт, чтобы сохранить детали общения.'}</p>{!search && <button onClick={onAdd}><Plus size={16}/> Добавить {type === 'students' ? 'ученика' : type === 'bookings' ? 'бронь' : 'лида'}</button>}</div>; }

createRoot(document.getElementById('root')).render(<App/>);
