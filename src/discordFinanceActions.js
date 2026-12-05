import { useEffect, useState } from "react";
import { doc, getFirestore, onSnapshot, runTransaction, serverTimestamp } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";

const waiting = (record, now = Date.now()) => ["queued","sending"].includes(record?.status)
  && (!record.requestedAt?.toMillis || now - record.requestedAt.toMillis() < 120000);

const labels = {
  queued:"Solicitação na fila. O envio manual precisa de um bot no modo send.",
  sending:"O bot está processando a solicitação…",
  sent:"Cobrança enviada pelo Discord e resumo atualizado.",
  "report-unconfirmed":"Cobrança enviada. Não foi possível confirmar a atualização do resumo.",
  "not-eligible":"Lançamento não elegível. Confira a baixa e a autorização em Lembretes no Discord.",
  filtered:"Envio bloqueado pelo filtro de teste do bot.",
  "dm-blocked":"O Discord não permitiu enviar uma DM ao cliente.",
  "delivery-unconfirmed":"Envio não confirmado. Confira o Discord antes de tentar de novo.",
  cleared:"Resumo de hoje limpo. Os envios já feitos continuam protegidos contra duplicidade.",
  failed:"A solicitação falhou. Confira os logs do bot antes de tentar novamente.",
};

export function useDiscordFinanceActions(access) {
  const [record,setRecord]=useState(null);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [now,setNow]=useState(Date.now);
  const companyId=access?.companyId;
  const ref=()=>doc(getFirestore(firebaseApp),"companies",companyId,"discordReminderMessage","action");

  useEffect(()=>{
    setRecord(null);
    setReady(false);
    setError("");
    if (!companyId) return;
    const unsub=onSnapshot(ref(),snap=>{setRecord(snap.data({serverTimestamps:"estimate"}) || null);setReady(true);},
      ()=>setError("Não foi possível acessar os controles do Discord. Confira as regras do Firebase."));
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>{unsub();window.clearInterval(timer);};
  },[companyId]);

  const disabled=!ready || busy || waiting(record,now);
  async function request(kind,entry) {
    if (!access?.userId || disabled) return;
    const manual=kind==="manual";
    if (manual && !window.confirm("Enviar agora pelo Discord? " + entry.description + ". A ação envia uma DM real ao cliente e atualiza o seu resumo.")) return;
    if (!manual && !window.confirm("Limpar as linhas do resumo de hoje? Isso não cancela envios nem apaga lançamentos financeiros.")) return;
    setBusy(true);setError("");
    try {
      const requestDoc=ref();
      await runTransaction(getFirestore(firebaseApp),async tx=>{
        const previous=(await tx.get(requestDoc)).data();
        if (waiting(previous)) throw Error("A solicitação anterior ainda está em andamento.");
        if (manual && previous?.kind==="manual" && previous.entryId===entry.id
          && Date.now()-(previous.requestedAt?.toMillis?.() ?? 0)<60000) throw Error("Aguarde um minuto antes de repetir um envio manual para o mesmo lançamento.");
        tx.set(requestDoc,{id:crypto.randomUUID(),kind,entryId:manual?entry.id:"",dueDate:manual?entry.date:"",
          status:"queued",requestedBy:access.userId,requestedAt:serverTimestamp()});
      });
    } catch (e) {
      setError(e.code==="permission-denied"?"Ação não autorizada. Confira se as regras atualizadas foram publicadas.":e.message);
    } finally {setBusy(false);}
  }
  const expired=["queued","sending"].includes(record?.status) && !waiting(record,now);
  return {disabled,request,notice:error || (expired?"Solicitação expirada sem confirmação. Confira o bot e o modo de envio.":labels[record?.status])};
}