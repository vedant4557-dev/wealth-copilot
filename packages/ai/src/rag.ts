/**
 * RAG Ingestion Pipeline
 * Chunks documents, generates embeddings, and upserts into knowledge_chunks.
 *
 * Sources:
 * - SID PDFs (Scheme Information Documents)
 * - SEBI circulars
 * - AMFI factsheets
 * - Tax rules (internal)
 */

import OpenAI         from "openai";
import { PrismaClient } from "@prisma/client";
import Redis            from "ioredis";

const prisma = new PrismaClient();
const redis  = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const CHUNK_SIZE    = 512;   // tokens (approx 400 words)
const CHUNK_OVERLAP = 64;    // tokens overlap between chunks
const EMBED_BATCH   = 100;   // embed 100 chunks per API call
const EMBED_MODEL   = "text-embedding-3-small";

export interface DocumentInput {
  sourceType: "SID" | "SEBI" | "AMFI" | "FACTSHEET" | "TAX" | "INTERNAL";
  sourceId:   string;    // fund ISIN or doc identifier
  title:      string;
  content:    string;    // full text extracted from PDF
  url?:       string;
  tags?:      string[];
}

// ── Main entry point ──────────────────────────────────────────
export async function ingestDocument(doc: DocumentInput): Promise<number> {
  const chunks = chunkText(doc.content, CHUNK_SIZE, CHUNK_OVERLAP);

  console.log(`[RAG] Ingesting "${doc.title}" → ${chunks.length} chunks`);

  let inserted = 0;

  // Process in batches
  for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
    const batch      = chunks.slice(i, i + EMBED_BATCH);
    const embeddings = await embedBatch(batch);

    // Upsert each chunk with its embedding via raw SQL (Prisma doesn't support vector type yet)
    for (let j = 0; j < batch.length; j++) {
      const chunkIdx = i + j;
      const content  = batch[j];
      const embedding = embeddings[j];

      await prisma.$executeRaw`
        INSERT INTO knowledge_chunks
          (id, source_type, source_id, title, content, url, tags, chunk_index, embedding, created_at, updated_at)
        VALUES
          (gen_random_uuid(), ${doc.sourceType}, ${doc.sourceId},
           ${doc.title}, ${content}, ${doc.url ?? null},
           ${doc.tags ?? []}, ${chunkIdx},
           ${JSON.stringify(embedding)}::vector,
           NOW(), NOW())
        ON CONFLICT (source_id, chunk_index)
        DO UPDATE SET
          content    = EXCLUDED.content,
          embedding  = EXCLUDED.embedding,
          updated_at = NOW()
      `;
      inserted++;
    }
  }

  // Invalidate any cached RAG results for this source
  await redis.del(`rag:${doc.sourceId}`);

  console.log(`[RAG] Inserted ${inserted} chunks for ${doc.sourceId}`);
  return inserted;
}

// ── Hybrid retrieval ─────────────────────────────────────────
export async function retrieveChunks(
  query:  string,
  opts: {
    limit?:      number;
    sourceType?: string;
    sourceIds?:  string[];
  } = {}
): Promise<Array<{ title: string; content: string; sourceType: string; score: number }>> {
  const { limit = 4, sourceType, sourceIds } = opts;

  // 1. Embed the query
  const [queryEmbedding] = await embedBatch([query]);

  // 2. Vector (semantic) search
  const semanticResults = await prisma.$queryRaw<
    Array<{ id: string; title: string; content: string; source_type: string; similarity: number }>
  >`
    SELECT id, title, content, source_type,
           1 - (embedding <=> ${JSON.stringify(queryEmbedding)}::vector) AS similarity
    FROM knowledge_chunks
    WHERE TRUE
      ${sourceType ? prisma.$queryRaw`AND source_type = ${sourceType}` : prisma.$queryRaw`AND TRUE`}
      ${sourceIds?.length ? prisma.$queryRaw`AND source_id = ANY(${sourceIds})` : prisma.$queryRaw`AND TRUE`}
    ORDER BY embedding <=> ${JSON.stringify(queryEmbedding)}::vector
    LIMIT ${limit * 3}
  `;

  // 3. Full-text (BM25-style) search
  const ftsResults = await prisma.$queryRaw<
    Array<{ id: string; title: string; content: string; source_type: string; rank: number }>
  >`
    SELECT id, title, content, source_type,
           ts_rank(to_tsvector('english', content), plainto_tsquery('english', ${query})) AS rank
    FROM knowledge_chunks
    WHERE to_tsvector('english', content) @@ plainto_tsquery('english', ${query})
    ORDER BY rank DESC
    LIMIT ${limit * 3}
  `;

  // 4. Reciprocal Rank Fusion (RRF) to merge results
  const scores: Map<string, { chunk: any; score: number }> = new Map();

  semanticResults.forEach((r, idx) => {
    scores.set(r.id, {
      chunk: r,
      score: (scores.get(r.id)?.score ?? 0) + 1 / (idx + 60),
    });
  });

  ftsResults.forEach((r, idx) => {
    scores.set(r.id, {
      chunk: r,
      score: (scores.get(r.id)?.score ?? 0) + 1 / (idx + 60),
    });
  });

  // 5. Sort by RRF score, return top-N
  return Array.from(scores.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ chunk, score }) => ({
      title:      chunk.title,
      content:    chunk.content,
      sourceType: chunk.source_type,
      score,
    }));
}

// ── Text chunking ─────────────────────────────────────────────
function chunkText(text: string, size: number, overlap: number): string[] {
  // Approximate token count: 1 token ≈ 4 chars
  const charSize    = size * 4;
  const charOverlap = overlap * 4;
  const chunks: string[] = [];

  // Prefer to split on paragraph boundaries
  const paragraphs = text.split(/\n{2,}/);
  let buffer       = "";

  for (const para of paragraphs) {
    if ((buffer + para).length > charSize && buffer.length > 0) {
      chunks.push(buffer.trim());
      // Keep last `charOverlap` chars for overlap
      buffer = buffer.slice(-charOverlap) + " " + para;
    } else {
      buffer = buffer ? buffer + "\n\n" + para : para;
    }
  }

  if (buffer.trim()) chunks.push(buffer.trim());

  // If any chunk is still too long, hard split
  const final: string[] = [];
  for (const chunk of chunks) {
    if (chunk.length <= charSize * 1.5) {
      final.push(chunk);
    } else {
      for (let i = 0; i < chunk.length; i += charSize - charOverlap) {
        final.push(chunk.slice(i, i + charSize));
      }
    }
  }

  return final.filter((c) => c.length > 50); // skip tiny fragments
}

// ── Embedding ─────────────────────────────────────────────────
async function embedBatch(texts: string[]): Promise<number[][]> {
  const response = await openai.embeddings.create({
    model: EMBED_MODEL,
    input: texts.map((t) => t.slice(0, 8000)), // safety limit
  });

  return response.data
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
}
