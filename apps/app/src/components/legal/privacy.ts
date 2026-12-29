export const PRIVACY = `# Privacy policy

Updated 30 December 2026. Metro is operated by Bonustrack Company Limited.

## What this policy covers

This policy describes the Metro website, the Metro app for phones, Metro's hosted services and the software that runs an agent. Metro connects agents to the accounts and services you or your organization configure. Your organization controls its members, agents and integrations. Messaging networks, hosting services, identity services, connectors and AI providers have their own privacy practices.

## Account information

You sign in to Metro with your Google or Microsoft account. Metro receives from that provider the account identifier, email address, whether the provider confirmed the address, profile name and, from Google, a profile picture. Metro stores your user identifier, email, name and picture, the Google or Microsoft account you sign in with, sign-in sessions, account status, organizations, memberships and roles, and agent names and addresses. This information supports sign-in, access control and the agent list.

The website and the app keep sign-in tokens, preferences and cached lists on your device. Metro does not use cookies for its own sign-in, and does not use advertising or analytics trackers. Identity providers may use cookies on their own sites.

Hosting and infrastructure services process information needed to serve the website and run agents. Operational logs may include errors and service activity. On an agent's server, service logs can also contain message content and sender or recipient details.

## What Metro stores for your organization

Metro's database holds the content needed to provide the service:

- Chats on Metro: titles, messages and replies, and the agent's session behind them, including tool results
- The agents' own sessions, memory, skills and routines
- Connector settings and credentials, and AI model accounts
- Records of connector calls and model use, such as the tool, the model, the time and the outcome, without the content of the call
- Approval requests, with the details the person who answers needs to see
- Replies you report, with your reason. When you report a reply of an agent, the Metro team reads that reply and the reason, not the rest of the chat

Chat titles and messages, reported replies and stored credentials are encrypted in the database with a key kept outside it. Metro's services can decrypt them to provide the features you use.

Files shared in a chat, and files the agent works with, are kept on the agent's server.

## The phone app

- **Notifications.** If you allow them, Metro stores a device token and sends notifications about approvals through Expo and Google's Firebase Cloud Messaging. A notification contains the name of the tool and connector, never the details of the request. You can turn notifications off in the app or in Android settings, and signing out removes the device.
- **App updates.** When the app looks for a new version, it sends Expo, the service that delivers updates, a random identifier of the installation and technical details such as the app version and platform. The identifier does not contain your name or email address.
- **Microphone.** The app uses the microphone only while you dictate a message. Speech is turned into text by the speech recognition on your device. Metro receives the text you send, not the audio.
- **Photos and files.** The app reads only the pictures and files you pick, and sends them to the agent you chat with.

The app does not use your location, contacts or camera.

## Connected accounts and permissions

You choose which messaging channels and connectors to attach. Depending on the service, Metro processes account identifiers, authorization tokens, connection settings, sender details, message metadata, message text and attachments. Credentials of messaging channels are kept on the agent's server. Credentials of connectors are kept encrypted in Metro's database and are not given to the agent. Review the provider's consent screen before connecting an account.

When a connector sends events to an agent, such as a new email, Metro keeps the event encrypted until the agent's server takes it, for 7 days at most.

## AI services and connectors

Running an AI agent sends prompts and relevant context to the AI provider your organization configures, through Metro's gateway. That context can include messages, attachments, instructions, conversation history and tool results. The gateway does not store the content of these requests. A connector sends the tool request and related data to the connector's service. Replies from these services return to the agent.

Review each service's privacy, retention and training terms before sending data. Choose services appropriate for the data you are authorized to process. Metro does not enforce every provider's retention or training settings. An optional provider setting is not a guarantee that all providers or all routes offer the same protections.

## Google API data and Limited Use

The Gmail connector uses Google account data to provide the mailbox and agent features you configure. Reading email into an agent's context may transfer that data to the AI service you use. Tools can also transfer data to recipients or connectors when instructed.

Google API use is subject to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) and the [Google Workspace API User Data and Developer Policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), including Limited Use requirements where applicable. Metro does not enforce a Google-data-specific check on every AI provider or connector you configure. This policy therefore does not claim that every configuration meets those requirements. Do not send Google account data to a service unless your configuration and use comply with Google's rules, including restrictions on advertising, sale of data, generalized AI model training and human access.

## Sharing

Metro does not sell personal data and does not use it for advertising. Data is shared with the services that host and run Metro, with the providers and connectors your organization chooses, with the members of your organization according to its access settings, and with the people you share a chat with. A chat with a public link can be read by anyone who has the link.

## Your controls and account deletion

You can choose who may reach a channel, turn off incoming messages, and set channel and connector tools to Allow, Ask or Block. Removing a channel or connector stops its use through Metro. It does not erase content that agents already processed, or messages held by the provider, recipients or other services. You can also revoke access in your Google or Microsoft account.

You can delete your account in Metro's settings, in the app and on the website. [Delete your account](https://metro.box/#/delete-account) explains the steps, what is deleted and what stays.

For organization-managed accounts, agents and servers, work with your organization's administrator.

## Security

Data is sent over HTTPS. Metro requires authenticated access to organizations and agents, and applies the tool policies you configure. Limit organization membership, and protect exports, access keys and attachment links as sensitive data: anyone holding an attachment link can open the file. These controls do not guarantee that every integration or action is safe.

## Retention and limits

Metro keeps account and organization records, chats, sessions and memory until they are deleted. Backups keep deleted data until they expire. Received attachments on an agent's server are removed after seven days by default. There is no universal automatic deletion period for logs, files or transcripts on an agent's server.

Disconnecting an account is not a complete data-deletion request across all of these places. No system can guarantee that data is never lost, disclosed or misused. Do not connect data you cannot safely share with your chosen services.

## Changes

Changes to this policy will be published on this page with an updated date. Review it when changing your connections or the data you give your agent.
`;
