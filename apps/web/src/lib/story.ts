import type { ChatMessage } from '@/lib/care-plan-context';

/** A card the agent drew: one UI tool call, with its parsed arguments. */
export type DrawnCard = { id: string; name: string; args: Record<string, unknown>; index: number };

export function textOf(message: ChatMessage): string {
  return typeof message.content === 'string' ? message.content.trim() : '';
}

/**
 * The cards the agent drew, each once its arguments are whole. A card is never drawn from
 * half its data: one that reads its arguments once (the emergency popup opens or not on
 * its first draw) would keep the wrong reading.
 */
export function cardsOf(messages: ChatMessage[]): DrawnCard[] {
  return messages.flatMap((message, index) =>
    (message.toolCalls ?? []).flatMap((call) => {
      try {
        const args = JSON.parse(call.function.arguments || '');
        return args && typeof args === 'object' && Object.keys(args).length
          ? [{ id: call.id, name: call.function.name, args: args as Record<string, unknown>, index }]
          : [];
      } catch {
        return []; // still streaming
      }
    }),
  );
}

export function latestCard(
  cards: DrawnCard[],
  name: string,
  where: (card: DrawnCard) => boolean = () => true,
): DrawnCard | undefined {
  for (let i = cards.length - 1; i >= 0; i--) if (cards[i].name === name && where(cards[i])) return cards[i];
  return undefined;
}

export function lastUserIndex(messages: ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return i;
  return -1;
}

/** The words of a conversation, as lines: the person's and the agent's, cards left out. */
export function linesOf(messages: ChatMessage[]): { id: string; role: 'user' | 'assistant'; text: string }[] {
  return messages.flatMap((m) => {
    const text = textOf(m);
    return text && (m.role === 'user' || m.role === 'assistant') ? [{ id: m.id, role: m.role, text }] : [];
  });
}
