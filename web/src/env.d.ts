// Secrets are set with Wrangler, never exposed through VITE_* variables.
declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string
    BETTER_AUTH_URL: string
    SUBMISSIONS_BUCKET: R2Bucket
    RESEND_API_KEY: string
    RESEND_FROM_EMAIL: string
  }
}
