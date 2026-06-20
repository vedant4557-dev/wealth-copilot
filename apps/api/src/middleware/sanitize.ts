// Defends against prompt injection, jailbreaks, and PII leakage in AI input.

// Patterns that signal prompt injection attempts
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(previous|above|prior|all)\s+instructions?/i,
  /system\s*:\s*you\s+are/i,
  /\[INST\]|\[\/INST\]/,
  /<\|im_start\|>|<\|im_end\|>/,
  /###\s*(instruction|system|user|assistant)/i,
  /forget\s+(everything|all)\s+(you('?ve)?\s+been\s+(told|trained))/i,
  /act\s+as\s+(if\s+you\s+are|a|an)\s+(?!an?\s+advisor|a\s+financial)/i,
  /you\s+are\s+now\s+(an?\s+)?(unrestricted|jailbroken|DAN)/i,
  /reveal\s+(your\s+)?(system\s+prompt|instructions|secrets)/i,
];

// Strip potential PII from user messages before logging (not from AI context)
const PII_PATTERNS: RegExp[] = [
  /\b[A-Z]{5}\d{4}[A-Z]\b/g,          // PAN
  /\b\d{12}\b/g,                       // Aadhaar (12-digit)
  /\b[6-9]\d{9}\b/g,                   // Indian mobile
  /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/gi, // email
];

export interface SanitizeResult {
  safe: boolean;
  sanitized: string;
  reason?: string;
}

export function sanitizeUserMessage(raw: string): SanitizeResult {
  if (!raw || typeof raw !== "string") {
    return { safe: false, sanitized: "", reason: "empty_input" };
  }

  // Length gate
  const trimmed = raw.trim().slice(0, 4000);

  // Injection check
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        safe: false,
        sanitized: "",
        reason: "injection_detected",
      };
    }
  }

  // Null-byte and control character strip
  const cleaned = trimmed
    .replace(/\0/g, "")
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");

  return { safe: true, sanitized: cleaned };
}

// Strips PII for audit logging (not used in AI context injection)
export function redactPii(text: string): string {
  return PII_PATTERNS.reduce((t, p) => t.replace(p, "[REDACTED]"), text);
}

// Builds a safe, bounded portfolio context string for the system prompt.
// This is the ONLY place we inject user data into the LLM context.
export function buildPortfolioContext(data: {
  totalValue: number;
  totalInvested: number;
  xirr: number | null;
  healthScore: number | null;
  holdings: Array<{ name: string; value: number; xirr: number | null; weightPct: number }>;
  goals: Array<{ name: string; targetCorpus: number; probability: number | null }>;
  riskProfile: string;
}): string {
  const holdingLines = data.holdings
    .slice(0, 15) // cap to prevent context stuffing
    .map(
      (h) =>
        `- ${h.name.slice(0, 60)}: ₹${h.value.toLocaleString("en-IN")} (${h.weightPct.toFixed(1)}% weight, XIRR: ${h.xirr != null ? (h.xirr * 100).toFixed(1) + "%" : "N/A"})`
    )
    .join("\n");

  const goalLines = data.goals
    .slice(0, 5)
    .map(
      (g) =>
        `- ${g.name}: target ₹${g.targetCorpus.toLocaleString("en-IN")}, on-track probability ${g.probability ?? "N/A"}%`
    )
    .join("\n");

  return `
INVESTOR PORTFOLIO CONTEXT (real-time data):
Total invested: ₹${data.totalInvested.toLocaleString("en-IN")}
Current value:  ₹${data.totalValue.toLocaleString("en-IN")}
XIRR:           ${data.xirr != null ? (data.xirr * 100).toFixed(2) + "%" : "Calculating..."}
Health score:   ${data.healthScore ?? "N/A"}/100
Risk profile:   ${data.riskProfile}

Holdings (top 15):
${holdingLines || "No holdings imported yet."}

Goals:
${goalLines || "No goals set yet."}
`.trim();
}
