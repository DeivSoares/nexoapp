import test from "node:test";
import assert from "node:assert/strict";
import {DEFAULT_DISCORD_TEMPLATE, exampleReminder, makeDiscordMessage, normalizeDiscordTemplate} from "./discord-message.mjs";

test("trata texto simples e substitui as variáveis sem anexar embed", () => {
  assert.match(makeDiscordMessage(DEFAULT_DISCORD_TEMPLATE,exampleReminder).content,/vence hoje \(15\/01\/2030\)/);
  assert.match(makeDiscordMessage(DEFAULT_DISCORD_TEMPLATE,{...exampleReminder,timing:"threeDays"}).content,/vence em três dias/);
  assert.match(makeDiscordMessage(DEFAULT_DISCORD_TEMPLATE,exampleReminder,true).content,/^\[TESTE\]/);
});
test("prévia usa a mesma embed do modelo real e uma etiqueta separada de teste", () => {
  const data = {...DEFAULT_DISCORD_TEMPLATE,format:"embed",title:"Vence {{quando_vence}}",footer:"Agradecemos!",color:"#123abc"};
  const prod = makeDiscordMessage(data,exampleReminder);
  const preview = makeDiscordMessage(data,exampleReminder,true);
  assert.deepEqual(preview.embeds,prod.embeds);
  assert.equal(prod.embeds[0].title,"Vence hoje");
  assert.equal(prod.embeds[0].color,0x123abc);
  assert.equal(prod.embeds[0].footer.text,"Agradecemos!");
  assert.match(preview.content,/fictícios/);
  assert.equal(prod.content,undefined);
});
test("limita campos e não deixa metadados formularem destinatários", () => {
  assert.throws(()=>normalizeDiscordTemplate({...DEFAULT_DISCORD_TEMPLATE,text:" ".repeat(100)}));
  assert.throws(()=>normalizeDiscordTemplate({...DEFAULT_DISCORD_TEMPLATE,text:"x".repeat(1701)}));
  assert.throws(()=>normalizeDiscordTemplate({...DEFAULT_DISCORD_TEMPLATE,format:"embed",title:""}));
  assert.throws(()=>normalizeDiscordTemplate({...DEFAULT_DISCORD_TEMPLATE, color:"#ffff"}));
  assert.equal(normalizeDiscordTemplate({...DEFAULT_DISCORD_TEMPLATE,discordUserId:"321"}).discordUserId,undefined);
});
