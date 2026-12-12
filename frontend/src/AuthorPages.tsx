import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, date, download, formState, Frame, Home, kinds, label, message, Notice, Picture, t, tr, useSession, values,
  type Form, type Item, type Kind, type Question } from './app-core';
import { drawQr } from '../../public/qr.js';
import { completionSound } from '../../public/completion-sound.js';

const blankItem = (): Item => ({ id: crypto.randomUUID(), text: '' });
const questionTypes = (type: Form['type']): Kind[] => type === 'test'
  ? ['single', 'multi', 'order', 'match', 'number', 'short', 'blanks'] : ['single', 'multi', 'scale', 'text'];
const noItems = (kind: Kind) => ['number', 'short', 'blanks', 'scale', 'text'].includes(kind);
const emptyQuestion = (kind: Kind, id: string = crypto.randomUUID()): Question =>
  ({ id, kind, text: '', points: 1, items: noItems(kind) ? [] : [blankItem(), blankItem()],
    pairs: kind === 'match' ? [blankItem(), blankItem()] : [], required: true });
const endpoint = (id: string) => '/api/forms/' + encodeURIComponent(id);
const formLink = (id: string) => '/app/' + encodeURIComponent(id);
const guestLink = (slug: string) => new URL('/take/' + encodeURIComponent(slug), location.origin).href;
const allowedPhoto = async (file: File, width: number, limit: number) => {
  if (!file.type.startsWith('image/') || file.size > 12_000_000) throw Error(t('Фото имеет недопустимый формат или размер.'));
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, width / Math.max(image.width, image.height));
    for (let attempt = 0; attempt < 8; attempt++) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) break;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const result = canvas.toDataURL('image/webp', Math.max(.44, .87 - attempt * .06));
      if (result.startsWith('data:image/webp;base64,') && result.length <= limit) return result;
      scale *= .8;
    }
    throw Error(t('Фото имеет недопустимый формат или размер.'));
  } finally { image.close(); }
};

function ImageField({ source, name, size, maximum, update }: { source?: string; name: string; size: number; maximum: number; update: (value: string) => void }) {
  const [error, setError] = useState('');
  return <div className="row-actions image-field">
    <Picture source={source} />
    <label className="button button-outline small">{name}<input className="sr-only" type="file" accept="image/*"
      onChange={async event => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        if (!file) return;
        try { update(await allowedPhoto(file, size, maximum)); setError(''); } catch (issue) { setError(message(issue)); }
        finally { input.value = ''; }
      }} /></label>
    {source && <button className="link-button" type="button" onClick={() => update('')}>{t('Убрать фото')}</button>}
    <Notice error>{error}</Notice>
  </div>;
}

function Share({ form, update }: { form: Form; update: (form: Form) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const url = guestLink(form.slug);
  useEffect(() => { if (canvas.current) drawQr(canvas.current, url); }, [url]);
  return <>
    <button className="button button-outline small" type="button" onClick={() => dialog.current?.showModal()}>{t('Ссылка и QR')}</button>
    <dialog ref={dialog} className="card">
      <h2>{t('Ссылка и QR')}</h2><canvas ref={canvas} aria-label="QR" /><p><a href={url}>{url}</a></p>
      {form.visibility === 'private' && <p>{t('Код доступа:')} <strong>{form.invitationCode}</strong></p>}
      <div className="row-actions">
        <button className="button button-outline" onClick={() => void navigator.clipboard.writeText(url).catch(issue => setError(message(issue)))}>{t('Скопировать ссылку')}</button>
        <button className="button button-outline" onClick={() => {
          if (canvas.current) Object.assign(document.createElement('a'), { download: 'qvorika-qr.png', href: canvas.current.toDataURL() }).click();
        }}>{t('Скачать QR')}</button>
        {form.state === 'published' && form.visibility === 'private' && <button className="button button-outline" onClick={async () => {
          if (!confirm(t('Обновить ссылку и код доступа?'))) return;
          try { update(await api<Form>(endpoint(form.id) + '/rotate', 'POST')); } catch (issue) { setError(message(issue)); }
        }}>{t('Обновить ссылку')}</button>}
        <button className="button button-blue" onClick={() => dialog.current?.close()}>{t('Закрыть')}</button>
      </div><Notice error>{error}</Notice>
    </dialog>
  </>;
}

type Mutate = (action: string, method?: string, data?: unknown) => Promise<void>;
function Actions({ form, run, share, backup }: { form: Form; run: Mutate; share: (value: Form) => void; backup?: () => void }) {
  const act = (action: string, method = 'POST') => () => { void run(action, method); };
  return <div className="row-actions">
    {form.state === 'draft' ? <button className="button button-blue small" onClick={act('publish')}>{t('Опубликовать')}</button> : <>
      <Share form={form} update={share} />
      <a className="button button-outline small" href={formLink(form.id) + '/results'}>{t('Результаты')}</a>
      {form.state !== 'closed' && <button className="button button-outline small" onClick={act('close')}>{t('Закрыть приём')}</button>}
      {form.state === 'closed' && <button className="button button-outline small" onClick={act('reopen')}>{t('Возобновить приём')}</button>}
    </>}
    <button className="button button-outline small" onClick={act('copy')}>{t('Копировать')}</button>
    {backup && <button className="button button-outline small" onClick={backup}>{t('Скачать копию')}</button>}
    {(form.state === 'draft' || form.state === 'closed' && form.type === 'test') &&
      <button className="button button-outline small" onClick={() => {
        if (confirm(t(form.state === 'draft' ? 'Удалить черновик?' : 'Удалить завершённый тест?'))) void run(form.state === 'draft' ? '' : 'closed', 'DELETE');
      }}>{t(form.state === 'draft' ? 'Удалить черновик' : 'Удалить завершённый тест')}</button>}
  </div>;
}

export function Dashboard() {
  const session = useSession();
  const [forms, setForms] = useState<Form[]>([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState({ query: '', type: '', state: '' });
  const refresh = () => api<{ forms: Form[] }>('/api/forms').then(data => setForms(data.forms)).catch(issue => setError(message(issue)));
  useEffect(() => { void refresh(); }, []);
  const filtered = forms.filter(form => form.title.toLocaleLowerCase().includes(filter.query.toLocaleLowerCase()) &&
    (!filter.type || form.type === filter.type) && (!filter.state || form.state === filter.state));
  async function restore(file: File) {
    try {
      if (file.size > 1_000_000) throw Error(t('Запрос слишком большой.'));
      const backup = JSON.parse(await file.text());
      if (backup?.format !== 'qvorika-form-v1' || !Array.isArray(backup.form?.questions)) throw Error(t('Проверьте файл резервной копии.'));
      if (!confirm(t('Восстановить форму как отдельный приватный черновик?'))) return;
      const { id } = await api<{ id: string }>('/api/forms', 'POST', { ...backup.form, visibility: 'private', invitationCode: crypto.randomUUID().slice(0, 12) });
      location.assign(formLink(id));
    } catch (issue) { setError(message(issue)); }
  }
  const mutate = (form: Form): Mutate => async (action, method = 'POST') => {
    try {
      const data = await api<{ id?: string }>(endpoint(form.id) + (action ? '/' + action : ''), method);
      if (action === 'copy' && data.id) location.assign(formLink(data.id)); else await refresh();
    } catch (issue) { setError(message(issue)); }
  };
  return <Frame><Home /><div className="page-head"><h1>{t('Мои формы')}</h1><a className="button button-blue" href="/app/new">{t('Создать форму')}</a></div>
    <div className="row-actions">
      <a className="button button-outline small" href="/app/account">{t('Безопасность аккаунта')}</a>
      {session.serviceStaff && <a className="button button-outline small" href="/app/staff">{t('Служебная панель')}</a>}
      <label className="button button-outline small">{t('Восстановить из файла')}<input className="sr-only" type="file" accept=".json,application/json"
        onChange={event => { if (event.target.files?.[0]) void restore(event.target.files[0]); }} /></label>
    </div>
    <div className="metric-grid">
      <div className="card"><strong>{forms.length}</strong> {t('Формы')}</div>
      <div className="card"><strong>{forms.filter(form => form.state === 'published').length}</strong> {t('Активные')}</div>
      <div className="card"><strong>{forms.reduce((sum, form) => sum + form.responses, 0)}</strong> {t('Ответы')}</div>
    </div>
    <div className="row-actions">
      <label>{t('Поиск форм')}<input value={filter.query} onChange={event => setFilter({ ...filter, query: event.target.value })} /></label>
      <label>{t('Тип')}<select value={filter.type} onChange={event => setFilter({ ...filter, type: event.target.value })}>
        <option value="">{t('Все типы')}</option><option value="test">{t('Тест')}</option><option value="poll">{t('Опрос')}</option></select></label>
      <label>{t('Статус')}<select value={filter.state} onChange={event => setFilter({ ...filter, state: event.target.value })}>
        <option value="">{t('Все статусы')}</option>{(['draft', 'published', 'closed', 'scheduled'] as const).map(state =>
          <option value={state} key={state}>{formState(state)}</option>)}</select></label>
    </div>
    <Notice error>{error}</Notice>
    <div className="form-list">{filtered.map(form => <article className="card" key={form.id}>
      <span className="eyebrow">{label(form.type)} · {formState(form.state)}</span><h2><a href={formLink(form.id)}>{form.title}</a></h2>
      <p>{t('Вопросов:')} {form.questionCount} · {t('Ответов:')} {form.responses}</p>
      <div className="row-actions"><a className="button button-outline small" href={formLink(form.id)}>{t('Редактировать')}</a>
        <Actions form={form} run={mutate(form)} share={() => { void refresh(); }} /></div>
    </article>)}</div>
  </Frame>;
}

type AIStatus = { available: boolean; models: string[] };
const AI_NAMES: Record<string, string> = { auto: 'Автовыбор бесплатной модели', gemini: 'Gemini 3.6 Flash',
  groq: 'Groq · Qwen 3.8 27B', openai: 'OpenAI · GPT-5.4 mini · Платный API' };

export function NewForm() {
  const [type, setType] = useState<Form['type']>('test');
  const [aiMode, setAiMode] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [style, setStyle] = useState('single');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { api<AIStatus>('/api/forms/ai-status').then(data => setModels(data.models)).catch(() => {}); }, []);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = values(event);
    setBusy(true);
    setError('');
    setNotice(aiMode ? t('Готовим вопросы…') : '');
    try {
      const body = aiMode ? { ...input, type, count: Number(input.count), optionCount: input.optionCount ? Number(input.optionCount) : undefined,
        language: document.documentElement.lang, questionStyle: style } : { type, title: input.title, questions: [],
        visibility: input.visibility, duration: 180, showResults: true, isAnonymous: true };
      const result = await api<{ id: string; photosAdded?: number; photosRequested?: number }>(aiMode ? '/api/forms/generate' : '/api/forms', 'POST', body, 90000);
      if (result.photosRequested) sessionStorage.setItem('proba-photos:' + result.id, JSON.stringify({ found: result.photosAdded, requested: result.photosRequested }));
      location.assign(formLink(result.id));
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); setNotice(''); }
  }
  return <Frame><Home href="/app">{t('Назад к формам')}</Home><div className="page-head"><h1>{t('Новая форма')}</h1></div>
    <div className="row-actions"><button className="button button-outline" onClick={() => { setError(''); setAiMode(!aiMode); }}>
      {t(aiMode ? 'Создать вручную' : 'Создать с ИИ')}</button></div>
    <form className="card grid gap-4 max-w-3xl" onSubmit={onSubmit}>
      <label>{t('Тип формы')}<select value={type} onChange={event => { setType(event.target.value as Form['type']); setStyle('single'); }}>
        <option value="test">{t('Тест')}</option><option value="poll">{t('Опрос')}</option></select></label>
      {aiMode ? <>
        <label>{t('Тема')}<textarea name="topic" required minLength={5} maxLength={800} rows={3} /></label>
        <label>{t('Вопросов')}<input name="count" type="number" min={3} max={10} defaultValue={5} required /></label>
        <label>{t('Тип заданий')}<select value={style} onChange={event => setStyle(event.target.value)}>
          {(type === 'test' ? ['single', 'multi', 'order', 'match'] : ['single', 'multi', 'scale', 'text']).map(kind =>
            <option value={kind} key={kind}>{t(kinds[kind as Kind])}</option>)}
          <option value="mixed">{t('Смешанный набор')}</option></select></label>
        {style !== 'scale' && style !== 'text' && <label>{t('Вариантов в каждом вопросе')}<select name="optionCount" defaultValue="4">
          {[2, 3, 4, 5, 6].map(value => <option key={value}>{value}</option>)}</select></label>}
        <label>{t('Фото')}<select name="photos"><option value="none">{t('Без фото')}</option><option value="cover">{t('Только обложка')}</option>
          <option value="questions">{t('Обложка и фото к вопросам')}</option>{['single', 'multi', 'mixed'].includes(style) &&
            <option value="choices">{t('Обложка и фото к вариантам')}</option>}</select></label>
        <label>{t('Модель')}<select name="model">{Object.entries(AI_NAMES).map(([id, name]) =>
          <option value={id} disabled={!models.includes(id)} key={id}>{t(name)}</option>)}</select></label>
        <p className="muted">{tr('Тема передаётся поставщику выбранной модели. Не вводите персональные данные.',
          'The topic is sent to the selected provider. Do not enter personal data.')}</p>
        {!models.length && <Notice>{t('Чтобы включить ИИ, владельцу сайта нужно подключить ключ модели.')}</Notice>}
      </> : <label>{t('Название')}<input name="title" required maxLength={140} /></label>}
      <label>{t('Доступ участников')}<select name="visibility" defaultValue="private"><option value="private">{t('Ссылка и код')}</option><option value="public">{t('В каталоге')}</option></select></label>
      <Notice>{notice}</Notice><Notice error>{error}</Notice>
      <button className="button button-blue" type="submit" disabled={busy || aiMode && !models.length}>{t('Создать черновик')}</button>
    </form>
  </Frame>;
}

function dateInput(stamp?: number | null) {
  if (stamp == null) return '';
  const value = new Date(stamp);
  return new Date(stamp - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const timeValue = (value: string) => value ? new Date(value).getTime() : null;

function QuestionEditor({ type, question: q, all, index, change, move, remove }: {
  type: Form['type']; question: Question; all: Question[]; index: number;
  change: (question: Question) => void; move: (steps: number) => void; remove: () => void;
}) {
  const edit = (value: Partial<Question>) => change({ ...q, ...value });
  const changeItems = (items: Item[]) => edit({ items, correct: items.some(item => item.id === q.correct) ? q.correct : '',
    correctIds: q.correctIds?.filter(id => items.some(item => item.id === id)) });
  const choices = !noItems(q.kind);
  const match = q.kind === 'match';
  return <section className="card grid gap-3">
    <div className="row-actions"><h3>{t('Вопрос')} {index + 1}</h3>
      <button type="button" className="button button-outline small" disabled={!index} onClick={() => move(-1)}>↑</button>
      <button type="button" className="button button-outline small" disabled={index >= all.length - 1} onClick={() => move(1)}>↓</button>
      <button type="button" className="button button-outline small" onClick={remove}>{t('Удалить вопрос')}</button>
    </div>
    <label>{t('Вопрос')}<textarea required maxLength={600} value={q.text} onChange={event => edit({ text: event.target.value })} /></label>
    <label>{t('Формат')}<select value={q.kind} onChange={event => change({ ...emptyQuestion(event.target.value as Kind, q.id), text: q.text, points: q.points, condition: q.condition })}>
      {questionTypes(type).map(kind => <option key={kind} value={kind}>{t(kinds[kind])}</option>)}</select></label>
    <ImageField source={q.image} name={t('Добавить фото к вопросу')} size={800} maximum={150000} update={image => edit({ image, imageCredit: undefined })} />
    {type === 'test' && <><label>{t('Баллы')}<input type="number" min={1} max={100} value={q.points}
      onChange={event => edit({ points: Number(event.target.value) })} /></label>
      {['order', 'match'].includes(q.kind) && <label><input type="checkbox" checked={q.partial ?? false} onChange={event => edit({ partial: event.target.checked })} /> {t('Частичный балл')}</label>}
      <label>{t('Пояснение')}<textarea maxLength={1000} value={q.explanation ?? ''} onChange={event => edit({ explanation: event.target.value })} /></label></>}
    {['number', 'short', 'blanks'].includes(q.kind) && <label>{t('Ключ ответа')}<textarea maxLength={2000}
      placeholder={q.kind === 'blanks' ? tr('Ключи по одному на строку', 'One key per line') : tr('Варианты ответа через |', 'Separate accepted answers with |')}
      value={q.answerKey ?? ''} onChange={event => edit({ answerKey: event.target.value })} /></label>}
    {q.kind === 'order' && <p className="muted">{tr('Запиши варианты в правильном порядке.', 'Enter the options in the correct order.')}</p>}
    {choices && <div className="grid gap-2">{q.items.map((item, itemIndex) => {
      const editItem = (value: Partial<Item>) => changeItems(q.items.map(entry => entry.id === item.id ? { ...entry, ...value } : entry));
      return <div className="row-actions" key={item.id}>
        <label>{t('Вариант')} {itemIndex + 1}<input value={item.text} maxLength={500} onChange={event => editItem({ text: event.target.value })} /></label>
        {match && <label>{t('Пара')} {itemIndex + 1}<input value={q.pairs[itemIndex]?.text ?? ''} maxLength={500} onChange={event =>
          edit({ pairs: q.pairs.map((entry, pairIndex) => pairIndex === itemIndex ? { ...entry, text: event.target.value } : entry) })} /></label>}
        {['single', 'multi'].includes(q.kind) && <ImageField source={item.image} name={t('Фото варианта')} size={600} maximum={100000}
          update={image => editItem({ image, imageCredit: undefined })} />}
        {type === 'test' && q.kind === 'single' && <label><input type="radio" name={'key-' + q.id} checked={q.correct === item.id}
          onChange={() => edit({ correct: item.id })} /> {t('Правильный ответ')}</label>}
        {type === 'test' && q.kind === 'multi' && <label><input type="checkbox" checked={q.correctIds?.includes(item.id) ?? false}
          onChange={event => edit({ correctIds: event.target.checked ? [...(q.correctIds ?? []), item.id] : (q.correctIds ?? []).filter(id => id !== item.id) })} /> {t('Правильный ответ')}</label>}
        <button type="button" className="button button-outline small" onClick={() => match
          ? edit({ items: q.items.filter(entry => entry.id !== item.id), pairs: q.pairs.filter((_, pairIndex) => pairIndex !== itemIndex) })
          : changeItems(q.items.filter(entry => entry.id !== item.id))}>{t('Удалить')}</button>
      </div>;
    })}<button type="button" className="button button-outline small" disabled={q.items.length >= 12} onClick={() =>
      edit({ items: [...q.items, blankItem()], ...(match ? { pairs: [...q.pairs, blankItem()] } : {}) })}>{t('Добавить вариант')}</button></div>}
    {type === 'poll' && <>
      {q.kind === 'scale' && <div className="row-actions">
        <label>{t('От')}<select value={q.scaleMin ?? 1} onChange={event => edit({ scaleMin: Number(event.target.value) })}><option>0</option><option>1</option></select></label>
        <label>{t('До')}<input type="number" min={2} max={10} value={q.scaleMax ?? 5} onChange={event => edit({ scaleMax: Number(event.target.value) })} /></label></div>}
      {['single', 'multi'].includes(q.kind) && <label><input type="checkbox" checked={q.allowOther ?? false} onChange={event => edit({ allowOther: event.target.checked })} /> {t('Другое')}</label>}
      {q.kind === 'multi' && <label>{t('Лимит выбора')}<input type="number" min={0} max={q.items.length + Number(!!q.allowOther)} value={q.maxChoices ?? 0}
        onChange={event => edit({ maxChoices: Number(event.target.value) })} /></label>}
      <label><input type="checkbox" checked={q.required ?? true} onChange={event => edit({ required: event.target.checked })} /> {t('Обязательный вопрос')}</label>
      {index > 0 && <label><input type="checkbox" checked={q.pageBreak ?? false} onChange={event => edit({ pageBreak: event.target.checked })} /> {t('Начать новую страницу')}</label>}
    </>}
    {index > 0 && <label>{t('Показать при ответе')}<select value={q.condition ?? ''} onChange={event => edit({ condition: event.target.value })}>
      <option value="">{t('Всегда')}</option>{all.slice(0, index).filter(parent => parent.kind === 'single')
        .flatMap(parent => parent.items.map(item => <option value={parent.id + ':' + item.id} key={parent.id + item.id}>{parent.text} · {item.text}</option>))}</select></label>}
  </section>;
}

export function Editor({ id }: { id: string }) {
  const [form, setForm] = useState<Form>();
  const [original, setOriginal] = useState<Form>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [access, setAccess] = useState({ mode: 'private', code: '' });
  useEffect(() => { void refresh(); }, [id]);
  async function refresh() {
    try {
      const loaded = await api<Form>(endpoint(id));
      setForm(loaded); setOriginal(loaded); setAccess({ mode: loaded.visibility, code: loaded.invitationCode ?? '' });
      const key = 'proba-photos:' + id;
      const stored = sessionStorage.getItem(key);
      if (stored) {
        const added = JSON.parse(stored);
        setNotice(tr('Фото добавлено', 'Images added') + ' ' + added.found + ' / ' + added.requested);
        sessionStorage.removeItem(key);
      }
    } catch (issue) { setError(message(issue)); }
  }
  const edit = (change: Partial<Form>) => setForm(current => current ? { ...current, ...change } : current);
  const merge = (value: Form) => {
    setOriginal(current => current ? { ...current, ...value } : current);
    edit(value);
    setAccess({ mode: value.visibility, code: value.invitationCode ?? '' });
  };
  const action: Mutate = async (operation, method = 'POST', data) => {
    setError('');
    try {
      if (operation === 'publish' && form && JSON.stringify(form) !== JSON.stringify(original)) {
        if (!await saveContent()) return;
      }
      const result = await api<Form>(endpoint(id) + (operation ? '/' + operation : ''), method, data);
      if (method === 'DELETE') location.assign('/app');
      else if (operation === 'copy') location.assign(formLink(result.id));
      else merge(result);
    } catch (issue) { setError(message(issue)); }
  };
  const saveContent = async () => {
    if (!form) return false;
    setBusy(true); setError('');
    try {
      const result = await api<{ revision: number }>(endpoint(id), 'PUT', form);
      const saved = { ...form, revision: result.revision };
      setForm(saved); setOriginal(saved); setNotice(t('Изменения сохранены'));
      return true;
    } catch (issue) { setError(message(issue)); return false; }
    finally { setBusy(false); }
  };
  if (!form) return <Frame><Home href="/app">{t('Назад к формам')}</Home><Notice error>{error}</Notice></Frame>;
  function backup() {
    if (!form) return;
    const { type, title, questions, duration, isAnonymous, showResults, training, cover, coverCredit, opensAt, closesAt,
      responseLimit, attemptLimit, accountLimit, shuffleOptions, shuffleQuestions } = form;
    download('qvorika-form.json', JSON.stringify({ format: 'qvorika-form-v1', form: { type, title, questions, duration, isAnonymous,
      showResults, training, cover, coverCredit, opensAt, closesAt, responseLimit, attemptLimit, accountLimit, shuffleOptions, shuffleQuestions } }, null, 2), 'application/json');
  }
  return <Frame>
    <Home href="/app">{t('Назад к формам')}</Home>
    <div className="page-head"><h1>{form.title}</h1><span className="pill">{formState(form.state)}</span></div>
    <Actions form={form} run={action} share={merge} backup={backup} />
    {form.moderated && <Notice>{form.moderationReason} <a href={'/feedback?appeal=' + encodeURIComponent(id)}>{t('Попросить пересмотр')}</a></Notice>}
    <div className="card row-actions">
      <label><input type="checkbox" checked={form.isAnonymous} onChange={event => { void action('anonymity', 'POST', { isAnonymous: event.target.checked }); }} /> {t('Анонимное прохождение')}</label>
      <label><input type="checkbox" checked={form.showResults} onChange={event => { void action('result-visibility', 'POST', { showResults: event.target.checked }); }} /> {t('Показывать результаты участникам после прохождения')}</label>
    </div>
    <form className="card row-actions" onSubmit={event => {
      event.preventDefault(); void action('access', 'POST', { visibility: access.mode, ...(access.mode === 'private' ? { invitationCode: access.code } : {}) });
    }}><label>{t('Доступ участников')}<select value={access.mode} onChange={event => setAccess({ ...access, mode: event.target.value })}>
      <option value="private">{t('Ссылка и код')}</option><option value="public">{t('В каталоге')}</option></select></label>
      {access.mode === 'private' && <label>{t('Код доступа')}<input required maxLength={64} value={access.code} onChange={event => setAccess({ ...access, code: event.target.value })} /></label>}
      <button className="button button-outline">{t('Сохранить доступ')}</button></form>
    <Notice error>{error}</Notice><Notice>{notice}</Notice>
    {form.editLocked && <Notice>{t('Форму уже начали проходить. Создайте копию для редактирования.')}</Notice>}
    <form onSubmit={event => { event.preventDefault(); void saveContent(); }} className="grid gap-4">
      <fieldset disabled={form.editLocked || busy} className="card grid gap-4">
        <h2>{t('Настройки формы')}</h2>
        <label>{t('Название')}<input value={form.title} maxLength={140} required onChange={event => edit({ title: event.target.value })} /></label>
        <ImageField source={form.cover} name={t('Фото обложки')} size={720} maximum={26000} update={cover => edit({ cover, coverCredit: undefined })} />
        <label>{t('Тип')}<select value={form.type} onChange={event => {
          const type = event.target.value as Form['type'];
          if (!form.questions.length || confirm(t('Смена типа сбросит список вопросов. Продолжить?'))) edit({ type, duration: type === 'test' ? 180 : null, questions: [] });
        }}><option value="test">{t('Тест')}</option><option value="poll">{t('Опрос')}</option></select></label>
        {form.type === 'test' && <><label>{t('Время, сек.')}<input type="number" min={1} max={10800} value={form.duration ?? 180}
          onChange={event => edit({ duration: Number(event.target.value) })} /></label>
          <label><input type="checkbox" checked={form.training ?? false} onChange={event => edit({ training: event.target.checked })} /> {t('Режим тренировки')}</label></>}
        <label>{t('Открытие')}<input type="datetime-local" value={dateInput(form.opensAt)} onChange={event => edit({ opensAt: timeValue(event.target.value) })} /></label>
        {form.type === 'poll' && <><label>{t('Закрытие')}<input type="datetime-local" value={dateInput(form.closesAt)}
          onChange={event => edit({ closesAt: timeValue(event.target.value) })} /></label>
          <label>{t('Лимит ответов')}<input type="number" min={0} max={1000000} value={form.responseLimit ?? 0}
            onChange={event => edit({ responseLimit: Number(event.target.value) })} /></label></>}
        <label>{t('Лимит попыток')}<input type="number" min={0} max={100} value={form.attemptLimit ?? 0} onChange={event => edit({ attemptLimit: Number(event.target.value) })} /></label>
        <label><input type="checkbox" checked={form.accountLimit ?? false} disabled={form.isAnonymous || !form.attemptLimit}
          onChange={event => edit({ accountLimit: event.target.checked })} /> {t('Считать попытки по аккаунту')}</label>
        <label><input type="checkbox" checked={form.shuffleOptions ?? false} onChange={event => edit({ shuffleOptions: event.target.checked })} /> {t('Перемешивать варианты')}</label>
        <label><input type="checkbox" checked={form.shuffleQuestions ?? false} onChange={event => edit({ shuffleQuestions: event.target.checked })} /> {t('Перемешивать вопросы')}</label>
      </fieldset>
      <fieldset disabled={form.editLocked || busy} className="grid gap-4">
        {form.questions.map((question, index) => <QuestionEditor key={question.id} type={form.type} question={question} all={form.questions} index={index}
          change={value => edit({ questions: form.questions.map(q => q.id === value.id ? value : q) })}
          move={steps => { const next = form.questions.slice(); const target = index + steps;
            [next[index], next[target]] = [next[target], next[index]]; edit({ questions: next }); }}
          remove={() => edit({ questions: form.questions.filter(q => q.id !== question.id)
            .map(q => q.condition?.startsWith(question.id + ':') ? { ...q, condition: '' } : q) })} />)}
        <div className="row-actions"><button type="button" className="button button-outline" disabled={form.questions.length >= 50}
          onClick={() => edit({ questions: [...form.questions, emptyQuestion('single')] })}>{t('Добавить вопрос')}</button>
          <button type="submit" className="button button-blue">{t('Сохранить')}</button></div>
      </fieldset>
    </form>
    {form.editLocked && form.type === 'poll' && !!form.responses && <form className="card row-actions" onSubmit={event => {
      event.preventDefault(); const data = values(event);
      void action('schedule', 'POST', { opensAt: timeValue(String(data.opensAt)), closesAt: timeValue(String(data.closesAt)), responseLimit: Number(data.responseLimit) });
    }}><label>{t('Открытие')}<input type="datetime-local" name="opensAt" defaultValue={dateInput(form.opensAt)} /></label>
      <label>{t('Закрытие')}<input type="datetime-local" name="closesAt" defaultValue={dateInput(form.closesAt)} /></label>
      <label>{t('Лимит ответов')}<input type="number" name="responseLimit" min={0} max={1000000} defaultValue={form.responseLimit ?? 0} /></label>
      <button className="button button-blue">{t('Сохранить расписание')}</button></form>}
  </Frame>;
}

type Stats = { total: number; results: { id: string; submitted: number; participant: string; score: number; max: number;
  feedback: { text: string; points: number; max: number; answer: string; skipped?: boolean }[] }[];
  responses?: { submitted: number; participant: string; answers: string[] }[];
  questions: { text: string; answered: number; correct: number; items: { text: string; count: number }[] }[] };

export function Results({ id }: { id: string }) {
  const [form, setForm] = useState<Form>();
  const [stats, setStats] = useState<Stats>();
  const [error, setError] = useState('');
  const [sound, setSound] = useState(false);
  const previous = useRef<number | null>(null);
  const player = useRef<ReturnType<typeof completionSound> | null>(null);
  function refresh() {
    Promise.all([api<Form>(endpoint(id)), api<Stats>(endpoint(id) + '/stats')]).then(([form, stats]) => {
      previous.current = stats.total; setForm(form); setStats(stats);
    }).catch(issue => setError(message(issue)));
  }
  useEffect(refresh, [id]);
  useEffect(() => {
    if (!sound || form?.type !== 'test') return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void api<{ total: number }>(endpoint(id) + '/activity').then(({ total }) => {
        if (previous.current !== null && total > previous.current) {
          previous.current = total;
          void player.current?.play();
          refresh();
        }
      }).catch(() => {});
    }, 3500);
    return () => clearInterval(timer);
  }, [sound, id, form?.type]);
  function exportResults() {
    if (!stats || !form) return;
    const cell = (value: unknown) => {
      const string = String(value ?? '');
      return '"' + (/^[\s]*[=+@-]/.test(string) ? "'" : '') + string.replaceAll('"', '""') + '"';
    };
    const header = [t('Участник'), t('Дата'), ...(form.type === 'test' ? [t('Баллы'), t('Максимум')] : form.questions.map(q => q.text))];
    const rows = form.type === 'test' ? stats.results.map(row => [row.participant, date(row.submitted), row.score, row.max])
      : (stats.responses ?? []).map(row => [row.participant, date(row.submitted), ...row.answers]);
    download('qvorika-results.csv', '\uFEFF' + [header, ...rows].map(row => row.map(cell).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  }
  return <Frame><Home href={formLink(id)}>{t('К форме')}</Home><div className="page-head"><h1>{t('Результаты')}</h1></div>
    <Notice error>{error}</Notice>
    {stats && form && <>
      <p>{form.title} · {t('Ответов:')} {stats.total}</p>
      <div className="row-actions"><button className="button button-outline" onClick={refresh}>{t('Обновить')}</button>
        <button className="button button-outline" onClick={exportResults}>{t('Скачать CSV')}</button>
        {form.type === 'test' && <label><input type="checkbox" checked={sound} onChange={event => {
          if (event.target.checked) {
            player.current ??= completionSound();
            void player.current?.prepare();
          }
          setSound(event.target.checked);
        }} /> {t('Звук новых ответов')}</label>}</div>
      <section className="card feedback"><h2>{t('По вопросам')}</h2>{stats.questions.map((q, index) => <article key={index}>
        <h3>{q.text}</h3><p>{t('Ответов:')} {q.answered}{form.type === 'test' && ' · ' + t('Верно') + ': ' + q.correct}</p>
        {q.items.length > 0 && <ul>{q.items.map((item, i) => <li key={i}>{item.text} · {item.count}</li>)}</ul>}</article>)}</section>
      <div className="form-list">{stats.results.map(row => <article className="card" key={row.id}><h2>{row.participant}</h2>
        <p>{date(row.submitted)} · {row.score} / {row.max}</p>
        {row.feedback.map((detail, index) => <div key={index}><h3>{detail.text}</h3><p>{detail.answer}</p>
          {!detail.skipped && <form className="row-actions" onSubmit={async event => {
            event.preventDefault();
            const data = values(event);
            try { await api(endpoint(id) + '/grade', 'POST', { attempt: row.id, question: form.questions[index].id, points: Number(data.points) }); refresh(); }
            catch (issue) { setError(message(issue)); }
          }}><label>{t('Баллы')}<input name="points" type="number" min={0} max={detail.max} step=".01" defaultValue={detail.points} required /></label>
            <button type="submit" className="button button-outline small">{t('Сохранить')}</button></form>}
        </div>)}</article>)}</div>
      {stats.responses && <section className="card feedback"><h2>{t('Ответы участников')}</h2>{stats.responses.map((row, index) => <article key={index}>
        <h3>{row.participant} · {date(row.submitted)}</h3><ul>{row.answers.map((answer, i) => <li key={i}>{form.questions[i]?.text} · {answer}</li>)}</ul></article>)}</section>}
    </>}
  </Frame>;
}
