import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { t } from '../../public/locale.js';
import Glyph from './Glyph';

export { t };
export type User = { id: string; name: string; email: string; email_verified: number | null };
export type Session = { user: User | null; privacy: Record<string, string> | null; privacyNoticeVersion: string; emailAvailable: boolean; serviceStaff: boolean };
export type Credit = { author: string; source: string; license: string };
export type Item = { id: string; text: string; image?: string; imageCredit?: Credit };
export type Kind = 'single' | 'multi' | 'order' | 'match' | 'number' | 'short' | 'blanks' | 'scale' | 'text';
export type Question = {
  id: string; kind: Kind; text: string; items: Item[]; pairs: Item[]; image?: string; imageCredit?: Credit;
  points: number; correct?: string; correctIds?: string[]; answerKey?: string; explanation?: string;
  required?: boolean; partial?: boolean; condition?: string; allowOther?: boolean; maxChoices?: number;
  scaleMin?: number; scaleMax?: number; pageBreak?: boolean; when?: { parent: string; value: string };
};
export type Form = {
  id: string; slug: string; title: string; type: 'test' | 'poll'; visibility: 'public' | 'private';
  state: 'draft' | 'published' | 'closed' | 'scheduled'; updated: number; questionCount: number; responses: number;
  showResults: boolean; isAnonymous: boolean; invitationCode: string | null; editLocked: boolean; revision: number;
  questions: Question[]; cover?: string; coverCredit?: Credit; duration: number | null; training?: boolean;
  opensAt?: number | null; closesAt?: number | null; responseLimit?: number; accountLimit?: boolean; attemptLimit?: number;
  shuffleQuestions?: boolean; shuffleOptions?: boolean; moderated?: boolean; moderationReason?: string;
};
export type Answer = string | string[] | Record<string, string>;
export type Answers = Record<string, Answer>;

const language = document.documentElement.lang === 'en' ? 'en' : 'ru';
export const en = language === 'en';
export const date = (value: number) => new Date(value).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' });
export const tr = (ru: string, english: string) => en ? english : ru;
export const label = (type: 'test' | 'poll') => type === 'test' ? t('Тест') : t('Опрос');
export const kinds: Record<Kind, string> = {
  single: 'Один вариант', multi: 'Несколько вариантов', order: 'Порядок действий', match: 'Сопоставление',
  number: 'Числовой ответ', short: 'Короткий ответ', blanks: 'Заполнение пропусков', scale: 'Шкала', text: 'Свободный ответ',
};
export const formState = (state: Form['state']) => t({
  draft: 'Черновик', published: 'Опубликована', closed: 'Закрыта', scheduled: 'Запланирована',
}[state]);

export class RequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(url: string, method = 'GET', body?: unknown, timeout = 15_000): Promise<T> {
  const response = await fetch(url, {
    method, signal: AbortSignal.timeout(timeout), credentials: 'same-origin',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new RequestError(t(data?.error ?? 'Не удалось обработать запрос.'), response.status);
  return data as T;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : t('Не удалось обработать запрос.');
}

const SessionContext = createContext<Session | null>(null);

export function WithSession({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Session>('/api/session').then(value => { if (active) setSession(value); })
      .catch(issue => { if (active) setError(message(issue)); });
    return () => { active = false; };
  }, []);
  if (error) return <Frame><h1>{t('Не удалось открыть страницу')}</h1><Notice error>{error}</Notice></Frame>;
  if (!session) return <main className="shell workspace" aria-busy="true" />;
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Session context is missing');
  return session;
}

export function Brand() {
  return <a className="brand" href="/"><img src="/assets/favicon.svg?brand=qvorika" alt="" width="34" height="34" />
    <span>Кворика<span className="brand-dot">.</span></span></a>;
}

export function Preferences() {
  return <div className="preferences">
    <label className="icon-button theme-toggle" title={t('Тёмная тема')}>
      <input className="sr-only" type="checkbox" aria-label={t('Тёмная тема')} data-toggle-theme defaultChecked={document.documentElement.dataset.theme === 'dark'} />
      <Glyph name="moon" size={17} />
    </label>
    <select aria-label={t('Язык интерфейса')} className="language-select" defaultValue={language} onChange={(event) => {
      const target = new URL(location.href);
      target.searchParams.set('lang', event.currentTarget.value);
      location.assign(target);
    }}><option value="ru">RU</option><option value="en">EN</option></select>
  </div>;
}

function AccountMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const element = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const outside = (event: Event) => { if (!element.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div className="account-menu" ref={element}>
    <button className="button button-outline small account-trigger" type="button" ref={trigger} aria-label={t('Меню аккаунта')} aria-expanded={open} aria-controls="account-panel"
      onClick={() => setOpen(value => !value)}><Glyph name="account" size={18} /><span className="account-name">{user.name}</span><Glyph name="down" size={14} /></button>
    <div className="account-panel" id="account-panel" inert={!open}>
      <strong className="account-panel-name">{user.name}</strong>
      <a href="/app">{t('Мой кабинет')}</a><a href="/app/account">{t('Безопасность аккаунта')}</a>
      <button className="account-logout" type="button" onClick={async () => {
        try { await api('/api/logout', 'POST'); location.assign('/'); } catch (issue) { setError(message(issue)); }
      }}><Glyph name="logout" size={17} />{t('Выйти')}</button>
      {error && <Notice error>{error}</Notice>}
    </div>
  </div>;
}

export function Header({ user, nav }: { user?: User | null; nav?: ReactNode }) {
  return <header className="site-header">
    <div className="shell header-inner"><Brand />
      {user ? <AccountMenu user={user} /> : <div className="header-actions">
        <a className="link-button" href="/auth">{t('Войти')}</a>
        <a className="button small signup-link" href="/auth?mode=register"><span className="signup-label">{t('Создать аккаунт')}</span><span className="signup-label-short">{t('Регистрация')}</span></a></div>}
    </div>
    <div className="shell preferences-row site-subnav">{nav}<Preferences /></div>
  </header>;
}

export function Footer() {
  return <footer className="shell footer"><Brand /><nav aria-label={t('Сведения о сайте')}>
    <a href="/feedback">{t('Обратная связь')}</a><a href="/privacy">{t('Cookies и данные')}</a>
  </nav></footer>;
}

export function Home({ href = '/', children }: { href?: string; children?: ReactNode }) {
  return <a className="home-link back-link" href={href}>{children ?? t('На главную')}</a>;
}

export function Frame({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  const session = useContext(SessionContext);
  return <><Header user={session?.user} />
    <main id="main" className={'shell workspace' + (narrow ? ' workspace-feedback' : '')}>{children}</main><Footer /></>;
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  if (!children) return null;
  return <p className={'notice' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>{children}</p>;
}

export function Picture({ source, credit, className }: { source?: string; credit?: Credit; className?: string }) {
  if (!source) return null;
  const safe = /^data:image\/webp;base64,/.test(source) || /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(source);
  return safe ? <><img src={source} alt="" className={className} loading="lazy" />
    {credit && /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(credit.source) &&
      <small className="muted">{credit.author} · <a href={credit.source} target="_blank" rel="noreferrer">Wikimedia Commons</a> · {credit.license}</small>}
  </> : null;
}

export function CookieNotice() {
  const [shown, setShown] = useState(() => {
    if (location.pathname === '/privacy') return false;
    try { return !sessionStorage.getItem('proba-cookie-notice'); } catch { return true; }
  });
  return shown ? <aside className="cookie-notice" aria-labelledby="cookie-notice-title">
    <span className="cookie-notice-icon" aria-hidden="true">◉</span>
    <div className="cookie-notice-copy"><strong id="cookie-notice-title">{t('Используем cookies')}</strong>
      <p>{t('Они помогают сохранить вход и продолжить прохождение теста.')}</p></div>
    <div className="cookie-notice-actions"><a href="/privacy">{t('Подробнее')}</a>
      <button type="button" className="button button-blue small" onClick={() => {
        try { sessionStorage.setItem('proba-cookie-notice', 'seen'); } catch {}
        setShown(false);
      }}>{t('Понятно')}</button></div>
  </aside> : null;
}

export function values(event: FormEvent<HTMLFormElement>) {
  return Object.fromEntries(new FormData(event.currentTarget).entries());
}

export function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = Object.assign(document.createElement('a'), { href: url, download: name });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
