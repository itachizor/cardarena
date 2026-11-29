import { getActiveLang } from '../../../core/i18n.js';

export function formatDigitsInText(text: string): string {
  if (getActiveLang() !== 'fa') return text;
  const FA = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return text.replace(/\d/g, (d) => FA[Number(d)]);
}
