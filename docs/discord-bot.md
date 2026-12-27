# Discord bot

## Getting started

Everything Discord lives in one **Discord** module in administration: sign-in, the bot, the donor role, support tickets and `/deploy`, each with its own switch. For the bot, enable the module, turn on **Slash command bot**, and set the application ID, public key, bot token, and optional guild ID. Set the application's Interactions Endpoint URL to `https://your-host/api/discord/interactions` in the Discord developer portal. Install the application with the `applications.commands` scope and any bot scope needed by your installation.

Commands register when the API starts. Restart the API after deploying or changing module configuration. A configured guild ID registers commands in that server; otherwise registration is global.

Users who sign in with Discord, or link Discord under **Settings → Linked accounts**, are linked to the bot automatically (see [social sign-in](social-sign-in.md)). Otherwise, run `/link` and use **Link Rootminster account** to sign in on the site. The private link expires after 15 minutes. Discord permissions do not grant Rootminster staff access: the linked site's account role controls staff functions.

## Commands and buttons

| Command | Experience |
| --- | --- |
| `/panel` | Opens your requests, or the review queue for staff. |
| `/requests` | Lists requests with numbered Open buttons and Previous/Next/Refresh controls. Use `scope:pending` for staff review. |
| `/request-view id:…` | Opens request details, DNS records, project information, and conversation history. |
| `/request` | Submits a request with the existing DNS, project, and preview options, then opens its detail panel. |
| `/request-manage` | Staff shortcut for approval, rejection, questions, and internal notes. Approval opens a confirmation panel. Other actions require a message. |
| `/ticket` | Opens a support ticket. See [Support tickets](#support-tickets). |
| `/tickets` | Lists your tickets, or open tickets for staff. |
| `/ticket-actions` | Staff: account tools for the ticket in the current channel. See [Ticket actions](#ticket-actions). |
| `/ticket-panel` | Staff: posts an **Open a ticket** button in the current channel. |
| `/deploy` | Admins (or staff, if allowed): redeploys the latest version after a confirmation. See [Redeploy from Discord](discord-deploy.md). |

Request panels provide **Reply** for owners. Open staff requests provide **Approve**, **Reject**, **Ask for info**, and **Internal note**. Rejection, questions, notes, and replies use text-entry forms. Approval requires **Confirm DNS approval** before creating records. The shared backend checks record compatibility and current request status before writing DNS.

**Older messages** and **Newer messages** browse the conversation. Internal notes are visible only to staff. Replies and questions update the same conversation and status used on the website. **Open dashboard** provides full details when long content is shortened in Discord.

All responses are private to the interacting user, and generated messages suppress mentions. Each submitted action rechecks the linked account and its permissions; old controls cannot approve a closed request. Use Refresh if another reviewer has changed a request.

## Donor role

Set **Donor role ID** in the Discord module to give donors a role in your server. **Donor role server ID** names the server that has the role; leave it blank to use the development guild ID. The env equivalents are `DISCORD_DONOR_ROLE_ID` and `DISCORD_DONOR_GUILD_ID`.

A donor is anyone with a succeeded donation or the legacy donor flag. Their Discord account is the one linked with `/link` or with Discord sign-in. The role is added:

- when a Stripe donation succeeds,
- when a donor links Discord from the bot or from Settings → Linked accounts,
- when a user is made a legacy donor (GitHub migration, admin migration, or an admin setting the flag),
- for every linked donor when an admin presses **Sync Donor Roles** on the module's settings page.

Give the bot **Manage Roles** and drag its role above the donor role, otherwise Discord refuses the change. The bot has no gateway connection, so it cannot see someone join the server: a donor who links Discord before joining gets the role at the next sync. The role is only ever added, never removed, so roles you give by hand stay.

## Support tickets

Tickets let a linked user open a private support channel with staff. Turn on **Support tickets** in the Discord module (it needs the slash command bot too) and set:

| Setting | Purpose |
| --- | --- |
| Open tickets category ID | New ticket channels are created here. |
| Closed tickets category ID | Closed ticket channels move here. |
| Staff role ID | Can see and reply in every open ticket, and is pinged when one opens. Optional. |
| Transcript log channel ID | Receives a `.txt` transcript when a ticket closes. Optional. |
| Open tickets per user | Default 3. |
| Delete closed ticket channels after (days) | Default 14; `0` keeps them. A Discord category holds at most 50 channels. |
| Categories and questions | One category per line, `Name: first question \| second question`. Up to 10 categories and 5 questions each. |

In the Discord server, give the bot **Manage Channels**, **Manage Roles**, **View Channel**, **Send Messages**, **Embed Links** and **Read Message History** on both categories. In the developer portal, turn on the **Message Content** intent for the bot (under *Bot → Privileged Gateway Intents*), otherwise transcripts are saved without message text. No gateway connection is needed: the bot reads the channel history once, when the ticket closes.

How a ticket works:

1. The user runs `/ticket`, or clicks **Open a ticket** on a panel staff post with `/ticket-panel` (needs Manage Server in Discord, and a staff or admin Rootminster account). Unlinked users get the `/link` button instead.
2. They pick a category, then one of their own subdomains (live DNS records and open requests on their linked account, up to 24) or **Not about a specific subdomain**.
3. A form asks that category's questions. On submit, the server re-checks the linked account, that the subdomain is on it, and the open ticket limit.
4. The bot creates `ticket-0042-username` in the open category. `@everyone` cannot see it; the opener and the staff role can view and send. The first message shows the answers, the subdomain's DNS records and the Rootminster account, with **Claim** and **Close ticket** buttons.
5. **Close ticket** (the opener or staff) asks for an optional reason, saves the transcript, moves the channel to the closed category and makes it read-only: the opener and staff can still see the channel and its history but cannot post. Staff can **Reopen**, which moves it back and lets the opener post again.

### Right-click options

Discord's right-click menu (**Apps**) has ticket shortcuts. On a phone, long-press the message or member instead.

| Right-click | Option | Who | What it does |
| --- | --- | --- | --- |
| Any message, in any channel | **Open Ticket for User** | Staff | Opens a ticket for the message's author with their message as the context, and replies to the message with a link to the ticket channel. The author does not need a linked account. |
| Any message in a ticket channel | **Claim Ticket** | Staff | Same as the **Claim** button. |
| Any message in a ticket channel | **Close Ticket** | The opener or staff | Asks for an optional reason, then closes the ticket like the **Close ticket** button. |
| Any message in a closed ticket channel | **Reopen Ticket** | Staff | Same as the **Reopen** button. |
| A member | **View Tickets** | Staff | Privately shows the member's linked account and their last 15 tickets, with links to the channels. |

A ticket opened from a message is listed as **From a message**, with the original text, attachments and a link to it. If the author's Discord is linked, the ticket joins that account straight away. Otherwise it has no account until staff bind one with `/ticket-actions`, or until the author links Discord (with `/link` or by signing in with Discord), which binds it automatically. Opening a ticket for someone ignores their open ticket limit. To reply to the original message, the bot needs **Send Messages** and **Read Message History** in that channel; without them the ticket still opens and staff are told the reply failed.

The other message options act on the ticket of the channel they are used in, so staff do not need to scroll back to the first message for its buttons. Used anywhere else, they explain that the channel is not a ticket. Every option is visible to everyone in Discord, but the server checks the linked account's role before it acts. To hide them from members, open **Server Settings → Integrations**, pick the bot and limit each option to the staff role.

### Ticket actions

Staff run `/ticket-actions` inside a ticket channel. It opens a control panel that only that staff member can see. Every action's result is also posted in the ticket, so the user can see what was done. Email addresses posted in the ticket are partly hidden (`s***@example.com`).

| Button | What it does | Posted in the ticket |
| --- | --- | --- |
| **Bind to Account** / **Change Account** | Binds the ticket to the account with the email you enter. | That the ticket is linked to the account. |
| **Assign Subdomain** | Moves every DNS record for the subdomain you enter onto the account and updates its ownership. Staff can assign records with no owner; only admins can move records from another account. | The subdomain and how many records were added. |
| **Migrate GitHub Domains** | Runs **Admin: Migrate GitHub Domains** for the account. Leave the GitHub email blank to use the account's email. | How many records were imported and skipped, and the subdomains now on the account. |
| **Send Password Reset** | Emails a password reset link to the account's address. It expires in 1 hour. | That a reset link was sent. |
| **Show Subdomains** | Lists the account's subdomains and open requests. | The list. |
| **Account Info** | Privately shows the account's join and last-active dates, email verification, two-factor and passkey status, sign-in providers, linked Discord, NS status and subdomain count. | Nothing. It is a lookup for staff. |
| **Enable NS Records** / **Disable NS Records** | Turns NS records on or off for the account, the same unlock a £2 donation gives. Turning it off does not remove NS records already in place. | That NS records were enabled or turned off. |
| **Resend Verification** | Emails a new verification link (valid 24 hours). Greyed out once the address is verified. | That a verification email was sent. |
| **Sign Out Everywhere** | Ends every signed-in session on the account, for example after a suspected compromise. | That the account was signed out of every browser. |
| **Log in as User** | Asks the ticket opener to approve a staff login. See [Logging in as the user](#logging-in-as-the-user). | The approval request. |

Every button except **Bind to Account** needs a bound account. Binding, password resets, subdomain assignments, NS changes, verification emails, sign-outs and every step of a login are written to the audit log, as is the migration.

#### Logging in as the user

**Log in as User** works only for standard user accounts, in an open ticket, when the person who opened the ticket has linked their Discord to the bound account. That stops a ticket bound to someone else's account from handing out a login to it.

1. Staff press **Log in as User**. The bot posts a request in the ticket, mentioning the opener, with **Approve Login** and **Deny**. Only the opener can answer, and the request expires after 10 minutes. Asking again replaces an unanswered request.
2. When the opener approves, the staff member who asked gets a private **Open Login Session** link button on their panel (or presses **Refresh** if the panel is older than 15 minutes). Each link works once, only for that staff member, and drawing the panel again makes a new one.
3. The staff member must already be signed in to the website as themselves. The link starts a view-as session, the same as an admin's **View as User**: the red banner shows who started it, security settings stay locked, and every change is audit-logged. Signed out, the link sends them to the sign-in page first.
4. The session ends 30 minutes after approval at the latest. The opener or any staff member can end it sooner with **End Login Session** in the ticket, and **Stop Viewing as User** on the website returns the staff member to their own account.

`/tickets` lists your tickets, or every open ticket for staff. On the website, users see their tickets under **Support Tickets** (`/tickets`) and staff see every ticket with answers and transcripts under **Discord Tickets** (`/admin-tickets`). Tickets are deleted with the account that opened them.

Discord permissions never grant ticket staff powers: Claim, Reopen, View Tickets, Open Ticket for User, `/ticket-actions` and the panel check the linked Rootminster account's role.

## Bundles and limits

Multiple compatible records appear as one request. Existing unresolved legacy rows are grouped by account and hostname. Lists page through five stored rows at a time; a legacy bundle can appear on adjacent pages. DNS changes always operate on the whole bundle.

The slash submission form currently accepts one DNS record. Use **New request on site** for a multi-record submission. Long record values and messages are shortened in the Discord panel; the dashboard retains the complete content.

## Verification

If every command fails, check the API logs. `Discord command failed` identifies a failure while loading account data or running the action. `Discord response update failed` means the reply could not be delivered; the action may already have completed. These entries include the command or control and interaction ID. Response failures also include Discord's error code and field validation errors when available. For rejected link buttons, check that `APP_URL` is the public HTTPS address of the site and restart the API after correcting it. Check the dashboard before repeating a write action.

Run `node --test tests/server/discord.test.js tests/server/discord-requests.test.js tests/server/discord-tickets.test.js`. These exercise signatures, replay handling, response types, components, authorization, modal submissions, pagination, and request grouping with mocked Discord and database calls.

The implementation follows Discord's [interaction responses](https://docs.discord.com/developers/interactions/receiving-and-responding) and [component reference](https://docs.discord.com/developers/components/reference). No gateway connection is needed. The Message Content intent is only needed for ticket transcripts.
