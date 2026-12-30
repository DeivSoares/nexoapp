import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { EmailAuthProvider, onAuthStateChanged, reauthenticateWithCredential, signOut, updateEmail, updatePassword } from "firebase/auth";
import { firebaseAuth, firebaseConfigured } from "./firebase.js";
import {
  createId,
  createService,
  createTeamMemberAccount,
  deleteTransaction,
  deleteService,
  deleteTeamMemberAccount,
  formatActivityDate,
  formatCurrency,
  formatShortDate,
  getActiveClientServiceCount,
  getClientContracts,
  getFinanceAllocation,
  getDateInDays,
  getClientRenewalStatus,
  getClientStatusChoices,
  getConfirmedIncome,
  getMonthKey,
  getMonthlyIncome,
  getMonthlyOutflow,
  getReceivableTotal,
  getRevenueTotal,
  getUpcomingRenewals,
  isRenewalDue,
  loadData,
  loadPlatformAdminAccess,
  loadPlatformAdminTeamMembers,
  removeClientRevenue,
  replaceClientContract,
  setClientContractCancellation,
  syncClientRevenue,
  syncClientRenewalStatuses,
  subscribeData,
  updateData,
  updateOwnAccount,
  updatePlatformAdminTeamMember,
  updateProfilePhoto,
  updateService,
  updateTeamMemberAccount,
  withClientContracts,
} from "./data.js";
import { getUserProfile, validateProfilePhotoUrl } from "./profile.js";
import { usernameToFirebaseEmail } from "./auth.js";
import { getCompanyBusinessAccess } from "./membership.js";
import { canManageDiscordDesigner } from "./discordDesignerAccess.js";
import { useDiscordFinanceActions } from "./discordFinanceActions.js";
import { MonthlyCashReport } from "./MonthlyCashReport.jsx";
import { CashMovementDialog, CashMovementEditor } from "./CashMovementEditor.jsx";
import { cashMovementDate, isCashMovement, renewAndRecordCash, renewalChargeFor, saveCashMovement } from "./cashLedger.js";
import { ReceiveCollectionDialog } from "./ReceiveCollectionDialog.jsx";
import { PaymentProofLink } from "./PaymentProof.jsx";
import { DiscordDeliveryStatus, useDiscordDeliveryStatus } from "./DiscordDeliveryStatus.jsx";
import { reportClientIdFor } from "./monthlyClientLink.js";
import { RenewalNotifications } from "./RenewalNotifications.jsx";
import { canMarkCollectionReceived, financeWhatsAppUrl, markCollectionReceived } from "./collectionQueue.js";
import { subscribeWhatsAppTemplate } from "./whatsAppSettings.js";
import { LegalLinks } from "./Legal.jsx";
import WhatsAppIcon from "./WhatsAppIcon.jsx";
import ascendMark from "./assets/ascend-mark.svg";

const DiscordMessagePage = lazy(() => import("./DiscordMessagePage.jsx"));
const WhatsAppMessagePage = lazy(() => import("./WhatsAppMessagePage.jsx"));
const DiscordReminderSettings = lazy(() => import("./DiscordReminderSettings.jsx").then(module => ({ default: module.DiscordReminderSettings })));
const loginPath = `${import.meta.env.BASE_URL}login.html`;
const themeStorageKey = "ascend-theme";
const legacyThemeStorageKey = "nexo-theme";
const PAGE_FADE_OUT_DURATION = 150;
const PAGE_FADE_IN_DURATION = 220;

function getAccountAuthError(error) {
  const messages = {
    "auth/invalid-credential": "A senha atual está incorreta.",
    "auth/wrong-password": "A senha atual está incorreta.",
    "auth/email-already-in-use": "Esse nome de usuário já está cadastrado. Escolha outro.",
    "auth/weak-password": "A nova senha deve ter pelo menos 6 caracteres.",
    "auth/requires-recent-login": "Confirme sua senha atual novamente para continuar.",
    "auth/invalid-email": "O nome de usuário informado não é válido.",
    "auth/too-many-requests": "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
  };
  return new Error(messages[error?.code] || error?.message || "Não foi possível atualizar sua conta.", { cause: error });
}

const pages = {
  overview: "Visão geral",
  clients: "Clientes",
  sales: "Cadastrar venda",
  finance: "Financeiro",
  discord: "Mensagens do Discord",
  whatsapp: "Mensagens do WhatsApp",
  services: "Serviços",
  team: "Equipe",
};

function getSavedTheme() {
  const savedTheme = window.localStorage.getItem(themeStorageKey)
    || window.localStorage.getItem(legacyThemeStorageKey);
  return savedTheme === "light" ? "light" : "dark";
}

function Status({ value }) {
  const normalized = String(value || "").toLocaleUpperCase("pt-BR");
  const tone = normalized === "ATIVO" || normalized === "RECEBIDO" || normalized === "PAGO" ? "" :
    normalized.startsWith("PRAZO ") || normalized === "PENDENTE" || normalized === "EM IMPLANTAÇÃO" ? "pending" :
      normalized === "EXPIRADO" || normalized === "ATRASADO" ? "overdue" : "inactive";
  return <span className={`status ${tone}`}>{value}</span>;
}

function PersonCell({ person, subtitle, tone = "avatar-blue" }) {
  const initials = person.initials || person.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className="table-person">
      <span className={`avatar${person.photoUrl ? " profile-avatar" : ""} ${tone}`}>
        {initials}
        {person.photoUrl && <img src={person.photoUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
      </span>
      <span><strong>{person.name}</strong><small>{subtitle}</small></span>
    </div>
  );
}

function ClientServiceCell({ client }) {
  const contracts = getClientContracts(client);
  if (!contracts.length) return <span className="client-service-cell">Sem serviço cadastrado</span>;
  if (contracts.length > 1) return <span>Múltiplos Serviços</span>;
  const contract = contracts[0];
  return <span className="client-service-cell">{contract.plan || "—"}{contract.serviceType && <small>{contract.serviceType}</small>}</span>;
}

function Metric({ title, value, icon, note, tone = "" }) {
  return (
    <article className="metric-card">
      <div className="metric-top"><span>{title}</span><span className={`metric-icon ${tone}`}>{icon}</span></div>
      <div className="metric-value">{value}</div>
      <div className="metric-note">{note}</div>
    </article>
  );
}

function PageHeading({ title, description, action }) {
  return (
    <div className="page-heading">
      <div><span className="eyebrow">ASCEND / GESTÃO</span><h1>{title}</h1><p>{description}</p></div>
      {action}
    </div>
  );
}

function ActivityList({ activity, transactions, limit = 4 }) {
  if (!activity.length) return <div className="empty-state">Ainda não há atividades registradas.</div>;
  return (
    <div className="activity-list">
      {activity.slice(0, limit).map((entry, index) => {
        const legacyDescription = !entry.createdAt && entry.text.startsWith("Novo lançamento: ")
          ? entry.text.slice("Novo lançamento: ".length)
          : "";
        const relatedTransaction = legacyDescription
          ? [...transactions].reverse().find((transaction) => transaction.description === legacyDescription)
          : null;
        const displayText = relatedTransaction
          ? `${relatedTransaction.type === "income" ? "Entrada" : "Despesa"}: ${relatedTransaction.description} · ${formatCurrency(relatedTransaction.amount)}`
          : entry.text;
        const transactionDate = relatedTransaction?.date
          ? new Date(`${relatedTransaction.date}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" })
          : "";
        const displayTime = formatActivityDate(entry.createdAt)
          || transactionDate
          || (entry.time?.startsWith("Hoje, ")
            ? `Data não registrada · ${entry.time.slice("Hoje, ".length)}`
            : entry.time || "Data não registrada");

        return (
          <div className="activity-item" key={entry.createdAt || `${entry.text}-${index}`}>
            <span className={`activity-dot ${entry.tone || ""}`} />
            <div className="activity-text"><p>{displayText}</p><small>{displayTime}</small></div>
          </div>
        );
      })}
    </div>
  );
}

function ClientRows({ clients, onView, onEdit, onDelete, onConfirmRenewal, onCancelContract, canEdit }) {
  if (!clients.length) return <tr><td colSpan="8" className="empty-state">Nenhum cliente encontrado.</td></tr>;
  return clients.map((client) => (
    <tr
      key={client.id}
      className="client-row-clickable"
      tabIndex={0}
      aria-label={`Ver detalhes do cliente ${client.name}`}
      aria-haspopup="dialog"
      onClick={(event) => {
        if (!event.target.closest("button")) onView(client);
      }}
      onKeyDown={(event) => {
        if (event.target.closest("button")) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onView(client);
        }
      }}
    >
      <td><PersonCell person={client} subtitle={client.company} /></td>
      <td>{client.discord || "—"}</td>
      <td><ClientServiceCell client={client} /></td>
      <td>{formatCurrency(client.monthly)}</td>
      <td>{formatCurrency(client.entryAmount)}</td>
      <td><span className="client-service-cell">{getClientContracts(client).map((contract) => (
        <span key={contract.id}>{formatShortDate(contract.renewal)}</span>
      ))}</span></td>
      <td><Status value={client.status} /></td>
      <td>{canEdit && <div className="row-actions">
        {getClientContracts(client).filter((contract) => Number(contract.monthly) > 0 && isRenewalDue(contract)).map((contract) => (
          <button className="row-action renewal-confirm" type="button" key={contract.id} onClick={() => onConfirmRenewal(client, contract.id)} aria-label={`Confirmar renovação de ${client.name} — ${contract.plan}`} title={`Confirmar renovação: ${contract.plan}`}>✓</button>
        ))}
        {getClientContracts(client).map((contract) => !["CANCELADO", "SEM SERVIÇO"].includes(String(contract.status || "").toLocaleUpperCase("pt-BR")) && (
          <button className="row-action" type="button" key={`cancel-${contract.id}`}
            onClick={() => onCancelContract(client, contract)}
            aria-label={contract.cancellationScheduledFor ? `Manter serviço ${contract.plan} de ${client.name}` : `Agendar cancelamento de ${contract.plan} para ${client.name}`}
            title={contract.cancellationScheduledFor ? `Desfazer cancelamento agendado: ${contract.plan}` : `Cancelar na próxima renovação: ${contract.plan}`}>
            {contract.cancellationScheduledFor ? "↶" : "⊘"}
          </button>
        ))}
        <button className="row-action" type="button" onClick={() => onEdit(client, "contract")} aria-label={`Adicionar serviço para ${client.name}`} title="Adicionar serviço">+</button>
        <button className="row-action" type="button" onClick={() => onEdit(client)} aria-label={`Editar ${client.name}`} title="Editar cliente">✎</button>
        <button className="row-action" type="button" onClick={() => onDelete(client)} aria-label={`Excluir ${client.name}`} title="Excluir cliente">×</button>
      </div>}</td>
    </tr>
  ));
}

function DataTable({ children, columns }) {
  return (
    <div className="table-wrap">
      <table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{children}</tbody></table>
    </div>
  );
}

function Field({ label, name, type = "text", choices, full = false, placeholder, defaultValue, onChange, min, minLength, step, required = true, disabled = false, autoComplete }) {
  return (
    <div className={`form-field${full ? " full" : ""}`}>
      <label htmlFor={`field-${name}`}>{label}</label>
      {choices
        ? <select id={`field-${name}`} name={name} required={required} disabled={disabled} defaultValue={defaultValue ?? (typeof choices[0] === "string" ? choices[0] : choices[0]?.value)} onChange={onChange}>{choices.map((choice) => typeof choice === "string" ? <option key={choice} value={choice}>{choice}</option> : <option key={choice.value} value={choice.value} disabled={choice.disabled}>{choice.label}</option>)}</select>
        : <input id={`field-${name}`} name={name} type={type} required={required} disabled={disabled} min={min} minLength={minLength} step={step} defaultValue={defaultValue} placeholder={placeholder} autoComplete={autoComplete} />}
    </div>
  );
}

function EntryDialog({ type, services = [], clients = [], client, service, onClose, onSave, platformAdmin = false, currentCompanyId = "" }) {
  const dialogRef = useRef(null);
  const [transactionType, setTransactionType] = useState("Receita");
  const [saleClientId, setSaleClientId] = useState("__new__");
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const contracts = client ? getClientContracts(client) : [];
  const [editingContractId, setEditingContractId] = useState("");
  const choosingContract = type === "client" && contracts.length > 1;
  const selectedContract = choosingContract ? contracts.find(item => item.id === editingContractId) : contracts[0];
  const matchedClientService = selectedContract?.serviceId
    ? services.find(item => item.id === selectedContract.serviceId)
    : services.find(item => item.name === selectedContract?.plan);
  const clientServiceChoices = [
    { value: "", label: services.length ? "Selecione um serviço" : "Nenhum serviço cadastrado", disabled: true },
    ...services.map((service) => ({ value: service.id, label: service.name })),
    ...(selectedContract && !matchedClientService ? [{ value: "__existing__", label: selectedContract.plan || "Manter serviço atual" }] : []),
  ];
  const clientStatusChoices = getClientStatusChoices(selectedContract, Boolean(client));

  function applyServicePrices(event) {
    const service = services.find((item) => item.id === event.currentTarget.value);
    const form = event.currentTarget.form;
    if (service) {
      form.elements.namedItem("monthly").value = Number(service.monthly || 0);
      form.elements.namedItem("entryAmount").value = Number(service.entryAmount || 0);
    } else if (event.currentTarget.value === "__existing__" && selectedContract) {
      form.elements.namedItem("monthly").value = Number(selectedContract.monthly || 0);
      form.elements.namedItem("entryAmount").value = Number(selectedContract.entryAmount || 0);
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();
    dialog.querySelector("input,select")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const config = {
    client: {
      title: client ? "Editar cliente" : "Novo cliente",
      fields: <>
        <Field label="Nome do cliente" name="name" full placeholder="Ex.: Mariana Costa" defaultValue={client?.name} />
        <Field label="URL da imagem" name="photoUrl" type="url" full placeholder="https://exemplo.com/imagem.jpg" defaultValue={client?.photoUrl} required={false} />
        <Field label="Empresa" name="company" placeholder="Nome do negócio" defaultValue={client?.company} required={false} />
        <Field label="E-mail" name="email" type="email" placeholder="cliente@email.com" defaultValue={client?.email} required={false} />
        <Field label="WhatsApp" name="whatsapp" type="tel" placeholder="Ex.: +55 11 99999-9999" defaultValue={client?.whatsapp} required={false} />
        <Field label="Discord (usuário)" name="discord" placeholder="Ex.: usuario" defaultValue={client?.discord} required={false} />
        {choosingContract && <Field label="Qual serviço você quer editar?" name="editingContract" full disabled={saving}
          choices={[{value:"",label:"Selecione um serviço do cliente",disabled:true}, ...contracts.map((item,index) => ({
            value:item.id, label:(index + 1) + ". " + (item.plan || "Serviço") + " · " + (item.status || "ATIVO") + (item.renewal ? " · " + formatShortDate(item.renewal) : ""),
          }))]} onChange={event => { setEditingContractId(event.target.value); setSubmitError(""); }} />}
        {selectedContract && <Fragment key={selectedContract.id}>
          <Field label="Serviço / contrato" name="serviceId" choices={clientServiceChoices} full defaultValue={matchedClientService?.id || (selectedContract ? "__existing__" : "")} onChange={applyServicePrices} />
          <Field label="Mensalidade (R$)" name="monthly" type="number" min="0" step="0.01" defaultValue={selectedContract?.monthly} />
          <Field label="Valor fixo / de entrada (R$)" name="entryAmount" type="number" min="0" step="0.01" defaultValue={selectedContract?.entryAmount ?? 0} required={false} />
          <Field label="Próxima renovação" name="renewal" type="date" defaultValue={selectedContract?.renewal ?? getDateInDays(30)} disabled={selectedContract?.status === "EXPIRADO"} />
          <Field label="Status" name="status" choices={clientStatusChoices} defaultValue={selectedContract?.status ?? "ATIVO"} />
        </Fragment>}
      </>,
    },
    sale: {
      title: "Cadastrar venda",
      fields: <>
        <Field label="Cliente" name="clientId" choices={[
          { value: "__new__", label: "Cadastrar novo cliente" },
          ...clients.map((item) => ({ value: item.id, label: `${item.name}${item.company ? ` · ${item.company}` : ""}` })),
        ]} full defaultValue="__new__" onChange={(event) => setSaleClientId(event.target.value)} />
        {saleClientId === "__new__" && <>
          <Field label="Nome do cliente" name="name" full placeholder="Ex.: Mariana Costa" />
          <Field label="Empresa" name="company" placeholder="Nome do negócio" required={false} />
          <Field label="E-mail" name="email" type="email" placeholder="cliente@email.com" required={false} />
          <Field label="WhatsApp" name="whatsapp" type="tel" placeholder="Ex.: +55 11 99999-9999" required={false} />
          <Field label="Discord (usuário)" name="discord" placeholder="Ex.: usuario" required={false} />
        </>}
        <Field label="Serviço / contrato" name="serviceId" choices={[{ value: "", label: services.length ? "Selecione um serviço" : "Nenhum serviço cadastrado", disabled: true }, ...services.map((item) => ({ value: item.id, label: item.name }))]} full defaultValue="" onChange={applyServicePrices} />
        <Field label="Mensalidade (R$)" name="monthly" type="number" min="0" step="0.01" defaultValue={0} />
        <Field label="Valor fixo / de entrada (R$)" name="entryAmount" type="number" min="0" step="0.01" defaultValue={0} required={false} />
        <Field label="Próxima renovação" name="renewal" type="date" defaultValue={getDateInDays(30)} />
      </>,
    },
    contract: {
      title: `Adicionar serviço para ${client?.name || "cliente"}`,
      fields: <>
        <Field label="Serviço / contrato" name="serviceId" choices={[{ value: "", label: services.length ? "Selecione um serviço" : "Nenhum serviço cadastrado", disabled: true }, ...services.map((item) => ({ value: item.id, label: item.name }))]} full defaultValue="" onChange={applyServicePrices} />
        <Field label="Mensalidade (R$)" name="monthly" type="number" min="0" step="0.01" defaultValue={0} />
        <Field label="Valor fixo / de entrada (R$)" name="entryAmount" type="number" min="0" step="0.01" defaultValue={0} required={false} />
        <Field label="Próxima renovação" name="renewal" type="date" defaultValue={getDateInDays(30)} />
        <Field label="Status" name="status" choices={["ATIVO"]} defaultValue="ATIVO" />
      </>,
    },
    transaction: {
      title: "Novo lançamento",
      fields: <>
        <Field label="Descrição" name="description" full placeholder="Ex.: Mensalidade do cliente" />
        <Field label="Tipo" name="type" choices={["Receita", "Despesa"]} onChange={(event) => setTransactionType(event.target.value)} />
        <Field label="Categoria" name="category" choices={["Mensalidade", "Projeto", "Serviço", "Infraestrutura", "Ferramentas", "Outros"]} />
        <Field label="Valor (R$)" name="amount" type="number" min="0" step="0.01" />
        <Field label="Data" name="date" type="date" defaultValue={getDateInDays(0)} />
        <Field label="Status" name="status" choices={transactionType === "Despesa" ? ["Pago", "Pendente"] : ["Recebido", "Pendente"]} />
      </>,
    },
    service: {
      title: service ? "Editar serviço" : "Novo serviço",
      fields: <>
        <Field label="Nome do serviço" name="name" full placeholder="Ex.: Site institucional" defaultValue={service?.name} />
        <Field label="Tipo" name="type" choices={["Site", "Bot"]} defaultValue={service?.type} />
        <Field label="Mensalidade (R$)" name="monthly" type="number" min="0" step="0.01" defaultValue={service?.monthly} />
        <Field label="Valor fixo / de entrada (R$)" name="entryAmount" type="number" min="0" step="0.01" defaultValue={service?.entryAmount ?? 0} required={false} />
        <Field label="Status" name="status" choices={["Ativo", "Em implantação", "Inativo"]} defaultValue={service?.status ?? "Ativo"} />
      </>,
    },
    member: {
      title: "Criar usuário da equipe",
      fields: <>
        <Field label="Nome" name="name" full placeholder="Nome completo" />
        <Field label="Usuário de acesso" name="username" placeholder="Ex.: maria.silva" />
        <Field label="Senha inicial" name="password" type="password" minLength="6" placeholder="Mínimo de 6 caracteres" />
        <Field label="E-mail de contato (opcional)" name="email" type="email" full placeholder="pessoa@empresa.com" required={false} />
        <Field label="Nível de acesso" name="role" choices={["Administrador", "Financeiro", "Operações", "Leitura"]} />
        {platformAdmin && <Field label="ID da empresa de destino" name="targetCompanyId" full required={false} defaultValue={currentCompanyId} placeholder="Ex.: dvs-web" />}
      </>,
    },
  }[type];

  if (!config) return null;

  async function handleSubmit(event) {
    event.preventDefault();
    if (type === "client" && client && choosingContract && !selectedContract) return;
    setSaving(true);
    setSubmitError("");
    try {
      const { editingContract: _selection, ...values } = Object.fromEntries(new FormData(event.currentTarget).entries());
      await onSave(type, values, client, service, selectedContract?.id);
    } catch (error) {
      setSubmitError(error.message || (type === "member" ? "Não foi possível criar o usuário." : "Não foi possível salvar os dados."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="app-dialog" ref={dialogRef} aria-labelledby="dialog-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="dialog-card" onSubmit={handleSubmit}>
        <div className="dialog-heading">
          <div><span className="eyebrow">NEXO GESTÃO</span><h2 id="dialog-title">{config.title}</h2></div>
          <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="dialog-fields">{config.fields}</div>
        {type === "member" && <p className="security-note">O usuário entrará pelo nome de usuário e senha. A senha não será salva nos dados da equipe.{platformAdmin ? " Informe o ID da empresa; deixe o ID atual para criar na sua empresa." : ""}</p>}
        {(type === "contract" || type === "sale") && !services.length && <p className="security-note">Cadastre um serviço na aba Serviços antes de registrar uma venda.</p>}
        {submitError && <p className="form-error" role="alert">{submitError}</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="button button-primary" type="submit" disabled={saving || (choosingContract && !selectedContract) || (type === "sale" && !services.length)}>{saving ? "Salvando..." : type === "member" ? "Criar usuário" : type === "sale" ? "Cadastrar venda" : "Salvar"}</button>
        </div>
      </form>
    </dialog>
  );
}

function ClientDetailsDialog({ client, onClose, reminderAccess }) {
  const dialogRef = useRef(null);
  const contracts = getClientContracts(client);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();
    dialog.querySelector("button")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      className="app-dialog client-details-dialog"
      ref={dialogRef}
      aria-labelledby="client-details-title"
      onCancel={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="dialog-card">
        <div className="dialog-heading">
          <div><span className="eyebrow">CLIENTE</span><h2 id="client-details-title">{client.name}</h2></div>
          <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="client-details-content">
          <section>
            <h3>Informações do cliente</h3>
            <div className="client-details-grid">
              <div><small>Empresa</small><strong>{client.company || "—"}</strong></div>
              <div><small>E-mail</small><strong>{client.email || "—"}</strong></div>
              <div><small>WhatsApp</small><strong>{client.whatsapp || "—"}</strong></div>
              <div><small>Discord</small><strong>{client.discord || "—"}</strong></div>
            </div>
          </section>
          {reminderAccess && <Suspense fallback={<p>Carregando lembretes...</p>}><DiscordReminderSettings key={client.id} companyId={reminderAccess.companyId} clientId={client.id} userId={reminderAccess.userId} /></Suspense>}
          <section>
            <h3>Serviços e contratos</h3>
            <div className="client-contract-list">
              {contracts.map((contract) => (
                <article className="client-contract-card" key={contract.id}>
                  <div className="client-contract-heading">
                    <div><strong>{contract.plan || "Serviço"}</strong><small>{contract.serviceType || "Tipo não informado"}</small></div>
                    <Status value={contract.status || "ATIVO"} />
                  </div>
                  <div className="client-contract-stats">
                    <div><small>Mensalidade</small><strong>{formatCurrency(contract.monthly)}</strong></div>
                    <div><small>Entrada</small><strong>{formatCurrency(contract.entryAmount)}</strong></div>
                    <div><small>Próxima renovação</small><strong>{formatShortDate(contract.renewal)}</strong></div>
                  </div>
                  {contract.cancellationScheduledFor && <p className="security-note">Cancelamento agendado para {formatShortDate(contract.cancellationScheduledFor)}. O serviço segue ativo até essa data.</p>}
                </article>
              ))}
              {!contracts.length && <p className="empty-state">Cliente cadastrado sem serviços ativos.</p>}
            </div>
          </section>
        </div>
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </dialog>
  );
}

function ProfilePhotoDialog({ photoUrl, onClose, onSave }) {
  const dialogRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const values = new FormData(event.currentTarget);
      const url = validateProfilePhotoUrl(String(values.get("photoUrl") || ""));
      await onSave(url);
    } catch (saveError) {
      setError(saveError.message || "Não foi possível salvar a foto.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="app-dialog" ref={dialogRef} aria-labelledby="profile-dialog-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="dialog-card" onSubmit={handleSubmit}>
        <div className="dialog-heading">
          <div><span className="eyebrow">MEU PERFIL</span><h2 id="profile-dialog-title">Foto de perfil</h2></div>
          <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="dialog-fields">
          <Field label="URL da imagem" name="photoUrl" type="url" full placeholder="https://exemplo.com/minha-foto.jpg" defaultValue={photoUrl} required={false} />
        </div>
        <p className="security-note">Use um link público direto para a imagem. Deixe vazio para remover a foto.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Salvando..." : "Salvar foto"}</button>
        </div>
      </form>
    </dialog>
  );
}

function ProfileAvatar({ profile, className = "" }) {
  return (
    <span className={`avatar avatar-purple${className ? ` ${className}` : ""} profile-avatar`}>
      {profile.initials}
      {profile.photoUrl && <img src={profile.photoUrl} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
    </span>
  );
}

function Overview({ data, userName, onNavigate, onNewClient, onDeleteClient, canEdit }) {
  const currentMonth = getMonthKey();
  const [reportMonth, setReportMonth] = useState(currentMonth);
  const [reportOpen, setReportOpen] = useState(false);
  const monthIncome = getMonthlyIncome(data.transactions, currentMonth);
  const financeAllocation = getFinanceAllocation(data.transactions, data.financePlan);
  const pending = getReceivableTotal(data.transactions);
  const activeServices = getActiveClientServiceCount(data.clients);
  const dueSoon = getUpcomingRenewals(data.clients);
  const today = new Date();
  const dateLabel = today.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).toLocaleUpperCase("pt-BR");
  const greeting = today.getHours() < 12 ? "Bom dia" : today.getHours() < 18 ? "Boa tarde" : "Boa noite";
  const monthLabels = Array.from({ length: 6 }, (_, index) => getMonthKey(index - 5));
  const monthValues = monthLabels.map((month) => ({
    month,
    income: getConfirmedIncome(data.transactions, month),
    outflow: getMonthlyOutflow(data.transactions, month, data.financePlan),
  }));
  const maxMonthValue = Math.max(...monthValues.flatMap(({ income, outflow }) => [income, outflow.total]), 1);
  const currentOutflow = monthValues[monthValues.length - 1].outflow.total;
  const chartDescription = monthLabels.map((month, index) => {
    const date = new Date(`${month}-01T12:00:00`);
    const label = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(date);
    const values = monthValues[index];
    return `${label}: recebido ${formatCurrency(values.income)}, saídas ${formatCurrency(values.outflow.total)}. Ver relatório de caixa.`;
  });

  return (
    <>
      <section className="welcome-panel">
        <div className="welcome-copy"><span>{dateLabel}</span><h1>{greeting}{userName ? `, ${userName}` : ""} 👋</h1><p>Acompanhe a saúde da sua operação em um só lugar.</p></div>
        {canEdit && <button className="button" type="button" onClick={onNewClient}><span className="button-symbol">+</span> Novo cliente</button>}
      </section>
      <section className="metric-grid overview-metrics">
        <Metric title="Clientes ativos" value={data.clients.filter((client) => client.status === "ATIVO").length} icon="◎" note={`${data.clients.length} cadastrados`} />
        <Metric title="Receita do mês" value={formatCurrency(monthIncome)} icon="R$" note="Mensalidades ativas e receitas recebidas" tone="green" />
        <Metric title="Serviços ativos" value={activeServices} icon="⌘" note="Serviços ativos nos contratos dos clientes" tone="orange" />
        <Metric title="A receber" value={formatCurrency(pending)} icon="↗" note="Lançamentos pendentes" tone="pink" />
        <Metric title="Separado para guardar/investir" value={formatCurrency(financeAllocation.total)} icon="↗" note={`Guardar ${formatCurrency(financeAllocation.saving)} · Investir ${formatCurrency(financeAllocation.investing)}`} tone="green" />
      </section>
      <section className="overview-grid">
        <article className="panel">
          <div className="panel-heading cash-chart-heading"><div><h2>Entradas e saídas ao longo do tempo</h2><p>Entradas mostram pagamentos recebidos. Saídas incluem despesas e reservas planejadas.</p></div>
            <button className="button button-secondary cash-report-toggle" type="button" aria-expanded={reportOpen} aria-controls="cash-report" onClick={() => setReportOpen(open => !open)}>Relatório de caixa</button>
          </div>
          <div className="chart-legend"><span><i className="chart-legend-income" />Recebido</span><span><i className="chart-legend-outflow" />Saídas</span></div>
          <div className="chart-totals">
            <div className="chart-summary"><strong>{formatCurrency(monthValues.at(-1).income)}</strong><span className="positive">recebido este mês</span></div>
            <div className="chart-summary"><strong>{formatCurrency(currentOutflow)}</strong><span className="chart-outflow-label">saídas este mês</span></div>
          </div>
          <div className="chart" role="group" aria-label="Gráfico mensal de entradas e saídas. Selecione um mês para ver o relatório.">{monthValues.map(({ month, income, outflow }, index) => {
            const date = new Date(`${month}-01T12:00:00`);
            const label = new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "");
            return <button type="button" className="chart-column cash-chart-month" key={month}
              aria-label={chartDescription[index]} aria-pressed={reportOpen && reportMonth === month}
              onClick={() => { setReportMonth(month); setReportOpen(true); }}>
              <div className="chart-bars" aria-hidden="true">
              <div className="chart-bar is-income" style={{ height: `${income > 0 ? income / maxMonthValue * 100 : 0}%` }} title={`${label}: entradas ${formatCurrency(income)}`} />
              <div className="chart-bar is-expense" style={{ height: `${outflow.total > 0 ? outflow.total / maxMonthValue * 100 : 0}%` }} title={`${label}: saídas ${formatCurrency(outflow.total)}`} />
            </div><span aria-hidden="true">{label}</span></button>;
          })}</div>
          {reportOpen && <MonthlyCashReport month={reportMonth} onMonthChange={setReportMonth} transactions={data.transactions} clients={data.clients} />}
        </article>
        <article className="panel">
          <div className="panel-heading"><div><h2>Atividade recente</h2><p>Últimas atualizações da operação</p></div></div>
          <ActivityList activity={data.activity} transactions={data.transactions} />
        </article>
      </section>
      <section className="overview-tables">
        <section className="panel table-panel">
          <div className="panel-heading"><div><h2>Clientes recentes</h2><p>Visão rápida dos contratos da operação</p></div><button className="text-link" type="button" onClick={() => onNavigate("clients")}>Ver todos <span aria-hidden="true">→</span></button></div>
          <DataTable columns={["CLIENTE", "SERVIÇO", "MENSALIDADE", "RENOVAÇÃO", "STATUS", ""]}>
            {data.clients.slice(-4).reverse().map((client) => <tr key={client.id}><td><PersonCell person={client} subtitle={client.company} /></td><td><ClientServiceCell client={client} /></td><td>{formatCurrency(client.monthly)}</td><td>{formatShortDate(client.renewal)}</td><td><Status value={client.status} /></td><td>{canEdit && <button className="row-action" type="button" onClick={() => onDeleteClient(client)} aria-label={`Excluir ${client.name}`}>×</button>}</td></tr>)}
            {!data.clients.length && <tr><td colSpan="6" className="empty-state">Cadastre seu primeiro cliente para começar.</td></tr>}
          </DataTable>
        </section>
        <section className="panel table-panel">
          <div className="panel-heading"><div><h2>Renovações próximas</h2><p>Clientes com vencimento nos próximos 10 dias</p></div></div>
          <DataTable columns={["CLIENTE", "SERVIÇO", "RENOVAÇÃO", "VALOR", "STATUS"]}>
            {dueSoon.map((client) => <tr key={`${client.id}-${client.contractId}`}><td><PersonCell person={client} subtitle={client.company} /></td><td><ClientServiceCell client={client} /></td><td>{formatShortDate(client.renewal)}</td><td>{formatCurrency(client.monthly)}</td><td><Status value={client.status} /></td></tr>)}
            {!dueSoon.length && <tr><td colSpan="5" className="empty-state">Nenhuma renovação nos próximos dias.</td></tr>}
          </DataTable>
        </section>
      </section>
    </>
  );
}

function ClientsPage({ data, search, onNew, onView, onEdit, onDelete, onConfirmRenewal, onCancelContract, canEdit, discordAccess, whatsAppCompanyId, canReceive, onReceive }) {
  const clients = data.clients.filter((client) => [client.name, client.company, client.email, client.whatsapp, client.discord, client.plan, client.status].some((value) => String(value || "").toLocaleLowerCase("pt-BR").includes(search)));
  const activeMonthly = data.clients
    .filter((client) => client.status === "ATIVO" || String(client.status).startsWith("PRAZO "))
    .reduce((total, client) => total + Number(client.monthly), 0);
  return (
    <>
      <PageHeading title="Clientes" description="Gerencie seus clientes, contratos e renovações." action={canEdit && <button className="button button-primary" type="button" onClick={onNew}><span className="button-symbol">+</span> Novo cliente</button>} />
      <section className="metric-grid">
        <Metric title="Total de clientes" value={data.clients.length} icon="◎" note="Contas cadastradas" />
        <Metric title="Clientes ativos" value={data.clients.filter((client) => client.status === "ATIVO").length} icon="✓" note="Com serviços em andamento" tone="green" />
        <Metric title="Receita recorrente" value={formatCurrency(activeMonthly)} icon="R$" note="Mensalidades ativas" tone="orange" />
        <Metric title="Expirados" value={data.clients.filter((client) => client.status === "EXPIRADO").length} icon="…" note="Renovação não confirmada" tone="pink" />
      </section>
      <section className="panel table-panel">
        <div className="panel-heading"><div><h2>Todos os clientes</h2><p>{clients.length} de {data.clients.length} registros</p></div></div>
        <DataTable columns={["CLIENTE", "DISCORD", "SERVIÇO / CONTRATO", "MENSALIDADE", "ENTRADA", "RENOVAÇÃO", "STATUS", "AÇÕES"]}><ClientRows clients={clients} canEdit={canEdit} onView={onView} onEdit={onEdit} onDelete={onDelete} onConfirmRenewal={onConfirmRenewal} onCancelContract={onCancelContract} /></DataTable>
      </section>
      {(discordAccess || whatsAppCompanyId || canReceive) && <ClientCollectionPanel data={data} clients={clients} discordAccess={discordAccess}
        whatsAppCompanyId={whatsAppCompanyId} onReceive={canReceive ? onReceive : null} />}
    </>
  );
}

function SalesPage({ data, canEdit, onNewSale }) {
  const sales = data.clients.flatMap((client) => getClientContracts(client).map((contract) => ({ client, contract })))
    .sort((a, b) => String(b.contract.renewal || "").localeCompare(String(a.contract.renewal || "")));
  return <>
    <PageHeading title="Cadastrar venda" description="Registre um serviço para um cliente existente ou cadastre um novo cliente durante a venda."
      action={canEdit && <button className="button button-primary" type="button" onClick={onNewSale}><span className="button-symbol">+</span> Nova venda</button>} />
    <section className="metric-grid">
      <Metric title="Vendas / serviços" value={sales.length} icon="⌘" note="Serviços vinculados a clientes" />
      <Metric title="Clientes cadastrados" value={data.clients.length} icon="◎" note="Inclui clientes sem serviço ativo" tone="green" />
      <Metric title="Serviços ativos" value={sales.filter(({ contract }) => contract.status === "ATIVO" || String(contract.status).startsWith("PRAZO ")).length} icon="✓" note="Contratos em andamento" tone="orange" />
    </section>
    <section className="panel table-panel">
      <div className="panel-heading"><div><h2>Vendas registradas</h2><p>Histórico dos serviços vinculados aos clientes</p></div></div>
      <DataTable columns={["CLIENTE", "SERVIÇO", "MENSALIDADE", "PRÓXIMA RENOVAÇÃO", "STATUS"]}>
        {sales.map(({ client, contract }) => <tr key={`${client.id}-${contract.id}`}>
          <td><PersonCell person={client} subtitle={client.company} /></td>
          <td><span className="client-service-cell">{contract.plan || "—"}{contract.cancellationScheduledFor && <small>Cancelamento agendado para {formatShortDate(contract.cancellationScheduledFor)}</small>}</span></td>
          <td>{formatCurrency(contract.monthly)}</td><td>{formatShortDate(contract.renewal)}</td><td><Status value={contract.status} /></td>
        </tr>)}
        {!sales.length && <tr><td colSpan="5" className="empty-state">Nenhuma venda registrada. Clientes podem ser cadastrados sem um serviço ativo.</td></tr>}
      </DataTable>
    </section>
  </>;
}


function ClientCollectionPanel({ data, clients, discordAccess, whatsAppCompanyId, onReceive }) {
  const discord = useDiscordFinanceActions(discordAccess);
  const [receivingEntry, setReceivingEntry] = useState(null);
  const [whatsApp, setWhatsApp] = useState(null);
  useEffect(() => {
    if (!whatsAppCompanyId) return;
    return subscribeWhatsAppTemplate(whatsAppCompanyId,
      text => setWhatsApp({ companyId: whatsAppCompanyId, text }),
      () => setWhatsApp({ companyId: whatsAppCompanyId, error: true }));
  }, [whatsAppCompanyId]);
  const activeWhatsApp = whatsApp?.companyId === whatsAppCompanyId ? whatsApp : null;
  const byId = new Map(clients.map(client => [client.id, client]));
  const open = data.transactions.filter(entry => entry.revenueKind === "monthly" && byId.has(entry.clientId) && canMarkCollectionReceived(entry))
    .sort((a, b) => a.date.localeCompare(b.date));
  const delivery = useDiscordDeliveryStatus(discordAccess?.companyId, open);
  return <section className="panel table-panel client-collections">
    <div className="panel-heading"><div><h2>Cobranças dos clientes</h2><p>Envie lembretes ou dê baixa sem mudar o vencimento.</p></div>
      {discordAccess && <button className="button button-secondary" type="button" disabled={discord.disabled}
        onClick={() => void discord.request("clear")}>Limpar resumo de hoje</button>}
    </div>
    {discord.notice && <p className="notice" role="status">{discord.notice}</p>}
    {activeWhatsApp?.error && <p className="notice" role="status">Modelo do WhatsApp indisponível.</p>}
    {receivingEntry && onReceive && <ReceiveCollectionDialog key={receivingEntry.id} entry={receivingEntry}
      onClose={() => setReceivingEntry(null)} onSave={onReceive} />}
    <DataTable columns={["CLIENTE / COBRANÇA", "VENCIMENTO", "VALOR", "STATUS", "AÇÕES"]}>
      {open.map(entry => {
        const client = byId.get(entry.clientId);
        const whatsAppUrl = financeWhatsAppUrl(entry, client, activeWhatsApp?.text);
        return <tr key={entry.id}><td><strong className="table-strong">{client.name || client.company}</strong>
          <small className="receipt-date">{entry.description}</small></td><td>{formatShortDate(entry.date)}</td>
          <td>{formatCurrency(entry.amount)}</td><td><Status value={entry.status} />
            {discordAccess && <DiscordDeliveryStatus record={delivery.forEntry(entry)} ready={delivery.ready} error={delivery.error} />}
          </td><td><div className="row-actions">
                {discordAccess && entry.clientId && entry.revenueKind === "monthly" && canMarkCollectionReceived(entry) &&
                  <button className="row-action finance-action finance-action-discord" type="button" disabled={discord.disabled}
                    onClick={() => void discord.request("manual", entry)} aria-label={"Enviar cobrança pelo Discord: " + entry.description} title="Enviar pelo Discord">
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor"><path d="M19.73 4.87a18.1 18.1 0 0 0-4.46-1.38c-.19.34-.42.8-.58 1.16a16.8 16.8 0 0 0-5.38 0c-.16-.37-.39-.82-.58-1.16a18.1 18.1 0 0 0-4.46 1.38C1.45 9.04.68 13.1 1.06 17.1a18.1 18.1 0 0 0 5.47 2.76c.44-.6.83-1.22 1.17-1.89-.64-.24-1.25-.54-1.83-.88l.45-.36c3.53 1.63 7.35 1.63 10.84 0l.45.36c-.58.34-1.2.64-1.84.88.34.67.73 1.3 1.17 1.89a18.1 18.1 0 0 0 5.47-2.76c.45-4.64-.77-8.66-2.68-12.23ZM8.4 14.7c-1.06 0-1.92-.97-1.92-2.16s.85-2.16 1.92-2.16c1.08 0 1.93.98 1.92 2.16 0 1.2-.85 2.16-1.92 2.16Zm7.2 0c-1.06 0-1.92-.97-1.92-2.16s.85-2.16 1.92-2.16c1.08 0 1.93.98 1.92 2.16 0 1.2-.84 2.16-1.92 2.16Z" /></svg>
                  </button>}
                {whatsAppUrl && <a className="row-action finance-action finance-action-whatsapp" href={whatsAppUrl}
                  target="_blank" rel="noopener noreferrer" aria-label={"Abrir cobrança no WhatsApp: " + entry.description} title="Abrir no WhatsApp">
                  <WhatsAppIcon />
                </a>}
                {onReceive && canMarkCollectionReceived(entry) && <button className="row-action renewal-confirm finance-action" type="button" onClick={() => setReceivingEntry(entry)} aria-label={"Marcar como recebido: " + entry.description} title="Marcar como recebido">
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>
                </button>}

          </div></td></tr>;
      })}
      {!open.length && <tr><td colSpan="5" className="empty-state">Nenhuma mensalidade em aberto para estes clientes.</td></tr>}
    </DataTable>
  </section>;
}

function FinancePage({ data, search, onDelete, onSavePlan, canEdit, canDeleteLinked, onSaveCash }) {
  const [editingEntry, setEditingEntry] = useState(null);
  const clientsById = useMemo(() => new Map(data.clients.map(client => [client.id, client])), [data.clients]);
  const [draftPlan, setDraftPlan] = useState(() => ({
    savingPercent: data.financePlan?.savingPercent ?? 0,
    savingFixed: data.financePlan?.savingFixed ?? 0,
    investingPercent: data.financePlan?.investingPercent ?? 0,
    investingFixed: data.financePlan?.investingFixed ?? 0,
  }));

  const cash = data.transactions.filter(isCashMovement);
  const transactions = cash.filter(entry => [entry.description, entry.category, entry.type, entry.status, clientsById.get(reportClientIdFor(entry))?.name]
    .some(value => String(value || "").toLocaleLowerCase("pt-BR").includes(search)))
    .sort((a, b) => String(cashMovementDate(b)).localeCompare(String(cashMovementDate(a))));
  const income = cash.filter(item => item.type === "income").reduce((total, item) => total + Number(item.amount), 0);
  const expense = cash.filter(item => item.type === "expense").reduce((total, item) => total + Number(item.amount), 0);
  const allocation = getFinanceAllocation(cash, draftPlan);
  function submitPlan(event) {
    event.preventDefault();
    if (!canEdit) return;
    onSavePlan({
      savingPercent: Number(draftPlan.savingPercent),
      savingFixed: Number(draftPlan.savingFixed),
      investingPercent: Number(draftPlan.investingPercent),
      investingFixed: Number(draftPlan.investingFixed),
    });
  }

  return (
    <>

      <PageHeading title="Financeiro" description="Acompanhe o que já entrou e saiu do caixa." />
      {canEdit && editingEntry && <CashMovementDialog key={editingEntry.id} entry={editingEntry}
        clients={data.clients} onClose={() => setEditingEntry(null)} onSave={onSaveCash} />}
      <section className="finance-summary">
        <article className="finance-card income"><span>Entradas recebidas</span><strong>{formatCurrency(income)}</strong></article>
        <article className="finance-card expense"><span>Gastos pagos</span><strong>{formatCurrency(expense)}</strong></article>
        <article className="finance-card"><span>Saldo da operação</span><strong>{formatCurrency(income - expense)}</strong><span className="finance-card-note">Após descontar o total separado: {formatCurrency(allocation.operatingBalance - allocation.total)}</span></article>
        <article className="finance-card allocation-total"><span>Total separado</span><strong>{formatCurrency(allocation.total)}</strong></article>
      </section>
      {canEdit && <details className="panel cash-new-movement">
        <summary>Novo lançamento manual</summary>
        <CashMovementEditor clients={data.clients} onSave={onSaveCash} />
      </details>}
      <section className="finance-workspace">
        <section className="panel table-panel">
          <div className="panel-heading"><div><h2>Lançamentos</h2><p>Somente pagamentos recebidos e gastos pagos</p></div></div>
          <DataTable columns={["DESCRIÇÃO", "CATEGORIA", "DATA", "TIPO", "VALOR", "STATUS", "AÇÕES"]}>
            {transactions.map(entry => {
              const attributedClient = entry.reportClientId ? clientsById.get(reportClientIdFor(entry)) : null;
              return <tr key={entry.id}>
                <td><strong className="table-strong">{entry.description}</strong>{attributedClient && <small className="receipt-date">{attributedClient.name || attributedClient.company}</small>}<PaymentProofLink value={entry.paymentProofUrl} /></td>
                <td>{entry.category}</td><td>{formatShortDate(cashMovementDate(entry))}</td>
                <td><span className={entry.type === "income" ? "positive" : ""}>{entry.type === "income" ? "Receita" : "Despesa"}</span></td>
                <td className={entry.type === "income" ? "amount-income" : "amount-expense"}>{entry.type === "income" ? "+" : "−"} {formatCurrency(entry.amount)}</td>
                <td><Status value={entry.status} /></td><td><div className="row-actions">
                  {canEdit && <button className="row-action finance-action" type="button" onClick={() => setEditingEntry(entry)} aria-label={"Editar lançamento: " + entry.description} title="Editar lançamento">✎</button>}
                  {canEdit && (!entry.clientId || canDeleteLinked) && <button className="row-action" type="button" onClick={() => onDelete(entry)} aria-label={"Excluir lançamento: " + entry.description} title="Excluir lançamento">×</button>}
                </div></td>
              </tr>;
            })}
            {!transactions.length && <tr><td colSpan="7" className="empty-state">{cash.length ? "Nenhum lançamento encontrado." : "Nenhuma movimentação de caixa registrada."}</td></tr>}
          </DataTable>
        </section>
        <section className="panel finance-allocation-panel">
          <div className="panel-heading"><div><h2>Separar investimento</h2><p>Defina percentuais e valores fixos para seu saldo.</p></div></div>
          <div className="allocation-results">
            <article><span>Guardar</span><strong>{formatCurrency(allocation.saving)}</strong></article>
            <article><span>Investir</span><strong>{formatCurrency(allocation.investing)}</strong></article>
          </div>
          <p className="allocation-note">Percentuais calculados sobre o saldo positivo da operação ({formatCurrency(allocation.operatingBalance)}). Valores fixos são somados ao cálculo.</p>
          {canEdit && <form className="allocation-form" onSubmit={submitPlan}>
            <div className="allocation-fields">
              <div className="form-field"><label htmlFor="saving-percent">Guardar (%)</label><input id="saving-percent" name="savingPercent" type="number" min="0" max="100" step="0.01" value={draftPlan.savingPercent} onChange={(event) => setDraftPlan((current) => ({ ...current, savingPercent: event.target.value }))} /></div>
              <div className="form-field"><label htmlFor="saving-fixed">Valor fixo (R$)</label><input id="saving-fixed" name="savingFixed" type="number" min="0" step="0.01" value={draftPlan.savingFixed} onChange={(event) => setDraftPlan((current) => ({ ...current, savingFixed: event.target.value }))} /></div>
              <div className="form-field"><label htmlFor="investing-percent">Investir (%)</label><input id="investing-percent" name="investingPercent" type="number" min="0" max="100" step="0.01" value={draftPlan.investingPercent} onChange={(event) => setDraftPlan((current) => ({ ...current, investingPercent: event.target.value }))} /></div>
              <div className="form-field"><label htmlFor="investing-fixed">Valor fixo (R$)</label><input id="investing-fixed" name="investingFixed" type="number" min="0" step="0.01" value={draftPlan.investingFixed} onChange={(event) => setDraftPlan((current) => ({ ...current, investingFixed: event.target.value }))} /></div>
            </div>
            <button className="button button-primary allocation-save" type="submit">Salvar separação</button>
          </form>}
        </section>
      </section>
    </>
  );
}

function ServicesPage({ data, search, onNew, onEdit, onDelete, onToggle, canEdit }) {
  const services = data.services.filter((service) => [service.name, service.type, service.status].some((value) => String(value || "").toLocaleLowerCase("pt-BR").includes(search)));
  const sites = data.services.filter((service) => service.type === "Site");
  const bots = data.services.filter((service) => service.type === "Bot");
  return (
    <>
      <PageHeading title="Serviços" description="Acompanhe os serviços e projetos da sua operação." action={canEdit && <button className="button button-primary" type="button" onClick={onNew}><span className="button-symbol">+</span> Novo serviço</button>} />
      <section className="service-grid">
        <article className="service-card"><div className="service-card-top"><div className="service-card-title"><span className="metric-icon">⌘</span><span><strong>Sites e aplicações</strong><small>Catálogo de serviços da empresa</small></span></div><span className="role-pill">{sites.length} serviços</span></div><p>Cadastre os serviços disponíveis para vincular aos clientes e seus valores.</p><div className="service-card-stats"><span><strong>{sites.filter((item) => item.status === "Ativo").length}</strong>Ativos</span><span><strong>{sites.filter((item) => item.status !== "Ativo").length}</strong>Em implantação</span></div></article>
        <article className="service-card"><div className="service-card-top"><div className="service-card-title"><span className="metric-icon orange">✳</span><span><strong>Bots e automações</strong><small>Catálogo de serviços da empresa</small></span></div><span className="role-pill">{bots.length} serviços</span></div><p>Cadastre bots e automações e selecione-os depois no cadastro do cliente.</p><div className="service-card-stats"><span><strong>{bots.filter((item) => item.status === "Ativo").length}</strong>Ativos</span><span><strong>{bots.filter((item) => item.status !== "Ativo").length}</strong>Em implantação</span></div></article>
      </section>
      <section className="panel table-panel">
        <div className="panel-heading"><div><h2>Serviços cadastrados</h2><p>{services.length} de {data.services.length} registros</p></div></div>
        <DataTable columns={["SERVIÇO", "TIPO", "MENSALIDADE", "VALOR FIXO", "STATUS", "AÇÕES"]}>
          {services.map((service) => <tr key={service.id}>
            <td><strong className="table-strong">{service.name}</strong></td><td>{service.type}</td><td>{formatCurrency(service.monthly)}</td><td>{formatCurrency(service.entryAmount)}</td>
            <td>{canEdit ? <button className="status-button" type="button" onClick={() => onToggle(service)} aria-label={`Alterar status de ${service.name}`}><Status value={service.status} /></button> : <Status value={service.status} />}</td>
            <td>{canEdit && <div className="row-actions">
              <button className="row-action" type="button" onClick={() => onEdit(service)} aria-label={`Editar ${service.name}`} title="Editar serviço">✎</button>
              <button className="row-action" type="button" onClick={() => onDelete(service)} aria-label={`Excluir ${service.name}`}>×</button>
            </div>}</td>
          </tr>)}
          {!services.length && <tr><td colSpan="6" className="empty-state">{data.services.length ? "Nenhum serviço encontrado." : "Cadastre seu primeiro serviço."}</td></tr>}
        </DataTable>
      </section>
    </>
  );
}

function MemberEditDialog({ member, onClose, onSave }) {
  const dialogRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget).entries());
      await onSave({ name: values.name, role: values.role });
    } catch (saveError) {
      setError(saveError.message || "Não foi possível atualizar o membro.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="app-dialog" ref={dialogRef} aria-labelledby="member-edit-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="dialog-card" onSubmit={handleSubmit}>
        <div className="dialog-heading">
          <div><span className="eyebrow">EQUIPE</span><h2 id="member-edit-title">Editar pessoa</h2></div>
          <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="dialog-fields">
          <Field label="Nome" name="name" full defaultValue={member.name} />
          <Field label="Nível de acesso" name="role" full choices={["Administrador", "Financeiro", "Operações", "Leitura", "Membro"]} defaultValue={member.role} />
        </div>
        <p className="security-note">A alteração do nível de acesso atualiza a permissão de gerenciamento de usuários desta conta.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Salvando..." : "Salvar alterações"}</button>
        </div>
      </form>
    </dialog>
  );
}

function AccountDialog({ profile, canManageUsers, onClose, onSave, onChangePassword }) {
  const dialogRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget).entries());
      await onSave(values);
    } catch (saveError) {
      setError(saveError.message || "Não foi possível atualizar seu perfil.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="app-dialog" ref={dialogRef} aria-labelledby="account-dialog-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="dialog-card" onSubmit={handleSubmit}>
        <div className="dialog-heading">
          <div><span className="eyebrow">MEU PERFIL</span><h2 id="account-dialog-title">Dados da conta</h2></div>
          <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="dialog-fields">
          <Field label="Nome" name="name" full defaultValue={profile.name} />
          <Field label="Usuário de acesso" name="username" full defaultValue={profile.username} />
          {canManageUsers && <Field label="Nível de acesso" name="role" full choices={["Administrador", "Financeiro", "Operações", "Leitura", "Membro"]} defaultValue={profile.privilege} />}
          <Field label="Senha atual (necessária para trocar o usuário)" name="currentPassword" type="password" full required={false} autoComplete="current-password" />
        </div>
        <p className="security-note">Seu usuário é também seu login. Para alterá-lo, confirme sua senha atual. A senha nunca é salva no Firestore.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onChangePassword} disabled={saving}>Trocar senha</button>
          <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Salvando..." : "Salvar perfil"}</button>
        </div>
      </form>
    </dialog>
  );
}

function PasswordDialog({ onClose, onSave }) {
  const dialogRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (values.newPassword.length < 6) {
      setError("A nova senha deve ter pelo menos 6 caracteres.");
      return;
    }
    if (values.newPassword !== values.confirmPassword) {
      setError("A confirmação não corresponde à nova senha.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(values.currentPassword, values.newPassword);
    } catch (saveError) {
      setError(saveError.message || "Não foi possível alterar a senha.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog className="app-dialog" ref={dialogRef} aria-labelledby="password-dialog-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="dialog-card" onSubmit={handleSubmit}>
        <div className="dialog-heading">
          <div><span className="eyebrow">SEGURANÇA</span><h2 id="password-dialog-title">Trocar senha</h2></div>
          <button className="icon-button dialog-close" type="button" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="dialog-fields">
          <Field label="Senha atual" name="currentPassword" type="password" full autoComplete="current-password" />
          <Field label="Nova senha" name="newPassword" type="password" minLength="6" full autoComplete="new-password" />
          <Field label="Confirme a nova senha" name="confirmPassword" type="password" minLength="6" full autoComplete="new-password" />
        </div>
        <p className="security-note">Sua identidade será confirmada com a senha atual. A senha nova deve ter no mínimo 6 caracteres.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Atualizando..." : "Trocar senha"}</button>
        </div>
      </form>
    </dialog>
  );
}

function TeamPage({
  data,
  search,
  onNew,
  onDelete,
  onEdit,
  canManageUsers,
  platformAdmin,
  globalTeamMode,
  globalMembers,
  globalTeamLoading,
  globalTeamError,
  onToggleGlobalTeam,
}) {
  const allMembers = globalTeamMode ? globalMembers : data.team;
  const members = allMembers.filter((person) =>
    [person.name, person.username, person.email, person.role, person.status, person.companyId]
      .some((value) => String(value || "").toLocaleLowerCase("pt-BR").includes(search)));
  const administratorCount = allMembers.filter((person) => person.role === "Administrador").length;
  return (
    <>
      <PageHeading
        title={globalTeamMode ? "Usuários de todas as empresas" : "Equipe"}
        description={globalTeamMode ? "Gerencie nomes e funções sem acessar os dados comerciais das empresas." : "Organize as pessoas e os níveis de acesso da sua operação."}
        action={<div className="row-actions">
          {platformAdmin && <button className="button button-secondary" type="button" onClick={onToggleGlobalTeam}>{globalTeamMode ? "Equipe desta empresa" : "Todas as empresas"}</button>}
          {!globalTeamMode && (canManageUsers || platformAdmin) && <button className="button button-primary" type="button" onClick={onNew}><span className="button-symbol">+</span> Adicionar pessoa</button>}
        </div>}
      />
      <section className="metric-grid">
        <Metric title="Pessoas na equipe" value={allMembers.length} icon="♙" note={globalTeamMode ? "Em todas as empresas" : "Membros cadastrados"} />
        <Metric title="Administradores" value={administratorCount} icon="◇" note="Acesso de gerenciamento" tone="orange" />
        <Metric title="Acessos ativos" value={allMembers.filter((person) => person.status === "Ativo").length} icon="✓" note="Contas habilitadas" tone="green" />
        <Metric title="Níveis de acesso" value={new Set(allMembers.map((person) => person.role)).size} icon="⌘" note="Papéis configurados" tone="pink" />
      </section>
      <section className="panel table-panel">
        <div className="panel-heading"><div><h2>{globalTeamMode ? "Usuários cadastrados" : "Membros da equipe"}</h2><p>{globalTeamMode ? "Login e senha de terceiros continuam sendo gerenciados no Firebase Console." : "Os acessos são organizados por função"}</p></div></div>
        <DataTable columns={globalTeamMode ? ["PESSOA", "USUÁRIO", "EMPRESA", "NÍVEL DE ACESSO", "STATUS", "AÇÕES"] : ["PESSOA", "USUÁRIO", "E-MAIL DE CONTATO", "NÍVEL DE ACESSO", "STATUS", "AÇÕES"]}>
          {members.map((person) => <tr key={`${person.companyId || "local"}-${person.authUid || person.id}`}><td><PersonCell person={person} subtitle={person.role} tone={person.tone} /></td><td>{person.username ? `@${person.username}` : "—"}</td>{globalTeamMode ? <td>{person.companyId}</td> : <td>{person.email || "—"}</td>}<td><span className="role-pill">{person.role}</span></td><td><Status value={person.status} /></td><td><div className="row-actions">{globalTeamMode ? platformAdmin && person.status === "Ativo" && <button className="row-action" type="button" disabled={!person.profileIndexed} onClick={() => onEdit(person)} aria-label={`Editar ${person.name}`} title={person.profileIndexed ? "Editar pessoa" : "Aguardando sincronização da equipe pelo administrador da empresa"}>✎</button> : <>{canManageUsers && person.authUid && <button className="row-action" type="button" onClick={() => onEdit(person)} aria-label={`Editar ${person.name}`} title="Editar pessoa">✎</button>}{canManageUsers && <button className="row-action" type="button" onClick={() => onDelete(person)} aria-label={`Remover ${person.name}`}>×</button>}</>}</div></td></tr>)}
          {!members.length && <tr><td colSpan="6" className="empty-state">{globalTeamError || (globalTeamLoading ? "Carregando usuários..." : globalTeamMode ? "Nenhum usuário vinculado foi encontrado." : data.team.length ? "Nenhuma pessoa encontrada." : "Adicione o primeiro membro da equipe.")}</td></tr>}
        </DataTable>
      </section>
      <p className="security-note">{globalTeamMode ? "A lista global reúne vínculos Firebase. Perfis antigos são indexados quando um administrador da empresa entra no app; até lá, a edição fica desabilitada. Senhas e login de terceiros não podem ser alterados pelo app no plano Spark." : "Administradores gerenciam a equipe. O Firestore restringe as alterações de acordo com a função."}</p>
    </>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [data, setData] = useState(null);
  const [membership, setMembership] = useState(null);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [currentPage, setCurrentPage] = useState("overview");
  const [pageTransition, setPageTransition] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [theme, setTheme] = useState(getSavedTheme);
  const [dialogType, setDialogType] = useState("");
  const [editingClient, setEditingClient] = useState(null);
  const [viewingClientId, setViewingClientId] = useState(null);
  const [editingService, setEditingService] = useState(null);
  const [renewingCollection, setRenewingCollection] = useState(null);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [accountDialogOpen, setAccountDialogOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [globalTeamMode, setGlobalTeamMode] = useState(false);
  const [globalMembers, setGlobalMembers] = useState([]);
  const [globalTeamLoading, setGlobalTeamLoading] = useState(false);
  const [globalTeamError, setGlobalTeamError] = useState("");
  const [toast, setToast] = useState("");
  const businessAccess = getCompanyBusinessAccess(membership);
  const canViewFinance = businessAccess.editFinance || (membership?.active === true && membership.businessRole === "Leitura");
  const canDesignDiscord = canManageDiscordDesigner(membership, user?.email);
  const canDesignWhatsApp = canDesignDiscord;
  const visiblePage = (!canViewFinance && ["overview", "finance"].includes(currentPage)) ||
    (currentPage === "discord" && !canDesignDiscord) || (currentPage === "whatsapp" && !canDesignWhatsApp) ? "clients" : currentPage;
  const [storageError, setStorageError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const dataRef = useRef(null);
  const writeQueueRef = useRef(Promise.resolve());
  const pageTransitionTimerRef = useRef(null);
  const pendingPageRef = useRef(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(themeStorageKey, theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#101522" : "#f5f7fb");
  }, [theme]);

  useEffect(() => () => {
    if (pageTransitionTimerRef.current) window.clearTimeout(pageTransitionTimerRef.current);
  }, []);

  useEffect(() => {
    if (!firebaseConfigured || !firebaseAuth) {
      window.location.replace(loginPath);
      return undefined;
    }
    let active = true;
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (authenticatedUser) => {
      if (!authenticatedUser) {
        window.location.replace(loginPath);
        return;
      }
      setUser(authenticatedUser);
      setMembership(null);
      setPlatformAdmin(false);
      setAuthReady(false);
      setData(null);
      dataRef.current = null;
      let platformAdminAccess = false;
      try {
        platformAdminAccess = await loadPlatformAdminAccess(authenticatedUser.uid);
      } catch (error) {
        console.error("Não foi possível verificar o acesso de administrador global.", error);
        if (active) setToast("Não foi possível verificar o acesso global. Confira as regras do Firestore.");
      }
      try {
        const currentData = await loadData(authenticatedUser.uid);
        if (active) {
          setPlatformAdmin(platformAdminAccess);
          dataRef.current = currentData;
          setData(currentData);
          setStorageError("");
        }
      } catch (error) {
        console.error("Não foi possível carregar os dados do Firebase.", error);
        if (active) setStorageError(error.message);
      } finally {
        if (active) setAuthReady(true);
      }
    }, (error) => {
      console.error("Não foi possível validar a sessão do Firebase.", error);
      window.location.replace(loginPath);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user || !dataRef.current || !businessAccess.editOperations) return undefined;

    function checkDueRenewals() {
      commit((current) => syncClientRenewalStatuses(current));
    }

    checkDueRenewals();
    const interval = window.setInterval(checkDueRenewals, 60_000);
    window.addEventListener("focus", checkDueRenewals);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", checkDueRenewals);
    };
  }, [user, businessAccess.editOperations]);

  useEffect(() => {
    if (!user || !data) return undefined;
    let active = true;
    let unsubscribe = () => {};

    subscribeData(user.uid, (sharedData) => {
      if (!active) return;
      dataRef.current = sharedData;
      setData(sharedData);
      setStorageError("");
    }, (error) => {
      console.error("Não foi possível sincronizar os dados compartilhados da empresa.", error);
      if (error.code === "membership/not-found") {
        signOut(firebaseAuth)
          .then(() => window.location.replace(loginPath))
          .catch((signOutError) => {
            console.error("Não foi possível encerrar a sessão sem vínculo de empresa.", signOutError);
            if (active) setStorageError("O vínculo com a empresa foi removido. Encerre a sessão e entre novamente.");
          });
        return;
      }
      if (active) setToast("A sincronização com o Firebase falhou. Verifique as regras e sua conexão.");
    }, (accountMembership) => {
      if (active) setMembership(accountMembership);
    }).then((stop) => {
      unsubscribe = stop;
      if (!active) unsubscribe();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [user, Boolean(data)]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    function handleShortcut(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector("#global-search")?.focus();
      }
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, []);

  const search = searchTerm.trim().toLocaleLowerCase("pt-BR");

  function submitSearch(event) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    navigate("clients", true);
  }

  function commit(update, message, mode = "operations") {
    const operation = writeQueueRef.current.then(async () => {
      if (!dataRef.current) throw new Error("Os dados ainda não foram carregados.");
      const { changed } = await updateData(user.uid, update, mode);
      if (!changed) return;
      if (message) setToast(message);
    });
    writeQueueRef.current = operation.catch((error) => {
      console.error("Não foi possível salvar os dados no Firebase.", error);
      setToast("Não foi possível salvar no Firebase. Verifique sua conexão e as regras do Firestore.");
    });
  }

  function addActivity(current, text, tone = "green") {
    return {
      ...current,
      activity: [{
        text,
        createdAt: new Date().toISOString(),
        tone,
      }, ...current.activity].slice(0, 8),
    };
  }

  async function handleSave(type, values, clientToUpdate = null, serviceToUpdate = null, contractToUpdateId) {
    const normalizedName = values.name?.trim();
    const maySave = type === "member" ? businessAccess.admin || platformAdmin
      : type === "transaction" ? businessAccess.editFinance
      : ["client", "contract", "sale", "service"].includes(type) && businessAccess.editOperations;
    if (!maySave) throw new Error("Seu perfil não pode alterar estes dados.");
    if (type === "member") {
      const member = {
        id: createId("u"),
        name: normalizedName,
        username: values.username.trim().toLocaleLowerCase("en-US"),
        email: values.email.trim(),
        role: values.role,
        initials: normalizedName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase(),
        tone: "avatar-blue",
        status: "Ativo",
      };
      await writeQueueRef.current;
      const result = await createTeamMemberAccount(
        user.uid,
        member.username,
        values.password,
        member,
        (current, savedMember) => addActivity(
          { ...current, team: [...current.team, savedMember] },
          `${normalizedName} foi adicionado à equipe`,
        ),
        values.targetCompanyId?.trim() || membership?.companyId,
      );
      if (result.data) {
        dataRef.current = result.data;
        setData(result.data);
      }
      setToast(`Usuário @${result.username} criado e vinculado à empresa ${result.companyId}.`);
      setDialogType("");
      return;
    }
    if (type === "service") {
      const serviceChanges = {
        name: normalizedName,
        type: values.type,
        monthly: Number(values.monthly),
        entryAmount: Number(values.entryAmount || 0),
        status: values.status,
      };
      if (serviceToUpdate) {
        await updateService(user.uid, serviceToUpdate.id, serviceChanges);
        setToast(`Serviço ${normalizedName} atualizado. Clientes atualizados; cobranças aguardam revisão do Financeiro.`);
      } else {
        await createService(user.uid, { id: createId("s"), ...serviceChanges });
        setToast("Serviço cadastrado com sucesso.");
      }
      setDialogType("");
      setEditingService(null);
      return;
    }

    commit((current) => {
      if (type === "sale") {
        const selectedService = current.services.find((item) => item.id === values.serviceId);
        if (!selectedService) throw new Error("Selecione um serviço válido para esta venda.");
        const existingClient = values.clientId === "__new__"
          ? null
          : current.clients.find((item) => item.id === values.clientId);
        if (values.clientId !== "__new__" && !existingClient) throw new Error("O cliente selecionado não está mais cadastrado.");
        const saleClient = existingClient || withClientContracts({
          id: createId("c"),
          name: normalizedName,
          company: values.company.trim(),
          email: values.email.trim(),
          whatsapp: values.whatsapp.trim(),
          discord: values.discord.trim(),
          initials: normalizedName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase(),
        }, []);
        const contract = {
          id: createId("ct"),
          serviceId: selectedService.id,
          plan: selectedService.name,
          serviceType: selectedService.type,
          monthly: Number(values.monthly),
          entryAmount: Number(values.entryAmount || 0),
          renewal: values.renewal,
          status: getClientRenewalStatus({ renewal: values.renewal, status: "ATIVO" }),
          revenueExclusions: [],
        };
        const savedClient = withClientContracts(saleClient, [...getClientContracts(saleClient), contract]);
        const clients = existingClient
          ? current.clients.map((entry) => entry.id === existingClient.id ? savedClient : entry)
          : [...current.clients, savedClient];
        const next = {
          ...current,
          clients,
          transactions: syncClientRevenue(current.transactions, savedClient),
        };
        return addActivity(next, `Venda de ${contract.plan} cadastrada para ${savedClient.name}`);
      }
      if (type === "contract") {
        const selectedService = dataRef.current?.services.find((service) => service.id === values.serviceId);
        if (!clientToUpdate || !selectedService) throw new Error("Selecione um serviço válido para este cliente.");
        const addedContract = {
          id: createId("ct"),
          serviceId: selectedService.id,
          plan: selectedService.name,
          serviceType: selectedService.type,
          monthly: Number(values.monthly),
          entryAmount: Number(values.entryAmount || 0),
          renewal: values.renewal,
          status: getClientRenewalStatus({ renewal: values.renewal, status: values.status }),
          revenueExclusions: [],
        };
        const savedClient = withClientContracts(
          clientToUpdate,
          [...getClientContracts(clientToUpdate), addedContract],
        );
        const next = {
          ...current,
          clients: current.clients.map((entry) => entry.id === clientToUpdate.id ? savedClient : entry),
          transactions: syncClientRevenue(current.transactions, savedClient),
        };
        return addActivity(next, `Serviço ${addedContract.plan} adicionado para ${clientToUpdate.name}`);
      }
      if (type === "client") {
        const latestClient = clientToUpdate ? current.clients.find(item => item.id === clientToUpdate.id) : null;
        if (clientToUpdate && !latestClient) throw new Error("O cliente não está mais cadastrado.");
        const oldContract = latestClient && getClientContracts(latestClient).find(item => item.id === contractToUpdateId);
        if (latestClient && contractToUpdateId && !oldContract) throw new Error("O serviço selecionado não está mais vinculado ao cliente.");
        const clientFields = {
          ...latestClient,
          ...values,
          id: clientToUpdate?.id || createId("c"),
          name: normalizedName,
          photoUrl: validateProfilePhotoUrl(values.photoUrl || ""),
          email: values.email.trim(),
          whatsapp: values.whatsapp.trim(),
          discord: values.discord.trim(),
          initials: normalizedName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase(),
        };
        let savedClient = latestClient
          ? { ...clientFields, contracts: getClientContracts(latestClient) }
          : withClientContracts(clientFields, []);
        if (oldContract) {
          const selectedService = dataRef.current?.services.find((service) => service.id === values.serviceId);
          const editedContract = {
            ...oldContract,
            serviceId: selectedService?.id || oldContract.serviceId || "",
            plan: selectedService?.name || oldContract.plan || "",
            serviceType: selectedService?.type || oldContract.serviceType || "",
            monthly: Number(values.monthly),
            entryAmount: Number(values.entryAmount || 0),
            renewal: values.renewal || oldContract.renewal || "",
            status: getClientRenewalStatus({
              renewal: values.renewal || oldContract.renewal,
              status: values.status || oldContract.status,
            }),
          };
          savedClient = replaceClientContract(savedClient, contractToUpdateId, editedContract);
        }
        const clients = clientToUpdate
          ? current.clients.map((entry) => entry.id === clientToUpdate.id ? savedClient : entry)
          : [...current.clients, savedClient];
        const next = {
          ...current,
          clients,
          transactions: syncClientRevenue(current.transactions, savedClient),
        };
        return addActivity(next, clientToUpdate ? `Cliente ${normalizedName} atualizado` : `Novo cliente ${normalizedName} cadastrado`);
      }
      if (type === "transaction") {
        const transaction = { id: createId("t"), ...values, amount: Number(values.amount), type: values.type === "Receita" ? "income" : "expense" };
        const next = { ...current, transactions: [...current.transactions, transaction] };
        const movement = transaction.type === "income"
          ? `Entrada${transaction.category ? ` de ${transaction.category}` : ""}`
          : `Despesa${transaction.category ? ` · ${transaction.category}` : ""}`;
        const detail = `${movement}: ${transaction.description} · ${formatCurrency(transaction.amount)}`;
        return addActivity(next, detail, transaction.type === "income" ? "green" : "orange");
      }
      const member = { id: createId("u"), ...values, name: normalizedName, initials: normalizedName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase(), tone: "avatar-blue", status: "Ativo" };
      const next = { ...current, team: [...current.team, member] };
      return addActivity(next, `${normalizedName} foi adicionado à equipe`);
    }, ({
      client: clientToUpdate ? "Cliente atualizado com sucesso." : "Cliente cadastrado com sucesso.",
      sale: "Venda cadastrada com sucesso.",
      contract: "Serviço adicionado ao cliente com sucesso.",
      transaction: "Lançamento adicionado com sucesso.",
      service: "Serviço cadastrado com sucesso.",
      member: "Pessoa adicionada à equipe.",
    })[type], type === "transaction" ? "finance" : "operations");
    setDialogType("");
    setEditingClient(null);
  }

  function deleteItem(collection, item, label) {
    if (collection === "transactions") {
      if (!businessAccess.editFinance) return;
      if (item.clientId && !businessAccess.admin) return setToast("A remoção de cobranças vinculadas a clientes é reservada ao administrador.");
    } else if (!businessAccess.editOperations) return;
    if (!window.confirm(label)) return;
    if (collection === "services") {
      deleteService(user.uid, item.id).then(() => {
        commit((current) => addActivity(current, `Serviço ${item.name} removido`, "orange"), "Serviço removido.");
      }).catch((error) => {
        console.error("Não foi possível excluir o serviço no Firebase.", error);
        setToast(error.message || "Não foi possível excluir o serviço. Verifique sua conexão.");
      });
      return;
    }
    commit((current) => {
      let next = { ...current, [collection]: current[collection].filter((entry) => entry.id !== item.id) };
      if (collection === "clients") {
        next.transactions = removeClientRevenue(current.transactions, item);
        next = addActivity(next, `Cliente ${item.name} removido`, "orange");
      } else if (collection === "transactions") {
        const movement = item.type === "income" ? "Entrada" : "Despesa";
        next = addActivity(deleteTransaction(current, item.id), `${movement} removida: ${item.description} · ${formatCurrency(item.amount)}`, "orange");
      }
      return next;
    }, collection === "transactions" ? "Lançamento removido." : "Registro removido.", collection === "transactions" ? "finance" : "operations");
  }

  function handleConfirmRenewal(client, contractId) {
    if (!businessAccess.editOperations) return;
    if (!businessAccess.editFinance) return setToast("Peça a um administrador para renovar e registrar o recebimento.");
    const entry = renewalChargeFor(dataRef.current, client, contractId);
    if (!entry) return setToast("Não encontrei uma cobrança única para esse contrato. Confira os lançamentos antes de renovar.");
    const renewal = { entry, clientId: client.id, contractId };
    if (isCashMovement(entry)) {
      if (window.confirm("Esta mensalidade já foi recebida. Renovar sem lançar outra entrada?")) {
        void handleRenewalReceipt(renewal, entry.receivedDate || getDateInDays(0)).catch(error => setToast(error.message));
      }
    } else {
      setRenewingCollection(renewal);
    }
  }

  function handleContractCancellation(client, contract) {
    if (!businessAccess.editOperations) return;
    const cancelAtRenewal = !contract.cancellationScheduledFor;
    if (cancelAtRenewal && !contract.renewal) return setToast("Defina a próxima renovação do serviço antes de agendar o cancelamento.");
    const question = cancelAtRenewal
      ? `Agendar o cancelamento de "${contract.plan}" para ${formatShortDate(contract.renewal)}? O serviço continuará ativo até essa data.`
      : `Desfazer o cancelamento agendado de "${contract.plan}"?`;
    if (!window.confirm(question)) return;
    commit((current) => {
      const next = setClientContractCancellation(current, client.id, contract.id, cancelAtRenewal);
      return addActivity(next, cancelAtRenewal
        ? `Cancelamento de ${contract.plan} agendado para ${client.name}`
        : `Cancelamento de ${contract.plan} desfeito para ${client.name}`,
        cancelAtRenewal ? "orange" : "green");
    }, cancelAtRenewal ? "Cancelamento agendado para a próxima renovação." : "Cancelamento agendado removido.");
  }

  async function handleRenewalReceipt(renewal, date, proofUrl) {
    if (!businessAccess.editOperations || !businessAccess.editFinance) throw new Error("Seu perfil não pode registrar esta renovação.");
    const now = new Date();
    const operation = writeQueueRef.current.then(async () => {
      await updateData(user.uid, current => addActivity(
        renewAndRecordCash(current, renewal.clientId, renewal.contractId, renewal.entry, user.uid, date, now, proofUrl),
        "Renovação confirmada: " + renewal.entry.description,
      ), "finance");
      setToast("Renovação confirmada e pagamento registrado no caixa.");
    });
    writeQueueRef.current = operation.catch(() => {});
    await operation;
  }

  async function deleteMember(member) {
    if (member.role === "Administrador" && data.team.filter((person) => person.role === "Administrador").length === 1) {
      setToast("Mantenha pelo menos uma pessoa administradora.");
      return;
    }
    if (!window.confirm(`Remover ${member.name} da equipe? A pessoa perderá o acesso ao Ascend desta empresa.`)) return;
    if (!member.authUid) {
      commit((current) => {
        const team = current.team.filter((person) => person.id !== member.id);
        if (team.length === current.team.length) return current;
        return addActivity({ ...current, team }, `${member.name} foi removido da equipe`, "orange");
      }, "Membro removido da lista. A conta Firebase antiga precisa ser removida manualmente no Console.");
      return;
    }

    try {
      await writeQueueRef.current;
      const result = await deleteTeamMemberAccount(user.uid, member, (current) => {
        const team = current.team.filter((person) =>
          person.authUid !== member.authUid && person.id !== member.id);
        if (team.length === current.team.length) return current;
        return addActivity({ ...current, team }, `${member.name} foi removido da equipe`, "orange");
      });
      const next = result.data;
      dataRef.current = next;
      setData(next);
      setToast(result.membershipRemoved
        ? `${member.name} foi removido da equipe e perdeu o vínculo com a empresa.`
        : `${member.name} foi removido da lista. O vínculo Firebase não foi alterado; confira a conta em Authentication > Users se necessário.`);
    } catch (error) {
      console.error("Não foi possível remover o membro da equipe no Firebase.", error);
      setToast(error.message || "Não foi possível remover o membro. Verifique sua conexão e as regras do Firestore.");
    }
  }

  function toggleService(service) {
    if (!businessAccess.editOperations) return;
    updateService(user.uid, service.id, { status: service.status === "Ativo" ? "Inativo" : "Ativo" })
      .then(() => setToast(`Serviço ${service.status === "Ativo" ? "desativado" : "ativado"}.`))
      .catch((error) => {
        console.error("Não foi possível atualizar o serviço no Firebase.", error);
        setToast(error.message || "Não foi possível atualizar o serviço. Verifique sua conexão.");
      });
  }

  function navigate(page, preserveSearch = false) {
    if (!canViewFinance && ["overview", "finance"].includes(page)) page = "clients";
    if (page === currentPage && !pendingPageRef.current) {
      if (!preserveSearch) setSearchTerm("");
      setMenuOpen(false);
      return;
    }

    pendingPageRef.current = page;
    if (!preserveSearch) setSearchTerm("");
    setMenuOpen(false);

    if (pageTransitionTimerRef.current) window.clearTimeout(pageTransitionTimerRef.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCurrentPage(page);
      setPageTransition("");
      pendingPageRef.current = null;
      pageTransitionTimerRef.current = null;
      return;
    }

    setPageTransition("is-fading-out");
    pageTransitionTimerRef.current = window.setTimeout(() => {
      const nextPage = pendingPageRef.current;
      pendingPageRef.current = null;
      setCurrentPage(nextPage);
      setPageTransition("is-fading-in");
      pageTransitionTimerRef.current = window.setTimeout(() => {
        setPageTransition("");
        pageTransitionTimerRef.current = null;
      }, PAGE_FADE_IN_DURATION);
    }, PAGE_FADE_OUT_DURATION);
  }

  async function handleSignOut() {
    setLoggingOut(true);
    try {
      await signOut(firebaseAuth);
      window.location.replace(loginPath);
    } catch (error) {
      console.error("Não foi possível encerrar a sessão.", error);
      setToast("Não foi possível sair da conta. Tente novamente.");
      setLoggingOut(false);
    }
  }

  async function handleProfilePhotoSave(photoUrl) {
    await updateProfilePhoto(user.uid, photoUrl);
    setMembership((current) => ({ ...current, photoUrl }));
    setProfileDialogOpen(false);
    setToast(photoUrl ? "Foto de perfil atualizada." : "Foto de perfil removida.");
  }

  function getCurrentTeamMember() {
    return dataRef.current?.team.find((member) => member.authUid === user.uid) || {
      id: `account-${user.uid}`,
      name: profile.name,
      username: profile.username,
      email: "",
      role: membership?.canManageUsers ? "Administrador" : profile.privilege,
      initials: profile.initials,
      tone: "avatar-blue",
      status: "Ativo",
      authUid: user.uid,
    };
  }

  function saveUpdatedMember(updatedMember) {
    const currentData = dataRef.current;
    if (!currentData) return;
    const found = currentData.team.some((member) => member.authUid === updatedMember.authUid);
    const team = found
      ? currentData.team.map((member) => member.authUid === updatedMember.authUid ? updatedMember : member)
      : [...currentData.team, updatedMember];
    const next = { ...currentData, team };
    dataRef.current = next;
    setData(next);
  }

  async function handleTeamMemberSave(changes) {
    const member = editingMember;
    if (!member?.authUid) throw new Error("Este usuário não tem um vínculo Firebase que possa ser editado.");
    if (globalTeamMode) {
      const companyAdmins = globalMembers.filter((person) =>
        person.companyId === member.companyId && person.role === "Administrador");
      if (member.role === "Administrador" && changes.role !== "Administrador" && companyAdmins.length === 1) {
        throw new Error("Mantenha pelo menos uma pessoa administradora nesta empresa.");
      }
      const result = await updatePlatformAdminTeamMember(
        user.uid,
        member.companyId,
        member.authUid,
        changes,
      );
      setGlobalMembers((current) => current.map((person) =>
        person.companyId === result.member.companyId && person.authUid === result.member.authUid
          ? result.member
          : person));
      if (member.companyId === membership?.companyId) saveUpdatedMember(result.member);
      if (member.authUid === user.uid) setMembership(result.membership);
      setEditingMember(null);
      setToast(`Os dados de ${result.member.name} foram atualizados.`);
      return;
    }
    if (member.role === "Administrador" && changes.role !== "Administrador"
      && data.team.filter((person) => person.role === "Administrador").length === 1) {
      throw new Error("Mantenha pelo menos uma pessoa administradora na empresa.");
    }

    await writeQueueRef.current;
    const result = await updateTeamMemberAccount(user.uid, member.authUid, changes, member);
    saveUpdatedMember(result.member);
    if (member.authUid === user.uid) setMembership(result.membership);
    setEditingMember(null);
    setToast(`Os dados de ${result.member.name} foram atualizados.`);
  }

  async function toggleGlobalTeam() {
    if (globalTeamMode) {
      setGlobalTeamMode(false);
      return;
    }
    setGlobalTeamMode(true);
    setGlobalTeamLoading(true);
    setGlobalTeamError("");
    try {
      setGlobalMembers(await loadPlatformAdminTeamMembers(user.uid));
    } catch (error) {
      console.error("Não foi possível carregar a lista global de usuários.", error);
      setGlobalTeamError(error.message || "Não foi possível carregar os usuários de todas as empresas.");
    } finally {
      setGlobalTeamLoading(false);
    }
  }

  async function handleAccountSave(values) {
    const currentUser = firebaseAuth.currentUser;
    if (!currentUser?.email) throw new Error("Não foi possível identificar o e-mail desta conta no Firebase.");

    const normalizedUsername = String(values.username || "").trim().toLocaleLowerCase("en-US");
    const requestedRole = String(values.role || "");
    if (requestedRole && membership?.canManageUsers !== true) {
      throw new Error("Somente administradores ativos podem alterar a função de um usuário.");
    }
    const listedAdministrators = data.team.filter((person) => person.role === "Administrador").length;
    const currentAdministratorCount = listedAdministrators
      + (profile.privilege === "Administrador" && !data.team.some((person) => person.authUid === user.uid) ? 1 : 0);
    if (requestedRole && requestedRole !== "Administrador" && profile.privilege === "Administrador"
      && currentAdministratorCount === 1) {
      throw new Error("Mantenha pelo menos uma pessoa administradora na empresa.");
    }
    const nextEmail = usernameToFirebaseEmail(normalizedUsername, import.meta.env.VITE_FIREBASE_PROJECT_ID);
    const emailChanged = nextEmail !== currentUser.email;
    const oldEmail = currentUser.email;
    if (emailChanged && !values.currentPassword) {
      throw new Error("Informe sua senha atual para trocar o usuário de acesso.");
    }
    if (emailChanged) {
      try {
        await reauthenticateWithCredential(currentUser, EmailAuthProvider.credential(oldEmail, values.currentPassword));
        await updateEmail(currentUser, nextEmail);
      } catch (error) {
        throw getAccountAuthError(error);
      }
    }

    try {
      const result = await updateOwnAccount(user.uid, {
        name: String(values.name || "").trim(),
        username: normalizedUsername,
        ...(requestedRole ? { role: requestedRole } : {}),
      }, getCurrentTeamMember());
      saveUpdatedMember(result.member);
      setMembership(result.membership);
      setAccountDialogOpen(false);
      setToast(emailChanged ? `Perfil atualizado. Seu novo usuário de acesso é @${normalizedUsername}.` : "Perfil atualizado.");
    } catch (error) {
      if (emailChanged) {
        try {
          await updateEmail(currentUser, oldEmail);
        } catch (rollbackError) {
          console.error("Não foi possível restaurar o login após falha ao salvar o perfil.", rollbackError);
          throw new Error(`O login do Firebase mudou para @${normalizedUsername}, mas o perfil não foi salvo no Firestore e a restauração falhou. Entre usando @${normalizedUsername} e peça ao administrador para conferir seu perfil.`, { cause: error });
        }
      }
      throw error;
    }
  }

  async function handlePasswordSave(currentPassword, newPassword) {
    const currentUser = firebaseAuth.currentUser;
    if (!currentUser?.email) throw new Error("Não foi possível identificar esta conta no Firebase.");
    try {
      await reauthenticateWithCredential(currentUser, EmailAuthProvider.credential(currentUser.email, currentPassword));
      await updatePassword(currentUser, newPassword);
    } catch (error) {
      throw getAccountAuthError(error);
    }
    setPasswordDialogOpen(false);
    setToast("Sua senha foi alterada.");
  }

  const profile = useMemo(() => getUserProfile(user, data, membership), [user, data, membership]);
  const viewingClient = data?.clients.find((client) => client.id === viewingClientId);

  async function handleSaveCash(entry, fields) {
    if (!businessAccess.editFinance) throw new Error("Seu perfil não pode alterar lançamentos.");
    const operation = writeQueueRef.current.then(async () => {
      await updateData(user.uid, current => addActivity(
        saveCashMovement(current, entry, fields), entry ? "Lançamento de caixa atualizado" : "Lançamento de caixa registrado",
      ), "finance");
      setToast(entry ? "Lançamento atualizado." : "Lançamento registrado.");
    });
    writeQueueRef.current = operation.catch(() => {});
    await operation;
  }

  async function handleReceiveCollection(entry, receivedDate, proofUrl) {
    if (!businessAccess.editFinance) throw new Error("Seu perfil não pode registrar pagamentos.");
    const summary = (entry.description || "Cobrança") + " · " + formatCurrency(entry.amount);
    const receivedAt = new Date();
    const operation = writeQueueRef.current.then(async () => {
      const { changed } = await updateData(user.uid, (current) => {
        const next = markCollectionReceived(current, entry, user.uid, receivedAt, receivedDate, proofUrl);
        return next === current ? current : addActivity(next, "Recebimento confirmado: " + summary);
      }, "finance");
      setToast(changed ? "Pagamento registrado. Não serão enviados novos lembretes dessa cobrança." : "Esta cobrança já foi recebida.");
    });
    writeQueueRef.current = operation.catch(() => {});
    await operation;
  }

  if (!authReady || !user) return <div className="auth-loading" role="status">Verificando acesso...</div>;
  if (storageError) {
    return <main className="page-content"><section className="panel storage-error" role="alert"><h1>Não foi possível acessar os dados do Firebase</h1><p>{storageError}</p><p>Confira se o Firestore está criado e se as regras foram publicadas no mesmo projeto Firebase configurado no app.</p></section></main>;
  }
  if (!data) return <div className="auth-loading" role="status">Carregando Ascend...</div>;

  const common = {
    data,
    search,
    onDelete: (item) => deleteItem("clients", item, `Excluir o cliente ${item.name}?`),
    onNew: () => setDialogType(currentPage === "clients" ? "client" : currentPage === "finance" ? "transaction" : currentPage === "services" ? "service" : "member"),
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar${menuOpen ? " is-open" : ""}`} id="sidebar">
        <button className="brand brand-button" type="button" onClick={() => navigate("overview")} aria-label="Ascend, início">
          <img className="brand-mark" src={ascendMark} alt="" /><span className="brand-copy"><strong>Ascend</strong><small>GESTÃO</small></span>
        </button>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Navegação principal">
          {canViewFinance && <button className={`nav-item${currentPage === "overview" ? " is-active" : ""}`} type="button" data-page="overview" aria-current={currentPage === "overview" ? "page" : undefined} onClick={() => navigate("overview")}><span className="nav-icon" aria-hidden="true">⌂</span><span>Visão geral</span></button>}
          <div className="nav-section-label">GESTÃO</div>
          <button className={`nav-item${currentPage === "clients" ? " is-active" : ""}`} type="button" data-page="clients" aria-current={currentPage === "clients" ? "page" : undefined} onClick={() => navigate("clients")}><span className="nav-icon" aria-hidden="true">◎</span><span>Clientes</span><span className="nav-count">{data.clients.length}</span></button>
          <button className={`nav-item${currentPage === "sales" ? " is-active" : ""}`} type="button" data-page="sales" aria-current={currentPage === "sales" ? "page" : undefined} onClick={() => navigate("sales")}><span className="nav-icon" aria-hidden="true">＋</span><span>Cadastrar venda</span></button>
          {canViewFinance && <button className={`nav-item${currentPage === "finance" ? " is-active" : ""}`} type="button" data-page="finance" aria-current={currentPage === "finance" ? "page" : undefined} onClick={() => navigate("finance")}><span className="nav-icon" aria-hidden="true">R$</span><span>Financeiro</span></button>}
          {canDesignDiscord && <button className={`nav-item${currentPage === "discord" ? " is-active" : ""}`} type="button" data-page="discord" aria-current={currentPage === "discord" ? "page" : undefined} onClick={() => navigate("discord")}><span className="nav-icon" aria-hidden="true">✉</span><span>Mensagens do Discord</span></button>}
          {canDesignWhatsApp && <button className={`nav-item${currentPage === "whatsapp" ? " is-active" : ""}`} type="button" data-page="whatsapp" aria-current={currentPage === "whatsapp" ? "page" : undefined} onClick={() => navigate("whatsapp")}><span className="nav-icon" aria-hidden="true"><WhatsAppIcon /></span><span>Mensagens do WhatsApp</span></button>}
          <button className={`nav-item${currentPage === "services" ? " is-active" : ""}`} type="button" data-page="services" aria-current={currentPage === "services" ? "page" : undefined} onClick={() => navigate("services")}><span className="nav-icon" aria-hidden="true">⌘</span><span>Serviços</span></button>
          <button className={`nav-item${currentPage === "team" ? " is-active" : ""}`} type="button" data-page="team" aria-current={currentPage === "team" ? "page" : undefined} onClick={() => navigate("team")}><span className="nav-icon" aria-hidden="true">♙</span><span>Equipe</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon" aria-hidden="true">✳</span><strong>Organize sua operação</strong><p>Clientes, serviços e financeiro em um só lugar.</p></div>
          <div className="profile">
            <button className="profile-edit-button" type="button" onClick={() => setProfileDialogOpen(true)} aria-label="Alterar foto de perfil" title="Alterar foto de perfil"><ProfileAvatar profile={profile} /></button>
            <button className="profile-copy profile-details-button" type="button" onClick={() => setAccountDialogOpen(true)} aria-label="Editar meu perfil"><strong>{profile.name}</strong><small>{profile.privilege}</small></button>
            <button className="logout-button" type="button" disabled={loggingOut} onClick={handleSignOut} aria-label="Sair da conta" title="Sair da conta">⇥</button>
          </div>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <button className="mobile-menu" id="mobile-menu" type="button" onClick={() => setMenuOpen((open) => !open)} aria-label="Abrir menu" aria-expanded={menuOpen}>☰</button>
          <div className="breadcrumbs"><span>Ascend</span><span aria-hidden="true">/</span><strong>{pages[currentPage]}</strong></div>
          <div className="topbar-actions">
            <label className="search-box"><span aria-hidden="true">⌕</span><input id="global-search" type="search" placeholder="Buscar clientes..." autoComplete="off" aria-label="Buscar clientes; pressione Enter para ver os resultados" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} onKeyDown={submitSearch} /><kbd>Enter</kbd></label>
            <button className="theme-toggle" type="button" onClick={() => setTheme((current) => current === "light" ? "dark" : "light")} aria-label={`Ativar tema ${theme === "light" ? "escuro" : "claro"}`} title={`Ativar tema ${theme === "light" ? "escuro" : "claro"}`} aria-pressed={theme === "dark"}>
              <span aria-hidden="true">{theme === "light" ? "☾" : "☀"}</span><span className="theme-toggle-label">{theme === "light" ? "Dark" : "Light"}</span>
            </button>
            {membership?.active === true && <RenewalNotifications key={membership.companyId} clients={data.clients} onOpenClient={setViewingClientId} />}
            <ProfileAvatar profile={profile} className="top-avatar" />
          </div>
        </header>
        <main className={`page-content${pageTransition ? ` ${pageTransition}` : ""}`} id="page-content" tabIndex="-1">
          {renewingCollection && <ReceiveCollectionDialog key={renewingCollection.entry.id} entry={renewingCollection.entry}
            title="Renovar e registrar pagamento" confirmLabel="Confirmar renovação e recebimento"
            note="A mensalidade atual entra no caixa e o próximo vencimento é atualizado no contrato."
            onClose={() => setRenewingCollection(null)} onSave={(_entry, date, proofUrl) => handleRenewalReceipt(renewingCollection, date, proofUrl)} />}
          {visiblePage === "overview" && canViewFinance && <Overview data={{ ...data, activity: [...data.financeActivity || [], ...data.activity].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) }} canEdit={businessAccess.editOperations} userName={user.displayName || user.email?.split("@")[0]} onNavigate={navigate} onNewClient={() => setDialogType("client")} onDeleteClient={(client) => deleteItem("clients", client, `Excluir o cliente ${client.name}?`)} />}
          {visiblePage === "clients" && <ClientsPage {...common} canEdit={businessAccess.editOperations} onNew={() => { setEditingClient(null); setDialogType("client"); }} onView={(client) => setViewingClientId(client.id)} onEdit={(client, dialog = "client") => { if (dialog === "contract" && !data.services.length) return setToast("Cadastre um serviço na aba Serviços antes de adicionar um contrato."); setEditingClient(client); setDialogType(dialog); }} onDelete={(client) => deleteItem("clients", client, `Excluir o cliente ${client.name}?`)} onConfirmRenewal={handleConfirmRenewal} canReceive={businessAccess.editFinance} onReceive={handleReceiveCollection}
            onCancelContract={handleContractCancellation}
            whatsAppCompanyId={canDesignWhatsApp ? membership.companyId : null}
            discordAccess={canDesignDiscord && membership?.companyId === "dvsweb" ? { companyId: membership.companyId, userId: user.uid } : null} />}
          {currentPage === "sales" && <SalesPage data={data} canEdit={businessAccess.editOperations} onNewSale={() => {
            if (!data.services.length) return setToast("Cadastre um serviço na aba Serviços antes de registrar uma venda.");
            setDialogType("sale");
          }} />}
          {visiblePage === "finance" && canViewFinance && <FinancePage {...common} canEdit={businessAccess.editFinance} canDeleteLinked={businessAccess.admin} onSaveCash={handleSaveCash} onDelete={(entry) => deleteItem("transactions", entry, `Excluir o lançamento "${entry.description}"?${entry.clientId ? " A cobrança atual será removida; o cliente continuará cadastrado." : ""}`)} onSavePlan={(financePlan) => commit((current) => {
            const allocation = getFinanceAllocation(current.transactions.filter(isCashMovement), financePlan);
            return addActivity({ ...current, financePlan }, `Separação definida: Guardar ${formatCurrency(allocation.saving)} · Investir ${formatCurrency(allocation.investing)}`);
          }, "Separação para guardar e investir salva.", "finance")} />}
          {visiblePage === "discord" && canDesignDiscord && <Suspense fallback={<p>Carregando mensagens…</p>}><DiscordMessagePage key={membership.companyId} companyId={membership.companyId} userId={user.uid} /></Suspense>}
          {visiblePage === "whatsapp" && canDesignWhatsApp && <Suspense fallback={<p>Carregando mensagens…</p>}><WhatsAppMessagePage key={membership.companyId} companyId={membership.companyId} /></Suspense>}
          {currentPage === "services" && <ServicesPage {...common} canEdit={businessAccess.editOperations} onNew={() => { setEditingService(null); setDialogType("service"); }} onEdit={(service) => { setEditingService(service); setDialogType("service"); }} onDelete={(service) => deleteItem("services", service, `Excluir o serviço "${service.name}"?`)} onToggle={toggleService} />}
          {currentPage === "team" && <TeamPage
            {...common}
            onNew={() => setDialogType("member")}
            onDelete={deleteMember}
            onEdit={setEditingMember}
            canManageUsers={membership?.canManageUsers === true}
            platformAdmin={platformAdmin}
            globalTeamMode={globalTeamMode}
            globalMembers={globalMembers}
            globalTeamLoading={globalTeamLoading}
            globalTeamError={globalTeamError}
            onToggleGlobalTeam={toggleGlobalTeam}
          />}
        </main>
        <footer className="page-footer"><span>© {new Date().getFullYear()} DvS Web · operação virtual · sem CNPJ</span><LegalLinks cancellation refund /></footer>
      </div>
      {dialogType && <EntryDialog key={`${dialogType}-${editingClient?.id || editingService?.id || "new"}`} type={dialogType} services={data.services} clients={data.clients} client={dialogType === "client" || dialogType === "contract" ? editingClient : null} service={dialogType === "service" ? editingService : null} onClose={() => { setDialogType(""); setEditingClient(null); setEditingService(null); }} onSave={handleSave} platformAdmin={platformAdmin} currentCompanyId={membership?.companyId} />}
      {viewingClient && <ClientDetailsDialog key={viewingClient.id} client={viewingClient} onClose={() => setViewingClientId(null)} reminderAccess={businessAccess.editFinance && membership?.companyId ? { companyId: membership.companyId, userId: user.uid } : null} />}
      {profileDialogOpen && <ProfilePhotoDialog photoUrl={profile.photoUrl} onClose={() => setProfileDialogOpen(false)} onSave={handleProfilePhotoSave} />}
      {editingMember && <MemberEditDialog key={editingMember.authUid} member={editingMember} onClose={() => setEditingMember(null)} onSave={handleTeamMemberSave} />}
      {accountDialogOpen && <AccountDialog profile={profile} canManageUsers={membership?.canManageUsers === true} onClose={() => setAccountDialogOpen(false)} onSave={handleAccountSave} onChangePassword={() => { setAccountDialogOpen(false); setPasswordDialogOpen(true); }} />}
      {passwordDialogOpen && <PasswordDialog onClose={() => setPasswordDialogOpen(false)} onSave={handlePasswordSave} />}
      {toast && <div className="toast is-visible" role="status" aria-live="polite">{toast}</div>}
    </div>
  );
}
