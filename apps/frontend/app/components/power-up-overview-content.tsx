import { useId } from 'react';
import {
  CARRIED_COINS,
  offeredPowerUps,
  POWER_UP_DESCRIPTIONS,
  POWER_UP_LABELS,
  type PowerUpId,
  type SessionSettings,
} from '@campus-pubquiz/types';
import { formatCoins } from '@/app/play/power-ups-list';

interface PowerUpOverviewContentProps {
  settings: Pick<
    SessionSettings,
    'powerUpsEnabled' | 'startingCoins' | 'powerUps'
  >;
  /** The viewing team's coins (phone only). */
  coins?: number;
}

function PowerUpRow({
  id,
  settings,
}: {
  id: PowerUpId;
  settings: PowerUpOverviewContentProps['settings'];
}) {
  const labelId = useId();
  const { cost, maxUses } = settings.powerUps[id];
  return (
    <li aria-labelledby={labelId} className="flex flex-col">
      <span id={labelId} className="text-display-lg font-bold">
        {POWER_UP_LABELS[id]} ·{' '}
        <strong className="font-black text-magenta">{formatCoins(cost)}</strong>
        {maxUses > 1 && ` · up to ${maxUses}×`}
      </span>
      <span className="text-display-base text-foreground/80">
        {POWER_UP_DESCRIPTIONS[id]}
      </span>
    </li>
  );
}

/** The power-up overview: how coins come in, then every offered power-up with what it does and costs. */
export function PowerUpOverviewContent({
  settings,
  coins,
}: PowerUpOverviewContentProps) {
  return (
    <div className="flex flex-col gap-6 text-center">
      <h1 className="font-display text-display-3xl">
        <span className="text-magenta">Power-ups</span>
      </h1>
      <p className="text-balance text-display-lg font-bold">
        You start with{' '}
        <strong className="font-black text-magenta">
          {formatCoins(settings.startingCoins)}
        </strong>
        {`. If your team rated all rounds of the last pub quiz, you get ${CARRIED_COINS} bonus coins. Earn more with shots and selfies.`}
      </p>
      {coins !== undefined && (
        <p className="font-display text-display-xl text-cyan">
          You have {formatCoins(coins)}
        </p>
      )}
      <ul className="mx-auto flex max-w-[calc(40rem*var(--display-text-scale,1))] flex-col gap-4 text-left">
        {offeredPowerUps(settings).map((id) => (
          <PowerUpRow key={id} id={id} settings={settings} />
        ))}
      </ul>
    </div>
  );
}
