-- Etapas comerciais do lead (Mega Hair) enviadas à Meta pela API de Conversões.
-- A atendente marca na ficha do lead: "Quer agendar" (LeadAvancou), "Agendou" (LeadAgendou)
-- e "Fechou" com valor (LeadFechou). "Não fechou" fica só no painel. Cada marcação entra numa fila; a função
-- meta-capi-stages envia em lote, com novas tentativas, sem travar o painel.

-- 1) Dados técnicos da captura (IP e navegador), só para o servidor.
create table if not exists public.lead_client_info (
  lead_id bigint primary key references public.leads(id) on delete cascade,
  client_ip text,
  client_user_agent text,
  captured_at timestamptz not null default now(),
  constraint lead_client_info_ip_len check (client_ip is null or char_length(client_ip) <= 64),
  constraint lead_client_info_ua_len check (client_user_agent is null or char_length(client_user_agent) <= 512)
);
alter table public.lead_client_info enable row level security;
revoke all on table public.lead_client_info from public, anon, authenticated;

-- 2) Fila de envio.
create table if not exists public.meta_capi_outbox (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.leads(id) on delete cascade,
  stage text not null,
  event_name text not null,
  event_id text not null unique,
  event_time timestamptz not null default now(),
  value_cents bigint,
  status text not null default 'pending',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default (now() + interval '1 hour'),
  sent_at timestamptz,
  last_http_status integer,
  last_response text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint meta_capi_outbox_stage_check check (stage in ('avancou','agendou','fechou')),
  constraint meta_capi_outbox_status_check check (status in ('pending','sent','failed','expired')),
  constraint meta_capi_outbox_value_check check (value_cents is null or value_cents > 0),
  constraint meta_capi_outbox_response_len check (last_response is null or char_length(last_response) <= 2000),
  constraint meta_capi_outbox_lead_stage_unique unique (lead_id, stage)
);
create index if not exists meta_capi_outbox_due_idx
  on public.meta_capi_outbox(next_attempt_at) where status = 'pending';

alter table public.meta_capi_outbox enable row level security;
revoke all on table public.meta_capi_outbox from public, anon, authenticated;
grant select on table public.meta_capi_outbox to authenticated;
drop policy if exists meta_capi_outbox_staff_read on public.meta_capi_outbox;
create policy meta_capi_outbox_staff_read
on public.meta_capi_outbox for select to authenticated
using ((select private.can_access_lead(lead_id)));

-- 3) Resultado do atendimento, marcado pela atendente na ficha do lead (todos os procedimentos).
alter table public.leads add column if not exists commercial_stage text;
alter table public.leads add column if not exists commercial_stage_at timestamptz;
alter table public.leads add column if not exists closed_value_cents bigint;
alter table public.leads add column if not exists lost_reason text;

alter table public.leads drop constraint if exists leads_commercial_stage_check;
alter table public.leads add constraint leads_commercial_stage_check
  check (commercial_stage is null or commercial_stage in ('conversa','avancou','agendou','fechou','nao_fechou'));
alter table public.leads drop constraint if exists leads_closed_value_check;
alter table public.leads add constraint leads_closed_value_check
  check (closed_value_cents is null or closed_value_cents > 0);
alter table public.leads drop constraint if exists leads_lost_reason_check;
alter table public.leads add constraint leads_lost_reason_check
  check (lost_reason is null or char_length(lost_reason) <= 120);

-- 4) Define a etapa do lead. Clicar numa etapa anterior corrige um clique errado:
-- o que ainda não foi enviado à Meta sai da fila. Só Mega Hair vai para a Meta.
create or replace function public.set_lead_stage(
  p_lead_id bigint,
  p_stage text,
  p_value_cents bigint default null,
  p_reason text default null
)
returns table(status text, commercial_stage text, commercial_stage_at timestamptz, closed_value_cents bigint, lost_reason text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_service text;
  v_rank integer;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not coalesce((select private.can_access_lead(p_lead_id)), false) then raise exception 'Acesso nao autorizado'; end if;
  v_rank := case p_stage when 'conversa' then 0 when 'avancou' then 1 when 'agendou' then 2 when 'fechou' then 3 when 'nao_fechou' then 2 else null end;
  if v_rank is null then raise exception 'Etapa invalida'; end if;
  if p_stage = 'fechou' and (p_value_cents is null or p_value_cents <= 0 or p_value_cents > 10000000) then
    raise exception 'Informe o valor do procedimento';
  end if;
  if p_stage = 'nao_fechou' and v_reason is null then raise exception 'Informe o motivo'; end if;
  if char_length(v_reason) > 120 then raise exception 'Motivo muito longo'; end if;

  select l.service_slug into v_service from public.leads l where l.id = p_lead_id for update;
  if not found then raise exception 'Lead nao encontrado'; end if;

  if v_service = 'mega-hair' then
    -- Correção: tira da fila o que passou da etapa marcada e ainda não foi enviado.
    delete from public.meta_capi_outbox o
    where o.lead_id = p_lead_id and o.status = 'pending' and o.attempts = 0
      and (case o.stage when 'avancou' then 1 when 'agendou' then 2 else 3 end) > v_rank;

    -- Avanço: põe na fila a etapa e as anteriores que faltarem. "Não fechou" não envia nada novo.
    if p_stage <> 'nao_fechou' then
      insert into public.meta_capi_outbox(lead_id, stage, event_name, event_id, value_cents)
      select p_lead_id, x.stage, x.event_name, p_lead_id::text || '_' || x.stage,
             case when x.stage = 'fechou' then p_value_cents else null end
      from (values (1,'avancou','LeadAvancou'),(2,'agendou','LeadAgendou'),(3,'fechou','LeadFechou')) as x(rank, stage, event_name)
      where x.rank <= v_rank
      on conflict do nothing;
    end if;

    if p_stage = 'fechou' then
      update public.meta_capi_outbox o set value_cents = p_value_cents
      where o.lead_id = p_lead_id and o.stage = 'fechou' and o.status = 'pending' and o.attempts = 0;
    end if;
  end if;

  return query
  update public.leads as l set
    commercial_stage = p_stage,
    commercial_stage_at = now(),
    closed_value_cents = case when p_stage = 'fechou' then p_value_cents else null end,
    lost_reason = case when p_stage = 'nao_fechou' then v_reason else null end,
    status = case p_stage
      when 'conversa' then 'contacted' when 'avancou' then 'interested' when 'agendou' then 'scheduled'
      when 'fechou' then 'converted' else 'lost' end,
    updated_at = now()
  where l.id = p_lead_id
  returning l.status, l.commercial_stage, l.commercial_stage_at, l.closed_value_cents, l.lost_reason;
end;
$$;
revoke all on function public.set_lead_stage(bigint, text, bigint, text) from public, anon;
grant execute on function public.set_lead_stage(bigint, text, bigint, text) to authenticated;

-- 5) Uso exclusivo da função meta-capi-stages (service_role): pega o lote devido.
create or replace function public.meta_capi_claim_due(p_limit integer default 50, p_lead_id bigint default null, p_ignore_hold boolean default false)
returns table(
  outbox_id bigint, lead_id bigint, stage text, event_name text, event_id text, event_time timestamptz,
  value_cents bigint, attempts integer, phone text, email text, service_slug text, source jsonb,
  client_ip text, client_user_agent text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select o.id from public.meta_capi_outbox o
    where o.status = 'pending'
      and (p_ignore_hold or o.next_attempt_at <= now())
      and (p_lead_id is null or o.lead_id = p_lead_id)
    order by o.event_time, o.id
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    for update skip locked
  ), claimed as (
    -- Reserva por 10 min para outra execução não pegar o mesmo item.
    update public.meta_capi_outbox o set next_attempt_at = now() + interval '10 minutes'
    from due where o.id = due.id
    returning o.*
  )
  select c.id, c.lead_id, c.stage, c.event_name, c.event_id, c.event_time, c.value_cents, c.attempts,
         l.phone, l.email, l.service_slug, l.source, ci.client_ip, ci.client_user_agent
  from claimed c
  join public.leads l on l.id = c.lead_id
  left join public.lead_client_info ci on ci.lead_id = c.lead_id;
end;
$$;
revoke all on function public.meta_capi_claim_due(integer, bigint, boolean) from public, anon, authenticated;
grant execute on function public.meta_capi_claim_due(integer, bigint, boolean) to service_role;

-- 6) Agendamento: a cada 5 min chama a função, só se houver item devido.
-- O segredo fica no Vault com o nome 'meta_capi_cron_secret' (criado à parte, nunca no git).
create extension if not exists pg_net;
select cron.unschedule('meta-capi-stages') where exists (select 1 from cron.job where jobname = 'meta-capi-stages');
select cron.schedule(
  'meta-capi-stages',
  '*/5 * * * *',
  $cron$
  select net.http_post(
    url := 'https://tprouhszfoofljcebtsd.supabase.co/functions/v1/meta-capi-stages',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', s.decrypted_secret),
    body := '{}'::jsonb
  )
  from vault.decrypted_secrets s
  where s.name = 'meta_capi_cron_secret'
    and exists (select 1 from public.meta_capi_outbox o where o.status = 'pending' and o.next_attempt_at <= now());
  $cron$
);
