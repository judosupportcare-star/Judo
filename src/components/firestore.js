import { getFirestore } from "firebase/firestore";
import app, { getCustomerApp } from "./firebase.js";

export const db = getFirestore(app);
export const customerDb = getFirestore(getCustomerApp());
