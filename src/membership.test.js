import test from "node:test";
import assert from "node:assert/strict";
import { createCompanyMembership, resolveTeamCompanyId } from "./membership.js";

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
