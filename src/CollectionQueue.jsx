import { useEffect, useMemo, useState } from "react";
import { formatCurrency, formatShortDate } from "./data.js";
import { collectionQueue, collectionWhatsAppUrl } from "./collectionQueue.js";

export function CollectionQueue({ transactions, clients, canContact, onReceive }) {
  const [pendingId, setPendingId] = useState(null);

  async function receive(item) {
    if (!onReceive || pendingId !== null) return;
    setPendingId(item.id);
    try {
      await onReceive(item);
    } finally {
      setPendingId(null);
    }
  }
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setToday(new Date());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const rows = useMemo(() => collectionQueue(transactions, clients, today), [transactions, clients, today]);
  const groups = [["overdue", "Em atraso"], ["today", "Vencem hoje"]];
  return <section className="panel table-panel collection-panel" aria-labelledby="collection-title">
    <div className="panel-heading"><div><h2 id="collection-title">Fila de cobrança</h2>
      <p>Lançamentos em aberto no Financeiro. Nenhuma mensagem é enviada automaticamente.</p>
    </div></div>
    {rows.length === 0 && <p className="empty-state">Nenhuma cobrança em atraso ou com vencimento hoje.</p>}
    {groups.map(([type, title]) => {
      const entries = rows.filter((item) => item.due === type);
      return entries.length > 0 && <div className="collection-group" key={type}>
        <h3>{title} <span>{entries.length}</span></h3>
        <ul>{entries.map((item) => {
          const href = canContact ? collectionWhatsAppUrl(item) : null;
          return <li className="collection-row" key={item.id}>
            <div className="collection-copy"><strong>{item.description || "Cobrança"}</strong>
              <small>{item.clientName || "Sem cliente vinculado"}</small></div>
            <time dateTime={item.date}>{formatShortDate(item.date)}</time>
            <strong>{formatCurrency(item.amount)}</strong>
            <div className="collection-actions">
              {canContact && (href
                ? <a className="button button-secondary collection-contact" href={href} target="_blank" rel="noopener noreferrer"
                  aria-label={"Abrir WhatsApp para " + (item.clientName || item.description)}>Abrir WhatsApp</a>
                : <small className="collection-contact">Sem WhatsApp válido</small>)}
              {onReceive && <button className="button button-primary" type="button" disabled={pendingId !== null}
                onClick={() => receive(item)} aria-label={"Marcar como recebido: " + (item.description || "Cobrança")}>
                {pendingId === item.id ? "Salvando..." : "Marcar como recebido"}
              </button>}
            </div>
          </li>;
        })}</ul>
      </div>;
    })}
  </section>;
}
