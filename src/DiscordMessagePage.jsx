import { useEffect, useState } from "react";
import { doc, getDocFromServer, getFirestore, onSnapshot, runTransaction, serverTimestamp, setDoc } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";
import { DEFAULT_DISCORD_TEMPLATE, exampleReminder, makeDiscordMessage, normalizeDiscordTemplate } from "../discord-message.mjs";

function PreviewImage({ url, alt, className }) {
  const [failed, setFailed] = useState(false);
  return failed ? <small className={className}>Não foi possível carregar: {alt}.</small>
    : <img className={className} src={url} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

import { previewWaitMs } from "./discordDesignerAccess.js";

export default function DiscordMessagePage({ companyId, userId }) {
  const [draft, setDraft] = useState(DEFAULT_DISCORD_TEMPLATE);
  const [ready, setReady] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [request, setRequest] = useState(null);
  const [busy, setBusy] = useState("");
  const [loadMedia, setLoadMedia] = useState(false);
  const [message, setMessage] = useState("");
  const [, tick] = useState(0);
  const pending = ["queued", "sending"].includes(request?.status);
  const waitMs = previewWaitMs(request);
  const expired = pending && waitMs === 0;
  const reference = name => doc(getFirestore(firebaseApp), "companies", companyId, "discordReminderMessage", name);

  useEffect(() => {
    let active = true;
    getDocFromServer(reference("template")).then(snapshot => {
      if (!active) return;
      if (snapshot.exists()) setDraft(normalizeDiscordTemplate(snapshot.data()));
      setReady(true);
    }).catch(() => { if (active) setMessage("Não foi possível carregar o modelo. Confira as regras do Firestore."); });
    const unsubscribe = onSnapshot(reference("preview"), snapshot => {
      if (active) { setRequest(snapshot.data({ serverTimestamps: "estimate" }) || null); setPreviewReady(true); }
    }, () => { if (active) setMessage("Não foi possível consultar o status do teste."); });
    const timer = window.setInterval(() => tick(current => current + 1), 1000);
    return () => { active = false; unsubscribe(); window.clearInterval(timer); };
  }, [companyId]);

  async function apply(kind) {
    if (!ready || busy || (kind === "preview" && (!previewReady || waitMs > 0))) return;
    setBusy(kind);
    setMessage("");
    try {
      const template = normalizeDiscordTemplate(draft);
      if (kind === "template") {
        await setDoc(reference("template"), template);
        setDraft(template);
        setMessage("Modelo salvo. A simulação dos clientes não foi alterada.");
      } else {
        const ref = reference("preview");
        await runTransaction(getFirestore(firebaseApp), async transaction => {
          const current = (await transaction.get(ref)).data();
          if (previewWaitMs(current) > 0) throw Error("O teste anterior ainda está em andamento.");
          transaction.set(ref, { id: crypto.randomUUID(), status: "queued", template, requestedBy: userId, requestedAt: serverTimestamp() });
        });
        setMessage("Teste solicitado. O bot enviará somente para a conta de teste configurada.");
      }
    } catch (error) {
      setMessage(error.code === "permission-denied" ? "O acesso ao editor é exclusivo da conta deivsoares. Se estiver nela, confira se publicou as regras mais recentes."
        : error.message || "Não foi possível concluir a ação.");
    } finally { setBusy(""); }
  }

  const field = name => event => setDraft(current => ({ ...current, [name]: event.target.value }));
  const mediaField = name => event => { setLoadMedia(false); field(name)(event); };
  let display = null, validationMessage = "";
  if (ready) {
    try { display = makeDiscordMessage(draft, exampleReminder); }
    catch (error) { validationMessage = error.message; }
  }
  const embed = display?.embeds?.[0];
  const status = request && (expired ? "O teste expirou sem confirmação. Confira se a ponte e o bot estão atualizados e online."
    : ({ queued: "Teste na fila.", sending: "Bot enviando o teste.", sent: "Discord confirmou o envio da DM de teste.",
      "dm-blocked": "O Discord não permitiu enviar a DM para a conta de teste.",
      "image-failed": "Não foi possível baixar uma das imagens. Confira se o link abre diretamente um PNG, JPG, GIF ou WebP público de até 3 MB.", failed: "Envio não confirmado. Confira sua DM antes de tentar de novo." })[request.status]);

  return <>
    <header className="page-heading"><div><h1>Mensagens do Discord</h1><p>Personalize os lembretes de vencimento. Você pode testar o rascunho antes de salvar.</p></div></header>
    <div className="discord-designer">
      <form className="panel discord-designer-card" onSubmit={event => { event.preventDefault(); void apply("template"); }}>
        <div className="form-field"><label htmlFor="discord-template-format">Formato</label>
          <select id="discord-template-format" value={draft.format} onChange={field("format")} disabled={!ready || !!busy}>
            <option value="text">Texto simples</option><option value="embed">Embed</option>
          </select></div>
        {draft.format === "embed" && <div className="form-field"><label htmlFor="discord-template-title">Título</label>
          <input id="discord-template-title" value={draft.title} maxLength={120} onChange={field("title")} disabled={!ready || !!busy} /></div>}
        <div className="form-field"><label htmlFor="discord-template-text">Texto da mensagem</label>
          <textarea id="discord-template-text" rows={7} maxLength={1700} value={draft.text} onChange={field("text")} disabled={!ready || !!busy} />
          <small>{"Use {{data_vencimento}} para inserir a data e {{quando_vence}} para mostrar “hoje” ou “em três dias”."}</small></div>
        {draft.format === "embed" && <>
          <div className="form-field"><label htmlFor="discord-template-color">Cor lateral</label>
            <input id="discord-template-color" type="color" value={draft.color} onChange={field("color")} disabled={!ready || !!busy} /></div>
          <div className="form-field"><label htmlFor="discord-template-thumb">URL da thumbnail (opcional)</label>
            <input id="discord-template-thumb" type="url" placeholder="https://exemplo.com/thumbnail.png" autoComplete="off" maxLength={2048}
              value={draft.thumbnailUrl || ""} onChange={mediaField("thumbnailUrl")} disabled={!ready || !!busy} />
            <small>Imagem pequena no canto superior direito da embed.</small></div>
          <div className="form-field"><label htmlFor="discord-template-banner">URL da imagem / banner (opcional)</label>
            <input id="discord-template-banner" type="url" placeholder="https://exemplo.com/banner.png" autoComplete="off" maxLength={2048}
              value={draft.imageUrl || ""} onChange={mediaField("imageUrl")} disabled={!ready || !!busy} />
            <small>Imagem maior abaixo do texto. Use um link direto e público em HTTPS.</small></div>
          <div className="form-field"><label htmlFor="discord-template-footer">Rodapé (opcional)</label>
            <input id="discord-template-footer" value={draft.footer} maxLength={120} onChange={field("footer")} disabled={!ready || !!busy} /></div>
        </>}
        <div className="row-actions">
          <button className="button button-primary" type="submit" disabled={!display || !!busy}>{busy === "template" ? "Salvando…" : "Salvar modelo"}</button>
          <button className="button button-secondary" type="button" onClick={() => void apply("preview")}
            disabled={!display || !!busy || !previewReady || waitMs > 0}>{busy === "preview" ? "Solicitando…" : waitMs > 0 ? "Teste em andamento (" + Math.ceil(waitMs / 1000) + " s)" : "Enviar teste para mim"}</button>
        </div>
        {message && <p role="status">{message}</p>}
        {status && <small role="status">{status}</small>}
      </form>
      <section className="panel discord-designer-card" aria-label="Prévia da mensagem">
        <h2>Prévia da mensagem</h2><p>Exemplo com data fictícia. O teste não usa dados de clientes.</p>
        {!ready ? <p>Carregando modelo…</p> : !display ? <p>Preencha os campos do modelo para ver a prévia.</p>
          : embed ? <div className="discord-embed-preview" style={{ borderLeftColor: draft.color }}>
            <div className="discord-embed-preview-top">
              <div><strong>{embed.title}</strong><span>{embed.description}</span></div>
              {loadMedia && embed.thumbnail && <PreviewImage key={embed.thumbnail.url} url={embed.thumbnail.url} alt="Thumbnail" className="discord-embed-preview-thumb" />}
            </div>
            {loadMedia && embed.image && <PreviewImage key={embed.image.url} url={embed.image.url} alt="Banner" className="discord-embed-preview-banner" />}
            {embed.footer && <small>{embed.footer.text}</small>}
          </div> : <div className="discord-text-preview">{display.content}</div>}
        {validationMessage && <small role="status">{validationMessage}</small>}
        {embed && (embed.thumbnail || embed.image) && !loadMedia && <div>
          <button className="button button-secondary" type="button" onClick={() => setLoadMedia(true)}>Carregar imagens na prévia</button>
        </div>}
      </section>
    </div>
  </>;
}
