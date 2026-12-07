/* Connects to Firebase. These values identify the project and are public by design;
   firestore.rules decides who can read and write. `npm run dev:local` uses the local emulators instead. */

import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator } from "firebase/firestore";

const local = import.meta.env.VITE_EMULATORS === "1";
const app = initializeApp(local ? {projectId: "demo-one-percent-better", apiKey: "demo", authDomain: "localhost"} : {
  projectId: "one-percent-better-9c1ae",
  appId: "1:121809914532:web:666a99521b8da0188eb431",
  apiKey: "AIzaSyCFO7h-KKSnu-k4TPAJx7mWv0NpMy5vUkI",
  authDomain: "one-percent-better-9c1ae.firebaseapp.com",
  storageBucket: "one-percent-better-9c1ae.firebasestorage.app",
  messagingSenderId: "121809914532",
});

export const auth = getAuth(app);
// Keeps a copy on the phone, so the app opens fast and works through a bad connection.
export const fs = initializeFirestore(app, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})});
if (local) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", {disableWarnings: true});
  connectFirestoreEmulator(fs, "127.0.0.1", 8080);
}
