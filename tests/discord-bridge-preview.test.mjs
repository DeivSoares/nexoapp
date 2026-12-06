import { test } from "node:test";
import assert from "node:assert/strict";
import { createUserWithEmailAndPassword, connectAuthEmulator, getAuth } from "firebase/auth";
import { initializeApp, deleteApp } from "firebase/app";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, doc, documentId, getDoc, getDocs, limit, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { reminderCandidates } from "../discord-reminder-model.mjs";
import { billingSnapshot, reconcileApprovedBilling } from "../src/billingReview.js";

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
    async function waitClaim(request, field) {
      for(let i=0;i<30;i++) {
        const res=await request(); assert.equal(res.status,200,errors);
        const body=await res.json(); if(body[field]) return body[field];
        await pause(100);
      }
      throw Error("A escuta não recebeu o pedido: "+field+" "+errors);
    }
    let ready=false;
    for(let i=0;i<45;i++){try{ready=(await post("claim",false)).status===401;if(ready)break;}catch{} if(cp.exitCode!==null)break;await pause(200);}
    assert.ok(ready,errors);
    const preview=await waitClaim(()=>post("claim"),"preview");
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
    assert.equal((await waitClaim(()=>post("claim"),"preview")).id,nextId);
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

    // Simula contrato novo que nunca passou por uma revisão financeira.
    const clients = [{id:"c-new",name:"Cliente fictício",monthly:100,renewal:"2030-12-06",status:"ATIVO"}];
    const current = {transactions:[],approvedClients:[]};
    const invoice = reconcileApprovedBilling(current,clients).transactions.find(x=>x.revenueKind==="monthly");
    assert.ok(invoice);
    assert.equal(invoice.id,reconcileApprovedBilling(current,clients).transactions[0].id);
    await env.withSecurityRulesDisabled(async ctx => {
      const db=ctx.firestore();
      await setDoc(doc(db,ledgerPath),current);
      await setDoc(doc(db,"companies/alpha/data/main"),{billingRevision:1});
      await setDoc(doc(db,"companies/alpha/discordBilling/source"),{revision:1,clients:billingSnapshot(clients)});
      await setDoc(doc(db,"companies/alpha/discordReminderContacts/c-new"),{enabled:true,discordUserId:"123456789012345678"});
    });
    const actionPath="companies/alpha/discordReminderMessage/action";
    const owner=env.authenticatedContext("demo-admin",{email:"deivsoares@nexoapp-b090f.firebaseapp.com"}).firestore();
    const unauthorized=env.authenticatedContext("demo-admin",{email:"other@example.test"}).firestore();
    const request={id,kind:"manual",dueDate:invoice.date,entryId:invoice.id,status:"queued",requestedAt:serverTimestamp(),requestedBy:"demo-admin"};
    await assert.rejects(setDoc(doc(unauthorized,actionPath),request),{code:"permission-denied"});
    const control=(route,authorized=true)=>fetch("http://127.0.0.1:"+port+"/discord-action/"+route,{
      method:"POST",headers:authorized?{Authorization:"Bearer "+token}:{},signal:AbortSignal.timeout(5000),
    });
    await setDoc(doc(owner,actionPath),request);
    assert.equal((await control("claim",false)).status,401);
    assert.deepEqual(await (await control("claim-clear")).json(),{action:null});
    assert.equal((await waitClaim(()=>control("claim"),"action")).kind,"manual");
    assert.deepEqual(await (await control("claim")).json(),{action:null});
    const response=await control("resolve/"+id);
    assert.equal(response.status,200,errors);
    const {reminder}=await response.json();
    assert.equal(reminder.discordUserId,"123456789012345678");
    assert.equal(reminder.clientLabel,"Cliente fictício");
    assert.equal(reminder.timing,"manual");
    assert.match(reminder.settlementKey,/^[a-f0-9]{64}$/);
    const delivery = (body, authorized=true) => fetch("http://127.0.0.1:"+port+"/discord-reminders/delivery",{
      method:"POST",headers:{"Content-Type":"application/json",...(authorized?{Authorization:"Bearer "+token}:{})},
      body:JSON.stringify(body),signal:AbortSignal.timeout(5000),
    });
    const deliveryBody={cycleKey:reminder.settlementKey,status:"dm-blocked",timing:"manual"};
    assert.equal((await delivery(deliveryBody,false)).status,401);
    assert.equal((await delivery({...deliveryBody,discordUserId:"123456789012345678"})).status,400);
    assert.equal((await delivery(deliveryBody)).status,200,errors);
    const deliveryPath="companies/alpha/discordReminderDelivery";
    const currentCycle=()=>where(documentId(),"in",[reminder.settlementKey]);
    const deliveryQuery=db=>query(collection(db,deliveryPath),currentCycle(),limit(1));
    const [failedDelivery]=(await getDocs(deliveryQuery(owner))).docs;
    assert.equal(failedDelivery.data().status,"dm-blocked");
    assert.deepEqual(Object.keys(failedDelivery.data()).sort(),["recordedAt","status","timing"]);
    await assert.rejects(getDocs(deliveryQuery(unauthorized)),{code:"permission-denied"});
    await assert.rejects(getDocs(query(collection(owner,deliveryPath),currentCycle())),{code:"permission-denied"});
    await assert.rejects(setDoc(doc(owner,deliveryPath,reminder.settlementKey),{
      status:"sent",timing:"manual",recordedAt:serverTimestamp(),
    }),{code:"permission-denied"});
    assert.equal((await delivery({...deliveryBody,status:"sent",timing:"oneDay"})).status,200,errors);
    const latest=(await getDoc(doc(owner,deliveryPath,reminder.settlementKey))).data();
    assert.equal(latest.status,"sent");
    assert.equal(latest.timing,"oneDay");
    assert.ok(latest.recordedAt.toMillis() >= failedDelivery.data().recordedAt.toMillis());

    // A baixa após a solicitação bloqueia a revalidação, sem precisar aprovar revisão.
    await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),ledgerPath),{...current,transactions:[{...invoice,status:"Recebido"}]}));
    assert.equal((await control("resolve/"+id)).status,404);
    assert.equal((await control(id+"/not-eligible")).status,200);
    const clearId="00000000-abcd-4321-aaaa-123456789abc";
    await setDoc(doc(owner,actionPath),{...request,id:clearId,kind:"clear",entryId:"",dueDate:""});
    assert.equal((await waitClaim(()=>control("claim-clear"),"action")).kind,"clear");
    assert.equal((await control(clearId+"/cleared")).status,200);
    assert.equal((await getDoc(doc(owner,actionPath))).data().status,"cleared");
  } finally {
    if(cp && cp.exitCode===null){cp.kill();await once(cp,"exit");}
    await env.cleanup();await deleteApp(app);
  }
});
