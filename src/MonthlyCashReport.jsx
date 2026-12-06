import { useMemo } from "react";
import { formatCurrency, formatShortDate } from "./data.js";
import { getMonthlyCashReport } from "./monthlyCashReport.js";

export function MonthlyCashReport({ month, onMonthChange, transactions, clients }) {
  const report = useMemo(() => getMonthlyCashReport(transactions, clients, month), [transactions, clients, month]);
  return <section className="cash-report" id="cash-report" aria-labelledby="cash-report-title">
    <header className="cash-report-header">
      <div><h3 id="cash-report-title">Relatório de caixa</h3><p>Somente receitas recebidas no mês escolhido.</p></div>
      <label className="cash-report-period">
        <span>Mês do relatório</span>
        <input type="month" value={month} onChange={event => {
          if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) onMonthChange(event.target.value);
        }} />
      </label>
    </header>
    <div className="cash-report-total" aria-live="polite">
      <span>Total recebido</span><strong>{formatCurrency(report.total)}</strong>
      <small>{report.count} {report.count === 1 ? "recebimento" : "recebimentos"}</small>
    </div>
    {report.groups.length ? <div className="cash-report-groups">
      {report.groups.map(group => <details className="cash-report-group" key={group.id}>
        <summary>
          <div><strong>{group.name}</strong>{group.company && <small>{group.company}</small>}</div>
          <strong>{formatCurrency(group.total)}</strong>
        </summary>
        <ul>{group.entries.map(entry => <li key={entry.id}>
          <div><strong>{entry.description}</strong><small>{formatShortDate(entry.date)}</small></div>
          <span>{formatCurrency(entry.amount)}</span>
        </li>)}</ul>
      </details>)}
    </div> : <p className="cash-report-empty">Nenhum recebimento registrado neste mês.</p>}
  </section>;
}
