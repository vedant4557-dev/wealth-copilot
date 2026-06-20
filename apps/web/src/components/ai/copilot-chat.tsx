"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { cn }           from "@/lib/utils";
import { usePortfolio } from "@/hooks/use-portfolio";
import { Button }       from "@/components/ui/button";

type Mode = "chat" | "diagnose" | "goal" | "tax" | "research";

interface Message {
  role:      "user" | "assistant";
  content:   string;
  sources?:  Array<{ title: string; sourceType: string }>;
  streaming?: boolean;
  cached?:   boolean;
}

const MODE_LABELS: Record<Mode, { label: string; placeholder: string }> = {
  chat:     { label: "Chat",     placeholder: "Ask anything about your portfolio..." },
  diagnose: { label: "Diagnose", placeholder: "Analyse my portfolio and find issues..." },
  goal:     { label: "Goals",    placeholder: "Can I retire at 55 with ₹5 crore?" },
  tax:      { label: "Tax",      placeholder: "How much LTCG tax do I owe this year?" },
  research: { label: "Research", placeholder: "Compare Parag Parikh vs Mirae Asset..." },
};

const QUICK_PROMPTS = [
  "Can I retire at 55?",
  "Which funds overlap the most?",
  "Am I taking too much risk?",
  "How much SIP for my child's education?",
  "Should I rebalance this month?",
  "What's my portfolio's worst-case scenario?",
];

export function CopilotChat() {
  const [messages,        setMessages]        = useState<Message[]>([]);
  const [input,           setInput]           = useState("");
  const [mode,            setMode]            = useState<Mode>("chat");
  const [isStreaming,     setIsStreaming]      = useState(false);
  const [conversationId,  setConversationId]  = useState<string | undefined>();
  const [error,           setError]           = useState<string | null>(null);

  const bottomRef    = useRef<HTMLDivElement>(null);
  const inputRef     = useRef<HTMLTextAreaElement>(null);
  const abortRef     = useRef<AbortController | null>(null);

  const { primaryPortfolioId } = usePortfolio();

  // Auto-scroll to bottom
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming) return;

      setError(null);
      setInput("");

      // Add user message
      setMessages((prev) => [...prev, { role: "user", content: trimmed }]);

      // Add empty assistant message (will fill via stream)
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "", streaming: true },
      ]);

      setIsStreaming(true);

      abortRef.current = new AbortController();

      try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/ai/chat`, {
          method:  "POST",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({
            message:        trimmed,
            mode,
            conversationId,
            portfolioId:    primaryPortfolioId,
          }),
          credentials: "include",
          signal:       abortRef.current.signal,
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const reader  = res.body!.getReader();
        const decoder = new TextDecoder();
        let   full    = "";
        let   sources: Message["sources"] = [];
        let   convId  = conversationId;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          const lines = decoder.decode(value).split("\n");
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const raw = line.slice(6).trim();
            if (!raw) continue;

            try {
              const event = JSON.parse(raw);

              if (event.type === "text") {
                full += event.text;
                setMessages((prev) => {
                  const copy = [...prev];
                  copy[copy.length - 1] = {
                    role:      "assistant",
                    content:   full,
                    streaming: true,
                  };
                  return copy;
                });
              }

              if (event.type === "done") {
                sources = event.sources ?? [];
                convId  = event.conversationId ?? convId;
              }

              if (event.type === "error") {
                throw new Error(event.message);
              }
            } catch {
              // Skip malformed SSE lines
            }
          }
        }

        // Finalise message
        if (convId && convId !== conversationId) setConversationId(convId);
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = {
            role:    "assistant",
            content: full,
            sources,
          };
          return copy;
        });
      } catch (err: any) {
        if (err.name === "AbortError") return;
        setError(err.message ?? "Something went wrong. Please try again.");
        setMessages((prev) => prev.slice(0, -1)); // remove empty assistant msg
      } finally {
        setIsStreaming(false);
      }
    },
    [isStreaming, mode, conversationId, primaryPortfolioId]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send(input);
    }
  };

  const stopStreaming = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setMessages((prev) => {
      const copy = [...prev];
      if (copy[copy.length - 1]?.streaming) {
        copy[copy.length - 1] = { ...copy[copy.length - 1], streaming: false };
      }
      return copy;
    });
  };

  return (
    <div className="flex h-full flex-col">
      {/* Mode selector */}
      <div className="flex gap-1 border-b border-border p-3">
        {(Object.keys(MODE_LABELS) as Mode[]).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={cn(
              "rounded-md px-3 py-1 text-[12px] font-medium transition-colors",
              mode === m
                ? "bg-gold/10 text-gold-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {MODE_LABELS[m].label}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <EmptyState onPrompt={send} />
        ) : (
          messages.map((msg, i) => (
            <MessageBubble key={i} message={msg} />
          ))
        )}
        {error && (
          <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t border-border p-3">
        <div className="flex gap-2 items-end">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={MODE_LABELS[mode].placeholder}
            rows={1}
            className={cn(
              "flex-1 resize-none rounded-lg border border-border bg-background-subtle",
              "px-3 py-2 text-sm placeholder:text-muted-foreground",
              "focus:outline-none focus:ring-1 focus:ring-gold/40",
              "max-h-32 min-h-[40px]"
            )}
            style={{ height: "auto" }}
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = "auto";
              el.style.height = `${el.scrollHeight}px`;
            }}
          />
          {isStreaming ? (
            <Button size="sm" variant="outline" onClick={stopStreaming}>
              Stop
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => send(input)}
              disabled={!input.trim()}
              className="bg-gold/90 text-background hover:bg-gold"
            >
              Send
            </Button>
          )}
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Enter ↵ to send · Shift+Enter for new line
        </p>
      </div>
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────

function EmptyState({ onPrompt }: { onPrompt: (text: string) => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 py-12">
      <div className="text-center">
        <h2 className="font-serif text-xl">Your Wealth Copilot</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Ask anything about your portfolio, goals, or funds.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 w-full max-w-sm">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            onClick={() => onPrompt(prompt)}
            className={cn(
              "rounded-lg border border-border bg-card px-3 py-2",
              "text-left text-[12px] text-muted-foreground",
              "transition-colors hover:border-gold/30 hover:text-foreground"
            )}
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === "user";

  return (
    <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-lg px-4 py-3 text-sm leading-relaxed",
          isUser
            ? "bg-gold/10 text-foreground"
            : "bg-card border border-border"
        )}
      >
        {/* Render markdown-style content */}
        <div
          className={cn("prose prose-sm prose-invert max-w-none",
            message.streaming && !message.content && "streaming-cursor"
          )}
        >
          {message.content ? (
            <FormattedContent content={message.content} streaming={message.streaming} />
          ) : (
            <span className="streaming-cursor" />
          )}
        </div>

        {/* Source citations */}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-2 border-t border-border/50 pt-2 space-y-1">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Sources
            </p>
            {message.sources.map((s, i) => (
              <p key={i} className="text-[11px] text-muted-foreground">
                [{i + 1}] {s.title} · {s.sourceType}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function FormattedContent({
  content,
  streaming,
}: {
  content: string;
  streaming?: boolean;
}) {
  // Very lightweight markdown: bold, newlines, numbered lists
  const lines = content.split("\n");
  return (
    <>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <br key={i} />;

        // Bold: **text**
        const withBold = trimmed.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

        return (
          <p
            key={i}
            className="mb-1 last:mb-0"
            dangerouslySetInnerHTML={{ __html: withBold }}
          />
        );
      })}
      {streaming && <span className="streaming-cursor" />}
    </>
  );
}
