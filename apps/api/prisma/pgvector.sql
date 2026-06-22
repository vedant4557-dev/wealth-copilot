-- Run once after Prisma creates the schema
-- Enables pgvector extension for RAG semantic search

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;  -- for BM25-style full-text

-- Add embedding column to knowledge_chunks (1536 dims = OpenAI text-embedding-3-small)
ALTER TABLE knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding vector(1536);

-- HNSW index for fast approximate nearest-neighbour search
-- (better than IVFFlat for datasets < 1M rows)
CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx
  ON knowledge_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Full-text index for hybrid BM25 retrieval
CREATE INDEX IF NOT EXISTS knowledge_chunks_content_fts_idx
  ON knowledge_chunks
  USING gin (to_tsvector('english', content));

-- Fast lookup by source
CREATE INDEX IF NOT EXISTS knowledge_chunks_source_idx
  ON knowledge_chunks (source_type, source_id);

-- ISSUE 1 FIX: set ef_search for HNSW at query time for best recall/speed tradeoff.
-- pgvector's HNSW default ef_search=40 is adequate; this documents it explicitly.
-- Increase to 100 if recall accuracy matters more than latency at large scale.
-- Run per-session or set in postgresql.conf:
-- SET hnsw.ef_search = 40;

-- Verify index is being used (run EXPLAIN on a retrieval query):
-- EXPLAIN SELECT id FROM knowledge_chunks ORDER BY embedding <=> '[...]'::vector LIMIT 4;
-- Should show: "Index Scan using knowledge_chunks_embedding_idx"
-- If you see "Seq Scan", the table is too small (< ~1000 rows) or enable_seqscan=off for testing.

-- UNIQUE constraint required for ON CONFLICT in ingestDocument()
-- (source_id, chunk_index) must be unique
ALTER TABLE knowledge_chunks
  DROP CONSTRAINT IF EXISTS knowledge_chunks_source_id_chunk_index_key;
ALTER TABLE knowledge_chunks
  ADD CONSTRAINT knowledge_chunks_source_id_chunk_index_key
  UNIQUE (source_id, chunk_index);
