import test from "node:test";
import assert from "node:assert/strict";
import { createCompanyMembership, getCompanyBusinessAccess, resolveTeamCompanyId } from "./membership.js";

test("business controls deny writes to read-only, unindexed, and inactive memberships", () => {
  for (const membership of [null, { active: true }, { active: true, businessRole: "Leitura" }, { active: true, businessRole: "Membro" }, { active: true, businessRole: "Administrador" }, { active: false, canManageUsers: true, businessRole: "Financeiro" }]) {
    assert.deepEqual(getCompanyBusinessAccess(membership), { admin: false, editOperations: false, editFinance: false });
  }
});

test("business controls distinguish Financeiro, Operações, and company managers", () => {
  assert.deepEqual(getCompanyBusinessAccess({ active: true, businessRole: "Financeiro" }), { admin: false, editOperations: false, editFinance: true });
  assert.deepEqual(getCompanyBusinessAccess({ active: true, businessRole: "Operações" }), { admin: false, editOperations: true, editFinance: false });
  assert.deepEqual(getCompanyBusinessAccess({ active: true, canManageUsers: true }), { admin: true, editOperations: true, editFinance: true });
});

test("creates active company membership with user-management permission only for administrators", () => {
  assert.deepEqual(createCompanyMembership("dvs-web", "Administrador", "Maria Silva"), {
    companyId: "dvs-web",
    active: true,
    canManageUsers: true,
    usuario: "Maria Silva",
  });

  assert.deepEqual(createCompanyMembership("dvs-web", "Operações", "João Lima"), {
    companyId: "dvs-web",
    active: true,
    canManageUsers: false,
    usuario: "João Lima",
  });
});

test("resolves the current company when no destination is specified", () => {
  assert.equal(resolveTeamCompanyId("company-a", "", false), "company-a");
});

test("allows only platform administrators to select another company", () => {
  assert.equal(resolveTeamCompanyId("company-a", "company-b", true), "company-b");
  assert.throws(() => resolveTeamCompanyId("company-a", "company-b", false), /Somente o administrador global/);
});

test("rejects malformed company IDs", () => {
  assert.throws(() => resolveTeamCompanyId("company-a", "bad/company", true), /ID de empresa válido/);
});
