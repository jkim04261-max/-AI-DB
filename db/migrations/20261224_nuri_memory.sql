-- Run on nuri-memory-dev first. Additive; never run against main until reviewed.
BEGIN;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS public.nuri_memories (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL,
  source_key TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding VECTOR(768) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, memory_type, source_key, embedding_model)
);
CREATE INDEX IF NOT EXISTS nuri_memories_vector_idx
  ON public.nuri_memories USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS nuri_memories_user_idx
  ON public.nuri_memories (user_id, memory_type);
-- Cascade also when the source conversation/message is deleted.
ALTER TABLE public.nuri_memories ADD COLUMN IF NOT EXISTS message_id INTEGER
  REFERENCES public.messages(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS nuri_memories_message_idx ON public.nuri_memories (message_id);
CREATE TABLE IF NOT EXISTS public.nuri_memory_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  revision TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.nuri_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nuri_memory_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nuri_memories, public.nuri_memory_preferences FROM PUBLIC;
COMMIT;
