/**
 * Read-only static security verification script.
 * Scans git-tracked files ONLY (`git ls-files`), never reads `.env` contents,
 * and makes zero writes.
 *
 * Run: cd server && npx tsx scripts/security-check.ts
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'

interface Finding {
  file: string
  line?: number
  detail: string
}

interface CheckResult {
  name: string
  findings: Finding[]
}

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.bmp',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.pdf',
  '.mp4',
  '.mov',
  '.zip',
  '.gz',
  '.tar',
])

const SELF_PATH = 'server/scripts/security-check.ts'

const ENV_FILE_PATTERN = /(^|\/)\.env($|\.(?!example$))/i

const RZP_LIVE_PATTERN = /\brzp_live_(?!x{4,}\b|placeholder|example|dummy|test)[A-Za-z0-9]{8,}\b/i
const SK_KEY_PATTERN =
  /\bsk_(?:live|test|proj|ant|or|admin)?_?(?!x{4,}\b|placeholder|example|dummy|stub)[A-Za-z0-9]{16,}\b/
const RE_KEY_PATTERN = /\bre_(?!test_|stub|example|dummy|placeholder|x{4,})[A-Za-z0-9]{16,}\b/
const POSTGRES_CREDS_PATTERN = /\bpostgres(?:ql)?:\/\/([^:\s/"'`]+):([^@\s/"'`]+)@/gi
const PLACEHOLDER_PASSWORDS = new Set([
  'password',
  'pass',
  'your_password',
  'change_me',
  'changeme',
  'example',
  'placeholder',
  'xxxx',
  '<pass>',
  '<password>',
])
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
const SERVICE_ROLE_WORD_PATTERN = /\bservice_role\b/i

const CLIENT_FORBIDDEN_SECRET_NAMES = /(?:KEY_SECRET|WEBHOOK_SECRET|DATABASE_URL|ADMIN_TOKEN)/
const CLIENT_DANGEROUS_HTML = /dangerouslySetInnerHTML/
const QUERY_TEMPLATE_PATTERN = /(?:^|[^\w$])query\s*(?:<[^;()]*>)?\s*\(\s*`([^`]*)`/g
const INTERPOLATION_EXPR_PATTERN = /\$\{[^}]+\}/g

/**
 * Hardcoded SQL fragments that are proven safe in this codebase:
 *
 * - `${sets.join(', ')}` — built only by pushSet('literal_column_name', value),
 *   where every column name is a source-code literal and every value goes into
 *   the `params` array as $1/$2/...
 * - `${whereClause}` — assembled only from hardcoded fragments containing
 *   $N placeholders; user input is pushed into `params`, never into the SQL.
 *
 * Anything else (e.g. `${data.title}`) is reported as a find.
 */
const SAFE_SQL_FRAGMENTS = new Set(["${sets.join(', ')}", '${whereClause}'])

function isSafeSqlInterpolation(expr: string, precededByDollar: boolean): boolean {
  if (SAFE_SQL_FRAGMENTS.has(expr)) return true
  // `$${params.length}` emits a positional placeholder index, not user data.
  return precededByDollar && expr === '${params.length}'
}

function findSqlInterpolations(content: string): Array<{ index: number; expr: string }> {
  const found: Array<{ index: number; expr: string }> = []
  QUERY_TEMPLATE_PATTERN.lastIndex = 0
  for (const match of content.matchAll(QUERY_TEMPLATE_PATTERN)) {
    const templateBody = match[1] ?? ''
    const bodyOffset = (match.index ?? 0) + match[0].indexOf('`') + 1
    INTERPOLATION_EXPR_PATTERN.lastIndex = 0
    for (const interp of templateBody.matchAll(INTERPOLATION_EXPR_PATTERN)) {
      found.push({ index: bodyOffset + (interp.index ?? 0), expr: interp[0] })
    }
  }
  return found
}

/**
 * Regression test for the allowlist above: a genuinely unsafe interpolation
 * must still be flagged, otherwise the allowlist would silently disable the
 * check. Fixtures live in `scripts/`, so they are not re-scanned as real code.
 */
function selfTestSqlDetector(): Finding[] {
  const findings: Finding[] = []
  const cases: Array<{ name: string; source: string; expectedUnsafe: number }> = [
    {
      name: 'safe column fragment + placeholder index',
      source: 'await query(`update events set ${sets.join(\', \')} where id = $${params.length}`, params)',
      expectedUnsafe: 0,
    },
    {
      name: 'safe where fragment',
      source: 'await query(`select * from orders ${whereClause} limit $${params.length}`, params)',
      expectedUnsafe: 0,
    },
    {
      name: 'unsafe value interpolation',
      source: 'await query(`update events set title = ${data.title} where id = $1`)',
      expectedUnsafe: 1,
    },
    {
      name: 'unsafe email interpolation',
      source: 'await query(`select * from orders where email = ${email}`)',
      expectedUnsafe: 1,
    },
  ]

  for (const testCase of cases) {
    const unsafe = findSqlInterpolations(testCase.source).filter(
      ({ index, expr }) => !isSafeSqlInterpolation(expr, testCase.source[index - 1] === '$'),
    ).length
    if (unsafe !== testCase.expectedUnsafe) {
      findings.push({
        file: SELF_PATH,
        detail: `self-test "${testCase.name}": expected ${testCase.expectedUnsafe} unsafe interpolation(s), got ${unsafe}`,
      })
    }
  }
  return findings
}

function getRepoRoot(): string {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
}

function getTrackedFiles(repoRoot: string): string[] {
  const raw = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
  return raw.split('\0').filter(Boolean)
}

function isBinaryFile(relPath: string): boolean {
  return BINARY_EXTENSIONS.has(extname(relPath).toLowerCase())
}

function isDocOrExample(relPath: string): boolean {
  const lower = relPath.toLowerCase()
  return lower.endsWith('.md') || lower.endsWith('.env.example')
}

function lineNumberAt(content: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1
  }
  return line
}

function jwtContainsServiceRole(token: string): boolean {
  const parts = token.split('.')
  if (parts.length < 2 || !parts[1]) return false
  try {
    const payload = Buffer.from(parts[1], 'base64url').toString('utf8')
    return /"role"\s*:\s*"service_role"/i.test(payload)
  } catch {
    return false
  }
}

function main(): void {
  const repoRoot = getRepoRoot()
  const trackedFiles = getTrackedFiles(repoRoot)

  const envFileFindings: Finding[] = []
  const secretFindings: Finding[] = []
  const clientSecretFindings: Finding[] = []
  const clientHtmlFindings: Finding[] = []
  const serverSqlFindings: Finding[] = []

  for (const relPath of trackedFiles) {
    // Never read `.env` contents; fail immediately if any `.env` (other than `.env.example`) is tracked.
    if (ENV_FILE_PATTERN.test(relPath)) {
      envFileFindings.push({ file: relPath, detail: 'tracked .env file detected (not read)' })
      continue
    }

    if (isBinaryFile(relPath)) continue

    const fullPath = resolve(repoRoot, relPath)
    const content = readFileSync(fullPath, 'utf8')
    const lines = content.split(/\r?\n/)

    // 1. Tracked files secret scan
    if (relPath !== SELF_PATH) {
      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx]!
        const lineNum = idx + 1

        if (RZP_LIVE_PATTERN.test(line)) {
          secretFindings.push({ file: relPath, line: lineNum, detail: 'matched rzp_live_<real> pattern' })
        }
        if (SK_KEY_PATTERN.test(line)) {
          secretFindings.push({ file: relPath, line: lineNum, detail: 'matched sk_<real> pattern' })
        }
        if (RE_KEY_PATTERN.test(line)) {
          secretFindings.push({ file: relPath, line: lineNum, detail: 'matched re_<real> pattern' })
        }

        POSTGRES_CREDS_PATTERN.lastIndex = 0
        for (const match of line.matchAll(POSTGRES_CREDS_PATTERN)) {
          const password = (match[2] ?? '').toLowerCase()
          const isPlaceholder =
            isDocOrExample(relPath) &&
            (PLACEHOLDER_PASSWORDS.has(password) || /^x{4,}$/i.test(password))
          if (!isPlaceholder) {
            secretFindings.push({
              file: relPath,
              line: lineNum,
              detail: 'matched postgres(ql)://user:pass@ credential URI',
            })
          }
        }

        JWT_PATTERN.lastIndex = 0
        for (const jwtMatch of line.matchAll(JWT_PATTERN)) {
          if (jwtContainsServiceRole(jwtMatch[0])) {
            secretFindings.push({
              file: relPath,
              line: lineNum,
              detail: 'matched Supabase service_role JWT',
            })
          }
        }

        const isMarkdown = relPath.toLowerCase().endsWith('.md')
        const isSqlComment = relPath.toLowerCase().endsWith('.sql') && /^\s*--/.test(line)
        if (!isMarkdown && !isSqlComment && SERVICE_ROLE_WORD_PATTERN.test(line)) {
          secretFindings.push({
            file: relPath,
            line: lineNum,
            detail: 'matched service_role reference in tracked code/config',
          })
        }
      }
    }

    // 2 & 3. client/src checks
    if (relPath.startsWith('client/src/')) {
      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx]!
        const lineNum = idx + 1
        if (CLIENT_FORBIDDEN_SECRET_NAMES.test(line)) {
          clientSecretFindings.push({
            file: relPath,
            line: lineNum,
            detail: 'forbidden server secret identifier in client/src',
          })
        }
        if (CLIENT_DANGEROUS_HTML.test(line)) {
          clientHtmlFindings.push({
            file: relPath,
            line: lineNum,
            detail: 'dangerouslySetInnerHTML found in client/src',
          })
        }
      }
    }

    // 4. server/src interpolated SQL check (known-safe hardcoded fragments allowed)
    if (relPath.startsWith('server/src/')) {
      for (const { index, expr } of findSqlInterpolations(content)) {
        if (isSafeSqlInterpolation(expr, content[index - 1] === '$')) continue
        serverSqlFindings.push({
          file: relPath,
          line: lineNumberAt(content, index),
          detail: `interpolated SQL template expression inside query(): ${expr}`,
        })
      }
    }
  }

  const selfTestFindings = selfTestSqlDetector()

  const checks: CheckResult[] = [
    { name: 'tracked files: no .env files committed', findings: envFileFindings },
    {
      name: 'tracked files: no real secrets (rzp_live_/sk_/re_/postgres://user:pass@/service_role)',
      findings: secretFindings,
    },
    {
      name: 'client/src: no KEY_SECRET / WEBHOOK_SECRET / DATABASE_URL / ADMIN_TOKEN',
      findings: clientSecretFindings,
    },
    { name: 'client/src: no dangerouslySetInnerHTML', findings: clientHtmlFindings },
    {
      name: 'server/src: no query(`...${...}`) interpolated SQL (safe fragments allowlisted)',
      findings: serverSqlFindings,
    },
    {
      name: 'security-check: unsafe-interpolation detector self-test',
      findings: selfTestFindings,
    },
  ]

  let failed = 0
  console.log(`BEL Security Check (scanned ${trackedFiles.length} git-tracked files)`)
  console.log('─'.repeat(72))
  for (const check of checks) {
    const status = check.findings.length === 0 ? 'PASS' : 'FAIL'
    if (status === 'FAIL') failed += 1
    console.log(`[${status}] ${check.name}`)
    for (const f of check.findings) {
      const loc = f.line ? `${f.file}:${f.line}` : f.file
      console.log(`       - ${loc}: ${f.detail}`)
    }
  }
  console.log('─'.repeat(72))

  if (failed > 0) {
    console.log(`RESULT: FAIL (${failed}/${checks.length} checks failed)`)
    process.exit(1)
  }
  console.log(`RESULT: PASS (${checks.length}/${checks.length} checks passed)`)
}

main()
