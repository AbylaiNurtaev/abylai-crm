import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const templateDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');
const one = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const oneFeminine = ['', 'одна', 'две', ...one.slice(3)];
const teens = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const tens = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const hundreds = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function triplet(value, feminine = false) {
  const words = [];
  if (value >= 100) words.push(hundreds[Math.floor(value / 100)]);
  value %= 100;
  if (value >= 10 && value < 20) words.push(teens[value - 10]);
  else {
    if (value >= 20) words.push(tens[Math.floor(value / 10)]);
    if (value % 10) words.push((feminine ? oneFeminine : one)[value % 10]);
  }
  return words.join(' ');
}
function plural(value, forms) {
  const last = value % 10;
  return value % 100 >= 11 && value % 100 <= 14 ? forms[2] : last === 1 ? forms[0] : last >= 2 && last <= 4 ? forms[1] : forms[2];
}
export function amountWords(amount) {
  if (amount === 0) return 'ноль';
  const parts = [];
  const million = Math.floor(amount / 1_000_000);
  const thousand = Math.floor(amount / 1_000) % 1_000;
  const rest = amount % 1_000;
  if (million) parts.push(triplet(million), plural(million, ['миллион', 'миллиона', 'миллионов']));
  if (thousand) parts.push(triplet(thousand, true), plural(thousand, ['тысяча', 'тысячи', 'тысяч']));
  if (rest) parts.push(triplet(rest));
  return parts.join(' ');
}
const escapeXml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
export const contractTariff = format => format === 'individual' ? 250000 : 120000;

export function validateContractInput(body) {
  const format = body?.format;
  const name = String(body?.name || '').trim().replace(/\s+/g, ' ');
  const iin = String(body?.iin || '').replace(/\s/g, '');
  const email = String(body?.email || '').trim();
  const phone = String(body?.phone || '').trim();
  const price = body?.price === undefined || body.price === '' ? contractTariff(format) : Number(body.price);
  if (!['group', 'individual'].includes(format)) throw new Error('Выберите формат обучения');
  if (name.length < 5 || name.length > 160 || !/^[\p{L}\s'’.-]+$/u.test(name)) throw new Error('Введите ФИО заказчика');
  if (!/^\d{12}$/.test(iin)) throw new Error('ИИН должен содержать 12 цифр');
  if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Введите корректный e-mail');
  if (phone.length < 10 || phone.length > 30 || !/^\+?[\d\s()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 10) throw new Error('Введите корректный телефон');
  if (!Number.isSafeInteger(price) || price < 1 || price > 100_000_000) throw new Error('Стоимость должна быть от 1 до 100 000 000 ₸');
  return { format, name, iin, email, phone, price };
}

export async function renderContractPdf(input, number, date = new Date()) {
  const values = validateContractInput(input);
  const localParts = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date);
  const part = type => Number(localParts.find(item => item.type === type).value);
  const dateText = `«${String(part('day')).padStart(2, '0')}» ${months[part('month') - 1]} ${part('year')} г.`;
  const replacements = {
    NAME: values.name, IIN: values.iin, EMAIL: values.email, PHONE: values.phone,
    DATE: dateText, NUMBER: String(number), PRICE: new Intl.NumberFormat('ru-RU').format(values.price), PRICE_WORDS: amountWords(values.price)
  };
  const zip = new AdmZip(path.join(templateDir, `${values.format}.docx`));
  const entry = zip.getEntry('word/document.xml');
  let xml = entry.getData().toString('utf8');
  for (const [key, value] of Object.entries(replacements)) {
    const token = `{{${key}}}`;
    if (!xml.includes(token)) throw new Error(`В шаблоне отсутствует поле ${key}`);
    xml = xml.replaceAll(token, escapeXml(value));
  }
  zip.updateFile('word/document.xml', Buffer.from(xml, 'utf8'));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'abylai-contract-'));
  try {
    const source = path.join(dir, 'contract.docx');
    await writeFile(source, zip.toBuffer());
    await execFileAsync('soffice', ['-env:UserInstallation=file://' + path.join(dir, 'lo-profile'), '--headless', '--convert-to', 'pdf', '--outdir', dir, source], { timeout: 45_000, maxBuffer: 1024 * 1024 });
    const pdf = await readFile(path.join(dir, 'contract.pdf'));
    return { pdf, filename: `Договор_${values.format === 'group' ? 'Группа' : 'Индивидуальный'}_${number}.pdf` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function contractNumber() {
  return `${new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Almaty', year: 'numeric' }).format(new Date())}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}
