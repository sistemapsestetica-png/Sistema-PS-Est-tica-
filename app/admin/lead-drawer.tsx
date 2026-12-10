"use client";

import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { AGENDA_URL } from "../../lib/public-urls";

export type LeadStage = "conversa" | "avancou" | "agendou" | "fechou" | "nao_fechou";

type DrawerLead = {
  id: number;
  name: string;
  phone: string;
  email?: string | null;
  service_slug: string;
  timing: string;
  created_at: string;
  experience?: string;
  source?: Record<string, unknown> | null;
  notes?: string | null;
  archived_at?: string | null;
  city?: string | null;
  next_action_at?: string | null;
  commercial_stage_at?: string | null;
  closed_value_cents?: number | null;
  lost_reason?: string | null;
};

type MetaRow = { stage: "avancou" | "agendou" | "fechou"; status: "pending" | "sent" | "failed" | "expired" };

type Props = {
  lead: DrawerLead;
  serviceName: string;
  stage: LeadStage | null;
  events: { id: number; event_type: string; created_at: string }[];
  bookings: { id: number; label: string; date: string }[];
  busy: boolean;
  message: string;
  onClose: () => void;
  onStage: (stage: LeadStage, valueCents?: number, reason?: string) => Promise<boolean>;
  onSave: (notes: string, returnAt: string | null) => Promise<boolean>;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
};

const STEPS: { key: LeadStage; label: string }[] = [
  { key: "conversa", label: "Em conversa" },
  { key: "avancou", label: "Quer agendar" },
  { key: "agendou", label: "Agendou" },
];

const LOST_REASONS = [
  "Achou caro",
  "Parou de responder",
  "Só queria informação",
  "Vai deixar para depois",
  "Mora longe",
  "Fez em outro lugar",
  "Telefone errado",
  "Outro motivo",
];

const META_STAGE_LABEL: Record<MetaRow["stage"], string> = { avancou: "Quer agendar", agendou: "Agendou", fechou: "Fechou" };
const META_STATUS_LABEL: Record<MetaRow["status"], string> = {
  pending: "aguardando envio",
  sent: "enviado",
  failed: "falhou",
  expired: "não enviado (mais de 7 dias)",
};

const EVENT_LABEL: Record<string, string> = {
  page_view: "Abriu a página",
  quiz_started: "Começou o quiz",
  quiz_completed: "Terminou o quiz",
  lead_created: "Entrou no painel",
  lead_qualified: "Deixou o contato",
  whatsapp_opened: "Abriu o WhatsApp",
  lead_contacted: "Em conversa",
  lead_replied: "Respondeu",
  interested: "Quer agendar",
  lead_lost: "Não fechou",
  slots_viewed: "Viu os horários",
  booking_started: "Começou a agendar",
  booking_completed: "Agendou pelo site",
  booking_cancelled: "Agendamento cancelado",
  appointment_completed: "Atendimento concluído",
  no_show: "Não compareceu",
  payment_pending: "Pagamento pendente",
  payment_confirmed: "Pagamento confirmado",
  lead_note_updated: "Anotação salva",
};

const TIMING: Record<string, string> = { semana: "Quer fazer esta semana", quinzena: "Quer fazer em 2 semanas", pesquisando: "Só pesquisando" };
const TIMING_MEGA_HAIR: Record<string, string> = { semana: "Quer fazer ainda este mês", quinzena: "Quer fazer em até 2 meses", pesquisando: "Só quer tirar dúvidas" };

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

// datetime-local trabalha no horário do aparelho; toISOString() mostraria 3 horas a mais.
function toLocalInput(iso?: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

// "1.500,00", "1.500" e "1500" = mil e quinhentos; "1500.50" = mil e quinhentos e cinquenta centavos.
function parseMoneyToCents(value: string) {
  const clean = value.replace(/[^\d,.]/g, "");
  if (!clean) return null;
  const normalized = clean.includes(",")
    ? clean.replace(/\./g, "").replace(",", ".")
    : /\.\d{1,2}$/.test(clean) ? clean : clean.replace(/\./g, "");
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
}

function nationalPhone(value: string) {
  return value.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
}

export function LeadDrawer({ lead, serviceName, stage, events, bookings, busy, message, onClose, onStage, onSave, onArchive, onRestore, onDelete }: Props) {
  const [form, setForm] = useState<"fechou" | "nao_fechou" | null>(null);
  const [value, setValue] = useState(lead.closed_value_cents ? (lead.closed_value_cents / 100).toFixed(2).replace(".", ",") : "");
  const [valueError, setValueError] = useState(false);
  const [notes, setNotes] = useState(lead.notes ?? "");
  const [returnAt, setReturnAt] = useState(toLocalInput(lead.next_action_at));
  const [metaRows, setMetaRows] = useState<MetaRow[]>([]);

  const isMegaHair = lead.service_slug === "mega-hair";
  const dirty = notes.trim() !== (lead.notes ?? "").trim() || returnAt !== toLocalInput(lead.next_action_at);
  const stepIndex = stage === "fechou" ? STEPS.length : STEPS.findIndex((item) => item.key === stage);
  const phone = nationalPhone(lead.phone);
  const source = lead.source ?? {};
  const adName = typeof source.utm_content === "string" && source.utm_content ? source.utm_content : null;
  const campaign = typeof source.utm_campaign === "string" && source.utm_campaign ? source.utm_campaign : null;
  const firstTime = lead.experience === "primeira";
  const facts = [
    (isMegaHair ? TIMING_MEGA_HAIR : TIMING)[lead.timing],
    lead.experience ? (isMegaHair ? (firstTime ? "Nunca usou Mega Hair" : "Já usou Mega Hair") : (firstTime ? "Primeira vez" : "Já fez antes")) : null,
    lead.city,
  ].filter((item): item is string => Boolean(item));

  useEffect(() => {
    if (!isMegaHair) return;
    let cancelled = false;
    supabase.from("meta_capi_outbox").select("stage,status").eq("lead_id", lead.id).order("id")
      .then(({ data }) => { if (!cancelled) setMetaRows((data ?? []) as MetaRow[]); });
    return () => { cancelled = true; };
  }, [lead.id, lead.commercial_stage_at, isMegaHair]);

  function close() {
    if (dirty && !window.confirm("A anotação ainda não foi salva. Sair mesmo assim?")) return;
    onClose();
  }

  // Escuta na janela: depois de um clique o foco pode sair da ficha.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function chooseStep(next: LeadStage) {
    if (next === stage) return;
    if (stage === "fechou" && !window.confirm("Essa cliente está marcada como fechada. Quer mesmo voltar de etapa?")) return;
    if (await onStage(next)) setForm(null);
  }

  async function confirmClosed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = parseMoneyToCents(value);
    if (!cents) { setValueError(true); return; }
    if (await onStage("fechou", cents)) setForm(null);
  }

  async function confirmLost(reason: string) {
    if (await onStage("nao_fechou", undefined, reason)) setForm(null);
  }

  const markedAt = lead.commercial_stage_at ? ` em ${formatDateTime(lead.commercial_stage_at)}` : "";

  return (
    <div className="drawer-backdrop" onClick={close} role="presentation">
      <aside className="lead-drawer ld" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Ficha de ${lead.name}`}>
        <button type="button" className="drawer-close" onClick={close} aria-label="Fechar ficha">×</button>

        <header className="ld-head">
          <p>{serviceName} · chegou em {formatDateTime(lead.created_at)}</p>
          <h2>{lead.name}</h2>
          {facts.length > 0 && <ul>{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>}
        </header>

        <a className="ld-whatsapp" href={`https://wa.me/55${phone}`} target="_blank" rel="noreferrer">
          <b>Chamar no WhatsApp</b><span>{phone.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3")}</span>
        </a>

        <section className="ld-result" aria-label="Resultado do atendimento">
          <h3>Em que pé está?</h3>
          <div className="ld-steps">
            {STEPS.map((item, index) => <button key={item.key} type="button" disabled={busy} aria-pressed={stage === item.key} className={stage === item.key ? "current" : stepIndex > index ? "done" : ""} onClick={() => chooseStep(item.key)}>{item.label}</button>)}
          </div>

          <h3>Ela fechou?</h3>
          <div className="ld-outcome">
            <button type="button" disabled={busy} aria-pressed={stage === "fechou"} aria-expanded={form === "fechou"} className={`yes ${stage === "fechou" ? "active" : ""} ${form === "fechou" ? "open" : ""}`} onClick={() => { setForm(form === "fechou" ? null : "fechou"); setValueError(false); }}>✓ Fechou</button>
            <button type="button" disabled={busy} aria-pressed={stage === "nao_fechou"} aria-expanded={form === "nao_fechou"} className={`no ${stage === "nao_fechou" ? "active" : ""} ${form === "nao_fechou" ? "open" : ""}`} onClick={() => setForm(form === "nao_fechou" ? null : "nao_fechou")}>✕ Não fechou</button>
          </div>

          {form === "fechou" && <form className="ld-form" onSubmit={confirmClosed}>
            <label htmlFor="ld-value">Qual foi o valor?</label>
            <div>
              <span>R$</span>
              <input id="ld-value" autoFocus autoComplete="off" inputMode="decimal" placeholder="1.500,00" value={value} aria-invalid={valueError} onChange={(event) => { setValue(event.target.value); setValueError(false); }} />
              <button type="submit" disabled={busy}>{busy ? "Salvando…" : "Confirmar"}</button>
            </div>
            {valueError && <p className="ld-error" role="alert">Digite o valor fechado, por exemplo 1.500,00.</p>}
          </form>}

          {form === "nao_fechou" && <div className="ld-form">
            <p>Por quê? Toque no motivo.</p>
            <div className="ld-reasons">{LOST_REASONS.map((reason) => <button key={reason} type="button" disabled={busy} className={stage === "nao_fechou" && lead.lost_reason === reason ? "active" : ""} onClick={() => confirmLost(reason)}>{reason}</button>)}</div>
          </div>}

          {!form && stage === "fechou" && <p className="ld-summary yes"><b>Fechou{lead.closed_value_cents ? ` por ${formatMoney(lead.closed_value_cents)}` : ""}</b>{markedAt}</p>}
          {!form && stage === "nao_fechou" && <p className="ld-summary no"><b>Não fechou{lead.lost_reason ? `: ${lead.lost_reason.toLowerCase()}` : ""}</b>{markedAt}</p>}
          {message && <p className="ld-message" role="alert">{message}</p>}
          <p className="ld-hint">Marcou errado? É só tocar na opção certa.</p>
        </section>

        <section className="ld-notes">
          <h3>Anotações</h3>
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} aria-label="Anotações do atendimento" placeholder="Ex.: prefere à tarde, quer 60 cm, pediu para chamar na sexta" />
          <label>Chamar de novo em<input type="datetime-local" value={returnAt} onChange={(event) => setReturnAt(event.target.value)} /></label>
          <button type="button" disabled={busy || !dirty} onClick={() => onSave(notes, returnAt ? new Date(returnAt).toISOString() : null)}>{busy ? "Salvando…" : !dirty && (lead.notes || lead.next_action_at) ? "Salvo" : "Salvar"}</button>
        </section>

        <details className="ld-more">
          <summary>Mais detalhes</summary>
          <dl>
            {lead.email && <div><dt>E-mail</dt><dd><a href={`mailto:${lead.email}`}>{lead.email}</a></dd></div>}
            <div><dt>Anúncio</dt><dd>{adName ?? campaign ?? "Acesso direto"}</dd></div>
            {isMegaHair && <div><dt>Aviso para a Meta</dt><dd>{metaRows.length ? metaRows.map((row) => `${META_STAGE_LABEL[row.stage]}: ${META_STATUS_LABEL[row.status]}`).join(" · ") : "Nada marcado ainda"}</dd></div>}
            {bookings.map((booking) => <div key={booking.id}><dt>Agendamento</dt><dd>{booking.label} · {formatDateTime(booking.date)}</dd></div>)}
          </dl>
          {events.length > 0 && <><h4>Histórico</h4><ol>{events.map((event) => <li key={event.id}><span>{EVENT_LABEL[event.event_type] ?? event.event_type.replaceAll("_", " ")}</span><small>{formatDateTime(event.created_at)}</small></li>)}</ol></>}
          <div className="ld-manage">
            {!isMegaHair && <a href={AGENDA_URL} target="_blank" rel="noreferrer">Abrir agenda ↗</a>}
            {lead.archived_at
              ? <><button type="button" onClick={onRestore}>Restaurar lead</button><button type="button" className="danger" onClick={onDelete}>Excluir para sempre</button></>
              : <button type="button" onClick={onArchive}>Arquivar lead</button>}
          </div>
        </details>
      </aside>
    </div>
  );
}
