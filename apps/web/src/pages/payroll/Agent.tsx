// Let an AI agent run payday: the MCP server in this repository, over stdio.
import { useState } from "react";
import { Btn, CopyText, Panel } from "../../components/kit.tsx";
import { monthName } from "../../components/kit.tsx";

export const MCP_COMMAND = "claude mcp add private-payday -- pnpm --silent mcp";

export function AgentPanel({ vault, period, onBack }: { vault: string; period: number; onBack: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Panel
      title="Let an AI agent run payday"
      testid="agent"
      foot={<Btn kind="link" onClick={onBack}>Back to payday</Btn>}
      action={<Btn onClick={() => navigator.clipboard.writeText(MCP_COMMAND).then(() => setCopied(true))} testid="copy-command">{copied ? "Copied" : "Copy command"}</Btn>}
    >
      <div className="two">
        <div>
          <p className="soft">In a clone of the repository, after <code>pnpm install</code>, add it to your agent:</p>
          <pre className="cmd" data-testid="mcp-command" tabIndex={0} role="region" aria-label="Command to add the agent">{MCP_COMMAND}</pre>
          <p className="soft">Then ask it:</p>
          <CopyText value={`Run payday for vault ${vault}, ${monthName(period)}.`} label="Request for the agent" testid="agent-prompt" />
        </div>
        <div>
          <h3 className="h4">It can</h3>
          <p className="soft">Check the payroll and start payday, with a testnet account that only pays fees.</p>
          <h3 className="h4">It can't</h3>
          <p className="soft">Change who is paid, how much, or pay early: the contract fixes all three.</p>
        </div>
      </div>
    </Panel>
  );
}
