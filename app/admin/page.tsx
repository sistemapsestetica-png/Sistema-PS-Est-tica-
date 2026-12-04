"use client";

import { Fragment, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { supabase } from "../../lib/supabase";
import { AGENDA_URL, PANEL_URL, PROFESSIONAL_URL, QUIZ_URL } from "../../lib/public-urls";
import { RevenueDashboard } from "./revenue-dashboard";
import { OperationsReport } from "./operations-report";
import "./admin.css";

type Service = {
  id: number;
  slug: string;
  name: string;
  description: string;
  price_cents: number | null;
  duration_minutes: number | null;
  deposit_percent: number;
  active: boolean;
};

type Lead = {
  id: number;
  name: string;
  phone: string;
  email?: string | null;
  service_slug: string;
  timing: string;
  status: string;
  created_at: string;
  experience?: string;
  source?: Record<string, unknown> | null;
  notes?: string | null;
  archived_at?: string | null;
  city?: string | null;
  intent_level?: "high" | "medium" | "low" | null;
  next_action?: string | null;
  next_action_at?: string | null;
};

type LeadEvent = {
  id: number;
  lead_id: number;
  event_type: string;
  created_at: string;
  metadata: Record<string, unknown>;
  booking_id: number | null;
};

type Slot = {
  id: number;
  service_id: number;
  professional_id: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
  notes: string;
};

type Settings = {
  fixed_deposit_cents: number;
  reservation_expiry_minutes: number;
  reschedule_notice_hours: number;
  whatsapp: string;
  payment_provider: string | null;
  pix_enabled: boolean;
};

type Booking = {
  id: number;
  status: string;
  created_at: string;
  lead_id: number;
  slot_id: number;
  leads: { name: string; phone: string; email: string | null } | null;
  services: { name: string } | null;
  slots: { starts_at: string; ends_at: string } | null;
  professional?: { full_name: string } | null;
  payments?: { status: string }[] | null;
};

type StaffProfile = { user_id: string; full_name: string; email: string; role: "receptionist" | "professional"; active: boolean; is_master: boolean; service_scope?: string[] | null };
type StaffInvite = { email: string; full_name: string; role: "receptionist" | "professional"; service_id: number | null; active: boolean; created_at: string };
type StaffAccessRequest = { id: number; user_id: string; email: string; full_name: string; status: "pending" | "approved" | "rejected"; created_at: string };
type Assignment = { professional_id: string; service_id: number };
type BookingLink = { id: number; token: string; label: string; service_id: number | null; professional_id: string | null; active: boolean; uses: number; created_at: string };
type AdminSection = "overview" | "clients" | "agenda" | "revenue" | "reports" | "team" | "access" | "services" | "links" | "settings";
type LeadQueue = "new" | "conversation" | "interested" | "prebooking" | "confirmed" | "inactive";
type FunnelPeriod = "today" | "7d" | "30d" | "custom";

const adminSections: { id: AdminSection; label: string; description: string; group: "Operação" | "Gestão" | "Sistema" }[] = [
  { id: "overview", label: "Início", description: "Resumo da operação e prioridades", group: "Operação" },
  { id: "clients", label: "Atendimento", description: "Contatos organizados por data de entrada", group: "Operação" },
  { id: "agenda", label: "Agenda", description: "Horários e atendimentos confirmados", group: "Operação" },
  { id: "revenue", label: "Faturamento", description: "Recebimentos, saldos e indicadores", group: "Gestão" },
  { id: "reports", label: "Relatórios", description: "Movimentações, agenda e financeiro", group: "Gestão" },
  { id: "team", label: "Equipe", description: "Profissionais, acessos e modalidades", group: "Gestão" },
  { id: "access", label: "Acessos", description: "Aprovação e bloqueio de recepcionistas", group: "Gestão" },
  { id: "services", label: "Serviços", description: "Procedimentos, preços e duração", group: "Gestão" },
  { id: "links", label: "Links", description: "Agendas diretas e compartilhamento", group: "Sistema" },
  { id: "settings", label: "Configurações", description: "Pagamento e regras da clínica", group: "Sistema" },
];

const leadStatus: Record<string, string> = {
  new: "Novo",
  contacted: "Atendido / contatado",
  qualified: "Qualificado",
  replied: "Respondeu",
  interested: "Interessado",
  slots_viewed: "Viu horários",
  booking_started: "Iniciou agendamento",
  awaiting_payment: "Aguardando pagamento",
  converted: "Convertido",
  scheduled: "Agendou",
  attended: "Compareceu",
  no_answer: "Não respondeu",
  lost: "Perdido",
};

const timingLabel: Record<string, string> = {
  semana: "Esta semana",
  quinzena: "Próximas 2 semanas",
  pesquisando: "Pesquisando",
};

const experienceLabel: Record<string, string> = {
  primeira: "Será a primeira vez",
  ja_fiz: "Já realizou o procedimento",
};

const bookingStatus: Record<string, string> = {
  pending: "Pendente",
  awaiting_payment: "Aguardando pagamento",
  confirmed: "Confirmado",
  cancelled: "Cancelado",
  rescheduled: "Remarcado",
  completed: "Concluído",
  no_show: "Não compareceu",
  expired: "Expirado",
};

const slotStatusLabel: Record<string, string> = {
  open: "Aberto",
  blocked: "Bloqueado",
  reserved: "Reservado",
  completed: "Concluído",
};

const leadQueueLabel: Record<LeadQueue, string> = {
  new: "Novos",
  conversation: "Em conversa",
  interested: "Interessados",
  prebooking: "Pré-reservados",
  confirmed: "Agendados",
  inactive: "Encerrados",
};

const leadQueueDescription: Record<LeadQueue, string> = {
  new: "Ainda sem atendimento",
  conversation: "Contato iniciado",
  interested: "Prontos para avançar",
  prebooking: "Aguardando o sinal",
  confirmed: "Pagamento confirmado",
  inactive: "Perdidos, expirados e arquivados",
};

function formatMoney(cents: number | null) {
  if (cents === null) return "Não configurado";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function formatPriceInput(cents: number | null) {
  if (cents === null) return "";
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function parsePriceInput(value: string) {
  const sanitizedValue = value.replace(/[^\d,.-]/g, "").trim();
  if (!sanitizedValue) return null;

  const decimalParts = sanitizedValue.split(".");
  const normalizedValue = sanitizedValue.includes(",")
    ? sanitizedValue.replace(/\./g, "").replace(",", ".")
    : decimalParts.length === 2 && decimalParts[1].length <= 2
      ? sanitizedValue
      : sanitizedValue.replace(/\./g, "");
  const amount = Number(normalizedValue);

  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

function slugify(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export default function AdminPage() {
  const [activeSection, setActiveSection] = useState<AdminSection>("overview");
  const [session, setSession] = useState<Session | null>(null);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [isMaster, setIsMaster] = useState(false);
  // Recepção por procedimento: null = acesso completo; lista = só os leads desses procedimentos (regra também no banco).
  const [serviceScope, setServiceScope] = useState<string[] | null>(null);
  const serviceScopeRef = useRef<string[] | null>(null);
  const [requestScopes, setRequestScopes] = useState<Record<number, string>>({});
  const [accessRequestStatus, setAccessRequestStatus] = useState<"pending" | "approved" | "rejected" | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [signupName, setSignupName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [services, setServices] = useState<Service[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadEvents, setLeadEvents] = useState<LeadEvent[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [servicePriceDrafts, setServicePriceDrafts] = useState<Record<number, string>>({});
  const [slotServiceId, setSlotServiceId] = useState("");
  const [slotStart, setSlotStart] = useState("");
  const [slotNotes, setSlotNotes] = useState("");
  const [selectedSlotIds, setSelectedSlotIds] = useState<number[]>([]);
  const [slotListServiceFilter, setSlotListServiceFilter] = useState("all");
  const [slotListStatusFilter, setSlotListStatusFilter] = useState("all");
  const [leadSearch, setLeadSearch] = useState("");
  const [leadStatusFilter, setLeadStatusFilter] = useState("all");
  const [leadServiceFilter, setLeadServiceFilter] = useState("all");
  const [leadCityFilter, setLeadCityFilter] = useState("all");
  const [leadIntentFilter, setLeadIntentFilter] = useState("all");
  const [leadSourceFilter, setLeadSourceFilter] = useState("all");
  const [funnelPeriod, setFunnelPeriod] = useState<FunnelPeriod>("30d");
  const [customPeriodStart, setCustomPeriodStart] = useState("");
  const [customPeriodEnd, setCustomPeriodEnd] = useState("");
  const [leadQueue, setLeadQueue] = useState<LeadQueue>("new");
  const [showOverdueOnly, setShowOverdueOnly] = useState(false);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [staff, setStaff] = useState<StaffProfile[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [accessRequests, setAccessRequests] = useState<StaffAccessRequest[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [bookingLinks, setBookingLinks] = useState<BookingLink[]>([]);
  const [slotProfessionalId, setSlotProfessionalId] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteServiceId, setInviteServiceId] = useState("");
  const [linkLabel, setLinkLabel] = useState("Agenda direta");
  const [linkServiceId, setLinkServiceId] = useState("");
  const [linkProfessionalId, setLinkProfessionalId] = useState("");
  const [newServiceName, setNewServiceName] = useState("");
  const [newServiceDescription, setNewServiceDescription] = useState("");
  const [newServicePrice, setNewServicePrice] = useState("");
  const [newServiceDuration, setNewServiceDuration] = useState("60");

  async function fetchAllLeads() {
    const pageSize = 1000;
    const rows: Lead[] = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase.from("leads").select("*")
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) return { data: rows, error };
      rows.push(...((data ?? []) as Lead[]));
      if (!data || data.length < pageSize) return { data: rows, error: null };
    }
  }

  async function fetchAllLeadEvents() {
    const pageSize = 1000;
    const rows: LeadEvent[] = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase.from("lead_events").select("id,lead_id,event_type,created_at,metadata,booking_id")
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) return { data: rows, error };
      rows.push(...((data ?? []) as LeadEvent[]));
      if (!data || data.length < pageSize) return { data: rows, error: null };
    }
  }

  async function loadDashboard() {
    setLoading(true);
    const scoped = Boolean(serviceScopeRef.current?.length);
    const skip = <T,>(data: T) => Promise.resolve({ data, error: null });
    const [serviceResult, leadResult, eventResult, slotResult, settingsResult, bookingResult, staffResult, inviteResult, assignmentResult, linkResult, accessResult] = await Promise.all([
      supabase.from("services").select("*").order("id"),
      fetchAllLeads(),
      fetchAllLeadEvents(),
      supabase.from("slots").select("id,service_id,professional_id,starts_at,ends_at,status,notes").gte("starts_at", new Date().toISOString()).order("starts_at").limit(100),
      scoped ? skip(null) : supabase.from("clinic_settings").select("fixed_deposit_cents,reservation_expiry_minutes,reschedule_notice_hours,whatsapp,payment_provider,pix_enabled").eq("id", true).single(),
      supabase.from("bookings").select("id,status,created_at,lead_id,slot_id,leads(name,phone,email),services(name),slots(starts_at,ends_at),professional:staff_profiles!bookings_professional_id_fkey(full_name),payments(status)").order("created_at", { ascending: false }).limit(250),
      scoped ? skip([]) : supabase.from("staff_profiles").select("user_id,full_name,email,role,active,is_master,service_scope").order("full_name"),
      scoped ? skip([]) : supabase.from("staff_invites").select("email,full_name,role,service_id,active,created_at").order("created_at", { ascending: false }),
      scoped ? skip([]) : supabase.from("professional_services").select("professional_id,service_id").eq("active", true),
      scoped ? skip([]) : supabase.from("booking_links").select("id,token,label,service_id,professional_id,active,uses,created_at").order("created_at", { ascending: false }).limit(50),
      scoped ? skip([]) : supabase.from("staff_access_requests").select("id,user_id,email,full_name,status,created_at").order("created_at", { ascending: false }),
    ]);

    const firstError = serviceResult.error || leadResult.error || eventResult.error || slotResult.error || settingsResult.error || bookingResult.error || staffResult.error || inviteResult.error || assignmentResult.error || linkResult.error || accessResult.error;
    if (firstError) setMessage(`Não foi possível carregar o painel: ${firstError.message}`);
    const loadedServices = (serviceResult.data ?? []) as Service[];
    setServices(loadedServices);
    setServicePriceDrafts(Object.fromEntries(
      loadedServices.map((service) => [service.id, formatPriceInput(service.price_cents)]),
    ));
    setLeads((leadResult.data ?? []) as Lead[]);
    setLeadEvents((eventResult.data ?? []) as LeadEvent[]);
    setSlots((slotResult.data ?? []) as Slot[]);
    setBookings((bookingResult.data ?? []) as unknown as Booking[]);
    setSettings(settingsResult.data as Settings | null);
    setStaff((staffResult.data ?? []) as StaffProfile[]);
    setInvites((inviteResult.data ?? []) as StaffInvite[]);
    setAccessRequests((accessResult.data ?? []) as StaffAccessRequest[]);
    setAssignments((assignmentResult.data ?? []) as Assignment[]);
    setBookingLinks((linkResult.data ?? []) as BookingLink[]);
    const firstActiveService = loadedServices.find((service) => service.active);
    if (firstActiveService) {
      setSlotServiceId((current) => current || String(firstActiveService.id));
      setInviteServiceId((current) => current || String(firstActiveService.id));
      setLinkServiceId((current) => current || String(firstActiveService.id));
    }
    setLoading(false);
  }

  async function verifyAndLoad() {
    setLoading(true);
    const userId = (await supabase.auth.getUser()).data.user?.id ?? "";
    const { data: profile } = await supabase
      .from("staff_profiles")
      .select("user_id,role,active,is_master,service_scope")
      .eq("user_id", userId)
      .maybeSingle();

    if (!profile?.active || profile.role !== "receptionist") {
      const { data: request } = await supabase
        .from("staff_access_requests")
        .select("status")
        .eq("user_id", userId)
        .maybeSingle();
      setAccessRequestStatus((request?.status as "pending" | "approved" | "rejected" | undefined) ?? null);
      setIsMaster(false);
      setAuthorized(false);
      setLoading(false);
      return;
    }
    setAccessRequestStatus(null);
    const scope = Array.isArray(profile.service_scope) && profile.service_scope.length ? profile.service_scope as string[] : null;
    serviceScopeRef.current = scope;
    setServiceScope(scope);
    if (scope) setActiveSection("clients");
    setIsMaster(Boolean(profile.is_master) && !scope);
    setAuthorized(true);
    await loadDashboard();
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user.email) return;
    queueMicrotask(() => void verifyAndLoad());
    // Supabase is a module singleton; this effect intentionally follows only the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const normalizedEmail = email.trim().toLowerCase();

    if (authMode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: { emailRedirectTo: PANEL_URL, data: { full_name: signupName.trim() } },
      });
      if (error) setMessage(error.message);
      else if (!data.session) setMessage("Cadastro recebido. Confirme o e-mail; depois a conta ficará aguardando aprovação do master.");
      else setMessage("Cadastro recebido e aguardando aprovação do master.");
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
      if (error) setMessage("E-mail ou senha inválidos, ou o e-mail ainda não foi confirmado.");
    }
    setBusy(false);
  }

  function updateServiceDuration(id: number, value: string) {
    setServices((current) => current.map((service) => service.id === id ? {
      ...service,
      duration_minutes: value === "" ? null : Number(value),
    } : service));
  }

  function updateServiceText(id: number, field: "name" | "description", value: string) {
    setServices((current) => current.map((service) => service.id === id ? { ...service, [field]: value } : service));
  }

  function updateServicePrice(id: number, value: string) {
    setServicePriceDrafts((current) => ({
      ...current,
      [id]: value.replace(/[^\d,.-]/g, ""),
    }));
  }

  function normalizeServicePrice(id: number) {
    setServicePriceDrafts((current) => {
      const priceCents = parsePriceInput(current[id] ?? "");
      return { ...current, [id]: formatPriceInput(priceCents) };
    });
  }

  async function saveService(service: Service) {
    setMessage("");
    const priceCents = parsePriceInput(servicePriceDrafts[service.id] ?? "");
    if ((priceCents !== null && priceCents <= 0) || !service.duration_minutes) {
      setMessage("Informe uma duração válida. O preço pode ficar em branco quando for definido após a avaliação.");
      return;
    }
    const { error } = await supabase.from("services").update({
      name: service.name.trim(),
      description: service.description.trim(),
      price_cents: priceCents,
      duration_minutes: service.duration_minutes,
    }).eq("id", service.id);
    if (error) {
      setMessage(`Erro ao salvar: ${error.message}`);
      return;
    }
    setServices((current) => current.map((item) => item.id === service.id ? { ...item, price_cents: priceCents } : item));
    setServicePriceDrafts((current) => ({ ...current, [service.id]: formatPriceInput(priceCents) }));
    setMessage(`${service.name} atualizado.`);
  }

  async function createService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    const priceCents = parsePriceInput(newServicePrice);
    const duration = Number(newServiceDuration);
    const name = newServiceName.trim();
    if (name.length < 2 || (priceCents !== null && priceCents <= 0) || !duration || duration < 5) {
      setMessage("Informe nome e duração válidos. O preço é opcional.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.from("services").insert({
      name,
      slug: slugify(name),
      description: newServiceDescription.trim(),
      price_cents: priceCents,
      duration_minutes: duration,
      deposit_percent: 10,
      active: true,
    });
    setBusy(false);
    if (error) {
      setMessage(error.code === "23505" ? "Já existe um procedimento com esse nome." : `Erro ao criar procedimento: ${error.message}`);
      return;
    }
    setNewServiceName(""); setNewServiceDescription(""); setNewServicePrice(""); setNewServiceDuration("60");
    setMessage("Procedimento criado e disponível nas agendas.");
    await loadDashboard();
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || busy) return;
    const whatsapp = settings.whatsapp.replace(/\D/g, "");
    if (settings.fixed_deposit_cents <= 0) return setMessage("O sinal fixo precisa ser maior que zero.");
    if (settings.reservation_expiry_minutes < 5 || settings.reservation_expiry_minutes > 1440) return setMessage("A reserva deve expirar entre 5 minutos e 24 horas.");
    if (settings.reschedule_notice_hours < 0 || settings.reschedule_notice_hours > 720) return setMessage("O prazo de remarcação deve ficar entre 0 e 720 horas.");
    if (!/^\d{10,13}$/.test(whatsapp)) return setMessage("Informe o WhatsApp da clínica com DDD e somente números.");
    setBusy(true);
    const { error } = await supabase.from("clinic_settings").update({
      fixed_deposit_cents: settings.fixed_deposit_cents,
      reservation_expiry_minutes: settings.reservation_expiry_minutes,
      reschedule_notice_hours: settings.reschedule_notice_hours,
      whatsapp,
      updated_at: new Date().toISOString(),
    }).eq("id", true);
    setBusy(false);
    if (error) setMessage(`Não foi possível salvar as configurações: ${error.message}`);
    else { setSettings({ ...settings, whatsapp }); setMessage("Configurações salvas e aplicadas aos próximos agendamentos."); }
  }

  async function removeService(service: Service) {
    if (!window.confirm(`Remover ${service.name}? Se já houver histórico, ele será arquivado para preservar os agendamentos.`)) return;
    setMessage("");
    const { error } = await supabase.from("services").delete().eq("id", service.id);
    if (!error) {
      setMessage(`${service.name} excluído.`);
      await loadDashboard();
      return;
    }
    const { error: archiveError } = await supabase.from("services").update({ active: false }).eq("id", service.id);
    if (archiveError) setMessage(`Não foi possível remover: ${archiveError.message}`);
    else {
      setMessage(`${service.name} possui histórico e foi arquivado. Ele não aparece mais para clientes.`);
      await loadDashboard();
    }
  }

  async function restoreService(service: Service) {
    const { error } = await supabase.from("services").update({ active: true }).eq("id", service.id);
    if (error) setMessage(`Não foi possível restaurar: ${error.message}`);
    else { setMessage(`${service.name} restaurado.`); await loadDashboard(); }
  }

  async function createSlot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const service = services.find((item) => item.id === Number(slotServiceId));
    if (!service?.duration_minutes) {
      setMessage("Configure a duração desse procedimento antes de abrir horários.");
      return;
    }
    const startsAt = new Date(slotStart);
    const endsAt = new Date(startsAt.getTime() + service.duration_minutes * 60_000);
    if (Number.isNaN(startsAt.getTime()) || startsAt <= new Date()) {
      setMessage("Escolha uma data e horário futuros.");
      return;
    }
    const { error } = await supabase.from("slots").insert({
      service_id: service.id,
      professional_id: slotProfessionalId || null,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      notes: slotNotes.trim(),
    });
    if (error) setMessage(`Erro ao criar horário: ${error.message}`);
    else {
      setMessage("Horário aberto com sucesso.");
      setSlotStart("");
      setSlotNotes("");
      await loadDashboard();
    }
  }

  async function toggleSlot(slot: Slot) {
    if (!["open", "blocked"].includes(slot.status)) return;
    const nextStatus = slot.status === "open" ? "blocked" : "open";
    const { error } = await supabase.from("slots").update({ status: nextStatus }).eq("id", slot.id);
    if (error) setMessage(`Erro ao alterar horário: ${error.message}`);
    else await loadDashboard();
  }

  async function deleteSlots(slotIds: number[], description: string) {
    if (busy || slotIds.length === 0) return;
    const warning = slotIds.length === 1
      ? `Excluir ${description} da agenda? Esta ação não pode ser desfeita.`
      : `Excluir ${slotIds.length} horários selecionados? Horários com reserva ou histórico de agendamento serão protegidos.`;
    if (!window.confirm(warning)) return;

    setBusy(true);
    setMessage("");
    const { data, error } = await supabase.rpc("delete_available_slots", { p_slot_ids: slotIds });
    setBusy(false);
    if (error) {
      setMessage(`Não foi possível excluir os horários: ${error.message}`);
      return;
    }

    const result = Array.isArray(data) ? data[0] : data;
    const deletedCount = Number(result?.deleted_count ?? 0);
    const protectedCount = Number(result?.protected_count ?? 0);
    setSelectedSlotIds([]);
    setMessage(protectedCount > 0
      ? `${deletedCount} horário(s) excluído(s). ${protectedCount} protegido(s) por reserva, histórico ou alteração recente.`
      : `${deletedCount} horário(s) excluído(s) da agenda.`);
    await loadDashboard();
  }

  async function deleteSlot(slot: Slot) {
    if (!['open', 'blocked'].includes(slot.status)) return;
    await deleteSlots([slot.id], `o horário de ${formatDate(slot.starts_at)}`);
  }

  async function updateBookingStatus(id: number, status: string) {
    const { error } = await supabase.from("bookings").update({ status }).eq("id", id);
    if (error) {
      setMessage(`Erro ao atualizar agendamento: ${error.message}`);
      return;
    }
    setBookings((current) => current.map((booking) => booking.id === id ? { ...booking, status } : booking));
    setMessage(status === "cancelled" ? "Agendamento cancelado e horário reaberto." : "Agendamento atualizado.");
    await loadDashboard();
  }

  async function updateLeadStatus(id: number, status: string) {
    const { error } = await supabase.from("leads").update({ status }).eq("id", id);
    if (error) setMessage(`Erro ao atualizar lead: ${error.message}`);
    else {
      setLeads((current) => current.map((lead) => lead.id === id ? { ...lead, status } : lead));
      setSelectedLead((current) => current?.id === id ? { ...current, status } : current);
    }
  }

  async function setCommercialStatus(lead: Lead, status: "contacted" | "replied" | "interested" | "lost") {
    if (busy) return;
    setBusy(true); setMessage("");
    const { error } = await supabase.rpc("set_lead_commercial_status", { p_lead_id: lead.id, p_status: status });
    setBusy(false);
    if (error) { setMessage(`Não foi possível atualizar o atendimento: ${error.message}`); return; }
    setLeads((current) => current.map((item) => item.id === lead.id ? { ...item, status } : item));
    setSelectedLead((current) => current?.id === lead.id ? { ...current, status } : current);
    setMessage(`${lead.name}: ${leadStatus[status]}.`);
    await loadDashboard();
  }

  async function saveLeadFollowUp() {
    if (!selectedLead || busy) return;
    setBusy(true); setMessage("");
    const { error } = await supabase.rpc("set_lead_follow_up", {
      p_lead_id: selectedLead.id,
      p_next_action: selectedLead.next_action?.trim() || null,
      p_next_action_at: selectedLead.next_action_at || null,
    });
    setBusy(false);
    if (error) { setMessage(`Não foi possível salvar a próxima ação: ${error.message}`); return; }
    setLeads((current) => current.map((lead) => lead.id === selectedLead.id ? { ...lead, next_action: selectedLead.next_action, next_action_at: selectedLead.next_action_at } : lead));
    setMessage("Próxima ação salva.");
  }

  async function saveLeadNotes() {
    if (!selectedLead || busy) return;
    const notes = selectedLead.notes?.trim() || null;
    setBusy(true); setMessage("");
    const { data, error } = await supabase.rpc("set_lead_notes", { p_lead_id: selectedLead.id, p_notes: notes });
    setBusy(false);
    if (error) { setMessage(`Não foi possível salvar as observações: ${error.message}`); return; }
    const persistedNotes = data?.[0]?.notes ?? null;
    setLeads((current) => current.map((lead) => lead.id === selectedLead.id ? { ...lead, notes: persistedNotes } : lead));
    setSelectedLead((current) => current?.id === selectedLead.id ? { ...current, notes: persistedNotes } : current);
    setMessage("Observações salvas no perfil da cliente.");
  }

  async function archiveLead(lead: Lead) {
    if (!window.confirm(`Arquivar ${lead.name}? O histórico será preservado e poderá ser restaurado.`)) return;
    const archivedAt = new Date().toISOString();
    const { error } = await supabase.from("leads").update({ archived_at: archivedAt }).eq("id", lead.id);
    if (error) setMessage(`Não foi possível arquivar: ${error.message}`);
    else { setLeads((current) => current.map((item) => item.id === lead.id ? { ...item, archived_at: archivedAt } : item)); setSelectedLead(null); setMessage(`${lead.name} foi arquivado.`); }
  }

  async function restoreLead(lead: Lead) {
    const { error } = await supabase.from("leads").update({ archived_at: null }).eq("id", lead.id);
    if (error) setMessage(`Não foi possível restaurar: ${error.message}`);
    else { setLeads((current) => current.map((item) => item.id === lead.id ? { ...item, archived_at: null } : item)); setSelectedLead(null); setMessage(`${lead.name} voltou para a lista de leads ativos.`); }
  }

  async function permanentlyDeleteLead(lead: Lead) {
    const confirmation = window.prompt(`Esta ação não pode ser desfeita e também apagará agenda e pagamentos vinculados. Digite EXCLUIR para apagar permanentemente ${lead.name}.`);
    if (confirmation !== "EXCLUIR") { if (confirmation !== null) setMessage("Exclusão cancelada: digite exatamente EXCLUIR."); return; }
    const { error } = await supabase.rpc("permanently_delete_lead", { p_lead_id: lead.id });
    if (error) { setMessage(`Não foi possível excluir: ${error.message}`); return; }
    setSelectedLead(null);
    await loadDashboard();
    setMessage(`${lead.name} foi excluído permanentemente de leads, agenda e registros vinculados.`);
  }

  async function inviteProfessional(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(""); setBusy(true);
    const { error } = await supabase.from("staff_invites").upsert({
      email: inviteEmail.trim().toLowerCase(), full_name: inviteName.trim(), role: "professional",
      service_id: Number(inviteServiceId), invited_by: session?.user.id, active: true,
    }, { onConflict: "email" });
    setBusy(false);
    if (error) setMessage(`Erro ao autorizar profissional: ${error.message}`);
    else {
      setMessage("Autorização criada. O profissional ficará pendente até criar a própria senha.");
      setInviteName(""); setInviteEmail("");
      await loadDashboard();
    }
  }

  async function copyProfessionalAccess(invite: StaffInvite) {
    const url = `${PROFESSIONAL_URL}?email=${encodeURIComponent(invite.email)}&primeiro=1`;
    await navigator.clipboard.writeText(url);
    setMessage(`Link de primeiro acesso de ${invite.full_name} copiado.`);
  }

  async function cancelInvite(invite: StaffInvite) {
    if (!window.confirm(`Cancelar o acesso pendente de ${invite.full_name}?`)) return;
    const { error } = await supabase.from("staff_invites").update({ active: false }).eq("email", invite.email);
    if (error) setMessage(`Erro ao cancelar convite: ${error.message}`);
    else { setMessage("Autorização pendente cancelada."); await loadDashboard(); }
  }

  async function toggleProfessionalActive(professional: StaffProfile) {
    const nextActive = !professional.active;
    if (!nextActive && !window.confirm(`Desativar ${professional.full_name}? A agenda existente será preservada, mas o acesso e novos vínculos ficarão indisponíveis.`)) return;
    const { error } = await supabase.from("staff_profiles").update({ active: nextActive }).eq("user_id", professional.user_id);
    if (error) setMessage(`Erro ao alterar profissional: ${error.message}`);
    else { setMessage(nextActive ? "Profissional reativado." : "Profissional desativado."); await loadDashboard(); }
  }

  async function reviewAccessRequest(request: StaffAccessRequest, approve: boolean) {
    if (busy) return;
    if (!approve && !window.confirm(`Recusar o acesso de ${request.full_name}?`)) return;
    setBusy(true); setMessage("");
    const scopeSlug = requestScopes[request.id] || "all";
    const { error } = approve && scopeSlug !== "all"
      ? await supabase.rpc("approve_staff_access_with_scope", { p_request_id: request.id, p_service_scope: [scopeSlug] })
      : await supabase.rpc("review_staff_access_request", { p_request_id: request.id, p_approve: approve });
    setBusy(false);
    if (error) setMessage(`Não foi possível ${approve ? "aprovar" : "recusar"}: ${error.message}`);
    else {
      const scopeName = services.find((service) => service.slug === scopeSlug)?.name;
      setMessage(approve ? `${request.full_name} foi autorizada${scopeName ? ` somente para ${scopeName}` : " como recepcionista"}.` : `Solicitação de ${request.full_name} recusada.`);
      await loadDashboard();
    }
  }

  async function toggleReceptionistScope(receptionist: StaffProfile, slug: string) {
    if (!isMaster || receptionist.is_master || busy) return;
    const current = receptionist.service_scope ?? [];
    const next = slug === "all" ? [] : current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug];
    setBusy(true); setMessage("");
    const { error } = await supabase.rpc("set_staff_service_scope", { p_user_id: receptionist.user_id, p_service_scope: next });
    setBusy(false);
    if (error) { setMessage(`Não foi possível alterar o acesso: ${error.message}`); return; }
    const names = next.map((item) => services.find((service) => service.slug === item)?.name ?? item);
    setMessage(names.length ? `${receptionist.full_name} agora vê somente: ${names.join(", ")}.` : `${receptionist.full_name} voltou a ver todos os procedimentos.`);
    await loadDashboard();
  }

  async function toggleReceptionistActive(receptionist: StaffProfile) {
    if (!isMaster || receptionist.is_master || busy) return;
    const nextActive = !receptionist.active;
    if (!nextActive && !window.confirm(`Bloquear o acesso de ${receptionist.full_name}?`)) return;
    setBusy(true); setMessage("");
    const { error } = await supabase.from("staff_profiles").update({ active: nextActive }).eq("user_id", receptionist.user_id).eq("is_master", false);
    setBusy(false);
    if (error) setMessage(`Não foi possível alterar o acesso: ${error.message}`);
    else { setMessage(nextActive ? `${receptionist.full_name} foi reativada.` : `${receptionist.full_name} foi bloqueada.`); await loadDashboard(); }
  }

  async function toggleProfessionalService(professional: StaffProfile, service: Service) {
    const assigned = assignments.some((item) => item.professional_id === professional.user_id && item.service_id === service.id);
    if (assigned) {
      const hasFutureSlots = slots.some((slot) => slot.professional_id === professional.user_id && slot.service_id === service.id && slot.status !== "completed");
      if (hasFutureSlots) {
        setMessage(`Remova ou conclua os horários futuros de ${service.name} antes de retirar essa modalidade.`);
        return;
      }
      const { error } = await supabase.from("professional_services").delete().eq("professional_id", professional.user_id).eq("service_id", service.id);
      if (error) setMessage(`Erro ao retirar modalidade: ${error.message}`);
      else { setMessage(`${service.name} removido da agenda de ${professional.full_name}.`); await loadDashboard(); }
      return;
    }
    const { error } = await supabase.from("professional_services").upsert({ professional_id: professional.user_id, service_id: service.id, active: true });
    if (error) setMessage(`Erro ao atribuir modalidade: ${error.message}`);
    else { setMessage(`${service.name} adicionado à agenda de ${professional.full_name}.`); await loadDashboard(); }
  }

  async function createBookingLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(""); setBusy(true);
    const { data, error } = await supabase.from("booking_links").insert({
      label: linkLabel.trim() || "Agenda direta", service_id: linkServiceId ? Number(linkServiceId) : null,
      professional_id: linkProfessionalId || null, created_by: session?.user.id,
    }).select("id,token,label,service_id,professional_id,active,uses,created_at").single();
    setBusy(false);
    if (error) setMessage(`Erro ao criar link: ${error.message}`);
    else if (data) { setBookingLinks((current) => [data as BookingLink, ...current]); setMessage("Link de agenda criado e pronto para envio."); }
  }

  async function toggleBookingLink(link: BookingLink) {
    const { error } = await supabase.from("booking_links").update({ active: !link.active }).eq("id", link.id);
    if (error) setMessage(`Erro ao alterar link: ${error.message}`);
    else { setMessage(link.active ? "Link desativado." : "Link reativado."); await loadDashboard(); }
  }

  async function copyScheduleLink(token?: string) {
    const url = token ? `${AGENDA_URL}?convite=${token}` : AGENDA_URL;
    await navigator.clipboard.writeText(url); setMessage("Link da agenda copiado.");
  }

  const serviceNames = useMemo(() => Object.fromEntries(services.map((service) => [service.id, service.name])), [services]);
  const activeServices = services.filter((service) => service.active);
  const allProfessionals = staff.filter((member) => member.role === "professional");
  const professionals = allProfessionals.filter((member) => member.active);
  const receptionists = staff.filter((member) => member.role === "receptionist");
  const pendingAccessRequests = accessRequests.filter((request) => request.status === "pending");
  const professionalEmails = new Set(allProfessionals.map((member) => member.email.toLowerCase()));
  const pendingInvites = invites.filter((invite) => invite.role === "professional" && invite.active && !professionalEmails.has(invite.email.toLowerCase()));
  const professionalsFor = (serviceId: string) => serviceId
    ? professionals.filter((professional) => assignments.some((assignment) => assignment.professional_id === professional.user_id && assignment.service_id === Number(serviceId)))
    : professionals;
  const professionalNames = Object.fromEntries(allProfessionals.map((professional) => [professional.user_id, professional.full_name]));
  const openSlots = slots.filter((slot) => slot.status === "open").length;
  const latestBookingByLead = new Map<number, Booking>();
  bookings.forEach((booking) => { if (!latestBookingByLead.has(booking.lead_id)) latestBookingByLead.set(booking.lead_id, booking); });
  const queueForLead = (lead: Lead): LeadQueue => {
    if (lead.archived_at || lead.status === "lost") return "inactive";
    const booking = latestBookingByLead.get(lead.id);
    if (booking && ["pending", "awaiting_payment"].includes(booking.status)) return "prebooking";
    if (booking && ["confirmed", "rescheduled", "completed", "no_show"].includes(booking.status)) return "confirmed";
    if (booking && ["expired", "cancelled"].includes(booking.status)) return "inactive";
    if (["scheduled", "awaiting_payment", "converted", "attended"].includes(lead.status)) return "confirmed";
    if (["interested", "slots_viewed", "booking_started"].includes(lead.status)) return "interested";
    if (["contacted", "replied", "no_answer"].includes(lead.status)) return "conversation";
    return "new";
  };
  const queueCounts = leads.reduce<Record<LeadQueue, number>>((counts, lead) => {
    counts[queueForLead(lead)] += 1;
    return counts;
  }, { new: 0, conversation: 0, interested: 0, prebooking: 0, confirmed: 0, inactive: 0 });
  const newLeads = queueCounts.new;
  const confirmedBookings = bookings.filter((booking) => ["confirmed", "rescheduled", "completed", "no_show"].includes(booking.status));
  const cities = [...new Set(leads.map((lead) => lead.city).filter((value): value is string => Boolean(value)))].sort();
  const leadSource = (lead: Lead) => typeof lead.source?.utm_source === "string" && lead.source.utm_source ? lead.source.utm_source : "Acesso direto";
  const leadCampaign = (lead: Lead) => typeof lead.source?.utm_campaign === "string" ? lead.source.utm_campaign : "";
  const leadReferrer = (lead: Lead) => typeof lead.source?.referrer === "string" ? lead.source.referrer : "";
  const sources = [...new Set(leads.map(leadSource))].sort();
  const periodStart = (() => {
    const now = new Date();
    if (funnelPeriod === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (funnelPeriod === "7d") return new Date(now.getTime() - 7 * 86_400_000);
    if (funnelPeriod === "30d") return new Date(now.getTime() - 30 * 86_400_000);
    return customPeriodStart ? new Date(`${customPeriodStart}T00:00:00`) : new Date(0);
  })();
  const periodEnd = funnelPeriod === "custom" && customPeriodEnd ? new Date(`${customPeriodEnd}T23:59:59.999`) : new Date();
  const inSelectedPeriod = (value: string) => { const date = new Date(value); return date >= periodStart && date <= periodEnd; };
  const periodLeads = leads.filter((lead) => !lead.archived_at && inSelectedPeriod(lead.created_at));
  const periodLeadIds = new Set(periodLeads.map((lead) => lead.id));
  const periodEvents = leadEvents.filter((event) => periodLeadIds.has(event.lead_id) && inSelectedPeriod(event.created_at));
  const leadsWithEvent = (eventTypes: string[]) => new Set(periodEvents.filter((event) => eventTypes.includes(event.event_type)).map((event) => event.lead_id)).size;
  const funnelMetrics = [
    { label: "Leads", count: periodLeads.length },
    { label: "Qualificados", count: leadsWithEvent(["lead_qualified"]) || periodLeads.filter((lead) => ["qualified","replied","interested","slots_viewed","booking_started","scheduled","awaiting_payment","converted","attended"].includes(lead.status)).length },
    { label: "WhatsApp aberto", count: leadsWithEvent(["whatsapp_opened"]) },
    { label: "Responderam", count: leadsWithEvent(["lead_replied"]) },
    { label: "Interessados", count: leadsWithEvent(["interested"]) },
    { label: "Viram horários", count: leadsWithEvent(["slots_viewed"]) },
    { label: "Iniciaram agendamento", count: leadsWithEvent(["booking_started"]) },
    { label: "Agendados", count: leadsWithEvent(["booking_completed"]) },
    { label: "Compareceram", count: leadsWithEvent(["appointment_completed"]) },
  ];
  const overdueLeads = leads.filter((lead) => !lead.archived_at && lead.next_action_at && new Date(lead.next_action_at) < new Date()).length;
  const operationalAlerts: { label: string; description: string; count: number; queue: LeadQueue; overdue?: boolean }[] = [
    { label: "Retornos atrasados", description: "Resolver primeiro", count: overdueLeads, queue: "conversation", overdue: true },
    { label: "Novos contatos", description: "Ainda sem atendimento", count: queueCounts.new, queue: "new" },
    { label: "Em conversa", description: "Aguardando continuidade", count: queueCounts.conversation, queue: "conversation" },
    { label: "Interessados", description: "Prontos para escolher horário", count: queueCounts.interested, queue: "interested" },
    { label: "Aguardando sinal", description: "Pré-reserva ainda não confirmada", count: queueCounts.prebooking, queue: "prebooking" },
  ];
  const filteredSlots = slots.filter((slot) =>
    (slotListServiceFilter === "all" || String(slot.service_id) === slotListServiceFilter)
    && (slotListStatusFilter === "all" || slot.status === slotListStatusFilter));
  const deletableFilteredSlotIds = filteredSlots
    .filter((slot) => ["open", "blocked"].includes(slot.status))
    .map((slot) => slot.id);
  const allFilteredSlotsSelected = deletableFilteredSlotIds.length > 0
    && deletableFilteredSlotIds.every((id) => selectedSlotIds.includes(id));
  const filteredLeads = leads.filter((lead) => {
    const query = leadSearch.trim().toLowerCase();
    const matchesQuery = !query || lead.name.toLowerCase().includes(query) || lead.phone.includes(query.replace(/\D/g, "")) || Boolean(lead.email?.toLowerCase().includes(query));
    return (showOverdueOnly || queueForLead(lead) === leadQueue)
      && matchesQuery
      && (!showOverdueOnly || Boolean(lead.next_action_at && new Date(lead.next_action_at) < new Date()))
      && (leadStatusFilter === "all" || lead.status === leadStatusFilter)
      && (leadServiceFilter === "all" || lead.service_slug === leadServiceFilter)
      && (leadCityFilter === "all" || lead.city === leadCityFilter)
      && (leadIntentFilter === "all" || lead.intent_level === leadIntentFilter)
      && (leadSourceFilter === "all" || leadSource(lead) === leadSourceFilter);
  }).sort((a, b) => {
    const byEntryDate = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    return byEntryDate || b.id - a.id;
  });
  const selectedLeadEvents = selectedLead ? leadEvents.filter((event) => event.lead_id === selectedLead.id) : [];
  const selectedLeadBookings = selectedLead ? bookings.filter((booking) => booking.lead_id === selectedLead.id) : [];
  const selectedQuizAnswers = selectedLead?.source?.quiz_answers && typeof selectedLead.source.quiz_answers === "object" && !Array.isArray(selectedLead.source.quiz_answers)
    ? Object.entries(selectedLead.source.quiz_answers as Record<string,string>)
    : [];
  const visibleAdminSections = serviceScope
    ? adminSections.filter((section) => section.id === "clients")
    : adminSections.filter((section) => section.id !== "access" || isMaster);
  const scopeNames = (serviceScope ?? []).map((slug) => services.find((service) => service.slug === slug)?.name ?? slug);
  const currentSection = visibleAdminSections.find((section) => section.id === activeSection) ?? visibleAdminSections[0];

  if (!session) {
    return (
      <main className="admin-login">
        <section className="login-card">
          <Link className="admin-wordmark" href={QUIZ_URL}><img src="/ps-estetica-logo-oficial.png" width="246" height="80" alt="PS Estética Avançada" /></Link>
          <p className="admin-eyebrow">Área restrita</p>
          <h1>{authMode === "login" ? "Entrar no painel" : "Criar primeiro acesso"}</h1>
          <p>Use o e-mail autorizado da clínica e uma senha segura.</p>
          <form onSubmit={handleAuth}>
            {authMode === "signup" && <label>Nome completo<input type="text" required value={signupName} onChange={(event) => setSignupName(event.target.value)} autoComplete="name" /></label>}
            <label>E-mail<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
            <label>Senha<input type="password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={authMode === "login" ? "current-password" : "new-password"} /></label>
            <button type="submit" disabled={busy}>{busy ? "Aguarde…" : authMode === "login" ? "Entrar" : "Criar acesso"}</button>
          </form>
          {message && <p className="admin-message" role="status">{message}</p>}
          <button className="mode-switch" onClick={() => { setAuthMode(authMode === "login" ? "signup" : "login"); setMessage(""); }}>
            {authMode === "login" ? "Primeiro acesso? Criar senha" : "Já tem acesso? Entrar"}
          </button>
          <Link className="back-site" href="/">← Voltar ao site</Link>
        </section>
      </main>
    );
  }

  if (loading || authorized === null) return <main className="admin-loading">Carregando painel…</main>;

  if (!authorized) {
    return <main className="admin-loading access-waiting"><p className="admin-eyebrow">Acesso ao painel</p><h1>{accessRequestStatus === "rejected" ? "Solicitação não aprovada" : "Aguardando aprovação"}</h1><p>{accessRequestStatus === "rejected" ? "O master não autorizou esta conta. Fale com a administração da clínica se precisar revisar o acesso." : "Seu cadastro e seu e-mail foram confirmados. O master da PS Estética precisa autorizar seu perfil antes do primeiro acesso."}</p><span>{session?.user.email}</span><button onClick={() => supabase.auth.signOut()}>Sair</button></main>;
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div className="admin-header-brand">
          <Link className="admin-header-logo" href={QUIZ_URL} aria-label="Voltar ao quiz da PS Estética"><img src="/ps-estetica-logo-oficial.png" width="246" height="80" alt="PS Estética Avançada" /></Link>
          <div><p className="admin-eyebrow">Gestão PS Estética</p><h1>Painel da clínica</h1>{serviceScope && <span className="scope-badge">Acesso: {scopeNames.join(", ")}</span>}</div>
        </div>
        <div className="admin-account"><span>{session.user.email}</span><button onClick={() => supabase.auth.signOut()}>Sair</button></div>
      </header>

      {message && <div className="admin-message banner" role="status">{message}<button onClick={() => setMessage("")}>×</button></div>}

      <div className="admin-shell">
        <aside className="admin-sidebar">
          <div className="admin-sidebar-heading"><p className="admin-eyebrow">Navegação</p><strong>Organize seu dia</strong></div>
          <nav className="admin-nav" aria-label="Seções do painel">
            {visibleAdminSections.map((section, index) => <Fragment key={section.id}>
              {(index === 0 || visibleAdminSections[index - 1].group !== section.group) && <span className="admin-nav-group">{section.group}</span>}
              <button type="button" className={activeSection === section.id ? "active" : ""} onClick={() => setActiveSection(section.id)} aria-current={activeSection === section.id ? "page" : undefined}>
                <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <span><b>{section.label}</b><small>{section.description}</small></span>
              </button>
            </Fragment>)}
          </nav>
          <div className="sidebar-shortcuts"><Link href={AGENDA_URL} target="_blank">Abrir agenda pública ↗</Link><Link href={QUIZ_URL} target="_blank">Abrir quiz ↗</Link></div>
        </aside>

        <div className="admin-content">
          <header className="section-intro"><p className="admin-eyebrow">Painel / {currentSection.label}</p><h2>{currentSection.label}</h2><p>{currentSection.description}.</p></header>

      {activeSection === "overview" && <>
      <section className="admin-panel today-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Prioridades</p><h2>O que precisa de atenção hoje</h2></div><p>Comece pelos retornos atrasados e pelos contatos mais recentes.</p></div>
        <div className="today-grid">
          {operationalAlerts.map((alert, index) => <button type="button" className={index === 0 && alert.count > 0 ? "urgent" : ""} key={alert.label} onClick={() => { setLeadQueue(alert.queue); setShowOverdueOnly(Boolean(alert.overdue)); setLeadStatusFilter("all"); setActiveSection("clients"); }}>
            <span>{alert.label}</span><b>{alert.count}</b><small>{alert.description}</small><i aria-hidden="true">→</i>
          </button>)}
        </div>
      </section>

      <section className="admin-panel overview-actions compact">
        <div className="panel-heading"><div><p className="admin-eyebrow">Acesso rápido</p><h2>Operação da clínica</h2></div><p>Atalhos para as tarefas fora do atendimento.</p></div>
        <div className="overview-action-grid">
          <button type="button" onClick={() => setActiveSection("agenda")}><span>Agenda</span><b>Gerenciar horários</b><small>{openSlots} horário(s) aberto(s)</small></button>
          <button type="button" onClick={() => { setLeadQueue("new"); setShowOverdueOnly(false); setActiveSection("clients"); }}><span>Atendimento</span><b>Abrir novos contatos</b><small>{newLeads} aguardando atendimento</small></button>
          <button type="button" onClick={() => setActiveSection("team")}><span>Equipe</span><b>Gerenciar profissionais</b><small>{professionals.length} profissional(is) ativo(s)</small></button>
          <button type="button" onClick={() => setActiveSection("links")}><span>Compartilhar</span><b>Copiar links da agenda</b><small>{bookingLinks.filter((link) => link.active).length} link(s) ativo(s)</small></button>
        </div>
      </section>
      </>}

      {activeSection === "team" &&
      <section className="admin-panel team-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Equipe e permissões</p><h2>Agendas por profissional</h2></div><p>Cada profissional cria a própria senha e visualiza somente a modalidade atribuída. A recepção continua com controle master.</p></div>
        <div className="team-layout">
          <form className="slot-form" onSubmit={inviteProfessional}>
            <label>Nome do profissional<input required minLength={2} value={inviteName} onChange={(event) => setInviteName(event.target.value)} placeholder="Nome completo" /></label>
            <label>E-mail de acesso<input required type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="profissional@email.com" /></label>
            <label>Modalidade inicial<select required value={inviteServiceId} onChange={(event) => setInviteServiceId(event.target.value)}>{activeServices.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
            <button disabled={busy || activeServices.length === 0}>{busy ? "Salvando…" : "Autorizar profissional"}</button>
            <small className="form-help">Após autorizar, copie o link individual de primeiro acesso.</small>
          </form>
          <div className="staff-list">
            {pendingInvites.map((invite) => <article className="staff-card pending" key={invite.email}>
              <span className="staff-avatar">{invite.full_name.slice(0,1)}</span>
              <div className="staff-card-content"><div className="staff-card-title"><div><b>{invite.full_name}</b><small>{invite.email} · {invite.service_id ? serviceNames[invite.service_id] : "Sem modalidade"}</small></div><span className="status-badge pending">Aguardando senha</span></div>
                <div className="staff-actions"><button onClick={() => copyProfessionalAccess(invite)}>Copiar primeiro acesso</button><button className="danger-link" onClick={() => cancelInvite(invite)}>Cancelar</button></div>
              </div>
            </article>)}
            {allProfessionals.length === 0 && pendingInvites.length === 0 && <p className="empty-state">Nenhum profissional cadastrado ainda.</p>}
            {allProfessionals.map((professional) => <article className={`staff-card ${professional.active ? "" : "inactive"}`} key={professional.user_id}>
              <span className="staff-avatar">{professional.full_name.slice(0,1)}</span>
              <div className="staff-card-content"><div className="staff-card-title"><div><b>{professional.full_name}</b><small>{professional.email}</small></div><span className={`status-badge ${professional.active ? "active" : "inactive"}`}>{professional.active ? "Ativo" : "Inativo"}</span></div>
                <div className="service-checks" aria-label={`Modalidades de ${professional.full_name}`}>{activeServices.map((service) => { const checked = assignments.some((item) => item.professional_id === professional.user_id && item.service_id === service.id); return <label key={service.id}><input type="checkbox" checked={checked} disabled={!professional.active} onChange={() => toggleProfessionalService(professional, service)} />{service.name}</label>; })}</div>
                <div className="staff-actions"><button className={professional.active ? "danger-link" : ""} onClick={() => toggleProfessionalActive(professional)}>{professional.active ? "Desativar profissional" : "Reativar profissional"}</button></div>
              </div>
            </article>)}
          </div>
        </div>
      </section>}

      {activeSection === "access" && isMaster && <>
      <section className="admin-panel access-approval-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Controle master</p><h2>Solicitações de acesso</h2></div><p>Somente o master pode autorizar novas recepcionistas. O cadastro não libera acesso automaticamente.</p></div>
        <div className="access-request-list">
          {pendingAccessRequests.length === 0 && <p className="empty-state">Nenhuma solicitação aguardando aprovação.</p>}
          {pendingAccessRequests.map((request) => <article key={request.id}>
            <span className="staff-avatar">{request.full_name.slice(0,1).toUpperCase()}</span>
            <div><b>{request.full_name}</b><small>{request.email} · solicitado em {formatDate(request.created_at)}</small></div>
            <div className="access-request-actions"><label className="scope-select">Acesso a<select value={requestScopes[request.id] ?? "all"} onChange={(event) => setRequestScopes((current) => ({ ...current, [request.id]: event.target.value }))}><option value="all">Todos os procedimentos</option>{activeServices.map((service) => <option key={service.slug} value={service.slug}>Somente {service.name}</option>)}</select></label><button type="button" disabled={busy} onClick={() => reviewAccessRequest(request, true)}>Autorizar</button><button type="button" className="danger-button" disabled={busy} onClick={() => reviewAccessRequest(request, false)}>Recusar</button></div>
          </article>)}
        </div>
      </section>

      <section className="admin-panel access-approval-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Pessoas autorizadas</p><h2>Acesso da recepção</h2></div><p>O master é protegido contra bloqueio. Recepcionistas podem ser desativadas sem apagar o histórico.</p></div>
        <div className="access-request-list">
          {receptionists.map((receptionist) => <article className={receptionist.active ? "" : "inactive"} key={receptionist.user_id}>
            <span className="staff-avatar">{receptionist.full_name.slice(0,1).toUpperCase()}</span>
            <div><b>{receptionist.full_name}</b><small>{receptionist.email}</small>
              {!receptionist.is_master && <div className="scope-checks" aria-label={`Procedimentos que ${receptionist.full_name} vê`}>
                <label><input type="checkbox" checked={!receptionist.service_scope?.length} disabled={busy || !isMaster} onChange={() => toggleReceptionistScope(receptionist, "all")} />Todos</label>
                {activeServices.map((service) => <label key={service.slug}><input type="checkbox" checked={Boolean(receptionist.service_scope?.includes(service.slug))} disabled={busy || !isMaster} onChange={() => toggleReceptionistScope(receptionist, service.slug)} />{service.name}</label>)}
              </div>}
            </div>
            <span className={`status-badge ${receptionist.is_master ? "master" : receptionist.active ? "active" : "inactive"}`}>{receptionist.is_master ? "Master" : !receptionist.active ? "Bloqueada" : receptionist.service_scope?.length ? "Limitada" : "Autorizada"}</span>
            {!receptionist.is_master && <button type="button" className={receptionist.active ? "danger-button" : "secondary-action"} disabled={busy} onClick={() => toggleReceptionistActive(receptionist)}>{receptionist.active ? "Bloquear acesso" : "Reativar acesso"}</button>}
          </article>)}
        </div>
      </section>
      </>}

      {activeSection === "links" && <section className="admin-panel direct-links-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Agendamento sem quiz</p><h2>Links diretos da agenda</h2></div><button className="copy-master" onClick={() => copyScheduleLink()}>Copiar agenda geral</button></div>
        <form className="link-form" onSubmit={createBookingLink}>
          <label>Identificação<input value={linkLabel} onChange={(event) => setLinkLabel(event.target.value)} placeholder="Ex.: Agenda Laser da Ana" /></label>
          <label>Modalidade<select value={linkServiceId} onChange={(event) => { setLinkServiceId(event.target.value); setLinkProfessionalId(""); }}><option value="">Todas</option>{activeServices.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
          <label>Profissional<select value={linkProfessionalId} onChange={(event) => setLinkProfessionalId(event.target.value)}><option value="">Qualquer profissional</option>{professionalsFor(linkServiceId).map((professional) => <option key={professional.user_id} value={professional.user_id}>{professional.full_name}</option>)}</select></label>
          <button disabled={busy}>{busy ? "Criando…" : "Criar link"}</button>
        </form>
        <div className="link-list">{bookingLinks.map((link) => <article className={link.active ? "" : "inactive"} key={link.id}><div><b>{link.label}</b><small>{link.service_id ? serviceNames[link.service_id] : "Todas as modalidades"}{link.professional_id ? ` · ${professionalNames[link.professional_id]}` : ""} · {link.uses} uso(s) · {link.active ? "ativo" : "desativado"}</small></div><div className="link-actions"><button disabled={!link.active} onClick={() => copyScheduleLink(link.token)}>Copiar</button><button className="secondary-action" onClick={() => toggleBookingLink(link)}>{link.active ? "Desativar" : "Reativar"}</button></div></article>)}</div>
      </section>}

      {activeSection === "services" && <section className="admin-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Configuração</p><h2>Procedimentos</h2></div><p>Crie, edite ou remova modalidades. Preço e duração alimentam a agenda e o cálculo automático do sinal.</p></div>
        <form className="new-service-form" onSubmit={createService}>
          <div><p className="admin-eyebrow">Novo procedimento</p><h3>Adicionar à agenda</h3></div>
          <label>Nome<input required minLength={2} value={newServiceName} onChange={(event) => setNewServiceName(event.target.value)} placeholder="Ex.: Bioestimulador" /></label>
          <label>Descrição<input value={newServiceDescription} onChange={(event) => setNewServiceDescription(event.target.value)} placeholder="Resumo para a cliente" /></label>
          <label>Preço de referência (opcional)<input inputMode="decimal" value={newServicePrice} onChange={(event) => setNewServicePrice(event.target.value.replace(/[^\d,.-]/g, ""))} placeholder="Definido após avaliação" /></label>
          <label>Duração (min)<input required type="number" min="5" max="720" step="5" value={newServiceDuration} onChange={(event) => setNewServiceDuration(event.target.value)} /></label>
          <button disabled={busy}>{busy ? "Criando…" : "Criar procedimento"}</button>
        </form>
        <div className="service-editor">
          {services.map((service) => (
            <article className={service.active ? "" : "archived"} key={service.id}>
              <div className="service-card-heading"><div><h3>{service.name}</h3><span>{service.slug}</span></div>{!service.active && <span className="status-badge inactive">Arquivado</span>}</div>
              <label>Nome<input value={service.name} onChange={(event) => updateServiceText(service.id, "name", event.target.value)} /></label>
              <label>Descrição<input value={service.description ?? ""} onChange={(event) => updateServiceText(service.id, "description", event.target.value)} placeholder="Descrição curta" /></label>
              <label>
                Preço de referência (opcional)
                <span className="currency-input">
                  <span aria-hidden="true">R$</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={servicePriceDrafts[service.id] ?? ""}
                    onChange={(event) => updateServicePrice(service.id, event.target.value)}
                    onBlur={() => normalizeServicePrice(service.id)}
                    aria-label={`Preço de ${service.name} em reais`}
                    placeholder="0,00"
                  />
                </span>
              </label>
              <label>Duração (min)<input type="number" min="5" max="720" step="5" value={service.duration_minutes ?? ""} onChange={(event) => updateServiceDuration(service.id, event.target.value)} placeholder="60" /></label>
              <div className="service-actions"><button onClick={() => saveService(service)}>Salvar</button>{service.active ? <button className="danger-button" onClick={() => removeService(service)}>Excluir</button> : <button className="secondary-action" onClick={() => restoreService(service)}>Restaurar</button>}</div>
            </article>
          ))}
        </div>
      </section>}

      {activeSection === "agenda" && <>
      <section className="admin-panel split-panel">
        <div>
          <div className="panel-heading"><div><p className="admin-eyebrow">Agenda</p><h2>Abrir horário</h2></div></div>
          <form className="slot-form" onSubmit={createSlot}>
            <label>Procedimento<select required value={slotServiceId} onChange={(event) => { setSlotServiceId(event.target.value); setSlotProfessionalId(""); }}>{activeServices.map((service) => <option key={service.id} value={service.id}>{service.name} · valor após avaliação</option>)}</select></label>
            <label>Profissional<select value={slotProfessionalId} onChange={(event) => setSlotProfessionalId(event.target.value)}><option value="">Equipe / ainda não atribuído</option>{professionalsFor(slotServiceId).map((professional) => <option key={professional.user_id} value={professional.user_id}>{professional.full_name}</option>)}</select></label>
            <label>Início<input type="datetime-local" required value={slotStart} onChange={(event) => setSlotStart(event.target.value)} /></label>
            <label>Observação<input value={slotNotes} onChange={(event) => setSlotNotes(event.target.value)} placeholder="Opcional" /></label>
            <button type="submit">Abrir horário</button>
          </form>
        </div>
        <div>
          <div className="panel-heading"><div><p className="admin-eyebrow">Próximos</p><h2>Gerenciar horários</h2></div><p>Selecione horários livres para excluir individualmente ou em massa.</p></div>
          <div className="slot-manager-toolbar">
            <label>Procedimento<select value={slotListServiceFilter} onChange={(event) => { setSlotListServiceFilter(event.target.value); setSelectedSlotIds([]); }}><option value="all">Todos</option>{activeServices.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></label>
            <label>Status<select value={slotListStatusFilter} onChange={(event) => { setSlotListStatusFilter(event.target.value); setSelectedSlotIds([]); }}><option value="all">Todos</option><option value="open">Abertos</option><option value="blocked">Bloqueados</option><option value="reserved">Reservados</option><option value="completed">Concluídos</option></select></label>
            <button type="button" className="secondary-action slot-select-all" disabled={deletableFilteredSlotIds.length === 0 || busy} onClick={() => setSelectedSlotIds(allFilteredSlotsSelected ? [] : deletableFilteredSlotIds)}>{allFilteredSlotsSelected ? "Limpar seleção" : "Selecionar livres"}</button>
            <button type="button" className="slot-bulk-delete" disabled={selectedSlotIds.length === 0 || busy} onClick={() => deleteSlots(selectedSlotIds, "os horários selecionados")}>{busy ? "Excluindo…" : `Excluir selecionados (${selectedSlotIds.length})`}</button>
          </div>
          <div className="slot-list">
            {filteredSlots.length === 0 && <p className="empty-state">Nenhum horário encontrado com estes filtros.</p>}
            {filteredSlots.map((slot) => {
              const canDelete = ['open', 'blocked'].includes(slot.status);
              const selected = selectedSlotIds.includes(slot.id);
              return <article key={slot.id} className={selected ? "selected" : ""}>
                <label className={`slot-selector ${canDelete ? "" : "protected"}`} title={canDelete ? "Selecionar horário" : "Horários reservados ou concluídos são protegidos"}>
                  <input type="checkbox" checked={selected} disabled={!canDelete || busy} onChange={() => setSelectedSlotIds((current) => current.includes(slot.id) ? current.filter((id) => id !== slot.id) : [...current, slot.id])} />
                  <span aria-hidden="true" />
                </label>
                <div className="slot-details"><b>{serviceNames[slot.service_id] ?? "Procedimento"}</b><span>{professionalNames[slot.professional_id ?? ""] ?? "Equipe PS"} · {formatDate(slot.starts_at)}</span>{slot.notes && <small>{slot.notes}</small>}</div>
                <div className="slot-actions"><button className={slot.status} disabled={!canDelete || busy} onClick={() => toggleSlot(slot)}>{slotStatusLabel[slot.status] ?? slot.status}</button>{canDelete ? <button className="delete-slot" disabled={busy} onClick={() => deleteSlot(slot)} aria-label={`Excluir horário de ${formatDate(slot.starts_at)}`}>Excluir</button> : <small className="slot-protected">Protegido</small>}</div>
              </article>;
            })}
          </div>
        </div>
      </section>

      <section className="admin-panel">
        <div className="panel-heading"><div><p className="admin-eyebrow">Agenda</p><h2>Agendamentos</h2></div><p>Reservas feitas no quiz aparecem aqui. Ao cancelar, o horário volta à agenda automaticamente.</p></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Cliente</th><th>Procedimento</th><th>Profissional</th><th>Data reservada</th><th>Pagamento</th><th>Status</th><th>Contato</th></tr></thead>
            <tbody>
              {confirmedBookings.length === 0 && <tr><td colSpan={7} className="empty-state">Nenhum agendamento confirmado por pagamento.</td></tr>}
              {confirmedBookings.map((booking) => <tr key={booking.id}><td><b>{booking.leads?.name ?? "Cliente"}</b><small>{booking.leads?.phone ?? ""}</small><small>{booking.leads?.email ?? "Sem e-mail"}</small></td><td>{booking.services?.name ?? "Procedimento"}</td><td>{booking.professional?.full_name ?? "Equipe"}</td><td>{booking.slots ? formatDate(booking.slots.starts_at) : "—"}</td><td><span className={`payment-status ${booking.payments?.[0]?.status ?? "pending"}`}>{booking.payments?.[0]?.status === "paid" ? "Pago" : "—"}</span></td><td><select value={booking.status} onChange={(event) => updateBookingStatus(booking.id, event.target.value)}>{Object.entries(bookingStatus).filter(([value]) => !["pending", "awaiting_payment", "confirmed"].includes(value) || value === booking.status).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td><td>{booking.leads?.phone ? <a href={`https://wa.me/55${booking.leads.phone.replace(/^55/, "")}`} target="_blank" rel="noreferrer">WhatsApp ↗</a> : "—"}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>
      </>}

      {activeSection === "clients" && <section className="admin-panel crm-section">
        <div className="panel-heading crm-heading"><div><p className="admin-eyebrow">Atendimento</p><h2>Quem precisa da sua atenção?</h2></div><p>As clientes estão sempre ordenadas pela data de entrada, da mais recente para a mais antiga.</p></div>
        <div className="crm-funnel-grid" role="tablist" aria-label="Etapas do atendimento">
          {(["new", "conversation", "interested", "prebooking", "confirmed", "inactive"] as LeadQueue[]).map((queue) => <button key={queue} role="tab" aria-selected={leadQueue === queue} className={`crm-funnel-card ${queue} ${leadQueue === queue ? "active" : ""}`} onClick={() => { setLeadQueue(queue); setShowOverdueOnly(false); }}><span>{leadQueueLabel[queue]}</span><b>{queueCounts[queue]}</b><small>{leadQueueDescription[queue]}</small></button>)}
        </div>
        <div className="crm-search-row">
          <label className="crm-search"><span>Buscar cliente</span><input value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)} placeholder="Nome, WhatsApp ou e-mail" /></label>
          {showOverdueOnly && <button type="button" className="active-filter" onClick={() => setShowOverdueOnly(false)}>Retornos atrasados ×</button>}
          <details className="crm-advanced-filters">
            <summary>Mais filtros</summary>
            <div className="crm-filter-panel">
              <label>Status<select value={leadStatusFilter} onChange={(event) => setLeadStatusFilter(event.target.value)}><option value="all">Todos os status</option>{Object.entries(leadStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label>Procedimento<select value={leadServiceFilter} onChange={(event) => setLeadServiceFilter(event.target.value)}><option value="all">Todos</option>{services.filter((service) => !serviceScope || serviceScope.includes(service.slug)).map((service) => <option key={service.slug} value={service.slug}>{service.name}</option>)}</select></label>
              <label>Cidade<select value={leadCityFilter} onChange={(event) => setLeadCityFilter(event.target.value)}><option value="all">Todas</option>{cities.map((city) => <option key={city} value={city}>{city}</option>)}</select></label>
              <label>Intenção<select value={leadIntentFilter} onChange={(event) => setLeadIntentFilter(event.target.value)}><option value="all">Todas</option><option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option></select></label>
              <label>Origem<select value={leadSourceFilter} onChange={(event) => setLeadSourceFilter(event.target.value)}><option value="all">Todas</option>{sources.map((source) => <option key={source} value={source}>{source}</option>)}</select></label>
              {(leadStatusFilter !== "all" || leadServiceFilter !== "all" || leadCityFilter !== "all" || leadIntentFilter !== "all" || leadSourceFilter !== "all") && <button type="button" className="crm-clear-filters" onClick={() => { setLeadStatusFilter("all"); setLeadServiceFilter("all"); setLeadCityFilter("all"); setLeadIntentFilter("all"); setLeadSourceFilter("all"); }}>Limpar filtros</button>}
            </div>
          </details>
        </div>
        <div className="crm-list-heading"><div><p className="admin-eyebrow">Lista atual</p><h3>{showOverdueOnly ? "Retornos atrasados" : leadQueueLabel[leadQueue]}</h3></div><span className="crm-total">{filteredLeads.length} {filteredLeads.length === 1 ? "contato" : "contatos"}</span></div>
        <div className="table-wrap crm-table-wrap">
          <table className="crm-table">
            <thead><tr><th>Cliente</th><th>Interesse</th><th>Entrada</th><th>Próxima ação</th><th>Situação</th><th>Ação</th></tr></thead>
            <tbody>
              {filteredLeads.length === 0 && <tr><td colSpan={6} className="empty-state">Nenhum contato nesta etapa.</td></tr>}
              {filteredLeads.map((lead) => { const overdue = Boolean(lead.next_action_at && new Date(lead.next_action_at) < new Date()); return <tr key={lead.id} className={overdue ? "overdue-row" : ""}><td><button className="lead-open" onClick={() => setSelectedLead(lead)}><b>{lead.name}</b><small>{lead.phone}{lead.city ? ` · ${lead.city}` : ""}</small></button></td><td><b>{services.find((service) => service.slug === lead.service_slug)?.name ?? lead.service_slug}</b><small><span className={`intent-dot ${lead.intent_level ?? "unknown"}`} />Intenção {lead.intent_level === "high" ? "alta" : lead.intent_level === "medium" ? "média" : lead.intent_level === "low" ? "baixa" : "não calculada"}</small></td><td><span className="lead-entry"><b>{formatDate(lead.created_at)}</b><small>Entrada do lead</small></span></td><td><span className={`next-action ${overdue ? "overdue" : ""}`}><b>{lead.next_action || (leadQueue === "new" ? "Fazer primeiro contato" : "Definir próxima ação")}</b><small>{lead.next_action_at ? formatDate(lead.next_action_at) : "Sem horário definido"}</small></span></td><td><span className={`funnel-stage ${queueForLead(lead)}`}>{leadStatus[lead.status] ?? leadQueueLabel[queueForLead(lead)]}</span></td><td><div className="crm-row-actions"><a className="crm-whatsapp" href={`https://wa.me/55${lead.phone.replace(/^55/, "")}`} target="_blank" rel="noreferrer" aria-label={`Conversar com ${lead.name} no WhatsApp`}>WhatsApp</a><button className="view-lead" onClick={() => setSelectedLead(lead)}>Abrir</button></div></td></tr>})}
            </tbody>
          </table>
        </div>
        <details className="performance-details">
          <summary>Ver desempenho do funil</summary>
          <div className="funnel-period-toolbar">
            <div role="group" aria-label="Período do funil">{([['today','Hoje'],['7d','7 dias'],['30d','30 dias'],['custom','Personalizado']] as [FunnelPeriod,string][]).map(([value,label]) => <button type="button" key={value} className={funnelPeriod === value ? "active" : ""} onClick={() => setFunnelPeriod(value)}>{label}</button>)}</div>
            {funnelPeriod === "custom" && <div className="custom-period"><label>De<input type="date" value={customPeriodStart} onChange={(event) => setCustomPeriodStart(event.target.value)} /></label><label>Até<input type="date" value={customPeriodEnd} onChange={(event) => setCustomPeriodEnd(event.target.value)} /></label></div>}
          </div>
          <div className="commercial-funnel-grid" aria-label="Funil comercial do período">
            {funnelMetrics.map((metric, index) => <article key={metric.label}><span>{String(index + 1).padStart(2,"0")}</span><b>{metric.count}</b><strong>{metric.label}</strong><small>{periodLeads.length ? `${Math.round((metric.count / periodLeads.length) * 100)}% dos leads` : "0% dos leads"}</small></article>)}
          </div>
        </details>
      </section>}

      {activeSection === "revenue" && <RevenueDashboard />}
      {activeSection === "reports" && <OperationsReport />}

      {activeSection === "settings" && <>
      <section className="payment-note">
        <div><p className="admin-eyebrow">Pagamento integrado</p><h2>Sinal fixo de reserva</h2><p>A cliente paga {formatMoney(settings?.fixed_deposit_cents ?? 5000)} para confirmar o horário. O valor final é definido após a avaliação e o sinal é abatido automaticamente.</p></div>
        <span>{settings?.pix_enabled ? `${settings?.payment_provider === "asaas" ? "Asaas" : "Provedor"} ativo` : "Pronto para credenciais"}</span>
      </section>

      <section className="admin-panel settings-summary">
        <div className="panel-heading"><div><p className="admin-eyebrow">Regras da clínica</p><h2>Configuração da operação</h2></div><p>As alterações passam a valer para novos procedimentos e agendamentos. Reservas existentes são preservadas.</p></div>
        {settings && <form className="settings-form" onSubmit={saveSettings}>
          <label>Sinal fixo (R$)<input type="number" min="1" step="0.01" value={(settings.fixed_deposit_cents / 100).toFixed(2)} onChange={(event) => setSettings({ ...settings, fixed_deposit_cents: Math.round(Number(event.target.value) * 100) })} /><small>Crédito abatido do valor final do procedimento.</small></label>
          <label>Expiração da reserva (min)<input type="number" min="5" max="1440" value={settings.reservation_expiry_minutes} onChange={(event) => setSettings({ ...settings, reservation_expiry_minutes: Number(event.target.value) })} /><small>Libera a vaga se o Pix não for pago.</small></label>
          <label>Remarcação mínima (h)<input type="number" min="0" max="720" value={settings.reschedule_notice_hours} onChange={(event) => setSettings({ ...settings, reschedule_notice_hours: Number(event.target.value) })} /><small>Antecedência exigida da cliente.</small></label>
          <label>WhatsApp da clínica<input inputMode="numeric" value={settings.whatsapp} onChange={(event) => setSettings({ ...settings, whatsapp: event.target.value.replace(/\D/g, "").slice(0, 13) })} /><small>País + DDD + número, sem símbolos.</small></label>
          <div className="settings-provider"><span>Pagamento</span><b>{settings.payment_provider === "asaas" ? "Asaas" : (settings.payment_provider || "Não configurado")}</b><small>{settings.pix_enabled ? "Pix automático ativo" : "Aguardando credenciais"}</small></div>
          <button type="submit" disabled={busy}>{busy ? "Salvando…" : "Salvar configurações"}</button>
        </form>}
      </section>
      </>}
        </div>
      </div>

      {selectedLead && <div className="drawer-backdrop" onClick={() => setSelectedLead(null)} role="presentation">
        <aside className="lead-drawer" onClick={(event) => event.stopPropagation()} aria-label={`Perfil de ${selectedLead.name}`}>
          <button className="drawer-close" onClick={() => setSelectedLead(null)} aria-label="Fechar">×</button>
          <p className="admin-eyebrow">Atendimento da cliente</p><h2>{selectedLead.name}</h2>
          <div className="drawer-lead-summary"><span>{services.find((service) => service.slug === selectedLead.service_slug)?.name ?? selectedLead.service_slug}</span><span className={`intent-badge ${selectedLead.intent_level ?? "unknown"}`}>Intenção {selectedLead.intent_level === "high" ? "alta" : selectedLead.intent_level === "medium" ? "média" : selectedLead.intent_level === "low" ? "baixa" : "não calculada"}</span></div>
          <div className="drawer-primary-actions"><a className="drawer-whatsapp" href={`https://wa.me/55${selectedLead.phone.replace(/^55/, "")}`} target="_blank" rel="noreferrer">Abrir WhatsApp ↗</a><a className="drawer-schedule" href={AGENDA_URL} target="_blank" rel="noreferrer">Abrir agenda ↗</a></div>
          <div className="follow-up-card priority"><b>Próxima ação</b><input value={selectedLead.next_action ?? ""} onChange={(event) => setSelectedLead({ ...selectedLead, next_action: event.target.value })} maxLength={500} placeholder="Ex.: retornar pelo WhatsApp" /><input type="datetime-local" value={selectedLead.next_action_at ? new Date(selectedLead.next_action_at).toISOString().slice(0,16) : ""} onChange={(event) => setSelectedLead({ ...selectedLead, next_action_at: event.target.value ? new Date(event.target.value).toISOString() : null })} /><button type="button" disabled={busy} onClick={saveLeadFollowUp}>Salvar próxima ação</button></div>
          <div className="commercial-actions"><b>Ações do atendimento</b><div><button type="button" disabled={busy} onClick={() => setCommercialStatus(selectedLead,"contacted")}>Marcar como contatado</button><button type="button" disabled={busy} onClick={() => setCommercialStatus(selectedLead,"replied")}>Marcar como respondeu</button><button type="button" disabled={busy} onClick={() => setCommercialStatus(selectedLead,"interested")}>Marcar como interessado</button><button type="button" className="danger-link" disabled={busy} onClick={() => setCommercialStatus(selectedLead,"lost")}>Marcar como perdido</button></div></div>
          <div className="drawer-note"><b>Observações do atendimento</b><textarea value={selectedLead.notes ?? ""} onChange={(event) => setSelectedLead({ ...selectedLead, notes: event.target.value })} maxLength={2000} placeholder="Ex.: respondeu pelo WhatsApp, prefere horário à tarde, pediu retorno na sexta…" /><div><small>{(selectedLead.notes ?? "").length}/2000</small><button type="button" disabled={busy} onClick={saveLeadNotes}>{busy ? "Salvando…" : "Salvar observações"}</button></div></div>
          <details className="drawer-details"><summary>Dados da cliente</summary><dl><div><dt>Telefone</dt><dd>{selectedLead.phone}</dd></div><div><dt>E-mail</dt><dd>{selectedLead.email ? <a href={`mailto:${selectedLead.email}`}>{selectedLead.email}</a> : "Não informado"}</dd></div><div><dt>Cidade</dt><dd>{selectedLead.city || "Não informada"}</dd></div><div><dt>Experiência</dt><dd>{selectedLead.experience ? (experienceLabel[selectedLead.experience] ?? selectedLead.experience) : "Não informada"}</dd></div><div><dt>Prazo</dt><dd>{timingLabel[selectedLead.timing] ?? selectedLead.timing}</dd></div><div><dt>Entrada</dt><dd>{formatDate(selectedLead.created_at)}</dd></div><div><dt>Status do atendimento</dt><dd><select className="drawer-status-select" value={selectedLead.status} onChange={(event) => updateLeadStatus(selectedLead.id, event.target.value)}>{Object.entries(leadStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></dd></div></dl></details>
          <details className="drawer-details"><summary>Origem e respostas do quiz</summary><div className="source-card"><b>Origem da campanha</b><p>{leadSource(selectedLead)}{leadCampaign(selectedLead) ? ` · ${leadCampaign(selectedLead)}` : ""}</p><small>{leadReferrer(selectedLead) || "Sem referência externa registrada"}</small></div>{selectedQuizAnswers.length > 0 && <div className="quiz-answer-card"><b>Respostas do quiz</b><dl>{selectedQuizAnswers.map(([key,value]) => <div key={key}><dt>{key.replaceAll("_"," ")}</dt><dd>{String(value)}</dd></div>)}</dl></div>}</details>
          <details className="drawer-details"><summary>Histórico completo</summary><div className="history-card"><b>Histórico do funil</b>{selectedLeadEvents.length === 0 ? <p>Nenhum evento registrado ainda.</p> : <ol>{selectedLeadEvents.map((event) => <li key={event.id}><span>{event.event_type.replaceAll("_"," ")}</span><small>{formatDate(event.created_at)}</small></li>)}</ol>}</div><div className="history-card"><b>Histórico de agendamentos</b>{selectedLeadBookings.length === 0 ? <p>Nenhum agendamento.</p> : <ol>{selectedLeadBookings.map((booking) => <li key={booking.id}><span>{bookingStatus[booking.status] ?? booking.status} · {booking.services?.name ?? "Procedimento"}</span><small>{booking.slots ? formatDate(booking.slots.starts_at) : formatDate(booking.created_at)}</small></li>)}</ol>}</div></details>
          <div className="lead-management"><b>Gerenciar cadastro</b><p>{selectedLead.archived_at ? `Arquivado em ${formatDate(selectedLead.archived_at)}. Você pode restaurar este contato ou acessar as opções avançadas.` : "Arquive contatos que não precisam aparecer na lista principal. O histórico e os agendamentos serão preservados."}</p><div className="lead-management-actions">{selectedLead.archived_at ? <button className="secondary-action" onClick={() => restoreLead(selectedLead)}>Restaurar lead</button> : <button className="secondary-action" onClick={() => archiveLead(selectedLead)}>Arquivar lead</button>}</div>{selectedLead.archived_at && <details className="advanced-options"><summary>Opções avançadas</summary><p>A exclusão permanente apaga também agenda, pagamentos e registros vinculados. Esta ação não pode ser desfeita.</p><button className="danger-button" onClick={() => permanentlyDeleteLead(selectedLead)}>Excluir permanentemente</button></details>}</div>
        </aside>
      </div>}
    </main>
  );
}
