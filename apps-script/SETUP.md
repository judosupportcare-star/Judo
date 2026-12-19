# JUDO Gmail campaign gateway

The Cloudflare Worker signs every request. This Apps Script sends only from the consumer Gmail account `judo.supportcare@gmail.com`; it has a hard cap of 100 campaign recipients in its rolling 24-hour window and also checks `MailApp.getRemainingDailyQuota()` before each send. It does not use a paid email provider or claim confirmed inbox delivery.

## Configure the Google account

1. Sign in to [script.google.com](https://script.google.com) as `judo.supportcare@gmail.com` and create a standalone Apps Script project named **JUDO Gmail Campaign Gateway**.
2. Replace the starter source with `Code.gs` from this folder.
3. In **Project Settings → Script properties**, add:
   - `JUDO_GATEWAY_SECRET`: a newly generated random secret at least 32 characters long (for example, generate one locally with `openssl rand -base64 32`). Keep it private and do not send it in chat.
   - `JUDO_SENDER_EMAIL`: `judo.supportcare@gmail.com`.
4. In the Apps Script editor, select `setupJudoEmailGateway` and click **Run**. Review and grant Gmail, spreadsheet, and script-lock access. The setup function verifies the executing account and creates a private Google Sheet in Drive for permanent delivery deduplication. Keep the sheet private.
5. In **Deploy → New deployment**, select **Web app**, set **Execute as** to **Me**, and set **Who has access** to **Anyone**. The endpoint is protected by the HMAC signature; do not share the secret. Deploy and copy the `/exec` URL.
6. Configure the Cloudflare Worker secrets without pasting them into source control:
   - `EMAIL_GATEWAY_URL`: the deployed Apps Script `/exec` URL.
   - `EMAIL_GATEWAY_SECRET`: the exact same secret as `JUDO_GATEWAY_SECRET`.
   From the `worker` folder, run `npx wrangler secret put EMAIL_GATEWAY_URL --config wrangler.production.jsonc` and `npx wrangler secret put EMAIL_GATEWAY_SECRET --config wrangler.production.jsonc`; enter each value only at the local prompt.
7. Apply D1 migrations `0031_customer_marketing_email_preferences.sql`, `0032_marketing_email_campaigns.sql`, and `0033_private_free_subscription_grants.sql`, then deploy the Worker and website using the project's production deployment commands.
8. Run `npm run test:apps-script` from the website root to run the local gateway tests.

To rotate the shared secret, update the Script Property and Worker secret together. The endpoint fails closed if the secret, sender account, or URL is not configured.

Apps Script and Gmail expose a send acceptance result, not a reliable bounce or inbox-delivery webhook. Reports therefore mean **accepted by Gmail**, not confirmed delivered. If a timeout occurs after Gmail may have accepted a message, the ledger marks it uncertain and prevents automatic duplicate sends.

## Configure private free subscription access

The private access code grants one selected, currently active subscription term each time it is redeemed. Accounts may redeem it repeatedly. It is checked and recorded by the Worker; it is not embedded in website files. Use a newly generated code because any code pasted into a chat is no longer private.

1. Generate a strong code locally with `openssl rand -hex 24`. Keep it private and share it only with intended users.
2. From the `worker` folder, run `npx wrangler secret put FREE_SUBSCRIPTION_ACCESS_CODE --config wrangler.production.jsonc` and enter the generated value only at the local prompt.
3. Deploy the Worker after applying migration `0033_private_free_subscription_grants.sql`. Customers enter the code in the existing plan coupon field and choose the subscription term.

Free-code grants require a verified Firebase account and current policy consent. Each redemption is idempotent and recorded against the account and selected plan. Resolve any active payment attempt before redeeming the free code.
