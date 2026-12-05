import test from "node:test";
import assert from "node:assert/strict";
import { canManageDiscordDesigner, previewWaitMs } from "./discordDesignerAccess.js";

test("somente o e-mail de login do deivsoares com perfil administrador pode abrir o editor", () => {
  const membership={companyId:"dvsweb",active:true,canManageUsers:true};
  const owner="deivsoares@nexoapp-b090f.firebaseapp.com";
  assert.equal(canManageDiscordDesigner(membership,owner),true);
  assert.equal(canManageDiscordDesigner(membership,"outro@nexoapp-b090f.firebaseapp.com"),false);
  assert.equal(canManageDiscordDesigner({...membership,usuario:"deivsoares"},null),false);
  assert.equal(canManageDiscordDesigner({...membership,canManageUsers:false},owner),false);
  assert.equal(canManageDiscordDesigner({...membership,active:false},owner),false);
});
test("teste retoma imediatamente após resultado, não durante envio e recupera pendência expirada", () => {
  const request={requestedAt:{toMillis:()=>1000}};
  for (const status of ["sent","failed","dm-blocked","image-failed"]) assert.equal(previewWaitMs({...request,status},1001),0);
  for (const status of ["queued","sending"]) {
    assert.equal(previewWaitMs({...request,status},40000),81000);
    assert.equal(previewWaitMs({...request,status},121000),0);
  }
});
