import type { LocalizedText } from '@cardarena/games';
import { getActiveLang } from '../../../core/i18n.js';

export function loc(text: LocalizedText): string {
  return getActiveLang() === 'fa' ? text.fa : text.en;
}
export function tr(en: string, fa: string): string {
  return getActiveLang() === 'fa' ? fa : en;
}
