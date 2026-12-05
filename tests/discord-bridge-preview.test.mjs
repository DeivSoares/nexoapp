import { test } from "node:test";
import assert from "node:assert/strict";
import { createUserWithEmailAndPassword, connectAuthEmulator, getAuth } from "firebase/auth";
import { initializeApp, deleteApp } from "firebase/app";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { reminderCandidates } from "../discord-reminder-model.mjs";

test("ponte autenticada reivindica uma prévia uma só vez e informa o resultado", async () => {
  const projectId = "demo-nexo-preview";
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "";
  const fireHost = process.env.FIRESTORE_EMULATOR_HOST ?? "";
  assert.match(authHost,/^127\.0\.0\.1:\d+$/);
  assert.match(fireHost,/^127\.0\.0\.1:\d+$/);
  const app = initializeApp({apiKey:"dummy-api-key", projectId});
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://" + authHost, {disableWarnings:true});
  const password = randomBytes(20).toString("hex"), token = randomBytes(32).toString("hex");
  const email = "preview-demo@example.test";
  const {user} = await createUserWithEmailAndPassword(auth,email,password);
  const env = await initializeTestEnvironment({projectId,firestore:{
    host:"127.0.0.1",port:Number(fireHost.split(":")[1]),
    rules:readFileSync(new URL("../firestore.rules",import.meta.url),"utf8"),
  }});
  let cp;
  try {
    const path = "companies/alpha/discordReminderMessage/preview";
    const ledgerPath = "companies/alpha/finance/main";
    const openInvoice={id:"i-1",clientId:"c-1",type:"income",revenueKind:"monthly",date:"2026-12-06",amount:100,status:"Pendente"};
    const key=reminderCandidates([openInvoice],"alpha",new Date("2026-12-06T13:00:00Z"))[0].key;
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db,"discordReminderWorkers",user.uid),{active:true,companyId:"alpha"});
      await setDoc(doc(db,"companyMemberships","demo-admin"),{active:true,companyId:"alpha",canManageUsers:true});
      await setDoc(doc(db,ledgerPath),{transactions:[openInvoice]});
    });
    const editor = doc(env.authenticatedContext("demo-admin",{email:"deivsoares@nexoapp-b090f.firebaseapp.com"}).firestore(),path);
    const id = "12345678-abcd-4321-aaaa-123456789abc";
    const template = {format:"embed",title:"Vencimento {{quando_vence}}",text:"Data: {{data_vencimento}}",color:"#0066FF",footer:"Teste",thumbnailUrl:"https://images.example.com/thumb.png",imageUrl:"https://images.example.com/banner.png"};
    await setDoc(editor,{id,status:"queued",template,requestedBy:"demo-admin",requestedAt:serverTimestamp()});

    const socket=createServer(); socket.listen(0,"127.0.0.1"); await once(socket,"listening");
    const {port}=socket.address(); await new Promise(resolve=>socket.close(resolve));
    cp=spawn(process.execPath,[fileURLToPath(new URL("../discord-reminder-bridge.mjs",import.meta.url))],{
      env:{...process.env,VITE_FIREBASE_API_KEY:"dummy-api-key",VITE_FIREBASE_PROJECT_ID:projectId,ASCEND_BRIDGE_PUBLIC_BIND:"false",
        ASCEND_BRIDGE_COMPANY:"alpha",ASCEND_BRIDGE_EMAIL:email,ASCEND_BRIDGE_PASSWORD:password,ASCEND_BRIDGE_TOKEN:token,ASCEND_BRIDGE_PORT:String(port)},
      stdio:["ignore","ignore","pipe"],windowsHide:true,
    });
    let errors=""; cp.stderr.on("data",s=>errors+=s);
    const post=(route,authorized=true)=>fetch("http://127.0.0.1:"+port+"/discord-preview/"+route,{
      method:"POST",headers:authorized?{Authorization:"Bearer "+token}:{},signal:AbortSignal.timeout(5000),
    });
    let ready=false;
    for(let i=0;i<45;i++){try{ready=(await post("claim",false)).status===401;if(ready)break;}catch{} if(cp.exitCode!==null)break;await pause(200);}
    assert.ok(ready,errors);
    const res=await post("claim"); assert.equal(res.status,200,errors);
    const {preview}=await res.json();
    assert.equal(preview.id,id);
    assert.match(preview.message.content,/^\[TESTE\]/);
    assert.equal(preview.message.embeds[0].title,"Vencimento hoje");
    assert.equal(preview.message.embeds[0].description,"Data: 15/01/2030");
    assert.equal(preview.message.embeds[0].thumbnail.url,template.thumbnailUrl);
    assert.equal(preview.message.embeds[0].image.url,template.imageUrl);
    assert.equal(preview.discordUserId,undefined);
    assert.deepEqual(await (await post("claim")).json(),{preview:null});
    assert.equal((await post(id+"/sent")).status,200);
    assert.equal((await post(id+"/sent")).status,404);
    assert.equal((await getDoc(editor)).data().status,"sent");
    const nextId = "12345678-abcd-4321-aaaa-123456789abd";
    await setDoc(editor,{id:nextId,status:"queued",template,requestedBy:"demo-admin",requestedAt:serverTimestamp()});
    assert.equal((await (await post("claim")).json()).preview.id,nextId);
    assert.equal((await post(nextId+"/image-failed")).status,200);
    assert.equal((await getDoc(editor)).data().status,"image-failed");
    const checkSettled=(keys,authorized=true)=>fetch("http://127.0.0.1:"+port+"/discord-reminders/settled",{
      method:"POST", headers:{"Content-Type":"application/json",...(authorized?{Authorization:"Bearer "+token}:{})},
      body:JSON.stringify({keys}),signal:AbortSignal.timeout(5000),
    });
    assert.equal((await checkSettled([key],false)).status,401);
    assert.equal((await checkSettled(["bad"])).status,400);
    assert.deepEqual(await (await checkSettled([key])).json(),{settled:[]});
    await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),ledgerPath),{transactions:[{...openInvoice,status:"Recebido"}]}));
    assert.deepEqual(await (await checkSettled([key,"f".repeat(64)])).json(),{settled:[key]});
    await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),ledgerPath),{transactions:[]}));
    assert.deepEqual(await (await checkSettled([key])).json(),{settled:[]});
  } finally {
    if(cp && cp.exitCode===null){cp.kill();await once(cp,"exit");}
    await env.cleanup();await deleteApp(app);
  }
});
