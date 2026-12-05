import { doc, getFirestore, onSnapshot, setDoc } from "firebase/firestore";
import { firebaseApp } from "./firebase.js";
import { DEFAULT_WHATSAPP_TEMPLATE, validateWhatsAppTemplate } from "./whatsAppMessage.js";

function templateRef(companyId) {
  return doc(getFirestore(firebaseApp), "companies", companyId, "whatsappCollectionMessage", "template");
}

export function subscribeWhatsAppTemplate(companyId, onValue, onError) {
  return onSnapshot(templateRef(companyId), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache && !snapshot.exists()) return;
    try {
      onValue(snapshot.exists() ? validateWhatsAppTemplate(snapshot.data().text) : DEFAULT_WHATSAPP_TEMPLATE);
    } catch (error) {
      onError(error);
    }
  }, onError);
}

export function saveWhatsAppTemplate(companyId, text) {
  return setDoc(templateRef(companyId), { text: validateWhatsAppTemplate(text) });
}
