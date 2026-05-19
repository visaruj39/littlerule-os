import { Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AIService, OllamaMessage } from './ai.service';
import { AgentService, Agent } from './agent.service';

export interface RoutingResult {
  agent: Agent;
  messages: OllamaMessage[];
}

/**
 * System prompt given to the lead agent for routing decisions only.
 * Must respond with JSON, nothing else.
 */
const ROUTING_PROMPT =
  'You are a routing engine for a personal secretary team. ' +
  'Analyze the user message and decide which agent should handle it. ' +
  'Respond with ONLY valid JSON — no explanation, no markdown code fences.\n\n' +
  'Available agents:\n' +
  '- "lead"       : general conversation, Thai chat, life questions, greetings, anything not specific below\n' +
  '- "coder"      : code, bugs, architecture, Angular, TypeScript, Node.js, Rust, Tauri, web dev\n' +
  '- "researcher" : lookup facts, comparisons, summaries, research a topic\n' +
  '- "planner"    : project planning, task breakdown, timelines, priorities, roadmap\n' +
  '- "writer"     : writing documents, emails, content, formatting, proofreading\n\n' +
  'Rules:\n' +
  '- Short greetings or simple questions → "lead"\n' +
  '- When in doubt → "lead"\n\n' +
  'Response format:\n' +
  '{"action":"self"}\n' +
  'OR\n' +
  '{"action":"delegate","agentId":"coder"}';

@Injectable({ providedIn: 'root' })
export class OrchestratorService {
  constructor(
    private readonly ai: AIService,
    private readonly agentService: AgentService,
  ) {}

  /**
   * Route a user message to the best agent.
   * Makes a background (silent) call to the lead agent to decide routing,
   * then returns the chosen agent + the message array ready to send.
   *
   * Never throws — falls back to the lead agent on any error.
   */
  async route(userText: string, fullMessages: OllamaMessage[]): Promise<RoutingResult> {
    const lead = this.agentService.lead();
    if (!lead) {
      const fallback = this.agentService.agents()[0];
      return { agent: fallback, messages: this.buildMessages(fallback, fullMessages) };
    }

    try {
      const routingMessages: OllamaMessage[] = [
        { role: 'system', content: ROUTING_PROMPT },
        { role: 'user', content: userText },
      ];

      const response = await firstValueFrom(
        this.ai.chatBackground(routingMessages, { provider: lead.provider, model: lead.model }),
      );

      const raw = response.message.content.trim();
      // Strip potential markdown code fences the model may add despite instructions
      const json = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      const decision = JSON.parse(json) as { action: string; agentId?: string };

      if (decision.action === 'delegate' && decision.agentId) {
        const specialist = this.agentService.get(decision.agentId);
        if (specialist) {
          return { agent: specialist, messages: this.buildMessages(specialist, fullMessages) };
        }
      }
    } catch (e) {
      console.warn('[Orchestrator] routing failed, falling back to lead:', e);
    }

    return { agent: lead, messages: this.buildMessages(lead, fullMessages) };
  }

  /**
   * Prepend the agent's system prompt to fullMessages.
   * Wiki context system messages are kept so the agent still sees the knowledge base.
   */
  private buildMessages(agent: Agent, fullMessages: OllamaMessage[]): OllamaMessage[] {
    const systemMessages = fullMessages.filter((m) => m.role === 'system');
    const conversationMessages = fullMessages.filter((m) => m.role !== 'system');
    return [
      { role: 'system', content: agent.systemPrompt },
      ...systemMessages,
      ...conversationMessages,
    ];
  }
}
