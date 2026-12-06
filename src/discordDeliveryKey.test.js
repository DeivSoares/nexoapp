import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { discordDeliveryKey, discordDeliveryLabel } from "./discordDeliveryKey.js";

test("delivery identity matches the bridge and separates services and cycles", async () => {
  const entry = { id:"contrato:um",clientId:"cliente",date:"2026-12-06" };
  const key = await discordDeliveryKey("dvsweb",entry);
  assert.equal(key,createHash("sha256").update(JSON.stringify(["dvsweb","cliente","contrato:um","2026-12-06","today"])).digest("hex"));
  assert.notEqual(key,await discordDeliveryKey("dvsweb",{ ...entry,id:"contrato:dois" }));
  assert.notEqual(key,await discordDeliveryKey("dvsweb",{ ...entry,date:"2027-01-06" }));
});
test("only real, supported delivery outcomes have labels", () => {
  assert.equal(discordDeliveryLabel("sent"),"Enviado");
  assert.equal(discordDeliveryLabel("dm-blocked"),"DM bloqueada");
  assert.equal(discordDeliveryLabel("delivery-unconfirmed"),"Envio não confirmado");
  assert.equal(discordDeliveryLabel("simulate"),"");
});
