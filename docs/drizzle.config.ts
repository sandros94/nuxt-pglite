import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  out: './netlify/database/migrations',
  schema: './server/database/schema.ts',
  dialect: 'postgresql',
  dbCredentials: {
    url: 'postgres://postgres@127.0.0.1:5456/postgres',
  },
})
