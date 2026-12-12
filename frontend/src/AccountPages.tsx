import { useState, type FormEvent, type ReactNode } from 'react';
import { api, Brand, download, Frame, Home, message, Notice, Preferences, t, tr, useSession, values } from './app-core';
import ThemedIllustration from './ThemedIllustration';

const query = new URLSearchParams(location.search);
const take = query.get('take') ?? '';
const continuation = /^[a-z0-9-]{1,70}$/.test(take) ? '/take/' + take : '/app';
const authLink = (mode?: string) => {
  const search = new URLSearchParams();
  if (mode) search.set('mode', mode);
  if (continuation !== '/app') search.set('take', take);
  return '/auth' + (search.size ? '?' + String(search) : '');
};

function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="auth-page">
    <section className="auth-visual"><Brand /><ThemedIllustration sizes="50vw" desktopOnly /></section>
    <main className="auth-main" id="main"><div className="auth-nav"><Home /><Preferences /></div>{children}</main>
  </div>;
}

export function Authentication() {
  const session = useSession();
  const mode = query.get('mode');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verification, setVerification] = useState<string>();
  const token = location.hash.slice(1);
  const register = mode === 'register';
  const recovery = mode === 'code' || mode === 'verify' || mode === 'reset' || !!verification;
  const purpose = mode === 'reset' || mode === 'code' ? 'reset' : 'verify';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = values(event);
    setError(''); setNotice(''); setBusy(true);
    try {
      if (recovery) {
        const confirming = mode === 'code' || !!token;
        await api('/api/account/' + purpose + '/' + (confirming ? 'confirm' : 'request'), 'POST',
          { ...data, token: mode === 'code' ? String(data.token).trim() : token });
        if (confirming) location.replace('/auth' + (purpose === 'reset' ? '?password=changed' : ''));
        else setNotice(t('Если адрес подходит, мы отправили письмо.'));
      } else {
        const result = await api<{ pendingVerification?: boolean; mailSent?: boolean }>(
          '/api/' + (register ? 'register' : 'login'), 'POST', data);
        if (result.pendingVerification) {
          setVerification(String(data.email)); setNotice(t(result.mailSent ? 'Проверьте почту' : 'Не удалось отправить письмо. Повторите позже.'));
        } else location.assign(continuation);
      }
    } catch (issue) { setError(message(issue)); } finally { setBusy(false); }
  }
  return <AuthLayout><form className="auth-form" onSubmit={submit}>
    <h1>{t(recovery ? purpose === 'verify' ? 'Подтвердите email' : 'Восстановление пароля' : register ? 'Создайте аккаунт' : 'Вход в кабинет')}</h1>
    {query.get('password') === 'changed' && <Notice>{t('Пароль изменён. Войдите с новым паролем.')}</Notice>}
    {recovery ? <>
      {mode === 'code' && <label>{t('Резервный код')}<input name="token" autoComplete="off" maxLength={64} required /></label>}
      {purpose === 'reset' && (token || mode === 'code') && <label>{t('Новый пароль')}<input name="password"
        type="password" autoComplete="new-password" minLength={15} maxLength={128} required /></label>}
      {!token && mode !== 'code' && <label>Email<input name="email" type="email" maxLength={254} required
        defaultValue={verification ?? session.user?.email} /></label>}
    </> : <>
      {register && <label>{t('Имя')}<input name="name" autoComplete="name" required maxLength={80} placeholder={t('Например, Анна')} /></label>}
      <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} placeholder="name@example.com" /></label>
      <label>{t('Пароль')}<input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'}
        required minLength={register ? 15 : 8} maxLength={128} /></label>
      {register && <>
        <label className="consent-check"><input type="checkbox" name="noticeVersion" value={session.privacyNoticeVersion}
          aria-describedby="registration-privacy-link" required /><span>{t('Я ознакомился с информацией об обработке моих данных')}</span></label>
        <p className="consent-link" id="registration-privacy-link"><a href="/privacy" target="_blank" rel="noopener">{t('Как обрабатываются данные')}</a></p>
        {session.privacy && <>
          <label className="consent-check"><input type="checkbox" name="consentVersion" value={session.privacy.version}
            aria-describedby="registration-consent-link" required /><span>{t('Даю согласие на обработку персональных данных для регистрации и работы аккаунта')}</span></label>
          <p className="consent-link" id="registration-consent-link"><a href="/consent" target="_blank" rel="noopener">{t('Текст согласия')}</a></p>
        </>}
      </>}
    </>}
    <Notice>{notice}</Notice><Notice error>{error}</Notice>
    <button className="button button-blue" type="submit" disabled={busy}>
      {t(recovery ? token || mode === 'code' ? 'Подтвердить' : 'Отправить письмо' : register ? 'Создать аккаунт' : 'Войти')}
    </button>
    <p className="auth-switch">{recovery || register ? <a href={authLink()}>{t('Войти')}</a> : <a href={authLink('register')}>{t('Создать аккаунт')}</a>}</p>
    {!register && !recovery && <a className="back-link" href={authLink('code')}>{t('Восстановить по резервному коду')}</a>}
    {session.emailAvailable && !recovery && <div className="row-actions">
      {!register && <a href={authLink('reset')}>{t('Забыли пароль?')}</a>}<a href={authLink('verify')}>{t('Подтвердить email')}</a>
    </div>}
  </form></AuthLayout>;
}

export function Security() {
  const { user, emailAvailable } = useSession();
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const submit = (mode: 'recovery-code' | 'password') => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = values(event);
    setError('');
    try {
      const result = await api<{ code?: string }>('/api/account/' + mode, 'POST', data);
      if (mode === 'password') location.replace('/auth?password=changed');
      else setCode(result.code ?? '');
    } catch (issue) { setError(message(issue)); }
  };
  return <Frame narrow><Home href="/app">{t('Назад к формам')}</Home><h1>{t('Безопасность аккаунта')}</h1>
    <p>{user?.email}</p>
    {emailAvailable && user?.email_verified === null && <a href="/auth?mode=verify">{t('Подтвердить email')}</a>}
    <form className="card grid gap-3" onSubmit={submit('password')}><h2>{t('Сменить пароль')}</h2>
      <label>{t('Текущий пароль')}<input name="currentPassword" type="password" required maxLength={128} autoComplete="current-password" /></label>
      <label>{t('Новый пароль')}<input name="password" type="password" required minLength={15} maxLength={128} autoComplete="new-password" /></label>
      <button className="button button-blue">{t('Сменить пароль')}</button>
    </form>
    <form className="card grid gap-3" onSubmit={submit('recovery-code')}><h2>{t('Резервный код')}</h2>
      <label>{t('Текущий пароль')}<input name="currentPassword" type="password" required maxLength={128} autoComplete="current-password" /></label>
      <button className="button button-outline">{t('Создать резервный код')}</button>
      {code && <><p>{tr('Код показывается один раз. Сохрани его в безопасном месте.', 'The code is shown once. Save it somewhere secure.')}</p>
        <output className="break-all">{code}</output><button type="button" className="button button-outline"
          onClick={() => void navigator.clipboard.writeText(code).catch(issue => setError(message(issue)))}>{t('Копировать')}</button></>}
    </form><Notice error>{error}</Notice>
  </Frame>;
}

function Operator({ settings }: { settings: Record<string, string> }) {
  const properties = [['operator', 'Оператор'], ['address', 'Адрес оператора'], ['contact', 'Связь по вопросам обработки данных'],
    ['storage', 'Размещение базы'], ['accountRetention', 'Срок хранения данных аккаунта'], ['responseRetention', 'Срок хранения ответов']];
  return <section className="card stats-section policy"><h2>{t('Оператор персональных данных')}</h2>
    <dl>{properties.filter(([key]) => settings[key]).map(([key, title]) => <div key={key}><dt>{t(title)}</dt>
      <dd>{key === 'contact' ? <a href={'mailto:' + encodeURIComponent(settings[key])}>{settings[key]}</a> : settings[key]}</dd></div>)}</dl>
  </section>;
}

export function Privacy({ consent = false }: { consent?: boolean }) {
  const { user, privacy, emailAvailable } = useSession();
  const [error, setError] = useState('');
  if (consent && !privacy) return <Frame><Home href="/privacy">{t('Обработка данных и cookies')}</Home></Frame>;
  return <Frame><Home /><div className="page-head"><h1>{t(consent ? 'Согласие на обработку персональных данных'
    : privacy ? 'Политика обработки персональных данных' : 'Обработка данных и cookies')}</h1></div>
    {consent ? <section className="card stats-section policy">
      <p>{t('Версия')} {privacy?.version}</p>
      <p>{t('Я даю оператору согласие на обработку имени, адреса электронной почты и хеша пароля для создания аккаунта, входа и работы кабинета автора.')}</p>
      <p>{t('Согласие охватывает сбор, запись, хранение, использование, обновление, блокирование и удаление этих данных на указанный срок. Этот документ применяется к регистрации аккаунта автора.')}</p>
    </section> : <>
      <section className="card stats-section policy"><h2>{t('Требования РФ к обработке персональных данных')}</h2>
        <p>{t('Для обработки персональных данных нужно законное основание. Если основание — согласие, его оформляют отдельно от других документов.')}</p>
        <p>{t('При сборе персональных данных граждан РФ через интернет по общему правилу используются базы данных в России.')}</p>
        <a href="https://www.consultant.ru/document/cons_doc_LAW_61801/">{t('Федеральный закон № 152-ФЗ «О персональных данных»')}</a>
      </section>
      <section className="card stats-section policy"><h2>{t('Какие данные обрабатываются и зачем')}</h2>
        <p>{t('Имя, email и хеш пароля используются для регистрации и входа. Сайт сохраняет дату регистрации и отметку об ознакомлении с этим разделом.')}</p>
        <p>{t('Сайт хранит вопросы, загруженные автором фото, ответы и результаты. В приватной неанонимной форме имя и фамилия сохраняются с попыткой, если участник их указал. В анонимной форме данные профиля не связываются с попыткой. Автор имеет доступ к ответам своих форм и может выгрузить их в CSV. Участник видит результаты, если это разрешил автор.')}</p>
        <p>{t('Сайт использует cookies для входа в кабинет до 14 дней и для доступа к гостевой попытке в этом браузере до года. Сервер ограничивает частоту запросов для защиты аккаунтов и форм.')}</p>
        <p>{t('Сайт сохраняет сообщения, дату отправки и email для ответа. Доступ к сообщениям есть у команды сайта.')}</p>
        <p>{t('При использовании генератора текст темы и параметры формы передаются поставщику выбранной модели. В списке поставщиков могут быть OpenRouter, Google Gemini, Groq и OpenAI. Генератор не подставляет имя, email и ответы участников. Не вводите персональные данные в текст темы.')}</p>
        <p>{t('При подборе фото ключевые слова отправляются в Wikimedia Commons. Если форма содержит такое фото, браузер загружает его с серверов Wikimedia.')}</p>
        {emailAvailable && <p>{t('Для писем подтверждения и сброса пароля в Resend передаются email получателя и содержимое служебного письма.')}</p>}
      </section>
      {user ? <button className="button button-outline" onClick={async () => {
        try { const data = await api('/api/privacy/account'); download('qvorika-account.json', JSON.stringify(data, null, 2), 'application/json'); }
        catch (issue) { setError(message(issue)); }
      }}>{t('Скачать данные аккаунта')}</button> : <a href="/auth">{t('Войдите для выгрузки данных аккаунта')}</a>}
    </>}
    {privacy && <Operator settings={privacy} />}<Notice error>{error}</Notice>
  </Frame>;
}

export function FeedbackPage() {
  const { user } = useSession();
  const form = query.get('form');
  const appeal = query.get('appeal');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Frame narrow><Home /><h1>{t(appeal ? 'Попросить пересмотр' : form ? 'Пожаловаться на форму' : 'Обратная связь')}</h1>
    {done ? <Notice>{t('Сообщение отправлено')}</Notice> : <form className="card grid gap-3" onSubmit={async event => {
      event.preventDefault(); const data = values(event); setError(''); setBusy(true);
      try {
        await api('/api/feedback' + (appeal ? '/appeal' : ''), 'POST',
          { ...data, ...(appeal ? { formId: appeal } : form ? { formSlug: form } : {}) });
        setDone(true);
      } catch (issue) { setError(message(issue)); } finally { setBusy(false); }
    }}>
      <label>{t('Сообщение')}<textarea name="message" rows={6} minLength={10} maxLength={2000} required /></label>
      <label>{t('Email для ответа')}<input type="email" name="contact" defaultValue={user?.email} maxLength={254} required /></label>
      {form && <label>{t('Категория жалобы')}<select name="category"><option value="other">{t('Другое')}</option>
        <option value="spam">{t('Спам')}</option><option value="personal_data">{t('Персональные данные')}</option>
        <option value="inappropriate">{t('Недопустимый контент')}</option></select></label>}
      <p><a href="/privacy">{t('Как обрабатываются данные')}</a></p>
      <Notice error>{error}</Notice><button className="button button-blue" disabled={busy}>{t('Отправить сообщение')}</button>
    </form>}
  </Frame>;
}

export function About() {
  const { user } = useSession();
  return <Frame><Home /><h1>{t('Команда CALIF')}</h1><section className="card team-card">
    <img src="/assets/calif.jpeg" alt="CALIF" width={420} height={420} /><div><h2>{t('Авторы «Кворики»')}</h2>
      <p>{t('Кворика помогает собирать тесты и опросы, делиться ими с участниками и разбирать результаты.')}</p>
      <a className="button button-blue" href={user ? '/app/new' : '/auth?mode=register'}>{t('Создать форму')}</a></div>
  </section></Frame>;
}
