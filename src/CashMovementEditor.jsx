import { useEffect, useRef, useState } from "react";
import { PaymentProofField } from "./PaymentProof.jsx";
import { cashCategories, cashMovementDate, todayCashKey } from "./cashLedger.js";

export function CashMovementEditor({ entry, clients, onSave, onClose }) {
  const [type, setType] = useState(entry?.type || "income");
  const [category, setCategory] = useState(entry?.category || "Outros");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const formRef = useRef(null);
  const fixed = entry?.clientId && entry.revenueKind === "fixed";
  const linked = Boolean(entry?.clientId);
  const mayLink = !linked && type === "income" && category === "Mensalidade";
  const categories = [...new Set([...cashCategories, ...(entry?.category ? [entry.category] : [])])];
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(formRef.current));
    setBusy(true); setNotice("");
    try {
      await onSave(entry, {...fields,type,category});
      if (onClose) onClose();
      else { formRef.current.reset(); setType("income"); setCategory("Outros"); setNotice("Lançamento registrado."); }
    } catch (error) { setNotice(error.message || "Não foi possível salvar o lançamento."); }
    finally { setBusy(false); }
  }
  return <form ref={formRef} onSubmit={submit}>
    <div className="dialog-fields">
      <label className="form-field full">Descrição<input name="description" defaultValue={entry?.description} required maxLength={180} readOnly={Boolean(fixed)} /></label>
      <label className="form-field">Tipo<select value={type} onChange={event => setType(event.target.value)} disabled={linked || busy}>
        <option value="income">Entrada recebida</option><option value="expense">Gasto pago</option>
      </select></label>
      <label className="form-field">Categoria<select value={category} onChange={event => setCategory(event.target.value)} disabled={linked || busy}>
        {categories.map(item => <option key={item}>{item}</option>)}
      </select></label>
      <label className="form-field">Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={entry?.amount}
        required readOnly={Boolean(fixed)} /></label>
      <label className="form-field">Data do {type === "income" ? "recebimento" : "pagamento"}<input name="date" type="date"
        defaultValue={entry ? cashMovementDate(entry) : todayCashKey()} max={todayCashKey()} required /></label>
      {type === "income" && <PaymentProofField value={entry?.paymentProofUrl} disabled={busy} />}
      {mayLink && <label className="form-field full">Cliente no relatório<select name="reportClientId" defaultValue={entry?.reportClientId || ""}>
        <option value="">Sem cliente vinculado</option>
        {clients.map(client => <option key={client.id} value={client.id}>{[client.name, client.company !== client.name ? client.company : ""].filter(Boolean).join(" · ")}</option>)}
      </select></label>}
    </div>
    {fixed && <p className="security-note">O valor e a descrição da entrada fixa são definidos no contrato.</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="dialog-actions"><button className="button button-primary" disabled={busy} type="submit">{busy ? "Salvando..." : "Salvar lançamento"}</button></div>
  </form>;
}

export function CashMovementDialog({ entry, clients, onSave, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    const el=dialog.current; el?.showModal();
    return () => { if (el?.open) el.close(); };
  }, []);
  return <dialog className="app-dialog" ref={dialog} aria-labelledby="cash-edit-title" onCancel={onClose}>
    <div className="dialog-card">
      <div className="dialog-heading"><h2 id="cash-edit-title">Editar lançamento</h2><button className="icon-button dialog-close" type="button" aria-label="Fechar" onClick={onClose}>×</button></div>
      <CashMovementEditor entry={entry} clients={clients} onSave={onSave} onClose={onClose} />
    </div>
  </dialog>;
}
