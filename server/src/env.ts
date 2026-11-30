import { z } from 'zod'

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value

const positiveInt = (defaultValue: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(max).default(defaultValue),
  )

const nonNegativeInt = (defaultValue: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(0).max(max).default(defaultValue),
  )

const EnvSchema = z.object({
  PORT: positiveInt(3001, 65535),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  RAZORPAY_KEY_ID: z.string().trim().min(1, 'RAZORPAY_KEY_ID is required'),
  RAZORPAY_KEY_SECRET: z.string().trim().min(1, 'RAZORPAY_KEY_SECRET is required'),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(1, 'RAZORPAY_WEBHOOK_SECRET is required'),
  ADMIN_TOKEN: z.string().trim().min(1, 'ADMIN_TOKEN is required'),
  PUBLIC_APP_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .url('PUBLIC_APP_URL must be a valid URL')
      .refine((url) => /^https?:\/\//i.test(url), 'PUBLIC_APP_URL must use http or https')
      .transform((url) => url.replace(/\/+$/, ''))
      .default('https://www.belofficial.in'),
  ),
  ALLOWED_ORIGINS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .default('https://www.belofficial.in,https://belofficial.in')
      .transform((raw) =>
        raw
          .split(',')
          .map((origin) => origin.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      )
      .refine((origins) => origins.length > 0, 'ALLOWED_ORIGINS must contain at least one origin'),
  ),
  HOLD_MINUTES: positiveInt(10, 120),
  PG_POOL_MAX: positiveInt(10, 100),
  TRUST_PROXY_HOPS: nonNegativeInt(1, 10),
  RESEND_API_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  EMAIL_FROM: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(3).default('BEL Tickets <tickets@belofficial.in>'),
  ),
})

const parsed = EnvSchema.safeParse(process.env)
if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('; ')
  throw new Error(`Invalid environment configuration: ${details}`)
}

export const env = {
  port: parsed.data.PORT,
  databaseUrl: parsed.data.DATABASE_URL,
  razorpayKeyId: parsed.data.RAZORPAY_KEY_ID,
  razorpayKeySecret: parsed.data.RAZORPAY_KEY_SECRET,
  razorpayWebhookSecret: parsed.data.RAZORPAY_WEBHOOK_SECRET,
  adminToken: parsed.data.ADMIN_TOKEN,
  publicAppUrl: parsed.data.PUBLIC_APP_URL,
  allowedOrigins: parsed.data.ALLOWED_ORIGINS,
  holdMinutes: parsed.data.HOLD_MINUTES,
  pgPoolMax: parsed.data.PG_POOL_MAX,
  trustProxyHops: parsed.data.TRUST_PROXY_HOPS,
  resendApiKey: parsed.data.RESEND_API_KEY,
  emailFrom: parsed.data.EMAIL_FROM,
} as const
