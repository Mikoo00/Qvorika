import { useEffect, useRef, useState } from 'react';
import { api, Footer, Header, t, type User } from './app-core';
import Glyph from './Glyph';
import ThemedIllustration from './ThemedIllustration';
import { enableInstallation } from '../../public/install.js';

type Format = { theme: string; glyph: string; title: string; detail: string; examples: string[] };

const formats: Format[] = [
  { theme: 'lilac', glyph: 'circle', title: 'Один вариант', detail: 'Участник выбирает один ответ из предложенных.', examples: ['Меркурий', 'Венера'] },
  { theme: 'lilac', glyph: 'check', title: 'Несколько правильных ответов', detail: 'Участник отмечает все верные варианты.', examples: ['Меркурий', 'Венера'] },
  { theme: 'sand', glyph: 'order', title: 'Порядок действий', detail: 'Предложите участнику расставить элементы в нужном порядке.', examples: ['Гипотеза', 'Эксперимент'] },
  { theme: 'mint', glyph: 'match', title: 'Сопоставление', detail: 'Попросите связать понятия, примеры или определения.', examples: ['Земля — Планета', 'Луна — Спутник'] },
];

const steps = [
  ['box', 'Соберите форму', 'Добавьте вопросы. Для теста задайте баллы и время на прохождение.'],
  ['link', 'Поделитесь ссылкой', 'Опубликуйте форму и отправьте ссылку участникам.'],
  ['bar', 'Изучите ответы', 'Посмотрите баллы, распределение голосов и долю верных ответов.'],
];

export default function Landing() {
  const [user, setUser] = useState<User | null>(null);
  const installation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    void api<{ user: User | null }>('/api/session').then(session => {
      if (active) setUser(session.user);
    }).catch(() => {});
    if (installation.current) enableInstallation(installation.current);
    return () => {
      active = false;
    };
  }, []);

  const start = user ? '/app/new' : '/auth?mode=register';
  return <>
    <Header user={user} nav={<nav className="landing-nav"><a href="/catalog">{t('Каталог')}</a>
      <a href="/#formats">{t('Форматы вопросов')}</a><a href="/about">{t('О нас')}</a></nav>} />
    <main id="main">
      <section className="shell hero">
        <div className="hero-copy">
          <div className="intro"><Glyph name="bolt" size={16} /> {t('Конструктор тестов и опросов')}</div>
          <h1>{t('Тесты и опросы')}<span className="brand-dot">.</span></h1>
          <p className="hero-accent">{t('Результаты в одном кабинете.')}</p>
          <p>{t('Создавайте формы с ИИ, приглашайте участников по ссылке или QR-коду и анализируйте ответы.')}</p>
          <div className="hero-actions">
            <a className="button button-blue" href={start}><Glyph name="plus" size={19} /> {t('Создать форму')}</a>
            <a className="button button-outline" href="#workflow">{t('Как это работает')}</a>
          </div>
          <div className="hero-note"><Glyph name="check" size={17} /> {t('Участники отвечают без регистрации')}</div>
          <div className="install-app" ref={installation} hidden>
            <button type="button" className="button button-outline small"><Glyph name="install" size={17} /> {t('Установить приложение')}</button>
            <p id="install-help" className="muted" hidden>{t('В Safari нажмите «Поделиться», затем «На экран „Домой“». Включите «Открыть как веб-приложение», если есть такой переключатель.')}</p>
          </div>
        </div>
        <div className="hero-visual"><ThemedIllustration sizes="(max-width: 740px) calc(100vw - 32px), 760px" /></div>
      </section>
      <section className="shell formats" id="formats">
        <div className="section-title"><h2>{t('Форматы вопросов')}</h2><p>{t('Комбинируйте их в одном тесте и назначайте баллы за каждый вопрос.')}</p></div>
        <div className="feature-grid">{formats.map((format) => (
          <article className={'feature ' + format.theme} key={format.title}>
            <span className="feature-icon"><Glyph name={format.glyph} size={22} /></span>
            <h3>{t(format.title)}</h3><p>{t(format.detail)}</p>
            <div className="format-demo" aria-hidden="true">{format.examples.map((example) => <div key={example}>{t(example)}</div>)}</div>
          </article>
        ))}</div>
      </section>
      <section className="workflow" id="workflow">
        <div className="shell workflow-inner">
          <div><h2>{t('От черновика')}<br />{t('до результатов')}<span className="brand-dot">.</span></h2><a className="button button-blue" href={start}>{t('Создать форму')}</a></div>
          <div className="steps">{steps.map(([glyph, title, detail]) => <article key={title}>
            <Glyph name={glyph} size={24} /><div><h3>{t(title)}</h3><p>{t(detail)}</p></div>
          </article>)}</div>
        </div>
      </section>
      <section className="shell team-strip">
        <img src="/assets/calif.jpeg" alt="CALIF" width={160} height={160} loading="lazy" />
        <div><h2>{t('Команда CALIF')}</h2><p>{t('Мы разработали «Кворику» для преподавателей и команд, которые проводят тесты и собирают обратную связь.')}</p>
          <a className="button button-outline small" href="/about">{t('О команде')}</a></div>
      </section>
    </main>
    <Footer />
  </>;
}
