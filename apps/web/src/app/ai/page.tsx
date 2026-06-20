import { CopilotChat } from "@/components/ai/copilot-chat";

export const metadata = { title: "Copilot" };

export default function CopilotPage() {
  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col">
      <div className="mb-4">
        <h1 className="font-serif text-xl font-medium">Wealth Copilot</h1>
        <p className="text-[13px] text-muted-foreground">
          Ask anything — your portfolio, goals, funds, tax, or the market.
        </p>
      </div>
      <div className="flex-1 overflow-hidden rounded-lg border border-border bg-card">
        <CopilotChat />
      </div>
    </div>
  );
}
