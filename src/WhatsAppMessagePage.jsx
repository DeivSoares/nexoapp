import { useEffect, useState } from "react";
import { DEFAULT_WHATSAPP_TEMPLATE, EXAMPLE_WHATSAPP_CHARGE, WHATSAPP_FIELDS, WHATSAPP_TEMPLATE_LIMIT, renderWhatsAppMessage } from "./whatsAppMessage.js";
import { saveWhatsAppTemplate, subscribeWhatsAppTemplate } from "./whatsAppSettings.js";

export default function WhatsAppMessagePage({ companyId }) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => subscribeWhatsAppTemplate(companyId, setSaved, () => {
    setSaved(null);
    setNotice("Não foi possível carregar o modelo. Confira se as regras novas do Firestore foram publicadas.");
  }), [companyId]);

  const text = draft ?? saved ?? "";
  let preview = "", validation = "";
  if (saved !== null) {
    try { preview = renderWhatsAppMessage(text, EXAMPLE_WHATSAPP_CHARGE); }
    catch (error) { validation = error.message; }
  }

  async function submit(event) {
    event.preventDefault();
    if (!preview || busy || saved === null) return;
    setBusy(true);
    setNotice("");
    try {
      await saveWhatsAppTemplate(companyId, text);
      setSaved(text.trim());
      setDraft(null);
      setNotice("Modelo salvo. Os atalhos do Financeiro passarão a usar esse texto.");
    } catch {
      setNotice("Não foi possível salvar o modelo. Confira sua conexão e as permissões do Firestore.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header className="page-heading"><div><h1>Mensagens do WhatsApp</h1><p>Personalize a mensagem que o Financeiro deixa pronta para você enviar no WhatsApp.</p></div></header>
    <div className="discord-designer">
      <form className="panel discord-designer-card" onSubmit={submit}>
        <div className="form-field">
          <label htmlFor="whatsapp-template-text">Texto da mensagem</label>
          <textarea id="whatsapp-template-text" rows={9} maxLength={WHATSAPP_TEMPLATE_LIMIT} value={text}
            disabled={saved === null || busy} aria-describedby="whatsapp-template-fields"
            onChange={event => { setDraft(event.target.value); setNotice(""); }} />
          <small id="whatsapp-template-fields">Campos opcionais: {WHATSAPP_FIELDS.map(field => "{{" + field + "}}").join(", ")}.</small>
        </div>
        <div className="row-actions">
          <button className="button button-primary" type="submit" disabled={!preview || busy}>{busy ? "Salvando…" : "Salvar modelo"}</button>
          <button className="button button-secondary" type="button" disabled={saved === null || busy}
            onClick={() => { setDraft(DEFAULT_WHATSAPP_TEMPLATE); setNotice(""); }}>Usar texto padrão</button>
        </div>
        {notice && <p role="status">{notice}</p>}
        {validation && <small role="status">{validation}</small>}
      </form>
      <section className="panel discord-designer-card" aria-label="Prévia da mensagem">
        <h2>Prévia da mensagem</h2>
        <p>Exemplo com dados fictícios. Nenhuma mensagem é enviada pelo Ascend.</p>
        {preview ? <div className="discord-text-preview">{preview}</div>
          : <p>{saved === null && !notice ? "Carregando modelo…" : "Escreva uma mensagem válida para ver a prévia."}</p>}
      </section>
    </div>
  </>;
}
