import { useEffect, useState } from "react";
import ascendMark from "./assets/ascend-mark.svg";

const cookieConsentKey = "ascend-cookie-preferences-v1";
const legalAcceptanceKey = "ascend-terms-acceptance-v1";
export const termsVersion = "2026-12-30.1";
export const legalUrl = `${import.meta.env.BASE_URL}legal.html`;
const supportEmail = "suporte@dvsweb.com.br";

export function LegalLinks({ cancellation = false, refund = false }) {
  return (
    <nav className="legal-links" aria-label="Informações legais e suporte">
      <a href={`${legalUrl}#privacidade`}>Privacidade</a>
      <a href={`${legalUrl}#termos`}>Termos e cookies</a>
      <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
      {cancellation && <a href={`mailto:${supportEmail}?subject=Solicita%C3%A7%C3%A3o%20de%20cancelamento`}>Solicitar cancelamento</a>}
      {refund && <a href={`mailto:${supportEmail}?subject=Solicita%C3%A7%C3%A3o%20de%20reembolso`}>Solicitar reembolso</a>}
    </nav>
  );
}

export function saveTermsAcceptance() {
  window.localStorage.setItem(legalAcceptanceKey, JSON.stringify({
    acceptedAt: new Date().toISOString(),
    version: termsVersion,
  }));
}

export function CookieConsent() {
  const [visible, setVisible] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [analyticsAllowed, setAnalyticsAllowed] = useState(false);
  const [storageError, setStorageError] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(cookieConsentKey);
      if (!saved) {
        setVisible(true);
        return;
      }
      const preferences = JSON.parse(saved);
      setAnalyticsAllowed(preferences.analytics === true);
    } catch (error) {
      console.error("Não foi possível ler as preferências de cookies.", error);
      setStorageError("O navegador bloqueou o armazenamento local; esta preferência não poderá ser salva.");
      setVisible(true);
    }
  }, []);

  function savePreferences(analytics) {
    try {
      window.localStorage.setItem(cookieConsentKey, JSON.stringify({
        essential: true,
        analytics,
        savedAt: new Date().toISOString(),
      }));
      setAnalyticsAllowed(analytics);
      setVisible(false);
      setPreferencesOpen(false);
      setStorageError("");
    } catch (error) {
      console.error("Não foi possível salvar as preferências de cookies.", error);
      setStorageError("Não foi possível salvar sua escolha. Verifique as permissões de armazenamento do navegador.");
    }
  }

  if (!visible) return null;

  return (
    <aside className="cookie-consent" aria-label="Preferências de cookies">
      <div className="cookie-consent-copy">
        <span className="cookie-consent-kicker">PRIVACIDADE EM PRIMEIRO LUGAR</span>
        <h2>Você decide sobre os dados opcionais</h2>
        <p>O Ascend não usa analytics, pixels de marketing ou cookies de publicidade. O Firebase e o armazenamento do navegador são usados para autenticação, funcionamento e preferências essenciais.</p>
        <a href={`${legalUrl}#cookies`}>Saiba mais sobre dados e cookies</a>
        {storageError && <p className="cookie-consent-error" role="alert">{storageError}</p>}
      </div>
      <div className="cookie-consent-actions">
        <button className="button button-secondary" type="button" onClick={() => savePreferences(false)}>Usar apenas essenciais</button>
        <button className="button button-secondary" type="button" onClick={() => setPreferencesOpen(true)}>Preferências</button>
      </div>
      {preferencesOpen && (
        <div className="cookie-preferences-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreferencesOpen(false); }}>
          <section className="cookie-preferences dialog-card" role="dialog" aria-modal="true" aria-labelledby="cookie-preferences-title">
            <div className="dialog-heading">
              <div><span className="eyebrow">CONTROLE DE DADOS</span><h2 id="cookie-preferences-title">Preferências de cookies</h2></div>
              <button className="row-action" type="button" onClick={() => setPreferencesOpen(false)} aria-label="Fechar preferências">×</button>
            </div>
            <label className="cookie-option"><input type="checkbox" checked disabled /><span><strong>Essenciais</strong><small>Autenticação e funcionamento do app. Sempre ativos.</small></span></label>
            <label className="cookie-option"><input type="checkbox" checked={analyticsAllowed} onChange={(event) => setAnalyticsAllowed(event.target.checked)} /><span><strong>Analytics</strong><small>Nenhuma ferramenta analítica está configurada atualmente; esta escolha não ativa rastreadores.</small></span></label>
            <div className="dialog-actions">
              <button className="button button-secondary" type="button" onClick={() => savePreferences(false)}>Apenas essenciais</button>
              <button className="button button-primary" type="button" onClick={() => savePreferences(analyticsAllowed)}>Salvar preferências</button>
            </div>
            {storageError && <p className="cookie-consent-error" role="alert">{storageError}</p>}
          </section>
        </div>
      )}
    </aside>
  );
}

export function LegalPage() {
  return (
    <main className="legal-page">
      <header className="legal-page-header">
        <a className="brand" href={import.meta.env.BASE_URL} aria-label="Ascend, início">
          <img className="brand-mark" src={ascendMark} alt="" />
          <span className="brand-copy"><strong>Ascend</strong><small>GESTÃO</small></span>
        </a>
        <LegalLinks cancellation refund />
      </header>
      <article className="legal-document">
        <span className="eyebrow">DVS WEB · VERSÃO {termsVersion}</span>
        <h1>Privacidade e termos</h1>
        <p className="legal-intro">Informações sobre o uso do Ascend, os dados tratados e como falar com a DvS Web.</p>

        <section id="privacidade">
          <h2>Política de Privacidade</h2>
          <h3>Quem é responsável</h3>
          <p>O Ascend é um projeto pessoal e autônomo operado sob o nome DvS Web. Não há CNPJ nem endereço comercial físico informado; a operação é virtual. Para dúvidas ou solicitações sobre dados pessoais, escreva para <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>
          <h3>Dados e finalidade</h3>
          <p>O app pode tratar nome e sobrenome, e-mail, WhatsApp e identificador do Discord para autenticação, organização de clientes, contratos, cobranças e comunicação operacional. Dados financeiros e de atividade inseridos pela equipe são usados para as funções de gestão do ERP. O acesso é limitado às contas e permissões configuradas para cada empresa.</p>
          <h3>Serviços e compartilhamento</h3>
          <p>O Firebase/Google fornece autenticação e armazenamento em nuvem (Firestore) para o funcionamento do app. O WhatsApp e o Discord são serviços externos usados quando a equipe escolhe abrir ou enviar comunicações por essas integrações; eles aplicam seus próprios termos e políticas. Não vendemos dados pessoais nem os usamos para publicidade.</p>
          <h3>Retenção, segurança e direitos</h3>
          <p>Os dados permanecem enquanto necessários para a operação e para cumprir obrigações aplicáveis. Peça acesso, correção, informação ou exclusão pelo e-mail de suporte; a solicitação será avaliada e atendida conforme a legislação e eventuais obrigações de retenção. Usamos autenticação e regras de acesso do Firebase, mas nenhum serviço conectado à internet pode prometer segurança absoluta.</p>
          <h3>Consentimento de termos</h3>
          <p>O aceite solicitado no login registra a versão e o horário apenas no armazenamento local deste navegador; esse registro não é enviado ao servidor nem constitui um histórico central de aceites. O login não exige consentimento para analytics ou publicidade.</p>
        </section>

        <section id="termos">
          <h2>Termos de Uso</h2>
          <h3>Acesso e uso</h3>
          <p>O acesso ao Ascend é criado e administrado por um responsável da empresa. Cada pessoa deve usar sua própria conta, proteger suas credenciais e utilizar o sistema apenas para atividades autorizadas. Administradores da empresa definem as permissões da equipe e respondem pelos dados que inserem.</p>
          <h3>Preço, prazo e renovação</h3>
          <p>O preço atual do acesso ao Ascend é R$ 80,00. Esse valor poderá ser alterado, e qualquer mudança será comunicada a todos os usuários com pelo menos 1 mês de antecedência da entrada em vigor. A periodicidade, a forma de pagamento e as condições de renovação do acesso são informadas na contratação; este app não processa pagamentos nem renova cobranças automaticamente. As renovações de contratos exibidas no ERP dizem respeito aos clientes da empresa usuária, não à assinatura do Ascend.</p>
          <h3>Cancelamento e reembolso</h3>
          <p>Para solicitar cancelamento de um produto contratado diretamente com a DvS Web, envie um e-mail para <a href={`mailto:${supportEmail}?subject=Solicita%C3%A7%C3%A3o%20de%20cancelamento`}>{supportEmail}</a> com a identificação do pedido. A regra comercial informada pela DvS Web prevê reembolso quando o produto não é entregue no prazo acordado. Preço, prazo e condições específicas devem ser confirmados na proposta; estas informações não limitam direitos obrigatórios previstos em lei.</p>
          <p>O Ascend não processa pagamentos nem cancela contratos de clientes cadastrados no ERP. Para essas operações, use os controles do próprio sistema e os acordos firmados pela empresa usuária.</p>
          <h3>Disponibilidade e alterações</h3>
          <p>O app depende de serviços de terceiros, como Firebase, e pode ficar temporariamente indisponível. Atualizações desta página terão a versão e a data revisadas. Questões legais serão interpretadas conforme a legislação aplicável no Brasil.</p>
        </section>

        <section id="cookies">
          <h2>Cookies e tecnologias de armazenamento</h2>
          <p>Atualmente não configuramos cookies de publicidade, pixels ou ferramentas de analytics. O Firebase pode usar armazenamento do navegador para manter a autenticação e o app salva preferências e, conforme o modo de funcionamento, dados necessários ao ERP no armazenamento local. O banner permite salvar sua escolha de analytics, mas essa categoria não executa nenhum rastreador enquanto nenhuma ferramenta estiver configurada. Você pode rever a escolha limpando os dados deste site no navegador.</p>
        </section>

        <footer className="legal-page-footer">
          <span>© {new Date().getFullYear()} DvS Web · Projeto pessoal/autônomo · operação virtual · sem CNPJ</span>
          <LegalLinks cancellation refund />
        </footer>
      </article>
    </main>
  );
}
