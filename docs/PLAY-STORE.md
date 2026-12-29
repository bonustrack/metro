# Metro on Google Play

How the Android app (`box.metro`) gets to https://play.google.com/console. Started 2026-12-29.

## The developer account

The app must be published from an **organization** account. The account "Bonustrack" is a
personal one today: a personal account needs a closed test with 12 testers for 14 days first,
and Google refused Stage from it on 2026-06-12 because its declared features need an
organization. Change it in Play Console, Manage account, Account details, About you
(https://support.google.com/googleplay/android-developer/answer/16260648). It needs the
company's D-U-N-S number and a website Google can verify, and cannot be undone. Google asks to
wait 72 hours before sending a new app.

## Build

Run **Google Play release** (`.github/workflows/play-release.yml`) from `main`. It points the
EAS channel `production` at main's updates, builds the app bundle and links it in the summary.
With `submit` it also sends it to the internal test track as a draft.

A native change needs a new bundle; a JS change reaches the app as an EAS Update, as for
`metro.apk`.

## First release, by hand

1. Create the app in Play Console: Metro, app, free, `box.metro`.
2. **App signing: choose to use our own key**, the one EAS signs `metro.apk` with. Then a phone
   with `metro.apk` can move to the Play version without uninstalling. With a key made by
   Google it cannot. This can only be chosen before the first release.
3. Upload the first bundle by hand to internal testing. Google's API refuses the first one.
4. For `submit`: make a Google service account with release rights in Play Console and add its
   JSON key on EAS (project credentials, Android, `box.metro`). Never commit it.
5. If phone notifications are on, the Firebase file must be on EAS before the build
   (`docs/PHONE-NOTIFICATIONS.md`).

## App content forms

- Privacy policy: `https://metro.box/#/privacy-policy`
- Account deletion: `https://metro.box/#/delete-account`
- App access: a test Google account in an organization with one agent, since a new account lands
  on the waitlist. The reviewer cannot pass a second factor, so the account must not ask for one.
- Ads: none. Target audience: 18 and over.
- AI-generated content: yes, chats with an agent. A reply is reported inside the app: hold it,
  then Report. Reports reach the operator on the admin overview. A private chat Metro does not
  store has no Report, since the server has no copy of its replies.
- Data safety: email, name, user id, photos, files, messages and other in-app content, device
  token. Collected to provide the app, encrypted in transit, deletion available. Voice is not
  collected: speech is recognized on the device.
