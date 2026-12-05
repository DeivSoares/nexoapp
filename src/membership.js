export function getCompanyBusinessAccess(membership) {
  const active = membership?.active === true;
  const admin = active && membership.canManageUsers === true;
  return {
    admin,
    editOperations: active && (admin || membership.businessRole === "Operações"),
    editFinance: active && (admin || membership.businessRole === "Financeiro"),
  };
}

export function createCompanyMembership(companyId, role, name) {
  return {
    companyId,
    active: true,
    canManageUsers: role === "Administrador",
    usuario: name,
  };
}

export function resolveTeamCompanyId(currentCompanyId, requestedCompanyId, isPlatformAdmin) {
  const requested = typeof requestedCompanyId === "string" ? requestedCompanyId.trim() : "";
  const companyId = requested || currentCompanyId;

  if (typeof companyId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(companyId)) {
    throw new Error("Informe um ID de empresa válido.");
  }
  if (companyId !== currentCompanyId && !isPlatformAdmin) {
    throw new Error("Somente o administrador global pode criar usuários para outra empresa.");
  }

  return companyId;
}
