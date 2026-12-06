import { useId } from "react";
import { normalizePaymentProofUrl } from "./paymentProof.js";

export function PaymentProofField({ value, disabled }) {
  const help = useId();
  return <label className="form-field full">Link do comprovante (opcional)
    <input name="paymentProofUrl" type="text" inputMode="url" spellCheck={false}
      autoComplete="off" maxLength={2048} defaultValue={value || ""} disabled={disabled}
      aria-describedby={help} placeholder="https://drive.google.com/file/d/…" />
    <small id={help}>Cole o link de um arquivo do Google Drive. Mantenha o acesso restrito no Drive.</small>
  </label>;
}

export function PaymentProofLink({ value }) {
  const url = normalizePaymentProofUrl(value);
  return url ? <small className="receipt-date"><a href={url} target="_blank" rel="noopener noreferrer">Ver comprovante</a></small> : null;
}
