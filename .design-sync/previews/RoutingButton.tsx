import { RoutingButton } from '@muses/desktop'

export const Closed = () => <RoutingButton isRoutingOpen={false} onToggleRouting={() => {}} />

export const Open = () => <RoutingButton isRoutingOpen={true} onToggleRouting={() => {}} />
