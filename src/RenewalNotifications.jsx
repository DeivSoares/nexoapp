import { useEffect, useMemo, useRef, useState } from "react";
import { formatShortDate, getRenewalNotifications } from "./data.js";

const groups = [
  { type: "overdue", title: "Vencidos" },
  { type: "today", title: "Vencem hoje" },
  { type: "upcoming", title: "Próximos 10 dias" },
];

export function RenewalNotifications({ clients, onOpenClient }) {
  const [open, setOpen] = useState(false);
  const [today, setToday] = useState(() => new Date());
  const root = useRef(null);
  const trigger = useRef(null);
  const alerts = useMemo(() => getRenewalNotifications(clients, today), [clients, today]);
  const count = alerts.length;

  useEffect(() => {
    const refresh = () => setToday(new Date());
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event) {
      if (!root.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key !== "Escape") return;
      setOpen(false);
      if (root.current?.contains(document.activeElement)) trigger.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="renewal-notifications" ref={root} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button type="button" className="icon-button notification-button" ref={trigger}
        aria-label={count ? "Notificações de vencimento: " + count : "Notificações de vencimento"}
        title="Notificações de vencimento" aria-expanded={open} aria-controls={open ? "renewal-panel" : undefined}
        onClick={() => { setToday(new Date()); setOpen((value) => !value); }}>
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" />
        </svg>
        {count > 0 && <span className="notification-count" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
      </button>
      {open && <section className="notification-panel" id="renewal-panel" aria-labelledby="renewal-title">
        <header className="notification-heading">
          <h2 id="renewal-title">Notificações de vencimento</h2>
          <p>{count === 0 ? "Nenhum contrato vencido ou a vencer nos próximos 10 dias."
            : count + (count === 1 ? " contrato para acompanhar" : " contratos para acompanhar")}</p>
        </header>
        {count > 0 && <div className="notification-list">
          {groups.map(({type, title}) => {
            const items = alerts.filter((alert) => alert.type === type);
            if (!items.length) return null;
            return <div className={"notification-group " + type} key={type}>
              <h3>{title}</h3>
              <ul>{items.map((item) => (
                <li key={JSON.stringify([item.clientId, item.contractId])}>
                  <button type="button" className="notification-entry" onClick={() => {
                    trigger.current?.focus();
                    setOpen(false);
                    onOpenClient(item.clientId);
                  }}>
                    <span><strong>{item.clientName}</strong><small>{item.contractName}</small></span>
                    <time dateTime={item.renewal}>{formatShortDate(item.renewal)}</time>
                  </button>
                </li>
              ))}</ul>
            </div>;
          })}
        </div>}
      </section>}
    </div>
  );
}
