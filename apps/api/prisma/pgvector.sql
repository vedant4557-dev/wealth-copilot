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
