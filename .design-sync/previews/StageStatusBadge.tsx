import { StageStatusBadge } from '@muses/desktop'

export const Thinking = () => <StageStatusBadge running={true} live={true} activitySignal={42} />
export const Done = () => <StageStatusBadge running={false} live={false} activitySignal={0} />
