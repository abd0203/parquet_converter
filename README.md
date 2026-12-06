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

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Cloudflare Workers with OpenNext

Use Node.js 22.12 or newer.

Install dependencies and authenticate with Cloudflare once:

```bash
npm ci
npx wrangler login
```

Keep using `npm run dev` for local Next.js development. DuckDB's worker and
WebAssembly files are fetched from the version-pinned jsDelivr package URL; local
development and production therefore need access to `cdn.jsdelivr.net` and
`extensions.duckdb.org`.

Validate the Cloudflare Worker build without publishing it:

```bash
npm run preview
npm run validate:cloudflare
```

Deploy to Cloudflare Workers:

```bash
npm run deploy
```

The worker name is `parquet-converter` in `wrangler.jsonc`. Change that value if
you want a different Cloudflare Worker name.
