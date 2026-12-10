import { createClient } from "npm:@supabase/supabase-js@2.112.3";

// Envia à Meta (API de Conversões) as etapas que a atendente marca no painel:
// LeadAvancou, LeadAgendou e LeadFechou. Chamada pelo pg_cron a cada 5 min.
//
// Variáveis de ambiente:
//   META_CAPI_CRON_SECRET          segredo exigido no cabeçalho x-cron-secret (igual ao do Vault)
//   META_CAPI_TOKEN                token da API de Conversões (se vazio, usa META_CONVERSIONS_API_TOKEN)
//   META_CAPI_STAGES_ENABLED       "false" desliga o envio (a fila continua guardando)
//   META_CAPI_TEST_EVENT_CODE      se definido, tudo vai como teste (aba "Eventos de teste")
//   META_PIXEL_ID / META_GRAPH_API_VERSION  opcionais
//
// Corpo opcional (para testes manuais): { "dry_run": true, "lead_id": 123, "ignore_hold": true }
//   dry_run devolve o payload (já com hash) sem enviar e sem mexer na fila.

const RETRY_MINUTES = [5, 30, 120, 360, 1440];
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type Due = {
  outbox_id: number; lead_id: number; stage: string; event_name: string; event_id: string; event_time: string;
  value_cents: number | null; attempts: number; phone: string | null; email: string | null; service_slug: string;
  source: Record<string, unknown> | null; client_ip: string | null; client_user_agent: string | null;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function sha256(value: string) {
  const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizedPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  return digits.startsWith("55") && digits.length >= 12 ? digits : `55${digits}`;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function buildEvent(row: Due) {
  const source = row.source && typeof row.source === "object" ? row.source : {};
  const email = String(row.email ?? "").trim().toLowerCase();
  const phone = normalizedPhone(String(row.phone ?? ""));
  const userData: Record<string, string | string[]> = { external_id: [await sha256(String(row.lead_id))] };
  if (phone) userData.ph = [await sha256(phone)];
  if (email) userData.em = [await sha256(email)];
  const fbp = text(source.fbp);
  const fbclid = text(source.fbclid);
  const fbc = text(source.fbc) ?? (fbclid ? `fb.1.${new Date(text(source.submitted_at) ?? row.event_time).getTime()}.${fbclid}` : null);
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;
  if (row.client_ip) userData.client_ip_address = row.client_ip;
  if (row.client_user_agent) userData.client_user_agent = row.client_user_agent;

  const customData: Record<string, unknown> = {
    event_source: "crm",
    lead_event_source: "Painel PS Estetica",
    content_name: "Quiz Mega Hair",
    content_category: row.service_slug,
  };
  const utmContent = text(source.utm_content);
  const utmCampaign = text(source.utm_campaign);
  if (utmContent) customData.utm_content = utmContent;
  if (utmCampaign) customData.utm_campaign = utmCampaign;
  if (row.stage === "fechou" && row.value_cents) {
    customData.value = Number((row.value_cents / 100).toFixed(2));
    customData.currency = "BRL";
  }

  return {
    event_name: row.event_name,
    event_time: Math.floor(new Date(row.event_time).getTime() / 1000),
    event_id: row.event_id,
    action_source: "system_generated",
    user_data: userData,
    custom_data: customData,
  };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const cronSecret = Deno.env.get("META_CAPI_CRON_SECRET") ?? "";
  const given = request.headers.get("x-cron-secret") ?? "";
  if (!cronSecret || !safeEqual(given, cronSecret)) return json({ error: "Unauthorized" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const accessToken = Deno.env.get("META_CAPI_TOKEN") || Deno.env.get("META_CONVERSIONS_API_TOKEN");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Not configured" }, 503);

  let body: Record<string, unknown> = {};
  try { body = await request.json(); } catch { body = {}; }
  const dryRun = body.dry_run === true;
  const leadId = Number.isSafeInteger(Number(body.lead_id)) && Number(body.lead_id) > 0 ? Number(body.lead_id) : null;
  const ignoreHold = body.ignore_hold === true;
  const enabled = (Deno.env.get("META_CAPI_STAGES_ENABLED") ?? "true").toLowerCase() !== "false";
  const testCode = Deno.env.get("META_CAPI_TEST_EVENT_CODE") || null;

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  if (dryRun) {
    // Só leitura: monta o payload sem reservar nem enviar.
    let query = supabase.from("meta_capi_outbox")
      .select("id,lead_id,stage,event_name,event_id,event_time,value_cents,attempts")
      .eq("status", "pending").order("event_time").limit(5);
    if (leadId) query = query.eq("lead_id", leadId);
    const { data: outbox, error } = await query;
    if (error) return json({ error: error.message }, 500);
    const leadIds = [...new Set((outbox ?? []).map((item) => item.lead_id))];
    const [{ data: leads }, { data: infos }] = await Promise.all([
      supabase.from("leads").select("id,phone,email,service_slug,source").in("id", leadIds),
      supabase.from("lead_client_info").select("lead_id,client_ip,client_user_agent").in("lead_id", leadIds),
    ]);
    const rows = (outbox ?? []).map((item) => {
      const lead = (leads ?? []).find((row) => row.id === item.lead_id);
      const info = (infos ?? []).find((row) => row.lead_id === item.lead_id);
      return {
        outbox_id: item.id, lead_id: item.lead_id, stage: item.stage, event_name: item.event_name, event_id: item.event_id,
        event_time: item.event_time, value_cents: item.value_cents, attempts: item.attempts,
        phone: lead?.phone ?? null, email: lead?.email ?? null, service_slug: lead?.service_slug ?? "", source: lead?.source ?? null,
        client_ip: info?.client_ip ?? null, client_user_agent: info?.client_user_agent ?? null,
      } as Due;
    });
    const events = await Promise.all(rows.map(buildEvent));
    return json({ dry_run: true, payload: { data: events, ...(testCode ? { test_event_code: testCode } : {}) } });
  }

  if (!enabled) return json({ ok: true, skipped: "disabled" });
  if (!accessToken) return json({ error: "Meta token not configured" }, 503);

  const { data: due, error: claimError } = await supabase.rpc("meta_capi_claim_due", {
    p_limit: 50, p_lead_id: leadId, p_ignore_hold: ignoreHold,
  });
  if (claimError) {
    console.error("meta-capi-stages: claim failed", claimError.message);
    return json({ error: "Claim failed" }, 500);
  }
  const rows = (due ?? []) as Due[];
  if (!rows.length) return json({ ok: true, processed: 0 });

  // Mais de 7 dias: a Meta recusa; marca como expirado e não envia.
  const now = Date.now();
  const expired = rows.filter((row) => now - new Date(row.event_time).getTime() > MAX_AGE_MS);
  const fresh = rows.filter((row) => !expired.includes(row));
  if (expired.length) {
    await supabase.from("meta_capi_outbox").update({ status: "expired", last_response: "Mais de 7 dias: nao enviado" })
      .in("id", expired.map((row) => row.outbox_id));
    console.log(JSON.stringify({ msg: "meta-capi-stages expired", event_ids: expired.map((row) => row.event_id) }));
  }
  if (!fresh.length) return json({ ok: true, processed: 0, expired: expired.length });

  const graphVersion = Deno.env.get("META_GRAPH_API_VERSION") ?? "v23.0";
  const pixelId = Deno.env.get("META_PIXEL_ID") ?? "1633028891341714";
  const events = await Promise.all(fresh.map(buildEvent));
  const payload = { data: events, ...(testCode ? { test_event_code: testCode } : {}) };

  let status = 0;
  let responseText = "";
  try {
    const response = await fetch(`https://graph.facebook.com/${graphVersion}/${pixelId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    status = response.status;
    responseText = (await response.text()).slice(0, 2000);
  } catch (error) {
    responseText = `network: ${error instanceof Error ? error.message : String(error)}`.slice(0, 2000);
  }

  // Log sem dados pessoais: só ids de evento, nomes e a resposta da Meta.
  console.log(JSON.stringify({
    msg: "meta-capi-stages sent", http_status: status, test: Boolean(testCode),
    events: events.map((event) => ({ event_name: event.event_name, event_id: event.event_id, value: event.custom_data.value ?? null })),
    response: responseText.slice(0, 500),
  }));

  const ids = fresh.map((row) => row.outbox_id);
  if (status >= 200 && status < 300) {
    await supabase.from("meta_capi_outbox")
      .update({ status: "sent", sent_at: new Date().toISOString(), last_http_status: status, last_response: responseText })
      .in("id", ids);
    return json({ ok: true, processed: fresh.length, expired: expired.length, test: Boolean(testCode) });
  }

  // Erro: agenda nova tentativa; depois da última, marca como falha.
  for (const row of fresh) {
    const attempts = row.attempts + 1;
    const wait = RETRY_MINUTES[attempts - 1];
    await supabase.from("meta_capi_outbox").update({
      attempts,
      status: wait ? "pending" : "failed",
      next_attempt_at: new Date(Date.now() + (wait ?? 0) * 60000).toISOString(),
      last_http_status: status || null,
      last_response: responseText,
    }).eq("id", row.outbox_id);
  }
  return json({ ok: false, http_status: status, retried: fresh.length }, 502);
});
