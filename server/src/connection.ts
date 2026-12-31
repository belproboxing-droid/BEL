// Shared by the API and the two CLIs, which don't need payment credentials.
export function connectionOptions(raw: string, ca = process.env.DATABASE_CA_CERT) {
  if (!URL.canParse(raw)) throw new Error('Invalid DATABASE_URL')
  const url = new URL(raw)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  // pg connection-string SSL options would override the verified TLS object.
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('ssl') || key === 'host') url.searchParams.delete(key)
  }
  return {
    connectionString: url.href,
    connectionTimeoutMillis: 5000,
    ssl: local ? false : {
      rejectUnauthorized: true,
      ca: ca?.trim().replace(/\\n/g, '\n') || undefined,
    },
  }
}
