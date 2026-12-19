import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const uid = process.env.JUDO_ADMIN_UID?.trim();
if (!uid) {
  throw new Error("Set JUDO_ADMIN_UID to the intended Firebase Auth user's UID.");
}

const projectId = process.env.GCLOUD_PROJECT?.trim();
if (!projectId) {
  throw new Error("Set GCLOUD_PROJECT to the existing Firebase project ID.");
}

initializeApp({ credential: applicationDefault(), projectId });

const auth = getAuth();
const user = await auth.getUser(uid);
const customClaims = {
  ...user.customClaims,
  admin: true,
  role: "owner",
};

await auth.setCustomUserClaims(uid, customClaims);
console.log("Owner admin claims assigned to the specified Firebase Auth user.");
