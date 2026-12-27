CREATE TYPE "AgentConversationState" AS ENUM (
  'IDLE',
  'UNDERSTANDING',
  'CLARIFICATION_REQUIRED',
  'DISCOVERY',
  'CART_BUILDING',
  'CART_PREVIEWED',
  'HIGH_VALUE_APPROVAL_REQUIRED',
  'FINAL_CONFIRMATION_REQUIRED',
  'ORDER_EXECUTION',
  'ORDER_COMPLETED',
  'ORDER_FAILED'
);

CREATE TYPE "AgentMessageRole" AS ENUM ('user', 'assistant', 'system', 'tool');

CREATE TABLE "agent_conversations" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "state" "AgentConversationState" NOT NULL DEFAULT 'IDLE',
  "intentState" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "pendingConfirmationId" TEXT,
  "pendingCartFingerprint" TEXT,
  "pendingSubtotal" INTEGER,
  "highValueApproved" BOOLEAN NOT NULL DEFAULT false,
  "geminiPreviousId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_messages" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "role" "AgentMessageRole" NOT NULL,
  "content" TEXT NOT NULL,
  "intentState" JSONB,
  "toolMetadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "agent_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "agent_conversations_userId_updatedAt_idx"
  ON "agent_conversations"("userId", "updatedAt");
CREATE INDEX "agent_messages_conversationId_createdAt_idx"
  ON "agent_messages"("conversationId", "createdAt");

ALTER TABLE "agent_conversations"
  ADD CONSTRAINT "agent_conversations_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "agent_messages"
  ADD CONSTRAINT "agent_messages_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "agent_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
