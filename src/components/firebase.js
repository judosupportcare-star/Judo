import { getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyCR9AyiTs2iCs2MEmf1inbG0O673dw1SlU",
  authDomain: "judo-20058.firebaseapp.com",
  projectId: "judo-20058",
  storageBucket: "judo-20058.firebasestorage.app",
  messagingSenderId: "1093853530956",
  appId: "1:1093853530956:web:4afc25652747e103d9dde9",
  measurementId: "G-V42WV19BC0"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

let customerAuth;
let customerApp;

export function getCustomerApp() {
  if (!customerApp) {
    const customerAppName = "judo-customer-auth";
    customerApp = getApps().find((candidate) => candidate.name === customerAppName)
      ?? initializeApp(firebaseConfig, customerAppName);
  }
  return customerApp;
}

export function getCustomerAuth() {
  if (customerAuth) {
    return customerAuth;
  }
  const customerApp = getCustomerApp();
  customerAuth = getAuth(customerApp);

  if (import.meta.env?.DEV === true && import.meta.env?.VITE_FIREBASE_AUTH_EMULATOR === "true") {
    connectAuthEmulator(customerAuth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
  }

  return customerAuth;
}

export default app;