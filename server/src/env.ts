function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

export const env = {
  port: Number(process.env.PORT ?? 3001),
  databaseUrl: required('DATABASE_URL'),
  razorpayKeyId: required('RAZORPAY_KEY_ID'),
  razorpayKeySecret: required('RAZORPAY_KEY_SECRET'),
  razorpayWebhookSecret: required('RAZORPAY_WEBHOOK_SECRET'),
  adminToken: required('ADMIN_TOKEN'),
  publicAppUrl: process.env.PUBLIC_APP_URL ?? 'https://www.belofficial.in',
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'https://www.belofficial.in')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  holdMinutes: Number(process.env.HOLD_MINUTES ?? 10),
} as const
