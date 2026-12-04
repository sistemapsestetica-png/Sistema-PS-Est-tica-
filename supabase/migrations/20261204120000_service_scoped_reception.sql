-- Recepção por procedimento (04/12/2026).
-- staff_profiles.service_scope = null  -> recepção completa (como sempre foi).
-- staff_profiles.service_scope = {...} -> a pessoa vê e atende SOMENTE os leads desses procedimentos
--                                         (service_slug), sem agenda, financeiro, equipe, serviços ou configurações.
-- Regra aplicada no banco (RLS + RPCs), não só na tela.

alter table public.staff_profiles
  add column if not exists service_scope text[];

comment on column public.staff_profiles.service_scope is
  'Procedimentos (services.slug) que esta recepcionista pode ver. Nulo = todos.';

-- Escopo da pessoa logada (nulo = sem restrição ou não é recepção ativa).
create or replace function private.current_service_scope()
returns text[]
language sql stable security definer set search_path = ''
as $$
  select sp.service_scope
  from public.staff_profiles sp
  where sp.user_id = (select auth.uid())
    and sp.active
    and sp.role = 'receptionist'::public.staff_role
  limit 1;
$$;

-- Recepção COMPLETA: perfil de recepção sem escopo, ou admin da allowlist.
-- Todas as políticas e RPCs antigas usam esta função, então quem tem escopo perde
-- automaticamente agenda, financeiro, equipe, serviços, links e configurações.
create or replace function private.is_receptionist()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (
      coalesce((select private.current_staff_role()) = 'receptionist'::public.staff_role, false)
      and (select private.current_service_scope()) is null
    )
    or (select private.is_admin());
$$;

-- Recepção limitada a alguns procedimentos.
create or replace function private.is_scoped_receptionist()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not (select private.is_admin())
    and coalesce(cardinality((select private.current_service_scope())), 0) > 0;
$$;

-- Pode ver/atender leads deste procedimento?
create or replace function private.can_access_service(p_service_slug text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select private.is_receptionist())
    or (
      (select private.is_scoped_receptionist())
      and p_service_slug = any(coalesce(private.current_service_scope(), array[]::text[]))
    );
$$;

create or replace function private.can_access_lead(p_lead_id bigint)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.leads l
    where l.id = p_lead_id
      and (select private.can_access_service(l.service_slug))
  );
$$;

revoke all on function private.current_service_scope() from public, anon, authenticated;
revoke all on function private.is_scoped_receptionist() from public, anon, authenticated;
revoke all on function private.can_access_service(text) from public, anon, authenticated;
revoke all on function private.can_access_lead(bigint) from public, anon, authenticated;
grant execute on function private.current_service_scope() to authenticated;
grant execute on function private.is_scoped_receptionist() to authenticated;
grant execute on function private.can_access_service(text) to authenticated;
grant execute on function private.can_access_lead(bigint) to authenticated;

-- Leads: ler e atualizar (status, arquivar/restaurar) somente os do escopo.
drop policy if exists leads_scoped_select on public.leads;
create policy leads_scoped_select on public.leads
for select to authenticated
using ((select private.is_scoped_receptionist()) and (select private.can_access_service(service_slug)));

drop policy if exists leads_scoped_update on public.leads;
create policy leads_scoped_update on public.leads
for update to authenticated
using ((select private.is_scoped_receptionist()) and (select private.can_access_service(service_slug)))
with check ((select private.is_scoped_receptionist()) and (select private.can_access_service(service_slug)));

-- Histórico do lead.
drop policy if exists lead_events_scoped_read on public.lead_events;
create policy lead_events_scoped_read on public.lead_events
for select to authenticated
using ((select private.is_scoped_receptionist()) and (select private.can_access_lead(lead_events.lead_id)));

-- Agendamentos e pagamentos dos leads do escopo: somente leitura (para ver na ficha da cliente).
drop policy if exists bookings_scoped_read on public.bookings;
create policy bookings_scoped_read on public.bookings
for select to authenticated
using ((select private.is_scoped_receptionist()) and (select private.can_access_lead(bookings.lead_id)));

drop policy if exists payments_scoped_read on public.payments;
create policy payments_scoped_read on public.payments
for select to authenticated
using (
  (select private.is_scoped_receptionist())
  and exists (
    select 1 from public.bookings b
    where b.id = payments.booking_id
      and (select private.can_access_lead(b.lead_id))
  )
);

drop policy if exists slots_scoped_read on public.slots;
create policy slots_scoped_read on public.slots
for select to authenticated
using (
  (select private.is_scoped_receptionist())
  and exists (
    select 1 from public.services s
    where s.id = slots.service_id
      and s.slug = any(coalesce(private.current_service_scope(), array[]::text[]))
  )
);

-- RPCs de atendimento: passam a aceitar a recepção limitada, só nos leads do escopo.
create or replace function public.set_lead_commercial_status(p_lead_id bigint, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $function$
begin
  if not (select private.can_access_lead(p_lead_id)) then raise exception 'Acesso nao autorizado'; end if;
  if p_status not in ('contacted','replied','interested','lost') then raise exception 'Status comercial invalido'; end if;
  update public.leads set status=p_status,updated_at=now() where id=p_lead_id;
  if not found then raise exception 'Lead nao encontrado'; end if;
end;
$function$;

create or replace function public.set_lead_follow_up(p_lead_id bigint, p_next_action text, p_next_action_at timestamp with time zone)
returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_action text := nullif(btrim(coalesce(p_next_action,'')),'');
begin
  if not (select private.can_access_lead(p_lead_id)) then raise exception 'Acesso nao autorizado'; end if;
  if v_action is not null and char_length(v_action) > 500 then raise exception 'Proxima acao muito longa'; end if;
  update public.leads
  set next_action=v_action,next_action_at=case when v_action is null then null else p_next_action_at end,updated_at=now()
  where id=p_lead_id;
  if not found then raise exception 'Lead nao encontrado'; end if;
end;
$function$;

create or replace function public.set_lead_notes(p_lead_id bigint, p_notes text)
returns table(notes text, updated_at timestamp with time zone)
language plpgsql security definer set search_path = ''
as $function$
declare
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_updated_at timestamptz;
begin
  if not (select private.can_access_lead(p_lead_id)) then
    raise exception 'Acesso nao autorizado';
  end if;
  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'Observacao muito longa';
  end if;

  update public.leads as l
  set notes = v_notes,
      updated_at = now()
  where l.id = p_lead_id
  returning l.notes, l.updated_at into v_notes, v_updated_at;

  if not found then
    raise exception 'Lead nao encontrado';
  end if;

  perform private.append_lead_event(
    p_lead_id,
    'lead_note_updated',
    jsonb_build_object('has_note', v_notes is not null, 'note_length', coalesce(char_length(v_notes), 0))
  );

  return query select v_notes, v_updated_at;
end;
$function$;

-- Master define o escopo de uma recepcionista (nulo ou vazio = todos os procedimentos).
create or replace function public.set_staff_service_scope(p_user_id uuid, p_service_scope text[])
returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_scope text[] := case when coalesce(cardinality(p_service_scope), 0) = 0 then null else p_service_scope end;
begin
  if not (select private.is_master()) then
    raise exception 'Somente o usuario master pode definir o acesso por procedimento.';
  end if;
  if v_scope is not null and exists (
    select 1 from unnest(v_scope) as s(slug)
    where not exists (select 1 from public.services sv where sv.slug = s.slug)
  ) then
    raise exception 'Procedimento invalido.';
  end if;

  update public.staff_profiles
  set service_scope = v_scope, updated_at = now()
  where user_id = p_user_id
    and role = 'receptionist'::public.staff_role
    and not is_master;
  if not found then raise exception 'Recepcionista nao encontrada (o master nao pode ser limitado).'; end if;
end;
$function$;

revoke all on function public.set_staff_service_scope(uuid, text[]) from public, anon;
grant execute on function public.set_staff_service_scope(uuid, text[]) to authenticated;

-- Autorizar uma solicitação já limitada a procedimentos, na mesma transação (sem janela de acesso total).
create or replace function public.approve_staff_access_with_scope(p_request_id bigint, p_service_scope text[])
returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid;
begin
  if not (select private.is_master()) then
    raise exception 'Somente o usuario master pode autorizar recepcionistas.';
  end if;
  select user_id into v_user_id from public.staff_access_requests where id = p_request_id and status = 'pending';
  if v_user_id is null then raise exception 'Solicitacao pendente nao encontrada.'; end if;

  perform public.review_staff_access_request(p_request_id, true);
  perform public.set_staff_service_scope(v_user_id, p_service_scope);
end;
$function$;

revoke all on function public.approve_staff_access_with_scope(bigint, text[]) from public, anon;
grant execute on function public.approve_staff_access_with_scope(bigint, text[]) to authenticated;
