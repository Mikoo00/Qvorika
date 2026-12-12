import { useEffect, useState } from 'react';
import { api, Footer, Header, label, Picture, t, type Credit, type User } from './app-core';
import Glyph from './Glyph';

type FormCard = {
  slug: string;
  title: string;
  type: 'test' | 'poll';
  duration: number | null;
  questionCount: number;
  cover?: string;
  coverCredit?: Credit;
};
type CatalogResult = { forms: FormCard[]; page: number; hasNext: boolean; q: string };

const query = new URLSearchParams(location.search);
const language = document.documentElement.lang;
const similar = query.get('search') === 'similar';
const searchLabel = language === 'en' ? 'Match similar titles' : 'Искать похожие названия';

function pageLink(page: number) {
  const params = new URLSearchParams(query);
  params.set('page', String(page));
  params.set('lang', language);
  return '/catalog?' + params.toString();
}

export default function Catalog() {
  const [user, setUser] = useState<User | null>(null);
  const [results, setResults] = useState<CatalogResult | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void api<{ user: User | null }>('/api/session').then(session => {
      if (active) setUser(session.user);
    }).catch(() => {});
    void api<CatalogResult>('/api/catalog' + location.search).then(response => {
      if (active) setResults(response);
    }).catch((error: Error) => {
      if (active) setNotice(error.message);
    });
    return () => { active = false; };
  }, []);

  return <>
    <Header user={user} />
    <main id="main" className="shell workspace">
      <a className="home-link back-link" href="/">{t('На главную')}</a>
      <div className="page-head"><div><h1>{t('Публичные тесты и опросы')}</h1>
        <p>{t('Откройте любую форму и пройдите её без регистрации.')}</p></div></div>
      <form className="catalog-search row-actions" action="/catalog">
        <label>{t('Поиск по названию')}<input type="search" name="q" defaultValue={query.get('q') ?? ''}
          maxLength={100} placeholder={t('Например, космос')} /></label>
        <input type="hidden" name="lang" value={language} />
        <label className="inline-flex items-center gap-2"><input type="checkbox" name="search" value="similar" defaultChecked={similar} /> {searchLabel}</label>
        <button type="submit" className="button button-outline">{t('Найти')}</button>
      </form>
      {notice && <p className="notice error" role="alert">{notice}</p>}
      <div className="form-list" aria-busy={!results && !notice}>
        {results?.forms.map((form) => {
          const href = '/take/' + encodeURIComponent(form.slug);
          return <article className={'card catalog-card' + (form.cover ? ' with-cover' : '')} key={form.slug}>
            {form.cover ? <div className="catalog-cover">
              <a href={href} aria-label={t('Открыть форму') + ' ' + form.title}><Picture source={form.cover} credit={form.coverCredit} /></a>
            </div> : <span className={'feature-icon ' + (form.type === 'poll' ? 'mint' : 'lilac')}>
              <Glyph name={form.type === 'poll' ? 'bar' : 'box'} /></span>}
            <div><span className="eyebrow">{label(form.type)}</span><h2><a href={href}>{form.title}</a></h2>
              <p className="muted">{t('Вопросов:')} {form.questionCount}{form.duration ? ' · ' + form.duration + ' ' + (language === 'en' ? 's' : 'с') : ''}</p>
              <a className="button button-outline small" href={href}>{t('Открыть форму')}</a>
            </div>
          </article>;
        })}
        {results && !results.forms.length && (results.q
          ? <p className="muted">{t('По вашему запросу ничего не найдено.')}</p>
          : <div className="card empty catalog-empty"><h2>{t('Пока нет публичных форм')}</h2>
            <p>{t('Опубликуйте тест или опрос с публичным доступом, чтобы он появился в каталоге.')}</p>
            <a className="button button-blue" href={user ? '/app/new' : '/auth?mode=register'}>{t('Создать форму')}</a>
          </div>)}
      </div>
      {results && (results.page > 1 || results.hasNext) && <nav className="row-actions" aria-label={language === 'en' ? 'Catalog pages' : 'Страницы каталога'}>
        {results.page > 1 && <a className="button button-outline small" href={pageLink(results.page - 1)}>{t('Назад')}</a>}
        <span>{t('Страница')} {results.page}</span>
        {results.hasNext && <a className="button button-outline small" href={pageLink(results.page + 1)}>{t('Далее')}</a>}
      </nav>}
    </main>
    <Footer />
  </>;
}
