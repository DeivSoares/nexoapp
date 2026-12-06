import { useEffect, useRef, useState } from "react";
import { PaymentProofField } from "./PaymentProof.jsx";
import { formatCurrency, formatShortDate, getDateInDays } from "./data.js";

export function ReceiveCollectionDialog({ entry, onClose, onSave, title = "Marcar como recebido", confirmLabel = "Confirmar recebimento", note = "A data define o mês do caixa. O lançamento e o vencimento continuam os mesmos." }) {
  const today = getDateInDays(0);
  const dialog = useRef(null);
  const [date, setDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (!date || date > today || saving) return;
    const paymentProofUrl = new FormData(event.currentTarget).get("paymentProofUrl");
    setSaving(true);
    setError("");
    try {
      await onSave(entry, date, paymentProofUrl);
      onClose();
    } catch (failure) {
      setError(failure.message || "Não foi possível registrar o pagamento.");
      setSaving(false);
    }
  }

  return <dialog className="app-dialog" ref={dialog} aria-labelledby="receive-collection-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
    onClick={event => { if (!saving && event.target === event.currentTarget) onClose(); }}>
    <form className="dialog-card" onSubmit={submit}>
      <div className="dialog-heading">
        <div><span className="eyebrow">FINANCEIRO</span><h2 id="receive-collection-title">{title}</h2></div>
        <button className="icon-button dialog-close" type="button" aria-label="Fechar" onClick={onClose} disabled={saving}>×</button>
      </div>
      <p className="security-note"><strong>{entry.description}</strong> · {formatCurrency(entry.amount)} · Vence em {formatShortDate(entry.date)}</p>
      <div className="dialog-fields"><div className="form-field full">
        <label htmlFor="collection-payment-date">Data em que o pagamento entrou</label>
        <input type="date" id="collection-payment-date" value={date} max={today} required disabled={saving}
          onChange={event => { setDate(event.target.value); setError(""); }} />
      </div><PaymentProofField disabled={saving} /></div>
      <p className="security-note">{note}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
        <button className="button button-primary" type="submit" disabled={saving || !date || date > today}>{saving ? "Salvando..." : confirmLabel}</button>
      </div>
    </form>
  </dialog>;
}
