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

const PROD_DEFAULT_ORIGINS = 'https://www.belofficial.in,https://belofficial.in'
const DEV_DEFAULT_ORIGINS = `${PROD_DEFAULT_ORIGINS},http://localhost:5173`

export function isLocalhostOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host.endsWith('.localhost')
    )
  } catch {
    return /\blocalhost\b|127\.0\.0\.1|\[::1\]/i.test(origin)
  }
}

export function parseAllowedOrigins(raw: string | undefined, nodeEnv: string | undefined): string[] {
  const isProd = nodeEnv === 'production'
  const effectiveRaw =
    raw && raw.trim() !== '' ? raw : isProd ? PROD_DEFAULT_ORIGINS : DEV_DEFAULT_ORIGINS

  const origins = effectiveRaw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean)

  if (!isProd) return origins

  return origins.filter((origin) => !isLocalhostOrigin(origin))
}

const EnvSchema = z
  .object({
    NODE_ENV: z.preprocess(emptyToUndefined, z.string().trim().optional()),
    PORT: positiveInt(3001, 65535),
    DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
    RAZORPAY_KEY_ID: z.string().trim().min(1, 'RAZORPAY_KEY_ID is required'),
    RAZORPAY_KEY_SECRET: z.string().trim().min(1, 'RAZORPAY_KEY_SECRET is required'),
    RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(1, 'RAZORPAY_WEBHOOK_SECRET is required'),
    DATABASE_CA_CERT: z.preprocess(emptyToUndefined, z.string().trim().optional()),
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
    ALLOWED_ORIGINS: z.preprocess(emptyToUndefined, z.string().optional()),
    HOLD_MINUTES: positiveInt(10, 120),
    PG_POOL_MAX: positiveInt(10, 100),
    TRUST_PROXY_HOPS: nonNegativeInt(1, 10),
    RESEND_API_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
    EMAIL_FROM: z.preprocess(
      emptyToUndefined,
      z.string().trim().min(3).default('BEL Tickets <contact@belofficial.in>'),
    ),
  })
  .transform((data, ctx) => {
    const origins = parseAllowedOrigins(data.ALLOWED_ORIGINS, data.NODE_ENV)
    if (origins.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ALLOWED_ORIGINS'],
        message:
          data.NODE_ENV === 'production'
            ? 'ALLOWED_ORIGINS must contain at least one non-localhost origin in production'
            : 'ALLOWED_ORIGINS must contain at least one origin',
      })
      return z.NEVER
    }
    return {
      ...data,
      ALLOWED_ORIGINS: origins,
    }
  })

const parsed = EnvSchema.safeParse(process.env)
if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('; ')
  throw new Error(`Invalid environment configuration: ${details}`)
}

export const env = {
  // Only an explicit operator action can open sales. Never infer it from time or event inventory.
  salesOpen: process.env.TICKET_SALES_OPEN === 'true',
  port: parsed.data.PORT,
  databaseUrl: parsed.data.DATABASE_URL,
  razorpayKeyId: parsed.data.RAZORPAY_KEY_ID,
  razorpayKeySecret: parsed.data.RAZORPAY_KEY_SECRET,
  razorpayWebhookSecret: parsed.data.RAZORPAY_WEBHOOK_SECRET,
  databaseCaCert: parsed.data.DATABASE_CA_CERT,
  publicAppUrl: parsed.data.PUBLIC_APP_URL,
  allowedOrigins: parsed.data.ALLOWED_ORIGINS,
  holdMinutes: parsed.data.HOLD_MINUTES,
  pgPoolMax: parsed.data.PG_POOL_MAX,
  trustProxyHops: parsed.data.TRUST_PROXY_HOPS,
  resendApiKey: parsed.data.RESEND_API_KEY,
  emailFrom: parsed.data.EMAIL_FROM,
} as const
