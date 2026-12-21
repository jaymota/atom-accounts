# Atom Accounts

Internal accounts website for Atom Eats and Atom Consultancy.

- Website: React + Vite + TypeScript + Tailwind, published to GitHub Pages by `.github/workflows/deploy.yml`.
- Data: a separate Supabase project. Keys live in Supabase and GitHub secrets, never in this repo.
- This repo holds only the screens and rules. No business data, amounts, names or GST numbers.
- `npm test` checks the email reading rules and the database's privacy rules (in a small in-memory database).
