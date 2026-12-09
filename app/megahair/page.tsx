"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { trackMetaCustomEvent, trackMetaEvent } from "../../lib/meta-pixel";
import { supabase } from "../../lib/supabase";
import { isValidBrazilianWhatsapp, maskWhatsappInput, SHORT_INVALID_WHATSAPP_MESSAGE, whatsappDigits } from "../../lib/whatsapp";
import { cpfDigits, formatCpf, INVALID_CPF_MESSAGE, isValidCpf } from "../../lib/cpf";
import s from "../lavieen/lavieen.module.css";
import b from "./megahair.module.css";

type Step = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
type Key = "experience" | "goal" | "timing";
type Answers = Record<Key, string>;
type Slot = { slot_id: number; service_name: string; starts_at: string; ends_at: string };
type Lead = { lead_id: number; reservation_token: string };
type Booking = { booking_id: number; booking_token: string; service_name: string; starts_at: string; ends_at: string; deposit_cents: number; payment_expires_at: string };
type Pix = { status: string; pix_copy_paste?: string; qr_code_base64?: string; ticket_url?: string; expires_at?: string };

const WHATSAPP_NUMBER = "5511934580476";
const UNSURE_REGION = "Ainda não sei, quero orientação";
const regions = ["Cabelo curto, não passa do ombro", "Fios finos, pouco volume", "Pontas ralas ou quebradas", UNSURE_REGION, "Danos de química ou descoloração", "Queda depois da gravidez ou de estresse", "Mega hair antigo que não ficou bom", "Outro motivo"];
const primaryRegionCount = 4;

const questions: Array<{ key: Key; eyebrow: string; title: string; options: string[] }> = [
  { key: "experience", eyebrow: "Seu histórico ajuda na avaliação", title: "Você já usou mega hair?", options: ["Nunca usei", "Já usei e quero voltar", "Uso hoje e quero manutenção ou troca"] },
  { key: "goal", eyebrow: "Entendendo o que você espera", title: "Qual resultado você quer?", options: ["Mais comprimento", "Mais volume, cabelo mais cheio", "Comprimento e volume", "Ainda não sei, quero orientação"] },
  { key: "timing", eyebrow: "Última pergunta", title: "Se a avaliação indicar, quando você quer fazer o seu Mega Hair?", options: ["Ainda este mês", "Nos próximos 2 meses", "Por enquanto só quero tirar dúvidas"] },
];

const cityOptions = ["São Bernardo do Campo", "Santo André", "São Caetano do Sul", "Diadema", "Outra cidade"] as const;

const faq = [
  ["Mega hair estraga o cabelo?", "Quando a técnica é bem indicada, aplicada e mantida, o objetivo é preservar o seu fio. Por isso a avaliação olha a saúde do cabelo e do couro cabeludo antes de qualquer aplicação, e você recebe as orientações de cuidado e manutenção."],
  ["Fica natural? Dá para perceber?", "O planejamento busca um acabamento natural: a cor, a textura e a quantidade de mechas são combinadas com o seu cabelo. A técnica indicada também considera como você costuma usar o cabelo, solto ou preso."],
  ["Quanto tempo dura?", "Depende da técnica, do crescimento do seu cabelo e dos cuidados em casa. A equipe informa na avaliação a frequência de manutenção indicada para o seu caso."],
  ["Posso lavar, prender e fazer escova normalmente?", "Sim, com alguns cuidados. Você sai da aplicação com as orientações de como lavar, secar, pentear e prender o cabelo para conservar o resultado."],
  ["Tenho o cabelo curto ou fino. Posso fazer?", "Muitas vezes sim, mas depende do comprimento mínimo e da saúde do fio. É exatamente isso que a avaliação confirma."],
  ["Já uso mega hair e não gostei. Vocês fazem a troca?", "A equipe avalia o mega hair que você usa hoje, o estado do seu fio e indica o melhor caminho: manutenção, ajuste ou troca."],
  ["Quanto custa?", "O investimento depende da técnica, da quantidade de mechas e do comprimento. Como cada Mega Hair é montado para o seu cabelo, não existe preço de tabela: na avaliação você recebe o valor exato antes de decidir. Para reservar a avaliação é cobrado um sinal, que é descontado do procedimento."],
  ["Incomoda ou dói?", "A aplicação não costuma doer. Nos primeiros dias algumas pessoas sentem o couro cabeludo mais sensível até se acostumarem. A equipe acompanha e orienta."],
  ["Preciso decidir agora?", "A aplicação só acontece depois da avaliação, quando você já sabe a técnica e o valor. Mas a agenda é por horário marcado: se você quer fazer ainda este mês, reserve a sua avaliação agora."],
];

const results = [
  { n: 1, title: "Loiro longo e alinhado", text: "Do comprimento no ombro para um loiro longo, com a cor combinada ao fio.", before: "cabelo loiro na altura dos ombros, com pontas finas", after: "cabelo loiro longo e alinhado" },
  { n: 2, title: "Comprimento e volume", text: "Mais densidade nas pontas e um comprimento que antes não existia.", before: "cabelo castanho escuro na altura do meio das costas", after: "cabelo castanho escuro longo e cheio" },
  { n: 3, title: "Movimento natural", text: "Fios longos, com movimento, sem marcar onde começa a mecha.", before: "cabelo escuro e liso na altura do meio das costas", after: "cabelo escuro longo e com movimento" },
];

function Shot({ src, alt, sizes, pos = "50% 50%", priority = false }: { src: string; alt: string; sizes: string; pos?: string; priority?: boolean }) {
  return <Image src={src} alt={alt} fill sizes={sizes} priority={priority} style={{ objectPosition: pos }} />;
}

const CTA_TEXT = "Quero reservar minha avaliação";
const CTA_MICRO = "Atendimento com horário marcado. O sinal da avaliação é descontado do seu Mega Hair.";

function formatSlot(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function cookie(name: string) {
  const prefix = `${name}=`;
  return document.cookie.split(";").map((item) => item.trim()).find((item) => item.startsWith(prefix))?.slice(prefix.length) ?? null;
}

const SERVICE = "mega-hair";
const trackingContent = { content_name: "Quiz Mega Hair", content_category: SERVICE, content_ids: [SERVICE], content_type: "product" };

export default function MegaHairPage() {
  const [step, setStep] = useState<Step>(0);
  const [answers, setAnswers] = useState<Answers>({ experience: "", goal: "", timing: "" });
  const [selectedRegions, setSelectedRegions] = useState<string[]>([]);
  const [showMoreRegions, setShowMoreRegions] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [email, setEmail] = useState("");
  const [cpf, setCpf] = useState("");
  const [cityChoice, setCityChoice] = useState("");
  const [otherCity, setOtherCity] = useState("");
  const [lead, setLead] = useState<Lead | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [pix, setPix] = useState<Pix | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [paid, setPaid] = useState(false);
  const trackedLead = useRef<number | null>(null);
  const trackedPurchase = useRef<number | null>(null);
  const trackedViewContent = useRef(false);
  const trackedQuizStart = useRef(false);
  const trackedContactView = useRef(false);
  const leadSessionToken = useRef<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const previousStep = useRef<Step>(0);
  const quizSectionRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [quizInView, setQuizInView] = useState(false);
  const current = step >= 2 && step <= 4 ? questions[step - 2] : null;
  const progress = step === 0 ? 0 : step <= 5 ? step * 16 : step === 6 ? 90 : 100;
  const city = cityChoice === "Outra cidade" ? otherCity.trim() : cityChoice;
  const phoneError = phoneTouched && !isValidBrazilianWhatsapp(phone);
  const moreRegionsOpen = showMoreRegions || selectedRegions.some((region) => regions.indexOf(region) >= primaryRegionCount);
  const stickyVisible = scrolled && step <= 1 && !quizInView;

  function getLeadSessionToken() {
    leadSessionToken.current ??= window.crypto.randomUUID();
    return leadSessionToken.current;
  }

  const whatsapp = useMemo(() => {
    const location = city ? ` Sou de ${city}.` : "";
    const message = booking
      ? `Olá! Sou ${name}.${location} Fiz o quiz de Mega Hair e pré-reservei ${formatSlot(booking.starts_at)}. Quero confirmar os detalhes.`
      : "Olá! Fiz o quiz de Mega Hair da PS Estética e quero agendar minha avaliação.";
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
  }, [booking, city, name]);

  useEffect(() => {
    if (trackedViewContent.current) return;
    trackedViewContent.current = true;
    trackMetaEvent("ViewContent", trackingContent);
  }, []);

  useEffect(() => {
    if (step === 6 && !trackedContactView.current) {
      trackedContactView.current = true;
      trackMetaCustomEvent("QuizContactView", trackingContent);
    }
  }, [step]);

  // A cada troca de etapa, leva o topo do cartão (progresso + título) para a vista e move o foco para o título.
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    const card = cardRef.current;
    if (!card) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = requestAnimationFrame(() => {
      card.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      const title = card.querySelector<HTMLElement>("h3");
      if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);

  // Rolagem: botão fixo do mobile (aparece depois do topo e some com o quiz à vista ou aberto), barra de leitura, cabeçalho e parallax.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setScrolled(y > 520);
      const root = rootRef.current;
      if (root) { root.style.setProperty("--sy", String(Math.round(y))); root.dataset.scrolled = y > 12 ? "1" : "0"; }
      if (barRef.current) barRef.current.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (frame) window.cancelAnimationFrame(frame); };
  }, []);

  // Revelação ao rolar: só esconde o que está abaixo da dobra e mostra quando entra na tela (sem script ou com movimento reduzido, tudo aparece).
  useEffect(() => {
    const root = rootRef.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target as HTMLElement;
        observer.unobserve(el);
        el.classList.add(b.revealIn);
        window.setTimeout(() => el.classList.remove(b.revealPre, b.revealIn), 1500 + (Number.parseFloat(el.style.transitionDelay) || 0));
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    root.querySelectorAll<HTMLElement>("[data-reveal]").forEach((el) => {
      if (el.getBoundingClientRect().top < window.innerHeight * 0.92) return;
      const siblings = Array.from(el.parentElement?.children ?? []).filter((child) => child.hasAttribute("data-reveal"));
      el.style.transitionDelay = `${Math.max(0, siblings.indexOf(el)) * 90}ms`;
      el.classList.add(b.revealPre);
      observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = quizSectionRef.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => setQuizInView(entry.isIntersecting), { threshold: 0.05 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // No celular o quiz é a primeira coisa da página: abre direto na 1ª pergunta, sem rolar nem mover o foco.
  // O QuizStart só é enviado ao Pixel quando a pessoa responde (ver markQuizStart), para não contar quem só abriu a página.
  useEffect(() => {
    if (!window.matchMedia("(max-width: 620px)").matches) return;
    previousStep.current = 1;
    setStep((old) => (old === 0 ? 1 : old));
  }, []);

  function markQuizStart() {
    if (trackedQuizStart.current) return;
    trackedQuizStart.current = true;
    trackMetaCustomEvent("QuizStart", trackingContent);
  }

  function start() {
    if (step !== 0) return;
    markQuizStart();
    setStep(1);
  }

  // Todos os CTAs da página usam esta ação: o mesmo "Começar o quiz" (start), ou voltam ao quiz se ele já está aberto.
  function goToQuiz() {
    if (step === 0) { start(); return; }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cardRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }

  const cta = (withMicro: boolean, light = false, hero = false) => (
    <div className={b.cta} {...(hero ? {} : { "data-reveal": "" })}>
      <button type="button" className={`${s.primary} ${b.ctaBtn} ${light || hero ? b.goldBtn : ""} ${hero ? b.ctaHero : ""}`} onClick={goToQuiz}>{CTA_TEXT} <span>›</span></button>
      {withMicro && <p className={b.micro}>{CTA_MICRO}</p>}
    </div>
  );

  function toggleRegion(region: string) {
    markQuizStart();
    setLead(null);
    setSelectedRegions((old) => {
      if (old.includes(region)) return old.filter((item) => item !== region);
      return region === UNSURE_REGION ? [region] : [...old.filter((item) => item !== UNSURE_REGION), region];
    });
  }

  function choose(value: string) {
    if (!current) return;
    setAnswers((old) => ({ ...old, [current.key]: value }));
    setLead(null);
    window.setTimeout(() => setStep((step + 1) as Step), 140);
  }

  function source() {
    const p = new URLSearchParams(window.location.search);
    return {
      landing_page: SERVICE, quiz_answers: { ...answers, regions: selectedRegions, city },
      utm_source: p.get("utm_source"), utm_medium: p.get("utm_medium"), utm_campaign: p.get("utm_campaign"), utm_content: p.get("utm_content"), utm_term: p.get("utm_term"), fbclid: p.get("fbclid"),
      referrer: document.referrer || null, fbp: cookie("_fbp"), fbc: cookie("_fbc"),
    };
  }

  async function saveLead(withEmail = false) {
    if (lead && !withEmail) return lead;
    const timing = answers.timing === "Ainda este mês" ? "semana" : answers.timing === "Nos próximos 2 meses" ? "quinzena" : "pesquisando";
    const { data, error } = await supabase.rpc("capture_lead_session_v2", {
      p_session_token: getLeadSessionToken(), p_name: name.trim(), p_phone: whatsappDigits(phone), p_service_slug: SERVICE,
      p_experience: answers.experience === "Nunca usei" ? "primeira" : "ja_fiz", p_timing: timing,
      p_city: city, p_source: source(), p_email: withEmail ? email.trim().toLowerCase() : null,
    });
    const row = data?.[0] as Lead | undefined;
    if (error || !row) return null;
    const next = { lead_id: Number(row.lead_id), reservation_token: row.reservation_token };
    setLead(next);
    if (trackedLead.current !== next.lead_id) {
      trackedLead.current = next.lead_id;
      trackMetaEvent("Lead", { content_name: "Quiz Mega Hair", content_category: SERVICE }, `lead-${next.lead_id}-lead`);
      // Lead pronta para fazer (este mês ou em 2 meses): evento próprio para a campanha otimizar só nelas.
      if (timing !== "pesquisando") trackMetaCustomEvent("LeadQualificado", { ...trackingContent, timing });
      void supabase.functions.invoke("meta-lead", {
        body: { lead_id: next.lead_id, reservation_token: next.reservation_token },
      }).then(({ error: capiError }) => {
        if (capiError) console.warn("Meta Conversions API Lead event was not sent", capiError.message);
      });
    }
    return next;
  }

  async function loadSlots() {
    const { data, error } = await supabase.rpc("list_open_slots", { p_service_slug: SERVICE });
    if (error) { setSlots([]); setNotice("Não foi possível consultar a agenda agora. Fale com a equipe pelo WhatsApp."); }
    else setSlots(((data ?? []) as Slot[]).slice(0, 8));
  }

  async function submitContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    if (city.length < 2) { setNotice("Informe sua cidade para continuar."); return; }
    if (!isValidBrazilianWhatsapp(phone)) { setPhoneTouched(true); phoneRef.current?.focus(); return; }
    setLoading(true); setNotice("");
    if (!await saveLead()) { setNotice("Não conseguimos registrar seus dados agora. Confira os dados e tente novamente."); setLoading(false); return; }
    setStep(7);
    await loadSlots();
    setLoading(false);
  }

  async function reserve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || loading) return;
    if (!isValidCpf(cpf)) { setNotice(INVALID_CPF_MESSAGE); return; }
    setLoading(true); setNotice("");
    const session = await saveLead(true);
    if (!session) { setNotice("Não foi possível validar seus dados. Confira o e-mail e tente novamente."); setLoading(false); return; }
    const { data, error } = await supabase.rpc("reserve_slot_secure", { p_lead_id: session.lead_id, p_reservation_token: session.reservation_token, p_slot_id: selected.slot_id });
    if (error || !data?.[0]) { setNotice("Este horário acabou de ficar indisponível. Escolha outra opção."); await loadSlots(); setSelected(null); setLoading(false); return; }
    const next = data[0] as Booking;
    setBooking(next); setStep(8);
    trackMetaEvent("Schedule", { content_name: next.service_name, content_ids: [SERVICE], content_type: "product", currency: "BRL", value: next.deposit_cents / 100 }, `booking-${next.booking_id}-schedule`);
    const { data: pixData, error: pixError } = await supabase.functions.invoke("create-pix", { body: { bookingToken: next.booking_token, cpf: cpfDigits(cpf) } });
    if (pixError || !pixData?.payment) setNotice(pixData?.error ?? "Sua vaga foi separada, mas não foi possível gerar o Pix agora.");
    else {
      setPix(pixData.payment as Pix);
      trackMetaEvent("InitiateCheckout", { content_name: next.service_name, content_ids: [SERVICE], content_type: "product", currency: "BRL", value: next.deposit_cents / 100 });
    }
    setLoading(false);
  }

  useEffect(() => {
    if (!booking?.booking_token || paid) return;
    const timer = window.setInterval(async () => {
      const { data } = await supabase.rpc("get_booking_public_status", { p_booking_token: booking.booking_token });
      if (data?.[0]?.booking_status === "confirmed") {
        setPaid(true);
        if (trackedPurchase.current !== booking.booking_id) {
          trackedPurchase.current = booking.booking_id;
          trackMetaEvent("Purchase", { content_name: booking.service_name, content_ids: [SERVICE], content_type: "product", currency: "BRL", value: booking.deposit_cents / 100 }, `booking-${booking.booking_id}-purchase`);
        }
        window.clearInterval(timer);
      }
      if (data?.[0]?.booking_status === "expired") { setNotice("O prazo do Pix terminou e o horário foi liberado."); window.clearInterval(timer); }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [booking, paid]);

  async function copyPix() {
    if (!pix?.pix_copy_paste) return;
    await navigator.clipboard.writeText(pix.pix_copy_paste);
    setNotice("Código Pix copiado.");
  }

  const regionButton = (region: string) => (
    <button type="button" key={region} className={selectedRegions.includes(region) ? s.selected : ""} aria-pressed={selectedRegions.includes(region)} onClick={() => toggleRegion(region)}>
      <span>{region}</span><i>{selectedRegions.includes(region) ? "✓" : "+"}</i>
    </button>
  );

  return <main ref={rootRef} className={`${s.page} ${b.landing} ${b.mh}`}>
    <div className={`${b.bar} ${b.barFirst}`} aria-hidden="true"><span ref={barRef} /></div>
    <header className={`${s.header} ${b.headerBar}`}>
      <a href="#inicio" aria-label="PS Estética, início"><Image src="/ps-estetica-logo-oficial.png" width={246} height={80} alt="PS Estética Avançada" priority /></a>
      <a className={s.headerCta} href={whatsapp} target="_blank" rel="noreferrer">Falar com a equipe</a>
    </header>

    <section className={b.hero} id="inicio">
      <div className={b.heroGrid}>
        <div className={`${b.heroCopy} ${b.heroIn}`}>
          <p className={b.kicker}>Mega Hair em São Bernardo do Campo • PS Estética</p>
          <h1>Pare de esperar o cabelo crescer. <em>Tenha o comprimento e o volume que você quer.</em></h1>
          <p className={b.heroText}>Mega Hair com cor e textura combinadas ao seu fio, para ninguém perceber onde começa a mecha. Responda 5 perguntas, escolha o horário e garanta a sua avaliação: o sinal é descontado do procedimento.</p>
          {cta(true, false, true)}
          <a className={b.wa} href={whatsapp} target="_blank" rel="noreferrer">Prefere falar direto com a equipe? Chame no WhatsApp</a>
          <ul className={b.proofRow}><li><b>3</b>resultados reais de clientes</li><li><b>100%</b>planejado para o seu fio</li><li><b>Sinal</b>descontado do procedimento</li></ul>
        </div>
        <figure className={`${b.arch} ${b.panelIn}`}>
          <div className={b.archInner}>
            <video src="/mega-hair/hero.mp4" poster="/mega-hair/hero.jpg" autoPlay muted loop playsInline preload="auto" aria-label="Vídeo real: cliente da PS Estética mostrando o cabelo longo depois do Mega Hair" />
          </div>
          <span className={b.realTag}>Resultado real • cliente PS</span>
          <figcaption className={b.archCard}><p><span className={b.liveDot} />Agenda aberta para avaliação</p><strong>Reserve online</strong><small>Técnica, quantidade, cor e valor definidos na avaliação presencial.</small></figcaption>
        </figure>
      </div>
    </section>

    <section className={b.strip} aria-label="Por que começar pela avaliação"><ul><li>Avaliação do seu fio antes de tudo</li><li>Cor e textura combinadas ao seu cabelo</li><li>Acabamento pensado para parecer natural</li><li>Atendimento em São Bernardo do Campo</li></ul></section>

    <section className={b.sec} id="resultados">
      <div className={b.head} data-reveal><p className={b.kicker}>Resultados reais</p><h2 className={b.title}>Antes e depois de <em>clientes da PS Estética</em></h2><p className={b.p}>Fotos e vídeos reais, feitos na clínica. Cada resultado foi planejado para o cabelo de cada cliente.</p></div>
      <div className={b.results}>
        {results.map((item) => (
          <article className={b.result} key={item.n} data-reveal>
            <div className={b.pair}>
              <figure className={b.media}><Image src={`/mega-hair/antes-${item.n}.jpg`} alt={`Antes: ${item.before}`} fill sizes="(max-width: 900px) 45vw, 200px" /><figcaption>Antes</figcaption></figure>
              <figure className={`${b.media} ${b.mediaAfter}`}><video src={`/mega-hair/depois-${item.n}.mp4`} poster={`/mega-hair/depois-${item.n}.jpg`} autoPlay muted loop playsInline preload="none" aria-label={`Depois: ${item.after}`} /><figcaption>Depois</figcaption></figure>
            </div>
            <div className={b.resultBody}><h3>{item.title}</h3><p>{item.text}</p></div>
          </article>
        ))}
      </div>
      <p className={b.resultsNote} data-reveal>Resultados reais de clientes da PS Estética. O resultado varia conforme o tipo, o comprimento e a saúde do seu cabelo, e a técnica indicada na avaliação.</p>
      <div className={b.after}>{cta(false)}</div>
    </section>

    <div className={b.band}><section className={b.sec}><div className={`${b.split} ${b.mediaLeft}`}>
      <figure className={b.frame} data-reveal>
        <Image src="/mega-hair/antes-1.jpg" alt="Cabelo na altura dos ombros, com pontas finas, antes do Mega Hair" fill sizes="(max-width: 900px) 100vw, 480px" style={{ objectPosition: "50% 30%" }} />
        <span className={b.tag}>Antes • cliente real</span>
      </figure>
      <div className={b.copy}>
        <div data-reveal><p className={b.kicker}>Reconhecimento</p><h2 className={b.title}>Você se olha no espelho e <em>sente isso?</em></h2></div>
        <ol className={b.nums}>
          <li data-reveal><span>01</span><div>O cabelo não passa do ombro, por mais que você espere ele crescer.</div></li>
          <li data-reveal><span>02</span><div>Os fios são finos e as pontas ficam ralas, sem volume nenhum.</div></li>
          <li data-reveal><span>03</span><div>Química, descoloração ou chapinha deixaram o comprimento quebrado.</div></li>
          <li data-reveal><span>04</span><div>Você quer mega hair, mas tem medo de ficar aparente, pesado ou de estragar o seu cabelo.</div></li>
        </ol>
        <p className={b.lead} data-reveal>Se você se reconheceu e não quer passar mais um ano esperando, o próximo passo é a avaliação do seu fio. É nela que a gente define a técnica, a quantidade de mechas e o valor do seu Mega Hair.</p>
        {cta(false)}
      </div>
    </div></section></div>

    <section className={`${b.dark} ${b.onDark}`}><div className={b.sec}>
      <div className={b.head} data-reveal><p className={b.kicker}>Nosso cuidado</p><h2 className={b.title}>Como a PS Estética planeja <em>o seu Mega Hair</em></h2><p className={b.p}>Mega Hair bonito é o que ninguém percebe que é Mega Hair. Por isso, aqui o planejamento vem antes da aplicação, e não depois do arrependimento.</p></div>
      <ol className={b.pillars}>
        <li data-reveal><span>01</span><h3>Avaliação do fio</h3><p>Olhamos a saúde do seu cabelo e do couro cabeludo, o comprimento atual e o resultado que você quer.</p></li>
        <li data-reveal><span>02</span><h3>Técnica indicada</h3><p>A técnica e a quantidade de mechas são escolhidas para o seu tipo de fio, sem protocolo genérico.</p></li>
        <li data-reveal><span>03</span><h3>Cor e textura</h3><p>As mechas são combinadas com o tom e a textura do seu cabelo para o acabamento ficar natural.</p></li>
        <li data-reveal><span>04</span><h3>Manutenção orientada</h3><p>Você sai sabendo como lavar, pentear e cuidar, e quando voltar para a manutenção.</p></li>
      </ol>
    </div></section>

    <section className={b.sec}><div className={`${b.split} ${b.mediaRight}`}>
      <div className={b.copy}>
        <div data-reveal><p className={b.kicker}>Para quem</p><h2 className={b.title}>O Mega Hair faz sentido <em>para você?</em></h2></div>
        <div className={b.stack}>
          <div className={`${b.col} ${b.yes}`} data-reveal><h3>É para você se</h3><ul><li>Já decidiu que quer Mega Hair e agora quer escolher bem onde fazer.</li><li>Quer comprimento e volume sem esperar anos o cabelo crescer.</li><li>Entende que é um investimento no seu cabelo, com manutenção periódica.</li><li>Pode vir a uma avaliação presencial em São Bernardo do Campo.</li></ul></div>
          <div className={`${b.col} ${b.no}`} data-reveal><h3>Talvez ainda não seja o momento se</h3><ul><li>Você está só pesquisando, sem planos de fazer nos próximos meses.</li><li>Procura o Mega Hair mais barato, sem avaliação do fio.</li><li>Está com queda intensa, falhas ou couro cabeludo em tratamento: fale com a equipe antes.</li></ul></div>
        </div>
        <p className={b.note} data-reveal>Por isso a avaliação do fio e do couro cabeludo vem antes de qualquer aplicação.</p>
      </div>
      <figure className={b.frame} data-reveal>
        <video src="/mega-hair/depois-3.mp4" poster="/mega-hair/depois-3.jpg" autoPlay muted loop playsInline preload="none" aria-label="Vídeo real: cliente mostrando o cabelo longo e com movimento depois do Mega Hair" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        <span className={b.tag}>Depois • cliente real</span>
      </figure>
    </div></section>

    <div className={b.band}><section className={b.sec}>
      <div className={b.head} data-reveal><p className={b.kicker}>Passo a passo</p><h2 className={b.title}>Do primeiro clique ao seu <em>Mega Hair</em></h2></div>
      <ol className={b.steps}>
        <li data-reveal><span>1</span><div><h3>Responda o quiz</h3><p>5 perguntas, menos de 1 minuto.</p></div></li>
        <li data-reveal><span>2</span><div><h3>Veja a indicação inicial</h3><p>Na hora, com base nas suas respostas.</p></div></li>
        <li data-reveal><span>3</span><div><h3>Garanta o seu horário</h3><p>Escolha o dia e reserve com o sinal, que é descontado do seu Mega Hair.</p></div></li>
        <li data-reveal><span>4</span><div><h3>Faça a avaliação</h3><p>A equipe analisa o seu fio, define a técnica, a quantidade e a cor das mechas e passa o valor exato.</p></div></li>
        <li data-reveal><span>5</span><div><h3>Saia com o cabelo que queria</h3><p>A aplicação acontece no horário combinado, com as orientações de manutenção.</p></div></li>
      </ol>
      <div className={`${b.after} ${b.afterSteps}`}>{cta(false)}</div>
    </section></div>

    <section className={b.sec}><div className={b.faqSplit}>
      <div className={b.faqAside} data-reveal><p className={b.kicker}>Dúvidas</p><h2 className={b.title}>Perguntas frequentes sobre <em>Mega Hair</em></h2>{cta(false)}</div>
      <div className={`${s.faqList} ${b.faqx}`}>{faq.map(([q, a]) => <details key={q} data-reveal><summary>{q}</summary><p>{a}</p></details>)}</div>
    </div></section>

    <section className={b.closingMh}>
      <video src="/mega-hair/depois-1.mp4" autoPlay muted loop playsInline preload="none" aria-hidden="true" />
      <p className={b.kicker} data-reveal style={{ justifyContent: "center", color: "var(--champ)" }}>Sua avaliação</p>
      <h2 data-reveal>Pronta para parar de esperar <em>o cabelo crescer?</em></h2>
      <p data-reveal>Responda 5 perguntas, escolha o horário e garanta a sua avaliação. O sinal é descontado do procedimento.</p>
      {cta(true, true)}
      <a className={b.wa} href={whatsapp} target="_blank" rel="noreferrer">Prefere falar direto com a equipe? Chame no WhatsApp</a>
    </section>

    <section className={`${s.quizSection} ${b.quizFirst}`} id="diagnostico" ref={quizSectionRef}>
      <div className={s.quizIntro}><p className={s.eyebrow}>Seu quiz de Mega Hair</p><h2>Responda e reserve o seu horário.</h2><p>Leva cerca de um minuto. No final, você escolhe o dia da avaliação e garante a vaga.</p></div>
      <div className={`${s.quizCard} ${b.cardTop}`} ref={cardRef} aria-live="polite">
        <div className={s.quizTop}><span>{step === 0 ? "Pronto para começar" : step <= 5 ? `Pergunta ${step} de 5` : step === 6 ? "Seus dados" : step === 7 ? "Indicação e agenda" : "Pré-reserva"}</span><b>{progress}%</b></div><div className={s.progress}><span style={{ width: `${progress}%` }} /></div>
        <div key={step} className={b.stepIn}>
        {step === 0 && <div className={s.quizBody}><p className={s.quizKicker}>5 perguntas • menos de 1 minuto</p><h3>Vamos montar o seu Mega Hair</h3><p className={s.quizText}>No final, você vê a indicação inicial e escolhe o horário da avaliação. O sinal é descontado do procedimento.</p><ol className={b.preview}><li><span>1</span>O que te incomoda no cabelo hoje</li><li><span>2</span>Se você já usou mega hair</li><li><span>3</span>O resultado que você quer</li><li><span>4</span>Quando você quer fazer</li><li><span>5</span>Sua cidade</li></ol><button className={s.primary} onClick={start}>Começar o quiz <span>›</span></button><p className={s.cardTrust}>Sem diagnóstico automático. Você será avaliado individualmente.</p></div>}
        {step === 1 && <div className={`${s.quizBody} ${s.regionsStep}`}><p className={s.quizKicker}>Vamos começar pelo seu objetivo</p><h3>O que mais te incomoda no seu cabelo hoje?</h3><p className={s.quizText}>Escolha quantas quiser.</p><div className={s.options}>{regions.map((region, index) => (index < primaryRegionCount || moreRegionsOpen) && regionButton(region))}</div>{!moreRegionsOpen && <button type="button" className={s.moreRegions} aria-expanded="false" onClick={() => setShowMoreRegions(true)}>Ver mais opções <span aria-hidden="true">+</span></button>}<div className={s.regionsAction}><button type="button" className={s.primary} disabled={selectedRegions.length === 0} onClick={() => setStep(2)}>{selectedRegions.length === 0 ? "Escolha uma opção" : `Continuar • ${selectedRegions.length} ${selectedRegions.length === 1 ? "opção" : "opções"}`} <span>›</span></button></div></div>}
        {current && <div className={s.quizBody}><p className={s.quizKicker}>{current.eyebrow}</p><h3>{current.title}</h3><div className={s.options}>{current.options.map((option) => <button key={option} className={answers[current.key] === option ? s.selected : ""} onClick={() => choose(option)}><span>{option}</span><i>›</i></button>)}</div><button className={s.back} onClick={() => setStep((step - 1) as Step)}>Voltar</button></div>}
        {step === 5 && <div className={s.quizBody}><p className={s.quizKicker}>Localização do atendimento</p><h3>Você está em São Bernardo do Campo ou região?</h3><p className={s.quizText}>Essa informação ajuda a equipe a priorizar a melhor forma de atendimento.</p><div className={s.options}>{cityOptions.map((option) => <button key={option} className={cityChoice === option ? s.selected : ""} onClick={() => { setCityChoice(option); setLead(null); setNotice(""); if (option !== "Outra cidade") window.setTimeout(() => setStep(6), 140); }}><span>{option}</span><i>›</i></button>)}</div>{cityChoice === "Outra cidade" && <div className={s.contactForm}><label>Qual cidade?<input required minLength={2} maxLength={120} value={otherCity} onChange={(event) => { setOtherCity(event.target.value); setLead(null); }} placeholder="Digite sua cidade" autoComplete="address-level2" /></label><button type="button" className={s.primary} disabled={otherCity.trim().length < 2} onClick={() => setStep(6)}>Continuar <span>›</span></button></div>}<button className={s.back} onClick={() => setStep(4)}>Voltar</button></div>}
        {step === 6 && <form className={`${s.quizBody} ${s.contactForm}`} onSubmit={submitContact}><p className={s.quizKicker}>Sua indicação inicial está quase pronta</p><h3>Deixe seu nome e WhatsApp para ver a indicação.</h3><p className={s.quizText}>Você também poderá escolher um horário para a avaliação na PS Estética.</p><label>Nome<input required value={name} onChange={(e) => { setName(e.target.value); setLead(null); }} autoComplete="name" enterKeyHint="next" placeholder="Como podemos chamar você?" minLength={2} /></label><label>WhatsApp<input ref={phoneRef} type="tel" value={phone} onChange={(e) => { setPhone(maskWhatsappInput(e.target.value)); setLead(null); setNotice(""); }} onBlur={() => { if (phone) setPhoneTouched(true); }} autoComplete="tel-national" inputMode="numeric" enterKeyHint="send" placeholder="(11) 90000-0000" aria-invalid={phoneError} aria-describedby={phoneError ? "megahair-phone-error" : undefined} />{phoneError && <small id="megahair-phone-error" className={s.fieldError} role="alert">{SHORT_INVALID_WHATSAPP_MESSAGE}</small>}</label><button className={s.primary} disabled={loading} type="submit">{loading ? "Preparando sua indicação…" : "Ver minha indicação"} <span>›</span></button>{notice && <p className={s.notice}>{notice}</p>}<button className={s.back} type="button" onClick={() => setStep(5)}>Voltar</button><small className={s.privacy}>Seus dados serão usados apenas para o atendimento da PS Estética.</small></form>}
        {step === 7 && <div className={s.quizBody}><h3>Sua indicação inicial</h3><p className={s.resultText}>Pelas suas respostas, o próximo passo é a avaliação presencial. Nela a equipe define a técnica, a quantidade e a cor das mechas e passa o valor exato do seu Mega Hair.</p><div className={s.answerSummary}><span>O que você busca</span><strong>{answers.goal}</strong></div><div className={b.resultActions}><button type="button" className={s.primary} onClick={() => document.getElementById("horarios")?.scrollIntoView({ behavior: "smooth", block: "start" })}>Escolher meu horário <span>›</span></button><a className={s.whatsapp} href={whatsapp} target="_blank" rel="noreferrer">Falar com a equipe no WhatsApp</a></div><div className={`${s.scheduleHead} ${b.anchorTop}`} id="horarios"><p className={s.quizKicker}>Garanta a sua vaga</p><h4>Escolha o horário da sua avaliação</h4></div>{loading && <p className={s.notice}>Consultando a agenda…</p>}{!loading && slots.length > 0 && <div className={s.slots}>{slots.map((slot) => <button key={slot.slot_id} onClick={() => { setSelected(slot); setNotice(""); }} className={selected?.slot_id === slot.slot_id ? s.selectedSlot : ""}><span><small>{selected?.slot_id === slot.slot_id ? "Selecionado" : "Disponível"}</small>{formatSlot(slot.starts_at)}</span><i>{selected?.slot_id === slot.slot_id ? "✓" : "›"}</i></button>)}</div>}{!loading && slots.length === 0 && <div className={s.empty}><b>Não encontrou um horário?</b><p>A equipe pode consultar outras possibilidades para você.</p><a href={whatsapp} target="_blank" rel="noreferrer">Falar pelo WhatsApp</a></div>}{selected && <form className={s.reserveBox} onSubmit={reserve}><div><small>Horário escolhido</small><b>{formatSlot(selected.starts_at)}</b></div><label>E-mail para receber a confirmação<input required type="email" value={email} onChange={(e) => { setEmail(e.target.value); setNotice(""); }} autoComplete="email" placeholder="voce@exemplo.com" /></label><label>CPF para gerar o Pix<input required inputMode="numeric" autoComplete="off" maxLength={14} value={cpf} onChange={(event) => { setCpf(formatCpf(event.target.value)); setNotice(""); }} placeholder="000.000.000-00" /></label><button className={s.primary} disabled={loading} type="submit">{loading ? "Criando pré-reserva…" : "Pré-reservar este horário"} <span>›</span></button></form>}{!loading && slots.length > 0 && <a className={s.whatsapp} href={whatsapp} target="_blank" rel="noreferrer">Prefiro falar com a equipe no WhatsApp</a>}{notice && <p className={s.notice}>{notice}</p>}</div>}
        {step === 8 && booking && <div className={s.quizBody}><p className={s.resultLabel}>Horário separado para você</p><h3>{formatSlot(booking.starts_at)}</h3><p className={s.quizText}>A pré-reserva é confirmada após o pagamento do sinal. O valor será descontado do atendimento.</p>{paid && <p className={s.success}>Pagamento confirmado. Seu horário está garantido.</p>}{!paid && pix?.qr_code_base64 && <div className={s.pixBox}><div><small>Sinal da avaliação</small><strong>{new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(booking.deposit_cents / 100)}</strong><p>Escaneie o QR Code ou copie o código Pix.</p>{pix.pix_copy_paste && <button type="button" onClick={copyPix}>Copiar código Pix</button>}</div><Image unoptimized src={`data:image/png;base64,${pix.qr_code_base64}`} width={140} height={140} alt="QR Code para pagamento Pix" /></div>}{notice && <p className={s.notice}>{notice}</p>}<a className={s.whatsapp} href={whatsapp} target="_blank" rel="noreferrer">Falar com a equipe no WhatsApp</a></div>}
        </div>
      </div>
    </section>
    <footer className={`${s.footer} ${b.footerPad}`}><Image src="/ps-estetica-logo-oficial.png" width={246} height={80} alt="PS Estética" /><p>São Bernardo do Campo • ABC Paulista</p><small>O conteúdo desta página é informativo. A indicação da técnica depende de avaliação individual do fio e do couro cabeludo, e os resultados variam de pessoa para pessoa.</small><small className={b.credit}>Fotos e vídeos de resultados reais de clientes da PS Estética.</small>{/* TODO RESPONSÁVEL TÉCNICO no rodapé: "Responsável técnico: [[nome, registro profissional e RQE, se houver]]". Não renderizar sem o dado. */}</footer>
    <div className={`${b.sticky} ${stickyVisible ? b.stickyOn : ""}`} aria-hidden={!stickyVisible}><button type="button" className={s.primary} tabIndex={stickyVisible ? 0 : -1} onClick={goToQuiz}>{CTA_TEXT} <span>›</span></button></div>
  </main>;
}
