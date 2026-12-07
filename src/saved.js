/* A copy of the last screenful of data, kept on the phone so the app can open before the network answers.
   Signing out deletes it. */

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open("opb-saved", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(kind, fn){
  const db = await open();
  try { return await new Promise((ok, no) => { const tx = db.transaction("kv", kind), q = fn(tx.objectStore("kv")); tx.oncomplete = () => ok(q.result); tx.onerror = tx.onabort = () => no(tx.error); }); }
  finally { db.close(); }
}
// Every one of these may fail in a private window. The app then just opens the slower way.
export const loadSaved = () => run("readonly", s => s.get("app")).catch(() => null);
export const writeSaved = v => run("readwrite", s => s.put(v, "app")).catch(() => {});
export const clearSaved = () => run("readwrite", s => s.delete("app")).catch(() => {});
