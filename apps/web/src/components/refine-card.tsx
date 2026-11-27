'use client';

import type { ShowFollowupsArgs } from '@care-plan/ui-types';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';

import { CornerCard } from '@/components/corner-card';
import { Button } from '@/components/ui/button';
import type { DrawnCard } from '@/lib/story';
import { FollowUpResults } from '@/openui/followups';

/**
 * The refining questions for the need on screen, offered once its list is drawn: "We may be
 * able to find better help." Narrowing questions tighten this need; broadening ones find a
 * need that often comes with it, which then waits its turn. Nothing waits on them: the card
 * opens on a tap, and closing it skips them.
 */
export function RefineCard({ card, onClose }: { card: DrawnCard; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const args = card.args as Partial<ShowFollowupsArgs>;
  const count = args.questions?.length ?? 0;
  return (
    <CornerCard
      title="We may be able to find better help."
      icon={<Sparkles className="size-4" aria-hidden="true" />}
      testId="refine"
      onClose={onClose}
    >
      {open ? (
        <FollowUpResults callId={card.id} args={args} onSkip={onClose} />
      ) : (
        <div className="flex flex-wrap items-center gap-2 pl-12">
          <p className="text-sm text-muted-foreground">
            {count === 1 ? 'One quick question' : `${count} quick questions`} about what you need.
          </p>
          <Button size="sm" data-testid="refine-open" onClick={() => setOpen(true)}>
            Answer
          </Button>
        </div>
      )}
    </CornerCard>
  );
}
