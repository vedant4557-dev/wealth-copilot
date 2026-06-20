import { Router, type Request, type Response } from "express";
import Anthropic from "@anthropic-ai/sdk";
import crypto from "crypto";
import { authenticate, requirePlan } from "../middleware/auth.js";
import { sanitizeUserMessage, buildPortfolioContext } from "../middleware/sanitize.js";
import { prisma } from "../lib/prisma.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";

const router  = Router();
const claude  = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ─── System prompts per mode ──────────────────────────────────
const SYSTEM_PROMPTS: Record<string, string> = {
  chat: `You are an expert AI wealth copilot for Indian mutual fund investors.
You have deep knowledge of SEBI regulations, AMFI data, tax rules (LTCG/STCG/ELSS),
and portfolio construction. You answer only questions about personal finance,
mutual funds, investments, and wealth planning.

Always be specific to the investor's actual portfolio data provided.
Cite specific numbers from their portfolio when relevant.
Be direct and actionable. Avoid generic disclaimers.
If you reference a regulatory rule, name the specific SEBI circular or section.
Format numbers in Indian system (lakhs, crores).`,

  diagnose: `You are a portfolio diagnostician. Analyse the investor's portfolio
and identify: (1) concentration risks, (2) fund overlap, (3) style drift,
(4) underperformers vs benchmark, (5) expense ratio inefficiency.
Structure your response with clear sections. Be specific with numbers.
End with 3 prioritised action items.`,

  goal: `You are a goal planning specialist. Run the numbers on whether the investor
can reach their stated financial goals. Use the corpus, SIP, expected return, and
time horizon provided. Run optimistic (14%), base (11%), and conservative (8%)
return scenarios. Always state the monthly SIP needed to be 90%+ confident.`,

  tax: `You are an Indian mutual fund tax expert. Focus on: LTCG (>1 year equity: 10%
above ₹1L), STCG (equity <1 year: 15%), debt fund taxation as per investor's slab,
ELSS lock-in and 80C benefits, dividend taxation. Always suggest tax-harvesting
opportunities when the investor has STCG that could be offset.`,

  research: `You are a mutual fund research analyst. Provide deep analysis of funds:
consistency of returns, fund manager track record, portfolio construction quality,
expense ratio vs peers, overlap with other popular funds. Reference AMFI data
and published factsheets where possible.`,
};

// ─── Streaming AI endpoint ────────────────────────────────────
router.post(
  "/chat",
  authenticate,
  async (req: Request, res: Response) => {
    const {
      message,
      conversationId,
      mode = "chat",
      portfolioId,
    } = req.body as {
      message: string;
      conversationId?: string;
      mode?: string;
      portfolioId?: string;
    };

    // 1. Sanitize input
    const { safe, sanitized, reason } = sanitizeUserMessage(message);
    if (!safe) {
      return res.status(400).json({ error: "Invalid message", reason });
    }

    const userId = req.user!.id;

    // 2. Check cache — key includes userId + portfolioId + message hash
    //    (fixes the cross-user cache poisoning bug)
    const msgHash  = crypto.createHash("sha256").update(sanitized).digest("hex").slice(0, 16);
    const aiCacheKey = `ai:${userId}:${portfolioId ?? "noport"}:${mode}:${msgHash}`;

    const cached = await cache.get<{ response: string; sources: unknown[] }>(aiCacheKey);
    if (cached && mode !== "diagnose") {
      // diagnose is always fresh (portfolio changes)
      res.setHeader("Content-Type", "text/event-stream");
      res.write(`data: ${JSON.stringify({ type: "text", text: cached.response, cached: true })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: "done", sources: cached.sources })}\n\n`);
      return res.end();
    }

    // 3. Build portfolio context (only if user has linked portfolio)
    let portfolioContext = "";
    let ragChunks: Array<{ title: string; content: string; sourceType: string }> = [];

    if (portfolioId) {
      const portfolio = await prisma.portfolio.findFirst({
        where: { id: portfolioId, userId },
        include: {
          holdings: {
            include: {
              fund: true,
              transactions: { orderBy: { txnDate: "desc" }, take: 1 },
            },
          },
          scores: { orderBy: { scoreDate: "desc" }, take: 1 },
        },
      });

      if (portfolio) {
        const latestScore = portfolio.scores[0];
        const holdingData = portfolio.holdings.map((h) => ({
          name:      h.fund.name,
          value:     Number(h.units) * Number(h.fund.aumCr ?? 0), // placeholder; real: units * latest NAV
          xirr:      null,
          weightPct: 0,
        }));

        portfolioContext = buildPortfolioContext({
          totalValue:    Number(latestScore?.totalValue ?? 0),
          totalInvested: Number(latestScore?.totalInvested ?? 0),
          xirr:          latestScore?.xirr ? Number(latestScore.xirr) : null,
          healthScore:   latestScore?.healthScore ?? null,
          holdings:      holdingData,
          goals:         [],
          riskProfile:   "MODERATE",
        });
      }
    }

    // 4. RAG retrieval — semantic search over knowledge base
    //    (real pgvector query — falls back gracefully if chunks not yet embedded)
    try {
      const chunks = await prisma.$queryRaw<
        Array<{ title: string; content: string; source_type: string }>
      >`
        SELECT title, content, source_type
        FROM knowledge_chunks
        ORDER BY embedding <=> (
          SELECT embedding FROM knowledge_chunks
          WHERE content ILIKE ${"%" + sanitized.slice(0, 100) + "%"}
          LIMIT 1
        )
        LIMIT 4
      `;
      ragChunks = chunks.map((c) => ({
        title:      c.title,
        content:    c.content.slice(0, 500),
        sourceType: c.source_type,
      }));
    } catch {
      // pgvector not yet set up or no matching chunks — continue without RAG
    }

    const ragContext = ragChunks.length
      ? "\n\nRELEVANT KNOWLEDGE BASE:\n" +
        ragChunks.map((c, i) => `[${i + 1}] ${c.title}: ${c.content}`).join("\n\n")
      : "";

    // 5. Load or create conversation
    let conversation = conversationId
      ? await prisma.conversation.findFirst({ where: { id: conversationId, userId } })
      : null;

    if (!conversation) {
      conversation = await prisma.conversation.create({
        data: { userId, portfolioId, mode, messages: [] },
      });
    }

    const history = (conversation.messages as Array<{ role: string; content: string }>)
      .slice(-20) // last 20 turns
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

    // 6. Build system prompt
    const systemPrompt =
      (SYSTEM_PROMPTS[mode] ?? SYSTEM_PROMPTS.chat) +
      (portfolioContext ? "\n\n" + portfolioContext : "") +
      ragContext;

    // 7. Stream the response
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Conversation-Id", conversation.id);
    res.flushHeaders();

    let fullResponse = "";

    try {
      const stream = await claude.messages.stream({
        model:      "claude-sonnet-4-6",
        max_tokens: 1500,
        system:     systemPrompt,
        messages: [
          ...history,
          { role: "user", content: sanitized },
        ],
      });

      for await (const chunk of stream) {
        if (
          chunk.type === "content_block_delta" &&
          chunk.delta.type === "text_delta"
        ) {
          fullResponse += chunk.delta.text;
          res.write(
            `data: ${JSON.stringify({ type: "text", text: chunk.delta.text })}\n\n`
          );
        }
      }

      const sources = ragChunks.map((c) => ({
        title:      c.title,
        sourceType: c.sourceType,
      }));

      res.write(`data: ${JSON.stringify({ type: "done", conversationId: conversation.id, sources })}\n\n`);
      res.end();

      // 8. Persist conversation + cache response (fire-and-forget)
      const updatedMessages = [
        ...(conversation.messages as unknown[]),
        { role: "user",      content: sanitized,    timestamp: Date.now() },
        { role: "assistant", content: fullResponse,  timestamp: Date.now(), sources },
      ];

      await Promise.all([
        prisma.conversation.update({
          where: { id: conversation.id },
          data: {
            messages:   updatedMessages,
            tokenCount: { increment: Math.ceil((sanitized.length + fullResponse.length) / 4) },
            title:      !conversation.title
              ? sanitized.slice(0, 60)
              : undefined,
          },
        }),
        mode !== "diagnose"
          ? cache.set(aiCacheKey, { response: fullResponse, sources }, TTL.AI_RESPONSE)
          : Promise.resolve(),
      ]);
    } catch (err) {
      console.error("[AI stream error]", err);
      res.write(`data: ${JSON.stringify({ type: "error", message: "AI service temporarily unavailable" })}\n\n`);
      res.end();
    }
  }
);

// ─── Conversation history ─────────────────────────────────────
router.get("/conversations", authenticate, async (req: Request, res: Response) => {
  const convos = await prisma.conversation.findMany({
    where:   { userId: req.user!.id },
    select:  { id: true, title: true, mode: true, updatedAt: true, tokenCount: true },
    orderBy: { updatedAt: "desc" },
    take:    50,
  });
  res.json(convos);
});

router.get("/conversations/:id", authenticate, async (req: Request, res: Response) => {
  const convo = await prisma.conversation.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!convo) return res.status(404).json({ error: "Not found" });
  res.json(convo);
});

router.delete("/conversations/:id", authenticate, async (req: Request, res: Response) => {
  await prisma.conversation.deleteMany({
    where: { id: req.params.id, userId: req.user!.id },
  });
  res.json({ ok: true });
});

export default router;
