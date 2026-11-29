import { formatNumber, getActiveLang } from './i18n.js';

export function n(value: number): string {
  return formatNumber(value, getActiveLang());
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const lang = getActiveLang();
  try {
    return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function percent(part: number, total: number): string {
  if (total <= 0) return formatNumber(0, getActiveLang());
  return formatNumber(Math.round((part / total) * 100), getActiveLang());
}
