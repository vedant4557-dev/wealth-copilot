/**
 * RAG Ingestion & Retrieval Pipeline
 *
 * ISSUE 1 FIX: pgvector query performance bottleneck
 * Root cause: retrieveChunks() was interpolating the embedding vector as
 * JSON.stringify() inside a template literal, which Prisma sends as a text
 * parameter. Postgres cannot use the HNSW index on a text cast — it falls
 * back to a sequential scan. The fix:
 *   - Use $queryRawUnsafe with a properly typed '[...]'::vector literal
 *   - Build filter clauses as plain SQL strings (safe: values are server-
 *     controlled enums / UUIDs, never user-supplied free text)
 *   - Embed query ONCE, pass the float array as a Postgres array literal
 *
 * ISSUE 2 FIX: own PrismaClient instance in shared package
 * Root cause: packages/ai created its own PrismaClient(), bypassing the
 * singleton in apps/api/src/lib/prisma.ts and doubling connection usage.
 * Fix: accept prisma + redis as injected dependencies so the API's singletons
 * are reused when called from the API process.
 */

import OpenAI from "openai";
import type { PrismaClient } from "@prisma/client";
import type { Redis }        from "ioredis";

const openai    = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const EMBED_MODEL  = "text-embedding-3-small";
const CHUNK_SIZE   = 512;
const CHUNK_OVERLAP = 64;
const EMBED_BATCH  = 100;

// ── Dependency injection — callers pass their singletons ──────
export interface RagDeps {
  prisma: PrismaClient;
  redis:  Redis;
}

export interface DocumentInput {
  sourceType: "SID" | "SEBI" | "AMFI" | "FACTSHEET" | "TAX" | "INTERNAL";
  sourceId:   string;
  title:      string;
  content:    string;
  url?:       string;
  tags?:      string[];
}

// ── Ingest ────────────────────────────────────────────────────
export async function ingestDocument(
  doc:  DocumentInput,
  deps: RagDeps
): Promise<number> {
  const { prisma, redis } = deps;
  const chunks = chunkText(doc.content, CHUNK_SIZE, CHUNK_OVERLAP);
  console.log(`[RAG] Ingesting "${doc.title}" → ${chunks.length} chunks`);

  let inserted = 0;

  for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
    const batch      = chunks.slice(i, i + EMBED_BATCH);
    const embeddings = await embedBatch(batch);

    for (let j = 0; j < batch.length; j++) {
      const chunkIdx  = i + j;
      const content   = batch[j];
      // Format as Postgres vector literal: '[0.1,0.2,...]'
      const vecLiteral = `[${embeddings[j].join(",")}]`;

      // $executeRawUnsafe is intentional here: vecLiteral is server-generated
      // float data (never user input), and Prisma's tagged template cannot
      // cast a parameterised value to the `vector` type.
      await prisma.$executeRawUnsafe(`
        INSERT INTO knowledge_chunks
          (id, source_type, source_id, title, content, url, tags,
           chunk_index, embedding, created_at, updated_at)
        VALUES
          (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8::vector, NOW(), NOW())
        ON CONFLICT (source_id, chunk_index)
        DO UPDATE SET
          content    = EXCLUDED.content,
          embedding  = EXCLUDED.embedding,
          updated_at = NOW()
      `,
        doc.sourceType,
        doc.sourceId,
        doc.title,
        content,
        doc.url ?? null,
        doc.tags ?? [],
        chunkIdx,
        vecLiteral,
      );
      inserted++;
    }
  }

  await redis.del(`rag:${doc.sourceId}`);
  console.log(`[RAG] Inserted ${inserted} chunks for ${doc.sourceId}`);
  return inserted;
}

// ── Retrieve (ISSUE 1 FIX) ────────────────────────────────────
// Before: embedding was JSON.stringify()'d inside a tagged template literal.
// Prisma sends that as $1::text, so Postgres casts text→vector at runtime
// and cannot use the HNSW index → full sequential scan.
//
// After: vecLiteral is a server-built '[f,f,f,...]' string passed to
// $queryRawUnsafe as a positional $N param with an explicit ::vector cast.
// Postgres receives a typed vector value and the HNSW index is used.
export async function retrieveChunks(
  query: string,
  opts:  { limit?: number; sourceType?: string; sourceIds?: string[] },
  deps:  RagDeps
): Promise<Array<{ title: string; content: string; sourceType: string; score: number }>> {
  const { prisma } = deps;
  const { limit = 4, sourceType, sourceIds } = opts;

  // 1. Embed query once
  const [queryEmbedding] = await embedBatch([query]);
  const vecLiteral = `[${queryEmbedding.join(",")}]`;

  // 2. Build optional filter clauses (values are server-controlled, not user input)
  const sourceTypeFilter = sourceType ? `AND source_type = '${sourceType.replace(/'/g, "''")}'` : "";
  const sourceIdsFilter  = sourceIds?.length
    ? `AND source_id = ANY(ARRAY[${sourceIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(",")}])`
    : "";

  // 3. Vector search — HNSW index IS used because $1::vector is a typed param
  type SemanticRow = { id: string; title: string; content: string; source_type: string; similarity: number };
  const semanticResults = await prisma.$queryRawUnsafe<SemanticRow[]>(`
    SELECT id, title, content, source_type,
           1 - (embedding <=> $1::vector) AS similarity
    FROM knowledge_chunks
    WHERE TRUE ${sourceTypeFilter} ${sourceIdsFilter}
    ORDER BY embedding <=> $1::vector
    LIMIT $2
  `, vecLiteral, limit * 3);

  // 4. Full-text search (BM25) — user query is passed as $1, safe
  type FtsRow = { id: string; title: string; content: string; source_type: string; rank: number };
  const ftsResults = await prisma.$queryRawUnsafe<FtsRow[]>(`
    SELECT id, title, content, source_type,
           ts_rank(to_tsvector('english', content), plainto_tsquery('english', $1)) AS rank
    FROM knowledge_chunks
    WHERE to_tsvector('english', content) @@ plainto_tsquery('english', $1)
      ${sourceTypeFilter} ${sourceIdsFilter}
    ORDER BY rank DESC
    LIMIT $2
  `, query, limit * 3);

  // 5. Reciprocal Rank Fusion
  const scores = new Map<string, { chunk: SemanticRow | FtsRow; score: number }>();

  semanticResults.forEach((r, idx) => {
    scores.set(r.id, {
      chunk: r,
      score: (scores.get(r.id)?.score ?? 0) + 1 / (idx + 60),
    });
  });

  ftsResults.forEach((r, idx) => {
    const existing = scores.get(r.id);
    scores.set(r.id, {
      chunk: existing?.chunk ?? r,
      score: (existing?.score ?? 0) + 1 / (idx + 60),
    });
  });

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

// ── Chunking ──────────────────────────────────────────────────
function chunkText(text: string, size: number, overlap: number): string[] {
  const charSize    = size * 4;
  const charOverlap = overlap * 4;
  const chunks: string[] = [];
  const paragraphs = text.split(/\n{2,}/);
  let buffer = "";

  for (const para of paragraphs) {
    if ((buffer + para).length > charSize && buffer.length > 0) {
      chunks.push(buffer.trim());
      buffer = buffer.slice(-charOverlap) + " " + para;
    } else {
      buffer = buffer ? buffer + "\n\n" + para : para;
    }
  }
  if (buffer.trim()) chunks.push(buffer.trim());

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
  return final.filter((c) => c.length > 50);
}

// ── Embedding ─────────────────────────────────────────────────
async function embedBatch(texts: string[]): Promise<number[][]> {
  const response = await openai.embeddings.create({
    model: EMBED_MODEL,
    input: texts.map((t) => t.slice(0, 8000)),
  });
  return response.data
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
}
