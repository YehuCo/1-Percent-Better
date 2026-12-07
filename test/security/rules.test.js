/* Tests for firestore.rules and storage.rules, run against the local Firebase emulators.
   `npm run test:security` starts the emulators, runs this file, and shuts them down. No Firebase account needed. */

import { readFileSync } from "node:fs";
import { describe, it, beforeAll, beforeEach, afterAll } from "vitest";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, writeBatch } from "firebase/firestore";
import { ref, uploadBytes, getBytes } from "firebase/storage";

const PROJECT = "demo-one-percent-better";
const G = "g1";                                   // a group owned by "owner", with members "owner" and "amy"
const CODE = "SUNDAY22";
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysFromNow = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const TODAY = daysFromNow(0);
const dayDoc = date => ({date, entries: [{id: "e1", area: "physical", activity: "gym", summary: "Push day at the gym", createdAt: Date.now()}]});

// What the app writes to join: your membership and your spot, together.
function join(uid, {spot = "3", code = CODE, gid = G, joinDay = TODAY, as = uid} = {}){
  const f = db(as); const b = writeBatch(f);
  b.set(doc(f, `groups/${gid}/members/${uid}`), {joinedAt: 3, joinDay, spot, code});
  b.set(doc(f, `groups/${gid}/spots/${spot}`), {uid});
  return b.commit();
}

let env;
const db = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const bucket = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).storage();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: {rules: readFileSync("firestore.rules", "utf8")},
    storage: {rules: readFileSync("storage.rules", "utf8")},
  });
});
afterAll(() => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async ctx => {
    const f = ctx.firestore();
    await setDoc(doc(f, `groups/${G}`), {name: "Sunday Boys", ownerId: "owner", createdAt: 1, inviteCode: CODE});
    await setDoc(doc(f, `invites/${CODE}`), {gid: G, name: "Sunday Boys", history: []});
    await setDoc(doc(f, `groups/${G}/spots/1`), {uid: "owner"});
    await setDoc(doc(f, `groups/${G}/spots/2`), {uid: "amy"});
    await setDoc(doc(f, `groups/${G}/settings/current`), {name: "Sunday Boys", history: [{cost: 10, mode: "flat", from: "2026-11-16", at: 1}]});
    await setDoc(doc(f, `groups/${G}/members/owner`), {joinedAt: 1, joinDay: "2026-11-01"});
    await setDoc(doc(f, `groups/${G}/members/amy`), {joinedAt: 2, joinDay: "2026-11-01"});
    await setDoc(doc(f, `groups/${G}/logs/amy/days/${TODAY}`), dayDoc(TODAY));
    await setDoc(doc(f, `users/amy`), {name: "Amy"});
    await setDoc(doc(f, `users/amy/private/settings`), {tz: "America/New_York", fcmTokens: ["t"]});
  });
});

describe("profiles", () => {
  it("lets anyone signed in read a profile, but not someone signed out", async () => {
    await assertSucceeds(getDoc(doc(db("zed"), "users/amy")));
    await assertFails(getDoc(doc(db(null), "users/amy")));
  });
  it("lets you write only your own profile, with a short name", async () => {
    await assertSucceeds(setDoc(doc(db("amy"), "users/amy"), {name: "Amy B"}));
    await assertFails(setDoc(doc(db("zed"), "users/amy"), {name: "Hacked"}));
    await assertFails(setDoc(doc(db("amy"), "users/amy"), {name: "x".repeat(41)}));
    await assertFails(setDoc(doc(db("amy"), "users/amy"), {name: "Amy", isAdmin: true}));
  });
  it("keeps your timezone and push tokens private", async () => {
    await assertSucceeds(getDoc(doc(db("amy"), "users/amy/private/settings")));
    await assertFails(getDoc(doc(db("owner"), "users/amy/private/settings")));
  });
});

describe("groups and members", () => {
  it("lets you create a group and add yourself in one batch", async () => {
    const f = db("zed");
    const b = writeBatch(f);
    b.set(doc(f, "groups/g2"), {name: "New crew", ownerId: "zed", createdAt: 2, inviteCode: "NEWCREW2"});
    b.set(doc(f, "groups/g2/settings/current"), {name: "New crew", history: [{cost: 5, mode: "flat", from: TODAY, at: 2}]});
    b.set(doc(f, "invites/NEWCREW2"), {gid: "g2", name: "New crew", history: []});
    b.set(doc(f, "groups/g2/spots/1"), {uid: "zed"});
    b.set(doc(f, "groups/g2/members/zed"), {joinedAt: 2, joinDay: TODAY, spot: "1", code: "NEWCREW2"});
    await assertSucceeds(b.commit());
    await assertSucceeds(getDoc(doc(f, "groups/g2")));
  });
  it("doesn't let you create a group owned by someone else", async () => {
    await assertFails(setDoc(doc(db("zed"), "groups/g3"), {name: "Fake", ownerId: "amy", createdAt: 2}));
  });
  it("hides a group from people who aren't in it", async () => {
    await assertFails(getDoc(doc(db("zed"), `groups/${G}`)));
    await assertFails(getDoc(doc(db("zed"), `groups/${G}/logs/amy/days/${TODAY}`)));
    await assertSucceeds(getDoc(doc(db("amy"), `groups/${G}`)));
  });
  it("lets you join with the code and an open spot, then see the group", async () => {
    await assertSucceeds(join("zed"));
    await assertSucceeds(getDoc(doc(db("zed"), `groups/${G}`)));
  });
  it("needs a real code for this group", async () => {
    await assertFails(join("zed", {code: "WRONG222"}));
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), "invites/OTHER222"), {gid: "g9", name: "Other", history: []}));
    await assertFails(join("zed", {code: "OTHER222"}));
  });
  it("stops a 7th person, and anyone taking a spot that's already held", async () => {
    await assertFails(join("zed", {spot: "2"}));
    for (const [i, id] of ["p3", "p4", "p5", "p6"].entries()) await assertSucceeds(join(id, {spot: String(i + 3)}));
    await assertFails(join("zed", {spot: "6"}));
    await assertFails(join("zed", {spot: "7"}));
  });
  it("doesn't let you skip the spot, take a second one, or join as someone else", async () => {
    await assertFails(setDoc(doc(db("zed"), `groups/${G}/members/zed`), {joinedAt: 3, joinDay: TODAY, spot: "3", code: CODE}));
    await assertFails(setDoc(doc(db("zed"), `groups/${G}/spots/3`), {uid: "zed"}));
    await assertFails(setDoc(doc(db("amy"), `groups/${G}/spots/3`), {uid: "amy"}));
    await assertFails(join("zed", {as: "owner"}));
  });
  it("doesn't let you backdate when you joined", async () => {
    await assertFails(join("zed", {joinDay: daysFromNow(-10)}));
  });
  it("lets you look up a code but not list them, and only a group's creator can make one for it", async () => {
    await assertSucceeds(getDoc(doc(db("zed"), `invites/${CODE}`)));
    await assertFails(getDoc(doc(db(null), `invites/${CODE}`)));
    await assertFails(getDocs(collection(db("zed"), "invites")));
    await assertFails(setDoc(doc(db("zed"), "invites/MYCODE22"), {gid: G, name: "Sneaky", history: []}));
    await assertFails(updateDoc(doc(db("owner"), `invites/${CODE}`), {gid: "g9"}));
  });
  it("doesn't let anyone change or remove a membership", async () => {
    await assertFails(updateDoc(doc(db("amy"), `groups/${G}/members/amy`), {joinDay: "2020-01-01"}));
    await assertFails(deleteDoc(doc(db("owner"), `groups/${G}/members/amy`)));
  });
  it("lets only the creator rename the group or change the stakes", async () => {
    await assertSucceeds(updateDoc(doc(db("owner"), `groups/${G}`), {name: "Sunday Crew"}));
    await assertFails(updateDoc(doc(db("amy"), `groups/${G}`), {name: "Amy's group"}));
    await assertFails(updateDoc(doc(db("owner"), `groups/${G}`), {ownerId: "amy"}));
    const stakes = {name: "Sunday Boys", history: [{cost: 20, mode: "per", from: "2026-11-30", at: 2}]};
    await assertSucceeds(setDoc(doc(db("owner"), `groups/${G}/settings/current`), stakes));
    await assertFails(setDoc(doc(db("amy"), `groups/${G}/settings/current`), stakes));
  });
});

describe("check-offs", () => {
  it("lets members read each other's check-offs", async () => {
    await assertSucceeds(getDoc(doc(db("owner"), `groups/${G}/logs/amy/days/${TODAY}`)));
  });
  it("lets you write your own day while it's open, but not someone else's", async () => {
    await assertSucceeds(setDoc(doc(db("owner"), `groups/${G}/logs/owner/days/${TODAY}`), dayDoc(TODAY)));
    await assertFails(setDoc(doc(db("owner"), `groups/${G}/logs/amy/days/${TODAY}`), dayDoc(TODAY)));
  });
  it("locks days that have closed, and doesn't allow days in the future", async () => {
    const old = daysFromNow(-5), later = daysFromNow(3);
    await assertFails(setDoc(doc(db("owner"), `groups/${G}/logs/owner/days/${old}`), dayDoc(old)));
    await assertFails(setDoc(doc(db("owner"), `groups/${G}/logs/owner/days/${later}`), dayDoc(later)));
  });
  it("doesn't allow changing or deleting a closed day either", async () => {
    const old = daysFromNow(-5);
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), `groups/${G}/logs/amy/days/${old}`), dayDoc(old)));
    await assertFails(updateDoc(doc(db("amy"), `groups/${G}/logs/amy/days/${old}`), {picks: ["e1"]}));
    await assertFails(deleteDoc(doc(db("amy"), `groups/${G}/logs/amy/days/${old}`)));
    await assertSucceeds(deleteDoc(doc(db("amy"), `groups/${G}/logs/amy/days/${TODAY}`)));
  });
  it("rejects a day saved under the wrong date or with unknown fields", async () => {
    await assertFails(setDoc(doc(db("owner"), `groups/${G}/logs/owner/days/${TODAY}`), dayDoc(daysFromNow(-1))));
    await assertFails(setDoc(doc(db("owner"), `groups/${G}/logs/owner/days/${TODAY}`), {...dayDoc(TODAY), counted: 99}));
  });
  it("keeps the text of private check-offs readable only by you", async () => {
    const path = `groups/${G}/logs/amy/private/${TODAY}`;
    await assertSucceeds(setDoc(doc(db("amy"), path), {date: TODAY, entries: {e1: {summary: "Something personal"}}}));
    await assertSucceeds(getDoc(doc(db("amy"), path)));
    await assertFails(getDoc(doc(db("owner"), path)));
    await assertFails(getDocs(collection(db("owner"), `groups/${G}/logs/amy/private`)));
  });
  it("doesn't let people outside the group write to it", async () => {
    await assertFails(setDoc(doc(db("zed"), `groups/${G}/logs/zed/days/${TODAY}`), dayDoc(TODAY)));
  });
});

describe("proofs, votes, passes and payments", () => {
  it("lets you write your own, even after a day has locked", async () => {
    await assertSucceeds(setDoc(doc(db("amy"), `groups/${G}/proofs/amy`), {[`amy|${daysFromNow(-5)}|e1`]: {note: "Gym check-in", at: 1}}));
    await assertSucceeds(setDoc(doc(db("amy"), `groups/${G}/votes/amy`), {cap: {"owner|x|e1": 1}}));
    await assertSucceeds(setDoc(doc(db("amy"), `groups/${G}/passes/amy`), {req: {[TODAY]: {reason: "Sick", at: 1}}}));
    await assertSucceeds(setDoc(doc(db("amy"), `groups/${G}/paid/amy`), {got: {"k": true}}));
  });
  it("doesn't let you write anyone else's", async () => {
    for (const coll of ["proofs", "votes", "passes", "paid"])
      await assertFails(setDoc(doc(db("owner"), `groups/${G}/${coll}/amy`), {x: 1}));
  });
});

describe("photos", () => {
  const img = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  it("lets members upload images to their own folder and see each other's", async () => {
    await assertSucceeds(uploadBytes(ref(bucket("amy"), `groups/${G}/photos/amy/p1.jpg`), img(), {contentType: "image/jpeg"}));
    await assertSucceeds(getBytes(ref(bucket("owner"), `groups/${G}/photos/amy/p1.jpg`)));
  });
  it("hides photos from people outside the group", async () => {
    await assertSucceeds(uploadBytes(ref(bucket("amy"), `groups/${G}/photos/amy/p1.jpg`), img(), {contentType: "image/jpeg"}));
    await assertFails(getBytes(ref(bucket("zed"), `groups/${G}/photos/amy/p1.jpg`)));
    await assertFails(getBytes(ref(bucket(null), `groups/${G}/photos/amy/p1.jpg`)));
  });
  it("rejects uploads to someone else's folder, non-images and files over 5 MB", async () => {
    await assertFails(uploadBytes(ref(bucket("owner"), `groups/${G}/photos/amy/p2.jpg`), img(), {contentType: "image/jpeg"}));
    await assertFails(uploadBytes(ref(bucket("amy"), `groups/${G}/photos/amy/p3.txt`), img(), {contentType: "text/plain"}));
    await assertFails(uploadBytes(ref(bucket("amy"), `groups/${G}/photos/amy/p4.jpg`), new Uint8Array(5 * 1024 * 1024 + 1), {contentType: "image/jpeg"}));
  });
});
