export const DEFAULT_ADMIN_EMAIL = "";

export const normalizeEmail = (value: string): string =>
  value.trim().toLowerCase();

export const isValidEmail = (value: string): boolean => {
  const clean = normalizeEmail(value);
  return clean.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
};

export const sanitizeNextPath = (raw: string | null | undefined): string => {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return "/";
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "/";
  if (/[\r\n]/.test(trimmed)) return "/";
  if (
    trimmed.startsWith("/auth/") ||
    trimmed.startsWith("/api/") ||
    trimmed.startsWith("/tools/")
  ) {
    return "/";
  }
  return trimmed;
};

export const isProjectOwner = (
  projectOwnerEmail: string,
  sessionEmail: string,
): boolean => normalizeEmail(projectOwnerEmail) === normalizeEmail(sessionEmail);
