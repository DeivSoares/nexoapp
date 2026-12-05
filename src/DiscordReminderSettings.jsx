import { useEffect, useState } from "react";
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

  return <section>
    <h3>Lembretes no Discord</h3>
    <form className="form-field" onSubmit={save}>
      <label htmlFor="renewal-discord-id">ID do usuário no Discord</label>
      <input id="renewal-discord-id" inputMode="numeric" maxLength={20} value={value} disabled={!ready || busy}
        onChange={event => { setValue(event.target.value); setConsent(false); }} />
      <label><input type="checkbox" checked={consent} disabled={!ready || busy} onChange={event => setConsent(event.target.checked)} /> O cliente autorizou lembretes de vencimento por mensagem privada no Discord.</label>
      <div className="row-actions">
        <button className="button button-secondary" type="submit" disabled={!ready || busy || !consent}>{enabled ? "Atualizar autorização" : "Ativar lembretes"}</button>
        {enabled && <button className="button button-secondary" type="button" disabled={busy} onClick={disable}>Desativar lembretes</button>}
      </div>
    </form>
    {message && <p role="status">{message}</p>}
  </section>;
}
