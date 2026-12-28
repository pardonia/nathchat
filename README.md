# NathChat
Done: database, security rules and the `billing` edge function are live on the Supabase project NathChat (zzdtjocqajyybjpxtltf). config.js is filled in.

Left:
1. Host this folder as a static site (for example `npx vercel --prod` inside it).
2. Supabase > Authentication: set the Site URL to that address and add custom SMTP (the built-in mailer only sends to your team).
3. Stripe (live prices exist): turn on the customer portal and add a webhook to https://zzdtjocqajyybjpxtltf.supabase.co/functions/v1/billing (customer.subscription.created, .updated, .deleted).
4. Supabase > Edge Functions > Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SITE_URL.

Not built yet: live streaming, calls, media uploads, notifications, reposts, password reset, account deletion, CAPTCHA, terms and privacy pages.
