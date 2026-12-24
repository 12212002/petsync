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

**NFC stickers:** write the same link with an NFC writing app, such as NFC Tools. Any recent phone can then tap it with no shortcut.
**Android:** Android has no Shortcuts app, so use a sticker or the QR code.

The tag's page in PetSync has an iPhone tab and an Android tab with the steps for each.

One tag per place works best. A tag on the food container that only logs feeding never has to ask what you did. One tag for everything also works, but PetSync asks when two things are due at about the same time.

## What a tap does

| Situation | Result |
| --- | --- |
| Something is due | Logged straight away under the phone owner's name, with an Undo button |
| Already done | A warning with who did it and when. Nothing is logged. If you did something else, press **I did something else** |
| Done up to 3 hours early | Fills the next scheduled time, so there's no extra entry and no reminder for it later |
| Done up to 3 hours late | Fills the time that was missed |
| Done even earlier | Offers **Count it as the 6:00 PM feeding** |
| Two things are due together, or nothing is due right now and several could fit | Asks which one |
| Medication | Always asks, shows the last recorded dose and needs a hold to confirm |
| Phone isn't signed in | Asks for sign-in once, then logs the tap |
| No connection | Saved on the phone and shared when PetSync is open and online. Medication is never saved offline. The phone must have opened PetSync online before |

To make a tag ask first every time, turn on **Ask me before saving each tap** for that tag.

## Part 5: Notifications (optional, free)

A free job on Cloudflare checks every 5 minutes. For every phone with notifications on, it sends a heads-up about 5 minutes before each scheduled task, and an overdue reminder 1 hour after if nobody has logged it. Done tasks are skipped, each notification is sent once, and overdue reminders stop after 6 hours. It also sends **Send a test to everyone** requests.

1. **Update the rules.** In Firebase, open Firestore > Rules, paste the newest `firestore.rules` and press Publish.
2. **Get the Firebase key.** In Firebase, open the gear > Project settings > **Service accounts** and press **Generate new private key**. A file downloads.
3. **Give it to GitHub.** In your `petsync` repository, open Settings > **Secrets and variables** > **Actions** > **New repository secret**. Name it `FIREBASE_SERVICE_ACCOUNT`, paste the **whole** contents of the downloaded file and press **Add secret**. Then delete the downloaded file.
4. **Create a Cloudflare token.** Make a free Cloudflare account. Open **My Profile > API Tokens > Create Token** and choose **Edit Cloudflare Workers**. Under Account policy pick your account, delete the Zone policy, create the token and copy it.
5. **Give it to GitHub too.** Add another repository secret named `CLOUDFLARE_API_TOKEN` and paste the token. If you have more than one Cloudflare account, also add `CLOUDFLARE_ACCOUNT_ID`.
6. **Install it.** Open the **Actions** tab, choose **Install notifications on Cloudflare** and press **Run workflow**. The first check can take about 15 minutes to start. Later changes install themselves.
7. **Turn it on for each phone.** On iPhone, add PetSync to the Home Screen and open it from there. In Settings > Notifications, press **Turn on notifications**.

**To see it working:** in Cloudflare, open **Workers & Pages > petsync-notifier > Observability**. Each check adds a line starting with "Done."
**Backup:** if Cloudflare is ever down, open **PetSync notifications** in the Actions tab and press **Run workflow** to send what is due right now.

Never paste the Firebase key into a chat, an email or any file in the repository. It gives full access to your database. If it ever leaks, delete it under Service accounts and make a new one.

**Cost:** $0. Firebase stays on the Spark plan with no payment card, so it can't charge you. If a daily limit is reached, it pauses until the next day. Cloudflare's Workers Free plan also stops instead of charging, and starts again at midnight UTC. The job runs 288 times a day out of 100,000 allowed.

**Timing:** a heads-up for a task on a 5-minute mark, such as 6:00 or 6:30, goes out about 5 minutes before. Other times can be a couple of minutes either side.

## Good to know

- **Taking turns:** when you edit a task, set **Whose job?** to **Take turns each day** and tick the people who share it. Only they get its reminders, unless none of them has notifications on.
- **Refresh:** pull any page down from the top, or press **Settings > Reload PetSync**. The whole page reloads, with the newest entries and the newest version of the app.
- **iPhone sign-in:** taps open in Safari, so sign in there. The Home Screen app keeps a separate sign-in. Safari can forget a website that nobody has touched for seven days of use, so press **Done** after a tap now and then.
- **Calendar reminders:** open **Schedule > Add reminders to my phone calendar**. The calendar doesn't know when a task is already done. If you change the schedule, delete the old events and export again.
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
