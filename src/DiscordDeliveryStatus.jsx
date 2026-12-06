import { useEffect, useMemo, useState } from "react";
import { collection, documentId, getFirestore, limit, onSnapshot, query, where } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";
import { discordDeliveryKey, discordDeliveryLabel } from "./discordDeliveryKey.js";

const identity = entry => JSON.stringify([entry.id,entry.clientId,entry.date]);

export function useDiscordDeliveryStatus(companyId, entries) {
  const list = JSON.stringify(entries.map(entry => [entry.id,entry.clientId,entry.date]).sort());
  const signature = JSON.stringify([companyId || "",list]);
  const [snapshot,setSnapshot] = useState(null);
  useEffect(() => {
    if (!companyId) return;
    let stopped = false;
    const unsubscribes = [];
    const records = new Map(), loaded = new Set();
    const publish = (total, error = false) => {
      if (!stopped) setSnapshot({signature,statuses:new Map(records),ready:loaded.size === total,error});
    };
    Promise.all(JSON.parse(list).map(async ([id,clientId,date]) => {
      const entry = {id,clientId,date};
      return [await discordDeliveryKey(companyId,entry),identity(entry)];
    })).then(pairs => {
      if (stopped) return;
      if (!pairs.length) return publish(0);
      const byKey = new Map(pairs);
      const keys = [...byKey.keys()];
      const col = collection(getFirestore(firebaseApp),"companies",companyId,"discordReminderDelivery");
      const total = Math.ceil(keys.length/30);
      for (let start=0; start<keys.length; start+=30) {
        const chunk = keys.slice(start,start+30);
        const batch = query(col,where(documentId(),"in",chunk),limit(chunk.length));
        unsubscribes.push(onSnapshot(batch,{includeMetadataChanges:true},event => {
          if (stopped || event.metadata.fromCache) return;
          for (const key of chunk) records.delete(byKey.get(key));
          for (const item of event.docs) records.set(byKey.get(item.id),item.data());
          loaded.add(start);
          publish(total);
        }, () => { if (!stopped) { stopped = true; for (const unsubscribe of unsubscribes) unsubscribe(); setSnapshot({signature,error:true}); } }));
      }
    }).catch(() => { if (!stopped) setSnapshot({signature,error:true}); });
    return () => { stopped = true; for (const unsubscribe of unsubscribes) unsubscribe(); };
  },[companyId,list,signature]);
  return useMemo(() => {
    const current = snapshot?.signature === signature ? snapshot : null;
    return {
      error: current?.error,
      ready: current?.ready,
      forEntry: entry => current?.statuses?.get(identity(entry)),
    };
  },[snapshot,signature]);
}

const dateTime = new Intl.DateTimeFormat("pt-BR", {timeZone:"America/Sao_Paulo", dateStyle:"short",timeStyle:"short"});
export function DiscordDeliveryStatus({record, ready, error}) {
  const label = discordDeliveryLabel(record?.status);
  const at = record?.recordedAt?.toDate?.();
  return <small className="receipt-date discord-delivery-status">
    Discord: {label || (error ? "status indisponível" : ready ? "nenhum envio registrado" : "verificando…")}
    {label && at && Number.isFinite(at.getTime()) ? " · " + dateTime.format(at) : ""}
    {label && (record.timing === "manual" ? " · manual" : " · automático")}
  </small>;
}
