export type Lang = 'vi' | 'en';

// CCX_LANG forces a language; otherwise Vietnamese when LANG starts with "vi", English for everything else.
export function detectLang(env: NodeJS.ProcessEnv = process.env): Lang {
  const value = (env.CCX_LANG || env.LANG || '').toLowerCase();
  return value.startsWith('vi') ? 'vi' : 'en';
}

let current: Lang | undefined;

export function lang(): Lang {
  return (current ??= detectLang());
}

export function setLang(l: Lang): void {
  current = l;
}

// Every user-facing string is written as a Vietnamese/English pair at its call site.
export const t = (vi: string, en: string): string => (lang() === 'vi' ? vi : en);
