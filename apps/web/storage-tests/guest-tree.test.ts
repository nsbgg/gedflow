import { describe, expect, test } from "bun:test"
import { isGuestTreeExpired } from "../src/storage/guest-tree"

describe("guest tree retention", () => {
  test("keeps a record active until its expiry timestamp", () => {
    expect(isGuestTreeExpired({ expiresAt: 1_000 }, 999)).toBe(false)
    expect(isGuestTreeExpired({ expiresAt: 1_000 }, 1_000)).toBe(true)
    expect(isGuestTreeExpired({ expiresAt: 1_000 }, 1_001)).toBe(true)
  })
})
