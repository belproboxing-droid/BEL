import { randomBytes } from 'node:crypto'

/**
 * 32 characters, no I/O/0/1 so staff can read a code aloud or type it manually.
 * 256 / 32 is exactly 8, so `byte % 32` introduces zero modulo bias.
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateTicketCode(length = 12): string {
  const bytes = randomBytes(length)
  let code = ''
  for (let i = 0; i < length; i += 1) {
    code += ALPHABET[bytes[i]! % ALPHABET.length]
  }
  return code
}

/** 32^12 ≈ 1.15e18 possible codes — collision is not a practical concern. */
export function generateTicketCodes(count: number): string[] {
  return Array.from({ length: count }, () => generateTicketCode())
}
