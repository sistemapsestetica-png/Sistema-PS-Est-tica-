-- Serviço Mega Hair para a landing /mega-hair (capture_lead_session_v2 só aceita serviços cadastrados e ativos).
insert into public.services (slug, name, description)
values ('mega-hair', 'Mega Hair', 'Comprimento e volume com cor e textura combinadas ao fio.')
on conflict (slug) do update
set name = excluded.name,
    description = excluded.description;
