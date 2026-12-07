# 1% Better

Groups of up to 6 friends hold each other to getting 1% better every day across five categories: Physical, Mental, Spiritual, Social and Skill/Art.

- [docs/SPEC.md](docs/SPEC.md): the rules
- [docs/MVP-PLAN.md](docs/MVP-PLAN.md): how the MVP gets built and launched

## Running it

Needs Node 22 or later.

```bash
npm install
npm run dev:local
```

Then open http://localhost:5174. This runs against Firebase's local emulators (needs Java), so nothing touches real data, and everything is wiped when you stop it. To sign in, enter any made-up email, then open the link printed in the terminal.

`npm run dev` runs the same app at http://localhost:5173 against the **live** database. Use your browser's phone view, since the app is built for phones.

`npm run build` makes the production files in `dist/`.

`npm test` runs the tests for the rules and for combining changes from two phones. Run them after any change to `src/rules.js`, since pay-ups depend on those rules.

`npm run test:security` checks `firestore.rules` and `storage.rules` against Firebase's local emulators. It needs Java, but no Firebase account. Run it after any change to either rules file.

`npm run deploy` builds the app and publishes it, along with the database rules, to Firebase. It needs `npx firebase login` first.

## Code

| File | What's in it |
| --- | --- |
| `index.html` | The page: header, tab bar, screens and sheets |
| `src/styles.css` | All styles, phone-first, with light and dark themes |
| `src/rules.js` | The rules: dates, goals, the daily 2, Cap, passes, prorating and pay-ups. No page or storage code |
| `src/store.js` | Signing in, groups, and loading and saving data in Firebase |
| `src/saved.js`, `src/merge.js` | The copy on the phone that lets the app open instantly, and combining early changes with newer data from the server |
| `src/firebase.js` | Connects to the Firebase project, or to the local emulators |
| `src/gate.js` | The screens before the app opens: sign in, name, create or join a group |
| `src/settings.js` | The settings page: name, group, appearance, how it works, sign out |
| `src/motion.js` | Tab and sheet transitions, and pulling a sheet down to close it |
| `src/install.js` | The "Add to Home Screen" card and guide |
| `public/` | App icons, the web app manifest, and `sw.js`, which opens the app offline (production builds only) |
| `src/app.js` | Screens, sheets, the example group and startup |
| `firestore.rules`, `storage.rules` | Who can read and write what, enforced by Firebase |
| `firebase.json` | Hosting, rules and emulator settings |

`docs/V1+YehudaOnePager.html` is the original single-file trial, kept for reference. Make changes in `src/` instead.
