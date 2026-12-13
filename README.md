This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

## Plat chat widget

Plat, Platinum's AI assistant, is mounted on every page. The browser posts to `POST /api/plat/chat`, which proxies the n8n Website Bot so the webhook URL is never shipped to the client.

Copy `.env.example` to `.env.local` and set:

- `PLAT_N8N_WEBHOOK_URL` — full n8n webhook URL (`/webhook/plat-website`). The route posts `{ session_id, message }` and reads the JSON `reply` field. Phone and email sent by the browser are ignored.
- `PLAT_N8N_WEBHOOK_SECRET` — optional. When set, it is sent as the `X-Plat-Webhook-Secret` header. Match that header in the n8n Webhook node's Header Auth.
- `PLAT_UPSTASH_REDIS_REST_URL` and `PLAT_UPSTASH_REDIS_REST_TOKEN` — optional, but set both in production. They share the chat rate limit across server instances. `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` work as aliases. Without Redis, each process has its own cap.

If the URL is missing, or the webhook errors or times out, visitors see a fallback message and a link to book a 15-minute call. Add the same variables in the Vercel project before deploying.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
