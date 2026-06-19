import { NoBookEmptyState } from '@muses/desktop'

const noop = () => {}

export const Default = () => (
  <NoBookEmptyState onOpenExisting={noop} onCreateNew={noop} />
)
