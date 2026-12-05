import { useEffect, useId, useState } from "react";
import { deleteDoc, doc, getDocFromServer, getFirestore, serverTimestamp, setDoc } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";

export function DiscordReminderSettings({ companyId, clientId, userId }) {
  const [value, setValue] = useState("");
  const [consent, setConsent] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const ref = () => doc(getFirestore(firebaseApp), "companies", companyId, "discordReminderContacts", clientId);

  useEffect(() => {
    let active = true;
    getDocFromServer(ref()).then(snapshot => {
      if (!active) return;
      const saved = snapshot.data();
      if (saved) { setValue(saved.discordUserId); setConsent(true); setEnabled(true); }
      setReady(true);
    }).catch(() => { if (active) setMessage("Não foi possível consultar os lembretes. Confira se as regras da integração estão publicadas."); });
    return () => { active = false; };
  }, [companyId, clientId]);

  async function save(event) {
    event.preventDefault();
    if (!ready || busy || !consent || !/^[1-9]\d{16,19}$/.test(value.trim())) {
      setMessage("Informe o ID numérico do Discord e confirme a autorização do cliente.");
      return;
    }
    setBusy(true);
    try {
      await setDoc(ref(), { discordUserId: value.trim(), enabled: true, recordedBy: userId, recordedAt: serverTimestamp() });
      setEnabled(true);
      setMessage("Autorização registrada. O cliente não precisa usar nenhum comando.");
    } catch { setMessage("Não foi possível salvar a autorização."); }
    finally { setBusy(false); }
  }

  async function disable() {
    setBusy(true);
    try {
      await deleteDoc(ref());
      setEnabled(false);
      setConsent(false);
      setMessage("Lembretes desativados para este cliente.");
    } catch { setMessage("Não foi possível desativar. Tente novamente."); }
    finally { setBusy(false); }
  }

  return <DiscordReminderCard value={value} consent={consent} enabled={enabled} ready={ready} busy={busy}
    message={message} onSave={save} onDisable={disable}
    onValueChange={event => { setValue(event.target.value); setConsent(false); }}
    onConsentChange={event => setConsent(event.target.checked)} />;
}

export function DiscordReminderCard({ value, consent, enabled, ready, busy, message, onValueChange, onConsentChange, onSave, onDisable }) {
  const id = useId();
  const locked = !ready || busy;
  const status = enabled ? "Autorizado" : ready ? "Sem autorização" : message ? "Indisponível" : "Carregando";
  return <section className="discord-reminder-card" aria-labelledby={id + "-title"}>
    <header className="discord-reminder-heading">
      <span className="discord-reminder-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.7-3.2A7.5 7.5 0 1 1 20 11.5Z" />
          <path d="M9 11.5h7m-7 3h4" />
        </svg>
      </span>
      <div className="discord-reminder-heading-copy">
        <h3 id={id + "-title"}>Lembretes no Discord</h3>
        <p>Avisos de vencimento por mensagem privada.</p>
      </div>
      <span className="discord-reminder-status" data-active={enabled}>{status}</span>
    </header>

    <form className="discord-reminder-form" onSubmit={onSave} aria-busy={busy}>
      <div className="form-field">
        <label htmlFor={id + "-discord-id"}>ID do usuário no Discord</label>
        <input id={id + "-discord-id"} inputMode="numeric" autoComplete="off" placeholder="Cole o ID numérico"
          maxLength={20} value={value} disabled={locked} onChange={onValueChange} />
      </div>

      <label className="discord-reminder-consent">
        <input type="checkbox" checked={consent} disabled={locked} onChange={onConsentChange}
          aria-describedby={id + "-consent-detail"} />
        <span>
          <strong>Cliente autorizou os lembretes</strong>
          <small id={id + "-consent-detail"}>Marque somente se o cliente concordou em receber avisos por DM.</small>
        </span>
      </label>

      <div className="discord-reminder-actions">
        <button className="button button-primary" type="submit" disabled={locked || !consent}>
          {enabled ? "Atualizar autorização" : "Ativar lembretes"}
        </button>
        {enabled && <button className="button button-secondary" type="button" disabled={busy} onClick={onDisable}>Desativar lembretes</button>}
      </div>
    </form>
    {message && <p className="discord-reminder-feedback" role="status">{message}</p>}
  </section>;
}
