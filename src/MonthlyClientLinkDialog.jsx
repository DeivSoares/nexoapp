import { useEffect, useMemo, useRef, useState } from "react";
import { formatCurrency, formatShortDate } from "./data.js";

export function MonthlyClientLinkDialog({ entry, clients, onClose, onSave }) {
  const dialog = useRef(null);
  const [clientId, setClientId] = useState(entry.reportClientId || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const choices = useMemo(() => clients.map(client => ({
    id: client.id,
    label: [client.name, client.company && client.company !== client.name ? client.company : ""].filter(Boolean).join(" · ") || "Cliente",
  })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR")), [clients]);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (!choices.some(client => client.id === clientId) || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave(entry, clientId);
      onClose();
    } catch (failure) {
      setError(failure.message || "Não foi possível salvar o vínculo.");
      setSaving(false);
    }
  }

  return <dialog className="app-dialog" ref={dialog} aria-labelledby="monthly-link-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
    onClick={event => { if (!saving && event.target === event.currentTarget) onClose(); }}>
    <form className="dialog-card" onSubmit={submit}>
      <div className="dialog-heading">
        <div><span className="eyebrow">FINANCEIRO</span><h2 id="monthly-link-title">Vincular cliente</h2></div>
        <button className="icon-button dialog-close" type="button" aria-label="Fechar" onClick={onClose} disabled={saving}>×</button>
      </div>
      <p className="security-note"><strong>{entry.description}</strong> · {formatCurrency(entry.amount)} · {formatShortDate(entry.date)}</p>
      <div className="dialog-fields">
        <div className="form-field full">
          <label htmlFor="monthly-link-client">Cliente</label>
          <select id="monthly-link-client" value={clientId} required disabled={saving || !choices.length}
            onChange={event => { setClientId(event.target.value); setError(""); }}>
            <option value="" disabled>{choices.length ? "Selecione um cliente" : "Nenhum cliente cadastrado"}</option>
            {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>
        </div>
      </div>
      <p className="security-note">O vínculo identifica o cliente no relatório. Não muda o lançamento nem envia cobrança.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button button-secondary" type="button" disabled={saving} onClick={onClose}>Cancelar</button>
        <button className="button button-primary" type="submit" disabled={saving || !choices.some(choice => choice.id === clientId)}>
          {saving ? "Salvando..." : "Salvar vínculo"}
        </button>
      </div>
    </form>
  </dialog>;
}
