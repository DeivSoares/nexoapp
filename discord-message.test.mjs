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

test("aceita duas imagens opcionais, mantém links assinados e não inclui mídia em texto simples", () => {
  const thumbnailUrl = "https://images.example.com/avatar.png";
  const imageUrl = "https://cdn.discordapp.com/attachments/1/2/banner.png?ex=abc&is=def&hm=123";
  const template = {...DEFAULT_DISCORD_TEMPLATE,format:"embed",thumbnailUrl,imageUrl};
  const payload = makeDiscordMessage(template,exampleReminder);
  assert.deepEqual(payload.embeds[0].thumbnail,{url:thumbnailUrl});
  assert.deepEqual(payload.embeds[0].image,{url:imageUrl});
  assert.deepEqual(makeDiscordMessage(template,exampleReminder,true).embeds,payload.embeds);
  assert.equal(makeDiscordMessage({...template,format:"text"},exampleReminder).embeds,undefined);
  assert.equal(makeDiscordMessage({...template,thumbnailUrl:"",imageUrl:""},exampleReminder).embeds[0].image,undefined);
  for (const url of ["http://images.example.com/a.png","https://u:p@images.example.com/a.png",
    "https://127.0.0.1/a.png","https://foo.local/a.png","https://[::1]/a.png","data:image/png;base64,AAA"]) {
    assert.throws(()=>normalizeDiscordTemplate({...template,imageUrl:url}), /Imagem \/ banner/);
  }
});
