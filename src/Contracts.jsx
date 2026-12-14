import React, { useState } from 'react';
import { Download, FileText, UsersRound, UserRound, ShieldCheck } from 'lucide-react';

const tariff = format => format === 'individual' ? '250000' : '120000';
const initial = { format: 'group', name: '', iin: '', email: '', phone: '', price: tariff('group') };

export default function Contracts() {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState('');
  const change = (key, value) => { setForm(current => ({ ...current, [key]: value })); setReady(''); setError(''); };
  const setFormat = format => setForm(current => ({ ...current, format, price: current.price === tariff(current.format) ? tariff(format) : current.price }));
  async function generate(event) {
    event.preventDefault(); setBusy(true); setError(''); setReady('');
    try {
      const response = await fetch('/api/contracts', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...form, price: Number(form.price) }) });
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || 'Не удалось создать PDF'); }
      const blob = await response.blob();
      if (blob.type !== 'application/pdf' || blob.size < 1000) throw new Error('Сервер вернул некорректный файл');
      const disposition = response.headers.get('content-disposition') || '';
      const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const filename = match ? decodeURIComponent(match[1]) : 'Договор.pdf';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setReady(`PDF «${filename}» скачан. Если браузер предложит папку для сохранения, выберите её.`);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <section className="contracts-layout">
    <div className="panel contract-form-panel">
      <div className="contract-heading"><div className="contract-icon"><FileText size={23}/></div><div><h2>Новый договор</h2><p>Заполните реквизиты заказчика — документ сформируется по выбранному шаблону.</p></div></div>
      <form onSubmit={generate} className="contract-form">
        <div className="contract-field"><label>Формат обучения</label><div className="contract-format"><button type="button" className={form.format === 'group' ? 'active' : ''} onClick={() => setFormat('group')}><UsersRound size={19}/><span><strong>Группа</strong><small>120 000 ₸</small></span></button><button type="button" className={form.format === 'individual' ? 'active' : ''} onClick={() => setFormat('individual')}><UserRound size={19}/><span><strong>Индивидуально</strong><small>250 000 ₸</small></span></button></div></div>
        <div className="contract-field"><label htmlFor="contract-name">ФИО заказчика</label><input id="contract-name" value={form.name} onChange={e => change('name', e.target.value)} placeholder="Фамилия Имя Отчество" autoComplete="name" required minLength={5} maxLength={160}/></div>
        <div className="contract-pair"><div className="contract-field"><label htmlFor="contract-iin">ИИН</label><input id="contract-iin" value={form.iin} onChange={e => change('iin', e.target.value)} placeholder="12 цифр" inputMode="numeric" pattern="[0-9]{12}" maxLength={12} required/></div><div className="contract-field"><label htmlFor="contract-phone">Телефон</label><input id="contract-phone" type="tel" value={form.phone} onChange={e => change('phone', e.target.value)} placeholder="+7 775 000 00 00" autoComplete="tel" required/></div></div>
        <div className="contract-pair"><div className="contract-field"><label htmlFor="contract-email">E-mail</label><input id="contract-email" type="email" value={form.email} onChange={e => change('email', e.target.value)} placeholder="name@example.com" autoComplete="email" required/></div><div className="contract-field"><label htmlFor="contract-price">Стоимость, ₸</label><input id="contract-price" type="number" min="1" max="100000000" step="1" value={form.price} onChange={e => change('price', e.target.value)} required/></div></div>
        {error && <div className="contract-message error" role="alert">{error}</div>}
        {ready && <div className="contract-message success" role="status">{ready}</div>}
        <button className="primary contract-submit" type="submit" disabled={busy}><Download size={18}/>{busy ? 'Создаю PDF…' : 'Сформировать и скачать PDF'}</button>
      </form>
    </div>
    <aside className="contract-aside"><div className="contract-aside-icon"><ShieldCheck size={25}/></div><h3>Готовый документ</h3><p>В PDF попадут введённые данные, текущая дата, номер договора и стоимость. Текст программы и условия берутся из ваших шаблонов.</p><div className="contract-aside-rule"/><span>Доступ к разделу есть только после входа в CRM.</span></aside>
  </section>;
}
