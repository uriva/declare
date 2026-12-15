import { describe, expect, it } from "vitest";
import {
  createClaireToolToken,
  createGlobalClaireToolToken,
  createMagicToken,
  createWorkerToolToken,
  decryptSecretValue,
  encryptSecretValue,
  maskSecretValue,
  verifyClaireToolToken,
  verifyGlobalClaireToolToken,
  verifyMagicToken,
  verifyWorkerToolToken,
} from "../worker/lib/crypto";
import {
  compactDiffLines,
  formatUnifiedDiff,
  resolveProposedDocument,
  summarizeDiff,
} from "../worker/lib/diff";

describe("declare core crypto & scoping", () => {
  it("encrypts and decrypts vault secrets with post-quantum HKDF-SHA-256 + AES-256-GCM", async () => {
    const master = "master-vault-secret";
    const plain = "ghp_super_secret_token_98765";
    const c1 = await encryptSecretValue(master, plain);
    const c2 = await encryptSecretValue(master, plain);
    expect(c1.startsWith("pq1:")).toBe(true);
    expect(c1).not.toEqual(c2); // unique salt + IV per encryption
    expect(await decryptSecretValue(master, c1)).toEqual(plain);
    expect(maskSecretValue(plain)).toEqual("ghp_…8765");
    await expect(decryptSecretValue("wrong-master", c1)).rejects.toThrow();
  });
  it("creates and verifies signed magic link tokens with email and rejects tampered tokens", async () => {
    const secret = "test-auth-secret-123";
    const token = await createMagicToken(secret, 60_000, "owner@example.com");
    expect(await verifyMagicToken(secret, token)).toEqual({
      valid: true,
      email: "owner@example.com",
    });
    expect((await verifyMagicToken(secret, `${token}x`)).valid).toBe(false);
    expect((await verifyMagicToken("wrong-secret", token)).valid).toBe(false);
  });

  it("isolates Claire and Worker scoped tool tokens", async () => {
    const secret = "test-tool-secret";
    const claireToken = await createClaireToolToken(secret, "prj_1");
    const workerToken = await createWorkerToolToken(secret, "prj_1", "iss_1");

    expect(await verifyClaireToolToken(secret, "prj_1", claireToken)).toBe(true);
    expect(await verifyClaireToolToken(secret, "prj_2", claireToken)).toBe(false);
    expect(await verifyClaireToolToken(secret, "prj_1", workerToken)).toBe(false);

    expect(await verifyWorkerToolToken(secret, "prj_1", "iss_1", workerToken)).toBe(true);
    expect(await verifyWorkerToolToken(secret, "prj_1", "iss_2", workerToken)).toBe(false);
    const globalClaire = await createGlobalClaireToolToken(secret);
    expect(await verifyGlobalClaireToolToken(secret, globalClaire)).toBe(true);
    expect(await verifyGlobalClaireToolToken(secret, workerToken)).toBe(false);
    expect(await verifyWorkerToolToken(secret, "prj_1", "iss_1", globalClaire)).toBe(false);
  });
});

describe("document unified diff", () => {
  it("highlights added and removed lines cleanly", () => {
    const before = "# Acme App\n- $5/mo Premium\n- B2B promos";
    const after = "# Acme App\n- $9/mo Premium\n- B2B promos\n- Kill if 0 sales in 14d";
    const diff = formatUnifiedDiff(before, after);
    expect(diff).toContain("- - $5/mo Premium");
    expect(diff).toContain("+ - $9/mo Premium");
    expect(diff).toContain("+ - Kill if 0 sales in 14d");
    expect(summarizeDiff(before, after)).toContain("$9/mo Premium");
  });

  it("collapses unchanged context into compact diff hunks and resolves full vs excerpt proposals", () => {
    const before = [
      "# Acme App",
      "line 1",
      "line 2",
      "line 3",
      "line 4",
      "old goal",
      "line 6",
      "line 7",
      "line 8",
      "line 9",
    ].join("\n");
    const after = before.replace("old goal", "new Berlin goal");

    const hunks = compactDiffLines(before, after, 1);
    expect(hunks.some((h) => h.type === "skip")).toBe(true);
    expect(hunks.some((h) => h.type === "remove" && h.text === "old goal")).toBe(true);
    expect(hunks.some((h) => h.type === "add" && h.text === "new Berlin goal")).toBe(true);

    expect(resolveProposedDocument(before, after)).toBe(after);
    expect(resolveProposedDocument(before, "new Berlin goal", "old goal")).toBe(after);
  });
});
