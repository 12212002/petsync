# PetSync setup guide

You need a free Google account and a free GitHub account. No payment card is needed. Allow about 20 minutes.

## Part 1: Firebase (sign-in and shared data)

1. Go to https://console.firebase.google.com and create a project named PetSync. Turn Google Analytics off. Stay on the free **Spark** plan.
2. Open **Authentication**, choose **Get started**, and turn on **Google** and **Email/Password**.
3. Open **Firestore Database** and choose **Create database**. Pick the Standard edition if asked, a location near you, and **production mode**.
4. In Firestore, open the **Rules** tab. Delete what's there, paste everything from `firestore.rules`, and press **Publish**. Don't skip this. The rules are what keep other people out.
5. Open **Project settings** (the gear), scroll to **Your apps**, and add a **Web** app. Don't tick Firebase Hosting.
6. Firebase shows a block of settings starting with `apiKey`. These are already in `js/config.js` for the petsync-9d314 project. They are safe to publish. Never put a service account key in any file here.

## Part 2: GitHub Pages (the web address)

1. On GitHub, create a **public** repository named `petsync`.
2. Choose **uploading an existing file** and drag in everything from inside this folder, including the `js` and `icons` folders. Commit.
3. Open **Settings > Pages**. Under **Branch**, choose `main` and `/ (root)`, then **Save**.
4. After a minute or two the app is at `https://YOUR-GITHUB-NAME.github.io/petsync/`.
5. Back in Firebase, open **Authentication > Settings > Authorized domains** and add `YOUR-GITHUB-NAME.github.io`. Google sign-in won't work without this.

## Part 3: The household

1. Open the address in Safari (iPhone) or Chrome (Android) and create your account.
2. Create the household, add Prince and pick what to track.
3. Under **Settings > Invite someone**, send each person their own link. They sign in once on their own phone. From then on, that phone's taps are logged as them.

## Part 4: Your wristband (iPhone)

Each person does this once on their own iPhone. Nothing on the wristband changes.

1. In PetSync, open **Settings > Tags and QR codes**, pick a tag and press **Copy**.
2. Open **Shortcuts > Automation > New Automation** and choose **NFC**.
3. Tap **Scan** and hold the wristband to the top of the phone. Give it a name.
4. Choose **Run Immediately**, then **Next**.
5. Add the **Open URLs** action and paste the link.

**NFC stickers:** write the same link with an NFC writing app. Any recent phone can then tap it with no shortcut.
**Android:** Android has no Shortcuts app, so use a sticker or the QR code.

One tag per place works best. A tag on the food container that only logs feeding never has to ask what you did. One tag for everything also works, but PetSync asks when two things are due at about the same time.

## What a tap does

| Situation | Result |
| --- | --- |
| Something is due | Logged straight away under the phone owner's name, with an Undo button |
| Already done | A warning with who did it and when. Nothing is logged |
| Two things are due together | Asks which one |
| Medication | Always asks, shows the last recorded dose and needs a hold to confirm |
| Phone isn't signed in | Asks for sign-in once, then logs the tap |
| No connection | Saved on the phone and shared when PetSync is open and online. Medication is never saved offline |

To make a tag ask first every time, turn on **Ask me before saving each tap** for that tag.

## Good to know

- **iPhone sign-in:** taps open in Safari, so sign in there. The Home Screen app keeps a separate sign-in. Safari can forget a website that nobody has touched for seven days of use, so press **Done** after a tap now and then.
- **Reminders:** open **Schedule > Add reminders to my phone calendar**. The calendar doesn't know when a task is already done. If you change the schedule, delete the old events and export again.
- **Free limits:** if the daily database limit is ever reached, saving stops until it resets. You are not charged.
- **Selling PetSync:** GitHub Pages doesn't allow paid software services. Move to another host before charging anyone.

## First test, with two phones

1. Tap the food tag. It should say Prince is fed, with your name.
2. Tap it with a second person's phone. It should say Prince has already been fed.
3. Press Undo on the first phone. The second phone should show the task open again.
4. Open the medication task. The record button should stay off until the box is ticked.
5. Open the address in a private window without signing in. You should see only the sign-in page.

## Updating later

Replace whole files on GitHub. Phones pick up the change the next time they open PetSync online. If `firestore.rules` changes, paste it into Firebase again.
