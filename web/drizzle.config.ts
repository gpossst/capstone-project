import { defineConfig } from 'drizzle-kit'

// Generate SQL locally; Wrangler applies it to local or remote D1.
export default defineConfig({
  out: './drizzle',
  schema: './src/db/schema.ts',
  dialect: 'sqlite',
})
