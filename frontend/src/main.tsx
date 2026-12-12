import { lazy, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { CookieNotice, Frame, Home, t, useSession, WithSession } from './app-core';
import './tailwind.css';

const Landing = lazy(() => import('./Landing'));
const Catalog = lazy(() => import('./Catalog'));
const Take = lazy(() => import('./TakePage'));
const Staff = lazy(() => import('./StaffPage'));
const Auth = lazy(() => import('./AccountPages').then(module => ({ default: module.Authentication })));
const Security = lazy(() => import('./AccountPages').then(module => ({ default: module.Security })));
const About = lazy(() => import('./AccountPages').then(module => ({ default: module.About })));
const Privacy = lazy(() => import('./AccountPages').then(module => ({ default: module.Privacy })));
const Feedback = lazy(() => import('./AccountPages').then(module => ({ default: module.FeedbackPage })));
const Dashboard = lazy(() => import('./AuthorPages').then(module => ({ default: module.Dashboard })));
const NewForm = lazy(() => import('./AuthorPages').then(module => ({ default: module.NewForm })));
const Editor = lazy(() => import('./AuthorPages').then(module => ({ default: module.Editor })));
const Results = lazy(() => import('./AuthorPages').then(module => ({ default: module.Results })));

function Author({ children }: { children: ReactNode }) {
  const { user } = useSession();
  if (!user) return <Frame><h1>{t('Войдите в кабинет автора.')}</h1>
    <a className="button button-blue" href="/auth">{t('Войти')}</a><Home /></Frame>;
  return children;
}

function Page() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  const take = /^\/take\/([a-z0-9-]+)$/.exec(path);
  if (take) return <Take slug={take[1]} />;
  if (path === '/') return <Landing />;
  if (path === '/catalog') return <Catalog />;
  if (path === '/auth') return <WithSession><Auth /></WithSession>;
  if (path === '/about') return <WithSession><About /></WithSession>;
  if (path === '/feedback') return <WithSession><Feedback /></WithSession>;
  if (path === '/privacy' || path === '/consent') return <WithSession><Privacy consent={path === '/consent'} /></WithSession>;
  const form = /^\/app\/([a-z0-9-]+)(\/results)?$/.exec(path);
  if (path === '/app' || form) {
    const view = path === '/app' ? <Dashboard />
      : path === '/app/new' ? <NewForm /> : path === '/app/account' ? <Security /> : path === '/app/staff' ? <Staff />
      : form?.[2] ? <Results id={form[1]} /> : <Editor id={form![1]} />;
    return <WithSession><Author>{view}</Author></WithSession>;
  }
  return <Frame><h1>{t('Страница не найдена.')}</h1><Home /></Frame>;
}

function Application() {
  return <>
    <a className="skip" href="#main">{t('К содержанию')}</a>
    <div id="app">
      <Suspense fallback={<main className="shell workspace" aria-busy="true" />}><Page /></Suspense>
      <CookieNotice />
    </div>
    <div id="toast" role="status" aria-live="polite" />
  </>;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Application />);
