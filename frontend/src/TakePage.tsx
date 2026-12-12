import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, Brand, date, Home, kinds, label, message, Notice, Picture, Preferences, RequestError, t, values,
  type Answer, type Answers, type Credit, type Question } from './app-core';

type Detail = { text: string; correct: boolean; answered: boolean; points: number; max: number; answer: string; explanation?: string; correctAnswer?: string };
type Result = { hidden?: boolean; score?: number; max?: number; total?: number; answers?: string[];
  questions?: { text: string; items: { text: string; count: number }[] }[]; feedback?: Detail[] };
type Attempt = { id: string; status: 'active' | 'submitted' | 'expired' | 'outdated'; deadline: number | null;
  questions?: Question[]; answers?: Answers; draftVersion?: number; result?: Result; remaining?: number; finishedByTimer?: boolean; closed?: boolean };
type Admission = { state: 'scheduled' | 'published' | 'closed'; title?: string; type?: 'test' | 'poll'; count?: number;
  duration?: number | null; opensAt?: number; now: number; attempt?: Attempt; cover?: string; coverCredit?: Credit;
  needsCode?: boolean; locked?: boolean; isAnonymous?: boolean; loginRequired?: boolean; reportable?: boolean;
  attemptLimit?: number; training?: boolean; accountLimit?: boolean };
type Progress = { now: number; attempt: Attempt; form?: Admission };
const other = (item: string) => item.startsWith('other:');
const clock = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  .slice(seconds >= 3600 ? 0 : 1).map(value => String(value).padStart(2, '0')).join(':');

function QuestionInput({ question: q, selected, change, disabled }: { question: Question; selected?: Answer; change: (selection?: Answer) => void; disabled: boolean }) {
  const many = Array.isArray(selected) ? selected : [];
  const one = typeof selected === 'string' ? selected : '';
  const linked = selected && typeof selected === 'object' && !Array.isArray(selected) ? selected : {};
  const own = [one, ...many].find(other);
  const known = many.filter(item => !other(item));
  const toggle = (id: string, checked: boolean) => change(checked ? [...many, id] : many.filter(item => item !== id));
  function move(item: string, step: number) {
    const order = many.length ? [...many] : q.items.map(option => option.id);
    const index = order.indexOf(item);
    const target = index + step;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    change(order);
  }
  return <fieldset className="card question-card" disabled={disabled}>
    <legend>{q.text}</legend><span className="eyebrow">{t(kinds[q.kind])}{q.required ? ' · ' + t('Обязательный вопрос') : ''}</span>
    <Picture source={q.image} credit={q.imageCredit} className="take-question-image" />
    {(q.kind === 'single' || q.kind === 'multi') && <div className="grid gap-2">
      {q.items.map(item => <label className="option" key={item.id}>
        <input type={q.kind === 'single' ? 'radio' : 'checkbox'} name={q.id}
          checked={q.kind === 'single' ? one === item.id : many.includes(item.id)}
          disabled={q.kind === 'multi' && !many.includes(item.id) && !!q.maxChoices && many.length >= q.maxChoices}
          onChange={event => q.kind === 'single' ? change(item.id) : toggle(item.id, event.target.checked)} />
        <span><Picture source={item.image} credit={item.imageCredit} />{item.text}</span>
      </label>)}
      {q.allowOther && <><label className="option">
        <input type={q.kind === 'single' ? 'radio' : 'checkbox'} name={q.id} checked={own !== undefined}
          disabled={q.kind === 'multi' && !own && !!q.maxChoices && many.length >= q.maxChoices}
          onChange={event => q.kind === 'single' ? change('other:') : change(event.target.checked ? [...known, 'other:'] : known)} />
        {t('Другое')}</label>
        {own !== undefined && <input aria-label={t('Другое')} value={own.slice(6)} maxLength={500}
          onChange={event => change(q.kind === 'single' ? 'other:' + event.target.value : [...known, 'other:' + event.target.value])} />}</>}
    </div>}
    {q.kind === 'scale' && <div className="row-actions">
      {Array.from({ length: (q.scaleMax ?? 5) - (q.scaleMin ?? 1) + 1 }, (_, index) => String(index + (q.scaleMin ?? 1)))
        .map(scale => <label className="option" key={scale}><input type="radio" name={q.id} value={scale} checked={one === scale}
          onChange={() => change(scale)} />{scale}</label>)}
    </div>}
    {(q.kind === 'single' || q.kind === 'scale') && q.required === false && selected !== undefined &&
      <button className="link-button" type="button" onClick={() => change()}>{t('Очистить ответ')}</button>}
    {q.kind === 'text' && <textarea aria-label={t('Ваш ответ')} maxLength={2000} value={one} onChange={event => change(event.target.value)} />}
    {(q.kind === 'number' || q.kind === 'short') && <input aria-label={t('Ваш ответ')} maxLength={200} value={one}
      inputMode={q.kind === 'number' ? 'decimal' : 'text'} onChange={event => change(event.target.value)} />}
    {q.kind === 'blanks' && q.text.split('___').slice(1).map((_, index, all) =>
      <label key={index}>{t('Пропуск')} {index + 1}<input maxLength={200} value={many[index] ?? ''}
        onChange={event => change(all.map((_, i) => i === index ? event.target.value : many[i] ?? ''))} /></label>)}
    {q.kind === 'order' && <ol className="grid gap-2">
      {(many.length ? many : q.items.map(item => item.id)).map((id, index) => <li className="row-actions" key={id}>
        <span>{index + 1}. {q.items.find(item => item.id === id)?.text}</span>
        <button type="button" className="button button-outline small" aria-label={t('Выше')} disabled={!index} onClick={() => move(id, -1)}>↑</button>
        <button type="button" className="button button-outline small" aria-label={t('Ниже')} disabled={index === q.items.length - 1} onClick={() => move(id, 1)}>↓</button>
      </li>)}
      {!many.length && <li><button type="button" className="button button-outline small" onClick={() => change(q.items.map(item => item.id))}>
        {t('Подтвердить порядок')}</button></li>}
    </ol>}
    {q.kind === 'match' && q.items.map(item => <label key={item.id}>{item.text}<select value={linked[item.id] ?? ''}
      onChange={event => {
        const next = { ...linked };
        if (event.target.value) next[item.id] = event.target.value; else delete next[item.id];
        change(next);
      }}><option value="">{t('Выберите вариант')}</option>
      {q.pairs.map(pair => <option value={pair.id} key={pair.id} disabled={linked[item.id] !== pair.id && Object.values(linked).includes(pair.id)}>{pair.text}</option>)}
    </select></label>)}
  </fieldset>;
}

export default function TakePage({ slug }: { slug: string }) {
  const url = '/api/take/' + encodeURIComponent(slug);
  const [form, setForm] = useState<Admission>();
  const [attempt, setAttempt] = useState<Attempt>();
  const [answers, setAnswers] = useState<Answers>({});
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [time, setTime] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [restart, setRestart] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const last = useRef<Answers>({});
  const offset = useRef(0);
  const version = useRef(0);
  const pending = useRef<Promise<void>>(Promise.resolve());
  const conflict = useRef(false);
  const delay = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSync = useRef(0);

  const syncClock = useCallback((serverNow: number) => {
    offset.current = serverNow - performance.now();
    setTime(serverNow);
  }, []);
  const loadAttempt = useCallback((current?: Attempt) => {
    if (delay.current) clearTimeout(delay.current);
    const data = current?.answers ?? {};
    version.current = current?.draftVersion ?? 0;
    conflict.current = false;
    last.current = data;
    setAnswers(data);
    setAttempt(current);
  }, []);
  const refresh = useCallback(async () => {
    try {
      const state = await api<Admission>(url);
      syncClock(state.now);
      setForm(state);
      loadAttempt(state.attempt);
    } catch (issue) { setError(message(issue)); }
  }, [url, syncClock, loadAttempt]);
  useEffect(() => { void refresh(); return () => { if (delay.current) clearTimeout(delay.current); }; }, [refresh]);

  useEffect(() => {
    if (busy || form?.state !== 'published' || attempt?.status !== 'active') return;
    let disposed = false;
    let checking = false;
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const status = await api<{ active: boolean }>(url + '/status', 'GET', undefined, 5000);
        if (disposed || status.active) return;
        const current = await api<Admission>(url);
        if (disposed || (current.state === 'published' && current.attempt?.status === 'active')) return;
        syncClock(current.now);
        setForm(current);
        loadAttempt(current.attempt);
        setSaveNotice('');
      } catch (issue) {
        if (!disposed && issue instanceof RequestError && issue.status === 404) {
          loadAttempt();
          setForm(undefined);
          setError(message(issue));
        }
      } finally {
        checking = false;
      }
    };
    const timer = setInterval(check, 12_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [busy, form?.state, attempt?.status, attempt?.id, url, syncClock, loadAttempt]);

  useEffect(() => {
    const deadline = form?.state === 'scheduled' ? form.opensAt : attempt?.status === 'active' ? attempt.deadline : null;
    if (!deadline) return;
    const timer = setInterval(() => {
      const serverTime = offset.current + performance.now();
      setTime(serverTime);
      if (serverTime >= deadline && Date.now() - lastSync.current > 3000) {
        lastSync.current = Date.now();
        void pending.current.then(refresh);
      }
    }, 350);
    return () => clearInterval(timer);
  }, [form?.state, form?.opensAt, attempt?.status, attempt?.deadline, refresh]);

  const syncDraft = (id: string) => {
    pending.current = pending.current.then(async () => {
      if (conflict.current) return;
      const currentVersion = version.current;
      const next = Math.max(currentVersion + 1, Date.now());
      const snapshot = last.current;
      try {
        const result = await api<{ attempt?: Attempt; now?: number }>(url + '/draft', 'POST',
          { id, answers: snapshot, baseVersion: currentVersion, version: next });
        if (result.attempt) {
          loadAttempt(result.attempt);
          if (result.now) syncClock(result.now);
        } else {
          version.current = next;
          setSaveNotice(t('Ответы сохранены'));
        }
      } catch (issue) {
        if (issue instanceof RequestError && issue.status === 409) conflict.current = true;
        setError(message(issue));
      }
    });
  };
  const choose = (key: string, selection?: Answer) => {
    if (!attempt || conflict.current) return;
    const next = { ...last.current };
    if (selection === undefined) delete next[key]; else next[key] = selection;
    last.current = next;
    setAnswers(next);
    setError('');
    setSaveNotice(t('Сохраняем ответы…'));
    if (delay.current) clearTimeout(delay.current);
    delay.current = setTimeout(() => syncDraft(attempt.id), 300);
  };
  const begin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = values(event);
    setBusy(true);
    setError('');
    try {
      const progress = await api<Progress>(url + '/start', 'POST', { ...input, restart });
      syncClock(progress.now);
      setForm({ ...form, ...progress.form, now: progress.now, locked: false } as Admission);
      setPage(0);
      setRestart(false);
      loadAttempt(progress.attempt);
    } catch (issue) { setError(message(issue)); } finally { setBusy(false); }
  };
  const submit = async () => {
    if (!attempt || conflict.current || busy) return;
    if (delay.current) clearTimeout(delay.current);
    setBusy(true);
    setError('');
    try {
      await pending.current;
      if (conflict.current) return;
      const progress = await api<Progress>(url + '/submit', 'POST', { id: attempt.id, answers: last.current, baseVersion: version.current });
      loadAttempt(progress.attempt);
      syncClock(progress.now);
    } catch (issue) {
      if (issue instanceof RequestError && issue.status === 409) conflict.current = true;
      setError(message(issue));
    } finally { setBusy(false); }
  };
  const seconds = attempt?.deadline ? Math.max(0, Math.ceil((attempt.deadline - time) / 1000)) : null;
  const pages: Question[][] = [[]];
  const active = new Set<string>();
  for (const q of attempt?.questions ?? []) {
    if (q.when && (!active.has(q.when.parent) || answers[q.when.parent] !== q.when.value)) continue;
    active.add(q.id);
    if (q.pageBreak && pages[pages.length - 1].length) pages.push([]);
    pages[pages.length - 1].push(q);
  }
  const currentPage = Math.min(page, pages.length - 1);
  const closed = form?.state === 'closed';
  const result = attempt?.result;
  return <>
    <header className="site-header take-header"><div className="shell header-inner">
      <Brand /><div className="take-meta">{attempt?.status === 'active' && seconds !== null && <span role="timer">{clock(seconds)}</span>}</div><Preferences />
    </div></header>
    <main id="main" className="take-page">
      {!form ? (error && <section className="card take-intro"><h1>{t('Не удалось открыть страницу')}</h1><Notice error>{error}</Notice><Home /></section>)
      : form.state === 'scheduled' ? <section className="card take-intro"><h1>{t('До открытия формы')}</h1>
        <p className="opening-clock" role="timer">{clock(Math.max(0, Math.ceil(((form.opensAt ?? time) - time) / 1000)))}</p>
        {form.opensAt && <p>{t('Открытие:')} {date(form.opensAt)}</p>}<Notice error>{error}</Notice><Home /></section>
      : form.loginRequired ? <section className="card take-intro"><h1>{t('Вход для участия')}</h1>
        <a className="button button-blue" href={'/auth?take=' + encodeURIComponent(slug)}>{t('Войти')}</a><Home /></section>
      : attempt?.status === 'active' && !closed ? <>
        <h1>{form.title}</h1>
        {pages[currentPage].map(q => <QuestionInput key={q.id} question={q} selected={answers[q.id]}
          change={value => choose(q.id, value)} disabled={busy || seconds === 0 || conflict.current} />)}
        <Notice error>{error}</Notice><Notice>{saveNotice}</Notice>
        {conflict.current && <button className="button button-outline" onClick={() => { setError(''); void refresh(); }}>{t('Обновить страницу')}</button>}
        <div className="row-actions">
          {currentPage > 0 && <button className="button button-outline" onClick={() => setPage(currentPage - 1)}>{t('Назад')}</button>}
          {currentPage < pages.length - 1
            ? <button className="button button-blue" onClick={() => setPage(currentPage + 1)}>{t('Далее')}</button>
            : <button className="button button-blue" onClick={submit} disabled={busy || seconds === 0 || conflict.current}>{t('Отправить ответы')}</button>}
        </div></>
      : attempt?.status === 'submitted' && result && !restart ? <>
        <section className="card take-intro result"><h1>{t(form.type === 'test' ? 'Тест завершён' : 'Спасибо за ответ!')}</h1>
          <Notice>{t(attempt.finishedByTimer ? 'Время вышло. Сохранённые ответы отправлены автоматически.' : 'Ваш ответ принят.')}</Notice>
          {result.hidden ? <p>{t('Организатор скрыл результаты.')}</p> : result.score !== undefined &&
            <strong className="big-score">{result.score} <small>{t('из')} {result.max}</small></strong>}
          {!closed && !attempt.closed && attempt.remaining !== 0 &&
            <button type="button" className="button button-blue" onClick={() => setRestart(true)}>{t('Пройти ещё раз')}</button>}
          <Home /></section>
        {result.feedback && <section className="card feedback"><h2>{t('Разбор ответов')}</h2>{result.feedback.map((detail, index) =>
          <article key={index}><h3>{detail.text}</h3><p>{detail.points} / {detail.max}</p><p>{t('Ваш ответ:')} {detail.answer}</p>
            <p>{t('Правильный ответ:')} {detail.correctAnswer}</p>{detail.explanation && <p>{detail.explanation}</p>}</article>)}</section>}
        {result.questions && <section className="card feedback"><h2>{t('Результаты опроса')}</h2>
          <p>{t('Принято ответов:')} {result.total}</p>{result.questions.map((q, index) => <article key={index}><h3>{q.text}</h3>
            <p>{t('Ваш ответ:')} {result.answers?.[index]}</p><ul>{q.items.map((item, i) => <li key={i}>{item.text} · {item.count}</li>)}</ul></article>)}</section>}
      </> : <section className="card take-intro">
        <Picture source={form.cover} credit={form.coverCredit} className="take-cover" />
        {form.type && <p className="eyebrow">{label(form.type)}</p>}
        <h1>{form.locked ? t('Приватная форма') : form.title}</h1>
        {closed ? <Notice>{t('Приём ответов закрыт.')}</Notice> : <form onSubmit={begin}>
          {form.needsCode && form.locked && <label>{t('Код доступа')}<input name="code" required maxLength={64} autoComplete="off" /></label>}
          {form.needsCode && form.isAnonymous === false && <>
            <label>{t('Имя (необязательно)')}<input name="firstName" maxLength={80} autoComplete="given-name" /></label>
            <label>{t('Фамилия (необязательно)')}<input name="lastName" maxLength={80} autoComplete="family-name" /></label>
          </>}
          {form.count !== undefined && <p>{t('Вопросов:')} {form.count}{form.duration ? ' · ' + clock(form.duration) : ''}</p>}
          <Notice error>{error}</Notice>
          <button type="submit" className="button button-blue" disabled={busy}>{t(form.locked ? 'Открыть форму' : form.type === 'test' ? 'Начать тест' : 'Ответить на опрос')}</button>
        </form>}
        <Home />{form.reportable && <p><a className="back-link" href={'/feedback?form=' + encodeURIComponent(slug)}>{t('Пожаловаться на форму')}</a></p>}
      </section>}
    </main>
  </>;
}
