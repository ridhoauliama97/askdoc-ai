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

## Kalibrasi Threshold Retrieval

`MATCH_THRESHOLD` (default `0.35`) dikalibrasi dengan data, bukan ditebak:

1. Upload fixture `scripts/fixtures/peraturan-perusahaan.pdf` (dokumen fiktif, 12 halaman) lewat UI, tunggu status "Siap ditanya", salin document id-nya.
2. Jalankan:
   ```bash
   pnpm calibrate --document-id <uuid>
   ```
3. Script mencetak tabel per threshold (hit@5, MRR, false positive) dan rekomendasi satu baris. Script hanya membaca `.env.local` dan tidak pernah menulis env; salin nilai rekomendasi ke `MATCH_THRESHOLD` secara manual.

Nilai terkalibrasi saat ini: **belum ada** — kalibrasi live belum dijalankan terhadap proyek Supabase (env lokal belum tersedia), jadi default `0.35` tetap berlaku.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
