import { useEffect, useState } from 'react';
import { api, date, Frame, Home, message, Notice, t, tr, useSession } from './app-core';

type Ticket = { id: string; message: string; contact: string | null; created: number; slug?: string; title?: string;
  category?: string; report: boolean; hidden: boolean; reviewed_at?: number };
type Activity = { route: string; model: string; outcome: string; hits: number; last_seen: number };
type Audit = { actor_name: string; reason?: string; action: string; id: string; ticket: string; created: number };
type StaffData = { tickets?: Ticket[]; activity?: Activity[]; events?: Audit[]; models?: string[];
  page?: number; hasNext?: boolean; reviewed?: boolean; search?: string; filter?: string;
  outcomes?: { outcome: string; hits: number }[]; limits?: { author: number; site: number } };

const query = new URLSearchParams(location.search);
const section = query.get('section');
const path = section === 'history' ? '/api/staff/history' : section === 'ai' ? '/api/staff/ai' : '/api/staff' + location.search;
const categories: Record<string, string> = { spam: 'Спам', personal_data: 'Персональные данные', inappropriate: 'Недопустимый контент',
  appeal: 'Пересмотр', other: 'Другое' };

function link(changes: Record<string, string | number>) {
  const next = new URLSearchParams(query);
  for (const [key, value] of Object.entries(changes)) next.set(key, String(value));
  return '/app/staff?' + String(next);
}

export default function StaffPage() {
  const { serviceStaff } = useSession();
  const [data, setData] = useState<StaffData>();
  const [error, setError] = useState('');
  const [reason, setReason] = useState<{ ticket: Ticket; action: string }>();
  const refresh = () => api<StaffData>(path).then(setData).catch(issue => setError(message(issue)));
  useEffect(() => { if (serviceStaff) void refresh(); }, [serviceStaff]);
  const update = async (ticket: Ticket, action: string, detail?: string) => {
    try { await api('/api/staff/' + ticket.id + '/' + action, 'POST', { reason: detail }); setReason(undefined); await refresh(); }
    catch (issue) { setError(message(issue)); }
  };
  return <Frame><Home href="/app">{t('Назад к формам')}</Home><h1>{t('Служебная панель')}</h1>
    {!serviceStaff ? <Notice error>{t('Служебная панель недоступна.')}</Notice> : <>
      <nav className="row-actions" aria-label={t('Разделы служебной панели')}>
        <a className="button button-outline" href="/app/staff">{t('Обращения')}</a>
        <a className="button button-outline" href="/app/staff?section=ai">{t('Диагностика ИИ')}</a>
        <a className="button button-outline" href="/app/staff?section=history">{t('Журнал действий')}</a>
      </nav><Notice error>{error}</Notice>
      {data?.tickets && <section className="card stats-section">
        <div className="row-actions"><a className="button button-outline" href={link({ reviewed: 0, page: 1 })}>{t('Новые')}</a>
          <a className="button button-outline" href={link({ reviewed: 1, page: 1 })}>{t('Рассмотренные')}</a></div>
        <form className="row-actions" action="/app/staff"><input type="hidden" name="reviewed" value={data.reviewed ? '1' : '0'} />
          <label>{t('Ссылка, название формы или ID обращения')}<input name="q" maxLength={140} defaultValue={data.search} /></label>
          <label>{t('Категория жалобы')}<select name="category" defaultValue={data.filter ?? ''}>
            <option value="">{t('Все категории')}</option>{Object.entries(categories).map(([id, title]) =>
              <option value={id} key={id}>{t(title)}</option>)}</select></label>
          <button className="button button-blue">{t('Найти')}</button></form>
        {data.tickets.map(ticket => <article className="card" key={ticket.id}>
          <span className="eyebrow">{date(ticket.created)} · {ticket.category ? t(categories[ticket.category] ?? ticket.category) : t('Обратная связь')}</span>
          <p>{ticket.message}</p>{ticket.contact && <p><a href={'mailto:' + encodeURIComponent(ticket.contact)}>{ticket.contact}</a></p>}
          {ticket.slug && <a href={'/take/' + encodeURIComponent(ticket.slug)}>{ticket.title ?? ticket.slug}</a>}
          <div className="row-actions">
            {!ticket.reviewed_at && <button className="button button-outline" onClick={() => void update(ticket, 'review')}>{t('Отметить рассмотренным')}</button>}
            {ticket.report && <button className="button button-outline" onClick={() => setReason({ ticket, action: ticket.hidden ? 'restore' : 'hide' })}>
              {t(ticket.hidden ? 'Вернуть форму' : 'Скрыть форму')}</button>}
          </div>
        </article>)}
        {!data.tickets.length && <p>{t('В этом разделе пока нет обращений.')}</p>}
        <div className="row-actions">{(data.page ?? 1) > 1 && <a href={link({ page: (data.page ?? 1) - 1 })}>{t('Назад')}</a>}
          {data.hasNext && <a href={link({ page: (data.page ?? 1) + 1 })}>{t('Далее')}</a>}</div>
      </section>}
      {data?.activity && <section className="card stats-section"><h2>{t('Диагностика ИИ')}</h2>
        <p>{data.models?.join(', ') || t('Не подключено')}</p>
        {data.limits && <p>{tr('Запросов в минуту на автора и сайт', 'Requests per minute for author and site')} · {data.limits.author} / {data.limits.site}</p>}
        {data.outcomes?.map(item => <p key={item.outcome}>{item.outcome} · {item.hits}</p>)}
        {data.activity.map((item, index) => <p key={index}>{date(item.last_seen)} · {item.route} · {item.model} · {item.outcome} · {item.hits}</p>)}
      </section>}
      {data?.events && <section className="card stats-section"><h2>{t('Журнал действий')}</h2><ul>
        {data.events.map(event => <li key={event.id}>{date(event.created)} · {event.actor_name} · {event.action} · {event.reason}</li>)}</ul></section>}
      {reason && <form className="card" onSubmit={event => {
        event.preventDefault(); const text = new FormData(event.currentTarget).get('reason');
        void update(reason.ticket, reason.action, String(text ?? ''));
      }}><label>{t('Причина')}<textarea name="reason" required minLength={5} maxLength={500} /></label>
        <div className="row-actions"><button className="button button-blue">{t('Подтвердить')}</button>
          <button type="button" className="button button-outline" onClick={() => setReason(undefined)}>{t('Отмена')}</button></div></form>}
    </>}
  </Frame>;
}
